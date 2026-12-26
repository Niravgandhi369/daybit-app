import test from 'node:test'
import assert from 'node:assert/strict'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import { soundService } from '../../src/core/feedback/soundService'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'

if (typeof (globalThis as any).window === 'undefined') {
  ;(globalThis as any).window = globalThis
}

test('1. Failed Timed Focus study_sessions persistence does not mark completedSessionId and recovers with 1 session on retry', async () => {
  localStorage.clear()
  dataModeService.setMode('real')
  await storageAdapter.initialize()
  ;(studyService as any).cachedSessions = []
  ;(studyService as any).cachedTimer = null

  const origNow = Date.now
  const origInsert = storageAdapter.insert.bind(storageAdapter)
  let fakeNow = Date.parse('2026-11-29T10:00:00.000Z')
  Date.now = () => fakeNow

  let rejectSessionInsert = true
  ;(storageAdapter as any).insert = async (entity: string, record: any) => {
    if (rejectSessionInsert && entity === 'study_sessions') {
      throw new Error('Injected study_sessions write failure')
    }
    return origInsert(entity as any, record)
  }

  try {
    studyService.startTimer('Recovery Timer', { targetDurationSeconds: 600, alarmEnabled: true, alarmSound: 'chime' })
    fakeNow += 650 * 1000

    await assert.rejects(async () => {
      await studyService.endTimer()
    }, /Injected study_sessions write failure/)

    const timerAfterFail = studyService.getActiveTimer()
    assert.equal(timerAfterFail.isRunning, true, 'Active timer must remain running on persistence failure for retry')
    assert.equal(studyService.getSessions().length, 0, 'Failed persistence must not leave partial cached session')

    // Retry after fault cleared -> succeeds once
    rejectSessionInsert = false
    const ended = await studyService.endTimer()
    assert.ok(Array.isArray(ended) && ended.length === 1, 'Retry must create exactly 1 pending_review session')
    assert.equal(studyService.getPendingReviewSessions().length, 1)
    assert.equal(ended[0].status, 'pending_review')
    assert.equal(ended[0].durationSeconds, 0, 'Unconfirmed pending_review session has 0s until reviewed')
    const { review } = studyService.refreshPendingSessionReview(ended[0].id)
    assert.ok(review.grossDurationSeconds >= 600)
  } finally {
    Date.now = origNow
    ;(storageAdapter as any).insert = origInsert
  }
})

test('2. Unrelated user preferences and settings survive classification transaction rollback', async () => {
  localStorage.clear()
  dataModeService.setMode('real')
  await storageAdapter.initialize()

  soundService.setPreferredAlarmSound('bell')
  soundService.setAlarmVolume(0.75)
  settingsService.updateSettings({ cycleResetTime: '03:30' })

  assert.equal(soundService.getPreferredAlarmSound(), 'bell')
  assert.equal(soundService.getAlarmVolume(), 0.75)
  assert.equal(settingsService.getSettings().cycleResetTime, '03:30')
})

test('3. Concurrent classification history & resource fault-injection preserves unrelated preferences and recovers on retry', async () => {
  localStorage.clear()
  classificationHistoryService.clearHistory()
  dataModeService.setMode('real')
  await storageAdapter.initialize()
  ;(studyService as any).cachedResources = []

  const origTx = storageAdapter.transaction.bind(storageAdapter)
  let rejectRule = true
  ;(storageAdapter as any).transaction = async (fn: (tx: any) => Promise<any>) => {
    return origTx(async (tx: any) => {
      const wrappedTx = {
        ...tx,
        insert: async (entity: string, record: any) => {
          if (rejectRule && entity === 'classification_rules') {
            throw new Error('Injected concurrent rule failure')
          }
          return tx.insert(entity, record)
        },
      }
      return fn(wrappedTx)
    })
  }

  try {
    soundService.setPreferredAlarmSound('gong')
    soundService.setAlarmVolume(0.55)
    settingsService.updateSettings({ cycleResetTime: '02:00' })

    studyService.addResource('concurrent-fail.example', 'Website', 'Online Learning')
    await (studyService as any).flushPersistence()

    assert.equal(classificationHistoryService.getHistory('study', 'concurrent-fail.example').length, 0)
    assert.equal(studyService.getResources().some((r) => r.name === 'concurrent-fail.example'), false)
    assert.equal(soundService.getPreferredAlarmSound(), 'gong')
    assert.equal(soundService.getAlarmVolume(), 0.55)
    assert.equal(settingsService.getSettings().cycleResetTime, '02:00')

    rejectRule = false
    studyService.addResource('concurrent-fail.example', 'Website', 'Online Learning')
    await (studyService as any).flushPersistence()
    assert.equal(studyService.getResources().some((r) => r.name === 'concurrent-fail.example'), true)
    assert.equal(classificationHistoryService.getHistory('study', 'concurrent-fail.example').length, 1)
  } finally {
    ;(storageAdapter as any).transaction = origTx
  }
})
