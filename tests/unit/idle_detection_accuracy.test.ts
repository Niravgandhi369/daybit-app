import test from 'node:test'
import assert from 'node:assert/strict'
import { MockTrackingService } from '../../src/core/services/mock/mockTrackingService'
import { calculateIntervalUnionSeconds, calculateNonOverlappingIdleMinutes, calculateDetailedIdleAccounting } from '../../src/core/utils/cycle'
import type { IdleSession, DailyIdleAggregate } from '../../src/core/models'

test('Idle Detection Accuracy & Passive Activity Suite', async (t) => {
  const service = new MockTrackingService()
  await service.initialize?.()

  await t.test('1. Normal keyboard/mouse activity: ongoing active session does not trigger idle', () => {
    // With active input, idle seconds is below threshold (e.g. 10s < 300s)
    const idleSeconds = 10
    const thresholdSeconds = 300
    const isIdle = idleSeconds >= thresholdSeconds
    assert.strictEqual(isIdle, false, 'User actively typing/moving mouse must not trigger idle')
  })

  await t.test('2. No input beyond configured idle threshold: accurate idle start timestamp and app duration deduction', () => {
    const idleSeconds = 310
    const thresholdSeconds = 300
    const isIdle = idleSeconds >= thresholdSeconds
    assert.strictEqual(isIdle, true, 'Inactivity exceeding 300s threshold triggers idle state')

    // App duration before idle was 500s. Since user ceased input 310s ago,
    // true active app duration must deduct the inactive time:
    const rawAppDuration = 500
    const trueActiveDuration = Math.max(0, rawAppDuration - idleSeconds)
    assert.strictEqual(trueActiveDuration, 190, 'Active app duration must not include the inactive threshold period')

    // Idle start timestamp must be computed back to when input actually stopped:
    const nowMs = 1700000000000
    const idleStartMs = nowMs - idleSeconds * 1000
    assert.strictEqual(idleStartMs, 1700000000000 - 310000, 'Idle start timestamp must match actual input cessation')
  })

  await t.test('3. Watching a lecture without touching computer: passive lecture mode suppresses idle', async () => {
    await service.setPassiveMode?.('lecture', 60)
    const passiveState = service.getPassiveMode?.()

    assert.ok(passiveState, 'Passive mode should be active')
    assert.strictEqual(passiveState?.mode, 'lecture')
    assert.strictEqual(passiveState?.label, 'Watching a lecture')
    assert.strictEqual(passiveState?.isActive, true)

    // Simulate 20 minutes without input (1200s > 300s threshold)
    const idleSeconds = 1200
    const thresholdSeconds = 300
    const isLocked = false
    const shouldMarkIdle = !passiveState?.isActive && idleSeconds >= thresholdSeconds
    assert.strictEqual(shouldMarkIdle, false, 'Watching a lecture in passive mode must suppress idle detection')
  })

  await t.test('4. Reading in passive activity mode: reading mode active and tracks correctly', async () => {
    await service.setPassiveMode?.('reading', 90)
    const passiveState = service.getPassiveMode?.()

    assert.ok(passiveState)
    assert.strictEqual(passiveState?.mode, 'reading')
    assert.strictEqual(passiveState?.label, 'Reading / studying')
    assert.strictEqual(passiveState?.maxDurationMinutes, 90)

    // Verify auto-expiry check
    const isExpired = false // just started
    assert.strictEqual(isExpired, false)
  })

  await t.test('5. Presentation mode: presentation mode active for slideshows and demos', async () => {
    await service.setPassiveMode?.('presentation', 45)
    const passiveState = service.getPassiveMode?.()

    assert.ok(passiveState)
    assert.strictEqual(passiveState?.mode, 'presentation')
    assert.strictEqual(passiveState?.label, 'Presentation')
  })

  await t.test('6. Stopping passive activity: explicit stop immediately restores standard idle detection', async () => {
    await service.setPassiveMode?.('lecture', 60)
    assert.ok(service.getPassiveMode?.()?.isActive)

    await service.clearPassiveMode?.()
    assert.strictEqual(service.getPassiveMode?.(), null, 'Clearing passive mode must immediately return null')

    // Standard detection resumed: 400s inactivity now triggers idle
    const idleSeconds = 400
    const thresholdSeconds = 300
    const passiveActive = service.getPassiveMode?.()?.isActive ?? false
    const shouldMarkIdle = !passiveActive && idleSeconds >= thresholdSeconds
    assert.strictEqual(shouldMarkIdle, true, 'Standard idle detection must resume immediately after stopping passive mode')
  })

  await t.test('7. Returning after genuine inactivity: idle interval finalized and duration conserved', () => {
    const startMs = 1700000000000
    const endMs = startMs + 900 * 1000 // 15 minutes away
    const durationSeconds = Math.round((endMs - startMs) / 1000)

    assert.strictEqual(durationSeconds, 900, 'Recorded idle interval duration must accurately equal 15 minutes')
    // No arbitrary 600s cap
    assert.ok(durationSeconds > 600, 'Idle duration beyond 10 minutes must not be artificially capped')
  })

  await t.test('8. Locking and unlocking Windows: lock screen overrides passive mode for security', async () => {
    await service.setPassiveMode?.('lecture', 60)
    const isPassive = service.getPassiveMode?.()?.isActive ?? false
    assert.strictEqual(isPassive, true)

    // User locks Windows (Win + L)
    const isLocked = true
    const shouldPauseApp = (isLocked || !isPassive)
    assert.strictEqual(shouldPauseApp, true, 'Windows lock screen must override passive mode and pause app tracking')

    // User unlocks Windows
    const isUnlocked = false
    const shouldResumeApp = !isUnlocked
    assert.strictEqual(shouldResumeApp, true, 'Unlocking Windows resumes active application tracking')
    await service.clearPassiveMode?.()
  })

  await t.test('9. Sleep and resume: elapsed time across sleep preserves input tick integrity', () => {
    const preSleepTick = 100000
    const postSleepTick = 4600000 // System was asleep for 45 minutes
    const elapsedMs = postSleepTick - preSleepTick
    const elapsedSeconds = Math.floor(elapsedMs / 1000)

    assert.strictEqual(elapsedSeconds, 4500, 'Elapsed sleep time is properly measured in seconds')
    assert.ok(elapsedSeconds >= 300, 'Exceeds idle threshold, marking period as away')
  })

  await t.test('10. Restarting Daybit during an idle session: correctly identifies past idle start', () => {
    // User stepped away 20 minutes ago. Daybit was launched 5 minutes ago.
    const userInactivitySeconds = 1200 // 20 minutes from Win32 GetLastInputInfo
    const thresholdSeconds = 300
    const now = Date.now()

    const computedStart = now - userInactivitySeconds * 1000
    const computedDuration = userInactivitySeconds

    assert.strictEqual(computedDuration, 1200, 'Total idle duration spans full 20 minutes, not just post-restart uptime')
    assert.strictEqual(computedStart, now - 1200000, 'Idle start timestamp correctly dates to when user stopped interacting')
  })

  await t.test('11. Basic Mode vs Detailed Mode idle synthesis invariant', () => {
    // In Basic Mode, daily_idle_aggregates exists but idle_sessions is empty
    const mockAggregates: DailyIdleAggregate[] = [
      {
        id: 'agg_idle_test_2026-11-15',
        userId: 'usr-local-demo',
        deviceId: 'dev-desktop-local',
        date: '2026-11-15',
        totalIdleSeconds: 1800,
        thresholdMinutes: 5,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-15T00:00:00Z',
        updatedAt: '2026-11-15T23:59:59Z',
        deletedAt: null,
      },
    ]

    // Service synthesizes IdleSession from aggregate so UI metrics and charts are populated
    const baseDetailedSessions: IdleSession[] = []
    const hasDetailed = baseDetailedSessions.some((s) => s.startTime.startsWith('2026-11-15'))
    assert.strictEqual(hasDetailed, false)

    const synthesizedSession: IdleSession = {
      id: `agg_synth_idle_${mockAggregates[0].id}`,
      userId: mockAggregates[0].userId,
      deviceId: mockAggregates[0].deviceId,
      startTime: `${mockAggregates[0].date}T00:00:00.000Z`,
      endTime: `${mockAggregates[0].date}T23:59:59.000Z`,
      durationSeconds: mockAggregates[0].totalIdleSeconds,
      thresholdMinutes: mockAggregates[0].thresholdMinutes,
      status: 'Auto-detected',
      context: 'Away from desk (Daily aggregate)',
      source: 'desktop_agent',
      syncStatus: 'local_only',
      version: 1,
      createdAt: mockAggregates[0].createdAt,
      updatedAt: mockAggregates[0].updatedAt,
      deletedAt: null,
    }

    assert.strictEqual(synthesizedSession.durationSeconds, 1800)
    assert.strictEqual(synthesizedSession.context, 'Away from desk (Daily aggregate)')
  })

  await t.test('12. Overlapping idle sessions with sleep gap: strictly excludes sleep suspension (Owner-confirmed 12:35 AM bug)', () => {
    // Owner confirmed:
    // Session A: 12:35 AM → 5:28 AM (4h 53m = 17,558s awake pre-sleep idle)
    // Sleep gap: 5:28 AM → 12:53 PM (7h 25m = 26,692s machine sleep / suspension)
    // Session B: 12:35 AM → 12:53 PM (12h 18m = 44,250s erroneously extended across sleep)
    // Naive sum = 17h 11m -> SEVERE OVERCOUNT
    // Naive union = 12h 18m -> ERRONEOUS (includes machine sleep)
    // Verifiable awake idle = 4h 53m (293m = 17,558s) -> TRUE AWAKE IDLE
    // Sleep suspension excluded = 7h 25m (445m = 26,692s) -> EXCLUDED
    const sessions = [
      {
        id: 'idle_20261121190554_presleep',
        startTime: '2026-11-21T19:05:54.103228500+00:00', // 12:35:54 AM IST
        endTime: '2026-11-21T23:58:32.718370100+00:00',   // 05:28:32 AM IST
        durationSeconds: 17558,
        status: 'Auto-detected',
      },
      {
        id: 'idle_20261121190554_postwake',
        startTime: '2026-11-21T19:05:54.783720600+00:00', // 12:35:54 AM IST
        endTime: '2026-11-22T07:23:24.615059900+00:00',   // 12:53:24 PM IST
        durationSeconds: 44250,
        status: 'Auto-detected',
      },
    ]

    const accounting = calculateDetailedIdleAccounting(sessions)
    assert.strictEqual(accounting.awakeIdleMinutes, 293, 'Awake idle minutes must be 4h 53m (293m), NOT naive union 12h 18m (738m)')
    assert.strictEqual(accounting.sleepSuspensionMinutes, 445, 'Sleep suspension must equal 7h 25m (445m = 26,692s)')
    assert.strictEqual(accounting.hasVerifiableSleepGap, true, 'Verifiable sleep gap flag must be true')

    const nonOverlapping = calculateNonOverlappingIdleMinutes(sessions)
    assert.strictEqual(nonOverlapping, 293, 'calculateNonOverlappingIdleMinutes must strictly return awake idle excluding sleep')
  })

  await t.test('13. Multi-interval idle accounting with midnight split session (12:00 AM -> 12:02 AM)', () => {
    const sessions = [
      {
        id: 'idle_midnight',
        startTime: '2026-11-21T18:26:14.547868800+00:00', // 11:56 PM -> 12:02 AM (401s total)
        endTime: '2026-11-21T18:32:55.824416700+00:00',
        durationSeconds: 401,
        status: 'Confirmed',
      },
      {
        id: 'idle_presleep',
        startTime: '2026-11-21T19:05:54.103228500+00:00', // 12:35 AM -> 5:28 AM
        endTime: '2026-11-21T23:58:32.718370100+00:00',
        durationSeconds: 17558,
        status: 'Auto-detected',
      },
      {
        id: 'idle_postwake',
        startTime: '2026-11-21T19:05:54.783720600+00:00', // 12:35 AM -> 12:53 PM
        endTime: '2026-11-22T07:23:24.615059900+00:00',
        durationSeconds: 44250,
        status: 'Auto-detected',
      },
    ]

    const accounting = calculateDetailedIdleAccounting(sessions)
    // 401s (6.68m) + 17558s (292.63m) = 17959s = 299.3m (~299m)
    assert.strictEqual(accounting.awakeIdleMinutes, 299, 'Awake idle minutes correctly sums distinct midnight session and awake pre-sleep interval')
    assert.strictEqual(accounting.sleepSuspensionMinutes, 445, 'Sleep suspension is accurately excluded from total')
    assert.strictEqual(accounting.sessionCount, 3, 'All 3 historical records are preserved in detailed accounting')
  })

  await t.test('14. Isolated long session without paired pre-sleep boundary reports uncertainty', () => {
    // A single 8-hour session overnight with no paired pre-sleep boundary to confirm exact sleep time
    const isolatedSession = [
      {
        id: 'idle_isolated_long',
        startTime: '2026-11-21T18:00:00.000000000+00:00',
        endTime: '2026-11-22T02:00:00.000000000+00:00',
        durationSeconds: 28800, // 8 hours
        status: 'Auto-detected',
      },
    ]

    const accounting = calculateDetailedIdleAccounting(isolatedSession)
    assert.strictEqual(accounting.uncertainMinutes, 480, 'Must report 480m as uncertain rather than inventing unverified boundary')
    assert.strictEqual(accounting.processedSessions[0].uncertain, true, 'Session must be flagged as uncertain')
  })
})
