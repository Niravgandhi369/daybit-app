import test from 'node:test'
import assert from 'node:assert/strict'

const memoryStore: Record<string, string> = {}
;(globalThis as any).localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => { memoryStore[k] = v },
  removeItem: (k: string) => { delete memoryStore[k] },
  clear: () => { Object.keys(memoryStore).forEach((k) => delete memoryStore[k]) },
  length: 0,
  key: () => null,
}
;(globalThis as any).window = globalThis

import { dataModeService } from '../../src/core/services/dataModeService'
import { calculateAuthoritativeStudyMetrics } from '../../src/core/utils/authoritativeStudyCalculation'
import { generateEffectiveClassificationTimeline } from '../../src/core/utils/effectiveClassificationTimeline'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { classificationService } from '../../src/core/services/mock/mockClassificationService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { cycleService } from '../../src/core/services/cycle/CycleService'
import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import { soundService } from '../../src/core/feedback/soundService'

test('1. Cross-cycle Study allocates 60/90 with asymmetric Unproductive exclusions & preserves explicit zero', () => {
  localStorage.clear()
  classificationHistoryService.clearHistory()
  dataModeService.setMode('real')

  const cycleConfig = { resetTime: '00:30', timezone: 'UTC', weekStartDay: 'monday' as const }
  // 22:30..02:30 UTC crossing 00:30 reset:
  // Before 00:30 (120m): 15m sleep (23:00..23:15) + 45m Unproductive (23:15..00:00) => 60m Study
  // After 00:30 (120m): 15m sleep (01:00..01:15) + 15m Unproductive (01:15..01:30) => 90m Study
  const studySessions = [
    {
      id: 'ss_60_90',
      userId: 'usr_local_default',
      title: 'Overnight Mixed Study',
      category: 'Study',
      startTime: '2026-11-27T22:30:00.000Z',
      endTime: '2026-11-28T02:30:00.000Z',
      durationSeconds: 9000, // 150m confirmed net
      status: 'Confirmed' as const,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: '2026-11-27T22:30:00.000Z',
      updatedAt: '2026-11-28T02:30:00.000Z',
      deletedAt: null,
    },
    {
      id: 'ss_explicit_zero',
      userId: 'usr_local_default',
      title: 'Zero Net Study',
      category: 'Study',
      startTime: '2026-11-28T11:00:00.000Z',
      endTime: '2026-11-28T11:30:00.000Z',
      durationSeconds: 0, // explicit zero must stay zero!
      status: 'Confirmed' as const,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: '2026-11-28T11:00:00.000Z',
      updatedAt: '2026-11-28T11:30:00.000Z',
      deletedAt: null,
    },
  ]
  const idleSessions = [
    {
      id: 'slp_1',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      startTime: '2026-11-27T23:00:00.000Z',
      endTime: '2026-11-27T23:15:00.000Z',
      durationSeconds: 900,
      status: 'Confirmed' as const,
      isSleep: true,
      context: 'Windows Lock Screen',
      createdAt: '2026-11-27T23:15:00.000Z',
      updatedAt: '2026-11-27T23:15:00.000Z',
      deletedAt: null,
    },
    {
      id: 'slp_2',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      startTime: '2026-11-28T01:00:00.000Z',
      endTime: '2026-11-28T01:15:00.000Z',
      durationSeconds: 900,
      status: 'Confirmed' as const,
      isSleep: true,
      context: 'Windows Lock Screen',
      createdAt: '2026-11-28T01:15:00.000Z',
      updatedAt: '2026-11-28T01:15:00.000Z',
      deletedAt: null,
    },
  ]
  const trackingSessions = [
    {
      id: 'unp_1',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      source: 'desktop_agent' as const,
      sourceType: 'app' as const,
      appName: 'GameLauncher',
      startTime: '2026-11-27T23:15:00.000Z',
      endTime: '2026-11-28T00:00:00.000Z',
      durationSeconds: 2700,
      detailLevel: 'detailed' as const,
      classification: 'Unproductive' as const,
      category: 'Entertainment' as const,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: '2026-11-27T23:15:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
      deletedAt: null,
    },
    {
      id: 'unp_2',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      source: 'desktop_agent' as const,
      sourceType: 'app' as const,
      appName: 'GameLauncher',
      startTime: '2026-11-28T01:15:00.000Z',
      endTime: '2026-11-28T01:30:00.000Z',
      durationSeconds: 900,
      detailLevel: 'detailed' as const,
      classification: 'Unproductive' as const,
      category: 'Entertainment' as const,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: '2026-11-28T01:15:00.000Z',
      updatedAt: '2026-11-28T01:30:00.000Z',
      deletedAt: null,
    },
  ]

  const day1 = calculateAuthoritativeStudyMetrics({
    trackingSessions,
    studySessions,
    studyResources: [],
    idleSessions,
    cycleConfig,
    selectedDate: new Date('2026-11-27T12:00:00.000Z'),
    period: 'Daily',
  })
  const day2 = calculateAuthoritativeStudyMetrics({
    trackingSessions,
    studySessions,
    studyResources: [],
    idleSessions,
    cycleConfig,
    selectedDate: new Date('2026-11-28T12:00:00.000Z'),
    period: 'Daily',
  })

  assert.equal(day1.totalStudyMinutes, 60)
  assert.equal(day2.totalStudyMinutes, 90)
})

