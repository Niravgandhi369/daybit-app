import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { MockStudyService } from '../../src/core/services/mock/mockStudyService'
import { setStoredItem } from '../../src/core/utils/storage'
import { dataModeService } from '../../src/core/services/dataModeService'

describe('Study Session Validation & Calculation Bug Verification Suite', () => {
  it('1. Valid 45-minute manual session is accepted and updates daily totals', async () => {
    const service = new MockStudyService()
    const now = new Date()
    const startTime = new Date(now.getTime() - 45 * 60000).toISOString()
    const endTime = now.toISOString()

    const session = await service.addManualSession({
      title: 'Distributed Systems Revision',
      startTime,
      endTime,
      durationMinutes: 45,
    })

    assert.ok(session.id.startsWith('stud-'))
    assert.equal(session.durationSeconds, 45 * 60)
    assert.equal(session.source, 'manual')

    const summary = service.getSummary(now)
    assert.ok(summary.totalTodaySeconds > 0, '45 min session must contribute to totalTodaySeconds')
    assert.ok(summary.dailyGoalProgressPercent > 0, 'Daily goal progress must be greater than 0%')
    assert.ok(summary.weeklyDurationSeconds >= 45 * 60, 'Weekly duration must include the 45m session')
  })

  it('2. Zero-duration and negative-duration manual sessions are strictly rejected', async () => {
    const service = new MockStudyService()
    const now = new Date()

    await assert.rejects(
      async () => {
        await service.addManualSession({
          title: 'Zero session',
          startTime: now.toISOString(),
          endTime: now.toISOString(),
          durationSeconds: 0,
        })
      },
      /must be greater than zero/,
      'Zero duration must be rejected'
    )

    await assert.rejects(
      async () => {
        await service.addManualSession({
          title: 'Negative session',
          startTime: now.toISOString(),
          endTime: new Date(now.getTime() - 60000).toISOString(),
          durationSeconds: -60,
        })
      },
      /must be greater than zero/,
      'Negative duration must be rejected'
    )
  })

  it('3. Future-dated sessions are rejected with clear validation error', async () => {
    const service = new MockStudyService()
    const futureStart = new Date(Date.now() + 3600000).toISOString()
    const futureEnd = new Date(Date.now() + 7200000).toISOString()

    await assert.rejects(
      async () => {
        await service.addManualSession({
          title: 'Future Session',
          startTime: futureStart,
          endTime: futureEnd,
          durationMinutes: 60,
        })
      },
      /future/,
      'Future sessions must be rejected'
    )
  })

  it('4. Sessions with start time >= end time are rejected', async () => {
    const service = new MockStudyService()
    const t1 = new Date(Date.now() - 3600000).toISOString()
    const t2 = new Date(Date.now() - 7200000).toISOString()

    await assert.rejects(
      async () => {
        await service.addManualSession({
          title: 'Backwards Session',
          startTime: t1,
          endTime: t2,
          durationMinutes: 60,
        })
      },
      /start time must be before end time/,
      'Backwards session must be rejected'
    )
  })

  it('5. Stopwatch endTimer() discards zero/negative elapsed durations and sends any positive duration (including < 5s) to pending_review', async () => {
    dataModeService.setMode('real')
    setStoredItem('study-sessions', [])
    if (typeof localStorage !== 'undefined') localStorage.removeItem('study-active-timer')
    const service = new MockStudyService()
    ;(service as any).cachedSessions = []
    ;(service as any).cachedTimer = null

    const origNow = Date.now
    let fakeNow = Date.parse('2026-12-26T10:00:00.000Z')
    Date.now = () => fakeNow

    try {
      // 5a. Zero elapsed duration (0 ms) -> auto-discarded
      service.startTimer('Zero Elapsed Test')
      assert.equal(service.getActiveTimer().isRunning, true)
      const zeroRes = await service.endTimer()
      assert.equal(zeroRes, null, 'Zero elapsed duration must be discarded (return null)')
      assert.equal(service.getActiveTimer().isRunning, false)
      assert.equal(service.getSessions().length, 0)

      // 5b. Negative elapsed duration (-5000 ms clock skew) -> auto-discarded
      service.startTimer('Negative Elapsed Test')
      fakeNow -= 5000
      const negRes = await service.endTimer()
      assert.equal(negRes, null, 'Negative elapsed duration must be discarded (return null)')
      assert.equal(service.getActiveTimer().isRunning, false)
      assert.equal(service.getSessions().length, 0)
      fakeNow += 10000

      // 5c. Minimally positive (1 ms), under-5s (3000 ms), exact 5s (5000 ms), and longer (30000 ms) -> all enter pending_review
      const positiveCases = [
        { label: 'Minimal 1ms', deltaMs: 1, action: 'discard' as const, confirmSec: 0 },
        { label: 'Under 5s (3000ms)', deltaMs: 3000, action: 'confirm' as const, confirmSec: 3 },
        { label: 'Exact 5s (5000ms)', deltaMs: 5000, action: 'confirm' as const, confirmSec: 5 },
        { label: 'Longer (30000ms)', deltaMs: 30000, action: 'confirm' as const, confirmSec: 30 },
      ]

      for (const tc of positiveCases) {
        const beforeCount = service.getSessions().length
        service.startTimer(tc.label)
        fakeNow += tc.deltaMs
        const res = await service.endTimer()
        assert.ok(Array.isArray(res) && res.length === 1, `${tc.label}: must enter pending_review, not be auto-discarded`)
        assert.equal(res[0].status, 'pending_review', `${tc.label}: status must be pending_review`)
        assert.equal(res[0].durationSeconds, 0, `${tc.label}: unconfirmed pending_review contributes 0s until reviewed`)
        assert.equal(service.getActiveTimer().isRunning, false)
        assert.equal(service.getSessions().length, beforeCount + 1)

        // User explicitly discards or confirms before next timer session
        if (tc.action === 'discard') {
          await service.discardSessionReview(res[0].id)
          assert.equal(service.getPendingReviewSessions().length, 0, `${tc.label}: discarded pending_review session is removed`)
        } else {
          const { review } = service.refreshPendingSessionReview(res[0].id)
          const confirmed = await service.confirmSessionReview(res[0].id, {
            ...review,
            netContributionSeconds: tc.confirmSec,
            totalStudyIncrementSeconds: tc.confirmSec,
            confirmed: true,
          })
          assert.equal(confirmed.status, 'confirmed')
          assert.equal(confirmed.durationSeconds, tc.confirmSec)
        }
        fakeNow += 1000
      }
    } finally {
      Date.now = origNow
    }
  })

  it('6. Duplicate sessions with identical timestamps and title are prevented', async () => {
    const service = new MockStudyService()
    const now = new Date()
    const startTime = new Date(now.getTime() - 30 * 60000).toISOString()
    const endTime = now.toISOString()

    const first = await service.addManualSession({
      title: 'Operating Systems Chapter 4',
      startTime,
      endTime,
      durationMinutes: 30,
    })

    const duplicate = await service.addManualSession({
      title: 'Operating Systems Chapter 4',
      startTime,
      endTime,
      durationMinutes: 30,
    })

    assert.equal(first.id, duplicate.id, 'Duplicate payload should resolve to the existing session')
  })

  it('7. Overlapping sessions do not double-count duration in interval union math', async () => {
    dataModeService.setMode('real')
    setStoredItem('study-sessions', [])
    setStoredItem('study-resources', [])
    const service = new MockStudyService()
    ;(service as any).cachedSessions = []
    ;(service as any).cachedResources = []
    // Anchor to yesterday at midday local time (within correction window, isolated from today)
    const testDate = new Date()
    testDate.setDate(testDate.getDate() - 1)
    testDate.setHours(12, 0, 0, 0)
    const baseEpoch = testDate.getTime()

    // Session 1: T0 to T0 + 60 min
    await service.addManualSession({
      title: 'Session A',
      startTime: new Date(baseEpoch).toISOString(),
      endTime: new Date(baseEpoch + 3600000).toISOString(),
      durationSeconds: 3600,
    })

    // Session 2: T0 + 30m to T0 + 90m (overlaps by 30 min, total span = 90 min)
    await service.addManualSession({
      title: 'Session B',
      startTime: new Date(baseEpoch + 1800000).toISOString(),
      endTime: new Date(baseEpoch + 5400000).toISOString(),
      durationSeconds: 3600,
    })

    const summary = service.getSummary(new Date(baseEpoch))
    // Total span: 90 min = 5400s
    assert.equal(summary.totalTodaySeconds, 5400, 'Non-overlapping union calculation must equal exactly 90 minutes without double counting')
  })
})
