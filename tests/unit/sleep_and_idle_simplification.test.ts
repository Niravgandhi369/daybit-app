import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateDetailedIdleAccounting,
  calculateNonOverlappingIdleMinutes,
  calculateSleepAndLockedMinutes,
  subtractIntervals,
  calculateIntervalUnionSeconds,
  clipSessionToPeriod,
  getCycleBounds,
  type CycleConfig,
} from '../../src/core/utils/cycle'

test('DAYBIT — Sleep and Idle Time Classification Suite', async (t) => {
  await t.test('1. Windows locked (Win + L) classified as Sleep Time, excluded from awake idle', () => {
    // User locks workstation (Win + L) for 45 minutes: 2:00 PM to 2:45 PM
    const sessions = [
      {
        id: 'lock_session_1',
        startTime: '2026-11-22T08:30:00.000Z', // 2:00 PM IST
        endTime: '2026-11-22T09:15:00.000Z',   // 2:45 PM IST
        durationSeconds: 2700,                 // 45 minutes
        context: 'Windows Lock',
        status: 'Auto-detected',
      },
    ]

    const accounting = calculateDetailedIdleAccounting(sessions)
    assert.strictEqual(accounting.awakeIdleMinutes, 0, 'Windows locked workstation must have 0 awake idle minutes')
    assert.strictEqual(accounting.sleepLockedMinutes, 45, 'Windows locked workstation must be classified as Sleep Time (45m)')
    assert.strictEqual(accounting.lockWorkstationMinutes, 45, 'Preserves distinct lock workstation minutes internally (45m)')
    assert.strictEqual(accounting.sleepSuspensionMinutes, 0, 'No machine suspension gap in this session')
    assert.strictEqual(accounting.hasSleepOrLock, true)

    assert.strictEqual(calculateNonOverlappingIdleMinutes(sessions), 0)
    assert.strictEqual(calculateSleepAndLockedMinutes(sessions), 45)
  })

  await t.test('2. Actual Windows sleep/suspension classified as Sleep Time', () => {
    // Machine slept for 3 hours (paired session with pre-sleep finalization)
    const sessions = [
      {
        id: 'presleep_final',
        startTime: '2026-11-22T01:00:00.000Z',
        endTime: '2026-11-22T01:05:00.000Z',
        durationSeconds: 300,
        context: 'Away from desk',
        status: 'Auto-detected',
      },
      {
        id: 'postwake_extended',
        startTime: '2026-11-22T01:00:00.000Z',
        endTime: '2026-11-22T04:05:00.000Z', // 3 hours later
        durationSeconds: 11100,
        context: 'Away from desk',
        status: 'Auto-detected',
      },
    ]

    const accounting = calculateDetailedIdleAccounting(sessions)
    assert.strictEqual(accounting.awakeIdleMinutes, 5, 'Awake idle is strictly the pre-sleep 5m away interval')
    assert.strictEqual(accounting.sleepSuspensionMinutes, 180, 'Machine sleep suspension is 180m (3h)')
    assert.strictEqual(accounting.sleepLockedMinutes, 180, 'Displayed Sleep Time total combines suspension')
    assert.strictEqual(accounting.lockWorkstationMinutes, 0, 'Lock workstation is 0 for suspension gap')
  })

  await t.test('3. Awake, unlocked and inactive beyond threshold classified as Idle Time', () => {
    // User steps away from desk for 20 minutes (unlocked)
    const sessions = [
      {
        id: 'awake_idle_1',
        startTime: '2026-11-22T05:00:00.000Z',
        endTime: '2026-11-22T05:20:00.000Z',
        durationSeconds: 1200,
        context: 'Away from desk',
        status: 'Auto-detected',
      },
    ]

    const accounting = calculateDetailedIdleAccounting(sessions)
    assert.strictEqual(accounting.awakeIdleMinutes, 20, 'Awake unlocked inactivity is counted as Idle Time')
    assert.strictEqual(accounting.sleepLockedMinutes, 0, 'Awake inactivity has 0 sleep time')
    assert.strictEqual(accounting.lockWorkstationMinutes, 0)
    assert.strictEqual(accounting.sleepSuspensionMinutes, 0)
  })

  await t.test('4. If Windows sleeps while locked: counts the combined elapsed interval once (NO double-counting)', () => {
    // User locks Windows at 12:35 AM (Win + L).
    // Machine suspends at 12:45 AM (10 min after lock).
    // Machine resumes at 8:00 AM (still locked).
    // User unlocks at 8:05 AM (5 min after resume).
    // Total elapsed wall interval from lock to unlock: 12:35 AM -> 8:05 AM = 7h 30m = 450 minutes.
    const lockPreSleep = {
      id: 'lock_presleep',
      startTime: '2026-11-21T19:05:00.000Z', // 12:35 AM IST
      endTime: '2026-11-21T19:15:00.000Z',   // 12:45 AM IST (10 min)
      durationSeconds: 600,
      context: 'Windows Lock',
      status: 'Auto-detected',
    }
    // Erroneous extended session capturing through post-wake unlock, paired with pre-sleep finalization
    const lockPostWake = {
      id: 'lock_postwake',
      startTime: '2026-11-21T19:05:00.000Z', // 12:35 AM IST
      endTime: '2026-11-22T02:35:00.000Z',   // 08:05 AM IST (7h 30m total)
      durationSeconds: 27000,
      context: 'Windows Lock',
      status: 'Auto-detected',
    }

    const accounting = calculateDetailedIdleAccounting([lockPreSleep, lockPostWake])

    // Elapsed span is 450 minutes (7h 30m)
    assert.strictEqual(accounting.sleepLockedMinutes, 450, 'Combined elapsed interval counted once under Sleep Time')
    assert.strictEqual(accounting.awakeIdleMinutes, 0, 'Awake idle time is 0 while locked and asleep')
    // Distinct internal preservation:
    assert.ok(accounting.sleepSuspensionMinutes > 0, 'Suspension gap detected')
    assert.ok(accounting.lockWorkstationMinutes > 0, 'Lock workstation detected')
    // Never double-counted: combined total does NOT exceed actual elapsed time (450m)
    assert.ok(accounting.sleepLockedMinutes <= 450, 'Never counts overlapping locked and sleep intervals twice')
  })

  await t.test('5. Multi-session day: awake idle, lock workstation, and machine sleep are all correctly separated', () => {
    const sessions = [
      // 1. Awake idle: lunch break 12:00 PM - 12:30 PM (30m)
      {
        id: 'lunch_idle',
        startTime: '2026-11-22T06:30:00.000Z',
        endTime: '2026-11-22T07:00:00.000Z',
        durationSeconds: 1800,
        context: 'Lunch break',
        status: 'Confirmed',
      },
      // 2. Windows lock: coffee break 3:00 PM - 3:15 PM (15m locked)
      {
        id: 'coffee_lock',
        startTime: '2026-11-22T09:30:00.000Z',
        endTime: '2026-11-22T09:45:00.000Z',
        durationSeconds: 900,
        context: 'Windows Lock',
        status: 'Auto-detected',
      },
      // 3. Machine sleep pair: 11:00 PM - 6:00 AM (7h sleep)
      {
        id: 'night_presleep',
        startTime: '2026-11-22T17:30:00.000Z',
        endTime: '2026-11-22T17:35:00.000Z', // 5m pre-sleep awake idle
        durationSeconds: 300,
        context: 'Away from desk',
        status: 'Auto-detected',
      },
      {
        id: 'night_postwake',
        startTime: '2026-11-22T17:30:00.000Z',
        endTime: '2026-11-23T00:35:00.000Z', // 7h later
        durationSeconds: 25500,
        context: 'Away from desk',
        status: 'Auto-detected',
      },
    ]

    const accounting = calculateDetailedIdleAccounting(sessions)

    // Awake idle = 30m (lunch) + 5m (pre-sleep) = 35m
    assert.strictEqual(accounting.awakeIdleMinutes, 35, 'Awake idle strictly equals 35m')
    // Lock workstation = 15m
    assert.strictEqual(accounting.lockWorkstationMinutes, 15, 'Lock workstation equals 15m')
    // Sleep suspension = 7h = 420m
    assert.strictEqual(accounting.sleepSuspensionMinutes, 420, 'Sleep suspension equals 420m (7h)')
    // Combined displayed Sleep Time = 15m lock + 420m sleep = 435m
    assert.strictEqual(accounting.sleepLockedMinutes, 435, 'Combined Sleep Time equals 435m (15m lock + 420m sleep)')
    assert.strictEqual(accounting.totalSleepMinutes, 435)
  })

  await t.test('6. subtractIntervals cleanly removes sleep blocks from awake sessions', () => {
    // Awake session: 100 to 200
    const target = { start: 100, end: 200 }
    // Blocker in the middle: 130 to 170
    const blockers = [{ start: 130, end: 170 }]
    const remaining = subtractIntervals(target, blockers)
    assert.deepStrictEqual(remaining, [
      { start: 100, end: 130 },
      { start: 170, end: 200 },
    ])

    // Blocker completely covering target
    const covered = subtractIntervals(target, [{ start: 50, end: 250 }])
    assert.deepStrictEqual(covered, [])

    // Blocker outside target
    const outside = subtractIntervals(target, [{ start: 250, end: 300 }])
    assert.deepStrictEqual(outside, [target])
  })

  await t.test('7. Cycle boundary clipping preserves sleep & idle attribution across midnight & custom cycles', () => {
    const config: CycleConfig = {
      resetTime: '04:00',
      timezone: 'UTC',
    }
    const bounds = getCycleBounds('2026-11-22', config)

    // A lock session that spans across the 04:00 AM cycle reset: 03:00 to 05:00
    const session = {
      id: 'lock_cycle_span',
      startTime: '2026-11-22T03:00:00.000Z',
      endTime: '2026-11-22T05:00:00.000Z',
      durationSeconds: 7200,
      context: 'Windows Lock',
      status: 'Auto-detected',
    }

    const clipped = clipSessionToPeriod(session as any, bounds)
    assert.ok(clipped)
    // Clipped to cycle start (04:00) -> 04:00 to 05:00 = 3600 seconds
    assert.strictEqual(clipped?.startTime, '2026-11-22T04:00:00.000Z')
    assert.strictEqual(clipped?.endTime, '2026-11-22T05:00:00.000Z')
    assert.strictEqual(clipped?.durationSeconds, 3600, 'Clipped exactly to cycle boundary without duplicating into both cycles')
  })
})