test('2. CycleService applyCycleShiftImmediate rolls back all durable stores when post-config revocation fails', async () => {
  localStorage.clear()
  dataModeService.setMode('real')
  settingsService.updateSettings({
    cycleResetTime: '00:00',
    cycleTimezone: 'UTC',
    weekStartDay: 'monday',
    cycleConfigurationVersion: 1,
  })
  const todayStr = new Date().toISOString().slice(0, 10)
  ;(studyService as any).cachedGoals = {
    ...(studyService as any).cachedGoals,
    dailyGoalSeconds: 3600,
    weeklyGoalSeconds: 36000,
  }
  ;(studyService as any).cachedSessions = [
    {
      id: 'ss_atomic_1',
      userId: 'usr_local_default',
      title: 'Atomic Study',
      category: 'Study',
      startTime: `${todayStr}T01:00:00.000Z`,
      endTime: `${todayStr}T02:15:00.000Z`,
      durationSeconds: 4500,
      status: 'Confirmed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: `${todayStr}T01:00:00.000Z`,
      updatedAt: `${todayStr}T02:15:00.000Z`,
      deletedAt: null,
    },
  ]
  ;(trackingService as any).cachedSessions = []
  ;(trackingService as any).cachedIdleSessions = []

  const configsBefore = (await storageAdapter.query('cycle_configurations')).length
  const origTx = storageAdapter.transaction.bind(storageAdapter)
  ;(storageAdapter as any).transaction = async (work: any) => {
    return origTx(async (tx: any) => {
      const wrappedTx = {
        ...tx,
        insert: async (entity: any, rec: any) => {
          if (entity === 'goal_achievement_events') {
            throw new Error('Injected post-config goal revocation failure')
          }
          return tx.insert(entity, rec)
        },
        update: async (entity: any, id: string, patch: any) => {
          if (entity === 'goal_achievement_events') {
            throw new Error('Injected post-config goal revocation update failure')
          }
          return tx.update(entity, id, patch)
        },
      }
      return work(wrappedTx)
    })
  }

  try {
    // Shifting reset to 03:00 moves 01:00..02:15 into previous cycle, triggering daily revocation inside tx
    const res = await cycleService.applyCycleShiftImmediate('03:00', 'UTC', 'sunday')
    assert.equal(res.success, false)
    const configsAfter = await storageAdapter.query('cycle_configurations')
    assert.equal(configsAfter.length, configsBefore, 'Durable cycle_configurations must roll back on revocation failure')
    assert.equal(settingsService.getSettings().cycleResetTime, '00:00')
    assert.equal(settingsService.getSettings().weekStartDay, 'monday')
  } finally {
    ;(storageAdapter as any).transaction = origTx
  }
})

