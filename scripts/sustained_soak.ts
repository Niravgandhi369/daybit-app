import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { studyService } from '../src/core/services/mock/mockStudyService'
import { classificationService } from '../src/core/services/mock/mockClassificationService'
import { dataModeService } from '../src/core/services/dataModeService'
import { storageAdapter } from '../src/core/services/storage/storageRegistry'
import { calculateAuthoritativeStudyMetrics } from '../src/core/utils/authoritativeStudyCalculation'

async function main() {
  localStorage.clear()
  dataModeService.setMode('real')
  await storageAdapter.initialize()

  const t0 = performance.now()
  const heapStartMB = Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2))
  const origNow = Date.now
  let fakeNow = Date.parse('2026-11-28T06:00:00.000Z')
  Date.now = () => fakeNow

  try {
    // 1. 150 consecutive Timed Focus lifecycles (start -> pause -> resume -> deadline freeze -> idempotent double-complete -> end)
    for (let i = 0; i < 150; i++) {
      studyService.startTimer(`Soak Focus ${i}`, { targetDurationSeconds: 600, alarmEnabled: true, alarmSound: 'chime' })
      fakeNow += 300_000
      studyService.pauseTimer()
      fakeNow += 60_000
      studyService.resumeTimer()
      fakeNow += 400_000
      const c1 = await studyService.completeTimedSession()
      const c2 = await studyService.completeTimedSession()
      assert.ok(c1 && c1.isFirstCompletion)
      assert.ok(c2 && !c2.isFirstCompletion)
      assert.equal(c1.session.durationSeconds, 600)
      await studyService.endTimer()
      fakeNow += 60_000
    }

    // 2. 150 consecutive classification mutations (alternating Study/Productive + delete)
    for (let i = 0; i < 150; i++) {
      const dom = `soak-${i % 10}.example`
      classificationService.updateCategory(dom, i % 2 === 0 ? 'Study' : 'Productive')
    }
    await classificationService.flushPersistence()

    // 3. Verify pending sessions are NOT credited in Study Metrics
    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: [],
      idleSessions: [],
      studySessions: studyService.getSessions(),
      studyResources: studyService.getResources(),
      selectedDate: new Date('2026-11-28T12:00:00.000Z'),
      period: 'Daily',
      cycleConfig: { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' },
    })

    const sessions = studyService.getSessions()
    assert.equal(sessions.length, 150, 'Exactly 150 sessions (zero duplicates)')
    assert.equal(metrics.reviewedManualStudySeconds, 0, 'Pending-review sessions must never be credited')
    assert.equal(metrics.totalStudySeconds, 0, 'Total study must remain 0')

    const heapEndMB = Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2))
    const elapsedMs = Number((performance.now() - t0).toFixed(2))
    console.log(JSON.stringify({ cycles: 150, classificationOps: 150, sessions: sessions.length, heapStartMB, heapEndMB, elapsedMs }))
  } finally {
    Date.now = origNow
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