test('3. Classification collision-safe IDs, disabled-resource restore, and newest explicit intent precedence', () => {
  localStorage.clear()
  classificationHistoryService.clearHistory()
  dataModeService.setMode('real')

  const idDash = (classificationService as any).makeRuleId('a-b.example')
  const idDot = (classificationService as any).makeRuleId('a.b.example')
  assert.notEqual(idDash, idDot, 'Punctuation-distinct domains must not collide in rule IDs')

  // Disabled resource restore must not manufacture active Study history
  const added = studyService.addResource('disabled-restore.example', 'Website', 'Study')
  studyService.toggleResource(added.id, false)
  studyService.deleteResource(added.id)
  classificationHistoryService.clearHistory()
  studyService.restoreResource(added.id)
  const histAfterDisabledRestore = classificationHistoryService.getHistory('study', 'disabled-restore.example')
  assert.equal(histAfterDisabledRestore.length, 0, 'Restoring disabled resource must not record active Study history')

  // Older Study vs Newer Productive -> Productive wins
  const t1 = Date.parse('2026-11-28T08:00:00.000Z')
  const t2 = Date.parse('2026-11-28T09:00:00.000Z')
  classificationHistoryService.recordRuleChange('study', 'intent-test.example', 'Study', true, t1)
  classificationHistoryService.recordRuleChange('website', 'intent-test.example', 'Productive', false, t2)

  const timeline = generateEffectiveClassificationTimeline({
    sessions: [
      {
        id: 'w_intent',
        userId: 'u1',
        deviceId: 'd1',
        source: 'browser_extension',
        sourceType: 'website',
        appName: 'Chrome',
        domain: 'intent-test.example',
        startTime: '2026-11-28T10:00:00.000Z',
        endTime: '2026-11-28T10:30:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Neutral',
        category: 'Browsing',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-28T10:00:00.000Z',
        updatedAt: '2026-11-28T10:30:00.000Z',
        deletedAt: null,
      },
    ],
  })
  assert.equal(timeline.categorySeconds.productive, 1800)
  assert.equal(timeline.categorySeconds.study, 0)
})

test('4. Timed Focus enforces No-Pause policy and records session via endTimer()', async () => {
  localStorage.clear()
  dataModeService.setMode('real')
  ;(studyService as any).cachedSessions = []
  ;(studyService as any).cachedTimer = null

  const origNow = Date.now
  let fakeNow = Date.parse('2026-11-28T10:00:00.000Z')
  Date.now = () => fakeNow
  try {
    studyService.startTimer('25m Deep Work', { targetDurationSeconds: 1500, alarmEnabled: true, alarmSound: 'chime' })
    assert.throws(() => studyService.pauseTimer(), /not supported/)
    assert.throws(() => studyService.resumeTimer(), /not supported/)
    fakeNow += 1500 * 1000

    const ended = await studyService.endTimer()
    assert.ok(Array.isArray(ended) && ended.length >= 1, 'endTimer() must return recorded pending-review session(s)')
    assert.equal(ended[0].status, 'pending_review')
    assert.equal(ended[0].durationSeconds, 0, 'Unconfirmed pending_review session contributes 0s until reviewed')
    const { review } = studyService.refreshPendingSessionReview(ended[0].id)
    assert.ok(review.grossDurationSeconds >= 1500, 'Reviewed gross duration must reflect 25m session')
  } finally {
    Date.now = origNow
  }
})

test('5. Alarm sound and volume preferences isolate Demo Mode from Real Mode', () => {
  localStorage.clear()
  dataModeService.setMode('real')
  soundService.setPreferredAlarmSound('bell')
  soundService.setAlarmVolume(0.85)

  dataModeService.setMode('demo')
  soundService.setPreferredAlarmSound('gong')
  soundService.setAlarmVolume(0.25)
  assert.equal(soundService.getPreferredAlarmSound(), 'gong')
  assert.equal(soundService.getAlarmVolume(), 0.25)

  dataModeService.setMode('real')
  assert.equal(soundService.getPreferredAlarmSound(), 'bell')
  assert.equal(soundService.getAlarmVolume(), 0.85)
})

test('6. Atomic classification resource/rule/history persistence rolls back on rule write failure & succeeds on retry', async () => {
  localStorage.clear()
  classificationHistoryService.clearHistory()
  dataModeService.setMode('real')
  ;(studyService as any).cachedResources = []

  const beforeRes = await storageAdapter.query('study_resources', { includeDeleted: true })
  const beforeRules = await storageAdapter.query('classification_rules', { includeDeleted: true })
  const origTx = storageAdapter.transaction.bind(storageAdapter)
  let rejectRuleWrite = true

  ;(storageAdapter as any).transaction = async (fn: (tx: any) => Promise<any>) => {
    return origTx(async (tx: any) => {
      const wrappedTx = {
        ...tx,
        insert: async (entity: string, record: any) => {
          if (rejectRuleWrite && entity === 'classification_rules') {
            throw new Error('Injected classification_rules write failure')
          }
          return tx.insert(entity, record)
        },
        update: async (entity: string, id: string, patch: any) => {
          if (rejectRuleWrite && entity === 'classification_rules') {
            throw new Error('Injected classification_rules update failure')
          }
          return tx.update(entity, id, patch)
        },
      }
      return fn(wrappedTx)
    })
  }

  try {
    soundService.setPreferredAlarmSound('gong')
    soundService.setAlarmVolume(0.4)

    // Path A: Study resource editor path
    studyService.addResource('atomic-probe.example', 'Website', 'Online Learning')
    await (studyService as any).flushPersistence()

    const afterResA = await storageAdapter.query('study_resources', { includeDeleted: true })
    const afterRulesA = await storageAdapter.query('classification_rules', { includeDeleted: true })
    assert.equal(afterResA.length, beforeRes.length, 'study_resources must roll back when rule write fails')
    assert.equal(afterRulesA.length, beforeRules.length, 'classification_rules must remain unchanged on failure')
    assert.equal(studyService.getResources().some((r) => r.name === 'atomic-probe.example'), false, 'StudyResource cache must roll back')
    assert.equal(classificationHistoryService.getHistory('study', 'atomic-probe.example').length, 0, 'Classification history cache must roll back')
    assert.equal(soundService.getPreferredAlarmSound(), 'gong', 'Rollback must not overwrite unrelated preferences')
    assert.equal(soundService.getAlarmVolume(), 0.4, 'Rollback must not overwrite unrelated alarm volume')

    // Path B: Classification editor path
    classificationService.updateCategory('atomic-class.example', 'Study')
    await classificationService.flushPersistence()

    const afterResB = await storageAdapter.query('study_resources', { includeDeleted: true })
    const afterRulesB = await storageAdapter.query('classification_rules', { includeDeleted: true })
    assert.equal(afterResB.length, beforeRes.length, 'Classification updateCategory must not leave orphaned study_resources row')
    assert.equal(afterRulesB.length, beforeRules.length, 'Classification updateCategory must not leave orphaned rule row')

    // Retry after fault cleared -> both durable rows commit atomically + subsequent legitimate mutation persists
    rejectRuleWrite = false
    studyService.addResource('atomic-probe.example', 'Website', 'Online Learning')
    await (studyService as any).flushPersistence()
    classificationService.updateCategory('legit-after-fail.example', 'Productive')
    await classificationService.flushPersistence()

    const retryRes = await storageAdapter.query('study_resources', { includeDeleted: true })
    const retryRules = await storageAdapter.query('classification_rules', { includeDeleted: true })
    assert.equal(retryRes.filter((r) => r.name === 'atomic-probe.example').length, 1, 'Retry must persist study_resources row')
    assert.equal(retryRules.filter((r) => r.matchPattern === 'atomic-probe.example').length, 1, 'Retry must persist matching classification_rules row')
    assert.equal(retryRules.filter((r) => r.matchPattern === 'legit-after-fail.example' && r.classification === 'Productive').length, 1, 'Subsequent legitimate mutation must persist')
  } finally {
    ;(storageAdapter as any).transaction = origTx
  }
})
