import { test } from 'node:test'
import assert from 'node:assert/strict'

const mem: Record<string, string> = {}
;(globalThis as any).localStorage = {
  getItem: (k: string) => mem[k] ?? null,
  setItem: (k: string, v: string) => {
    mem[k] = v
  },
  removeItem: (k: string) => {
    delete mem[k]
  },
  clear: () => {
    Object.keys(mem).forEach((k) => delete mem[k])
  },
  length: 0,
  key: () => null,
}
;(globalThis as any).window = globalThis

import { generateEffectiveClassificationTimeline } from '../../src/core/utils/effectiveClassificationTimeline'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { calculateAuthoritativeStudyStreak } from '../../src/core/utils/studyStreak'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'

const UTC_CYCLE = { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' as const }

test('1. Basic Mode 600s synthetic aggregate produces 10 Productive minutes (never 1440)', () => {
  localStorage.clear()
  dataModeService.setMode('real')
  const agg = [
    {
      id: 'agg_synth_1',
      userId: 'usr-local-demo',
      deviceId: 'dev',
      source: 'desktop_agent' as const,
      sourceType: 'app' as const,
      appName: 'Code',
      domain: null,
      startTime: '2026-11-27T00:00:00.000Z',
      endTime: '2026-11-27T23:59:59.000Z',
      durationSeconds: 600,
      detailLevel: 'basic' as const,
      isSynthetic: true,
      aggregateCycleDate: '2026-11-27',
      classification: 'Productive' as const,
      category: 'Development' as const,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: '2026-11-27T10:00:00.000Z',
      updatedAt: '2026-11-27T10:00:00.000Z',
      deletedAt: null,
    },
  ]
  setStoredItem('tracking-sessions', agg)
  setStoredItem('tracking-idle-sessions', [])
  ;(trackingService as any).cachedSessions = agg
  ;(trackingService as any).cachedIdleSessions = []

  const summary = trackingService.getSummary(new Date('2026-11-27T12:00:00.000Z'), 'Daily')
  assert.equal(summary.activeAppMinutes, 10)
  assert.equal(summary.productiveMinutes, 10)
  assert.equal(summary.totalMinutes, 10)
})

test('2. Two overlapping 600s apps produce 10 active minutes and 10 category minutes (never 20)', () => {
  localStorage.clear()
  dataModeService.setMode('real')
  const timeline = generateEffectiveClassificationTimeline({
    sessions: [
      {
        id: 'app-1',
        userId: 'u',
        deviceId: 'd',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Code',
        startTime: '2026-11-27T10:00:00.000Z',
        endTime: '2026-11-27T10:10:00.000Z',
        durationSeconds: 600,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-27T10:10:00.000Z',
        updatedAt: '2026-11-27T10:10:00.000Z',
        deletedAt: null,
      },
      {
        id: 'app-2',
        userId: 'u',
        deviceId: 'd',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Figma',
        startTime: '2026-11-27T10:00:00.000Z',
        endTime: '2026-11-27T10:10:00.000Z',
        durationSeconds: 600,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Design',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-27T10:10:00.000Z',
        updatedAt: '2026-11-27T10:10:00.000Z',
        deletedAt: null,
      },
    ],
    idleSessions: [],
    selectedDate: new Date('2026-11-27T12:00:00.000Z'),
    period: 'Daily',
    cycleConfig: UTC_CYCLE,
  })
  assert.equal(timeline.activeAppSeconds, 600)
  assert.equal(
    timeline.categorySeconds.study +
      timeline.categorySeconds.productive +
      timeline.categorySeconds.unproductive +
      timeline.categorySeconds.other,
    600
  )
})

test('3. Two successive 29s categories (58s total) yield 1 total minute without losing sub-minute precision', () => {
  localStorage.clear()
  dataModeService.setMode('real')
  const sessions = [
    {
      id: 'sub-1',
      userId: 'u',
      deviceId: 'd',
      source: 'desktop_agent' as const,
      sourceType: 'app' as const,
      appName: 'Code',
      startTime: '2026-11-27T10:00:00.000Z',
      endTime: '2026-11-27T10:00:29.000Z',
      durationSeconds: 29,
      detailLevel: 'detailed' as const,
      classification: 'Productive' as const,
      category: 'Development' as const,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: '2026-11-27T10:00:29.000Z',
      updatedAt: '2026-11-27T10:00:29.000Z',
      deletedAt: null,
    },
    {
      id: 'sub-2',
      userId: 'u',
      deviceId: 'd',
      source: 'desktop_agent' as const,
      sourceType: 'app' as const,
      appName: 'Game',
      startTime: '2026-11-27T10:00:29.000Z',
      endTime: '2026-11-27T10:00:58.000Z',
      durationSeconds: 29,
      detailLevel: 'detailed' as const,
      classification: 'Unproductive' as const,
      category: 'Entertainment' as const,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: '2026-11-27T10:00:58.000Z',
      updatedAt: '2026-11-27T10:00:58.000Z',
      deletedAt: null,
    },
  ]
  setStoredItem('tracking-sessions', sessions)
  setStoredItem('tracking-idle-sessions', [])
  ;(trackingService as any).cachedSessions = sessions
  ;(trackingService as any).cachedIdleSessions = []

  const summary = trackingService.getSummary(new Date('2026-11-27T12:00:00.000Z'), 'Daily')
  assert.equal(summary.totalMinutes, 1)
  assert.equal(summary.productiveMinutes + summary.unproductiveMinutes, 1)
})

test('4. Case-distinct YouTube video IDs do not collide and disabling preserves historical attribution', () => {
  localStorage.clear()
  dataModeService.setMode('real')
  youtubeClassificationService.clearAllRules()
  youtubeClassificationService.setConsent('granted')
  classificationHistoryService.clearHistory()

  const tCreate = Date.parse('2026-11-27T08:00:00.000Z')
  const tBeforeDisable = Date.parse('2026-11-27T09:00:00.000Z')
  const tDisable = Date.parse('2026-11-27T10:00:00.000Z')
  const tAfterDisable = Date.parse('2026-11-27T11:00:00.000Z')

  const rUpper = youtubeClassificationService.addRule({
    ruleType: 'video',
    targetId: 'AbCdEfGhIjK',
    classification: 'Unproductive',
    category: 'Entertainment',
    isStudy: false,
    isEnabled: true,
    effectiveFrom: new Date(tCreate).toISOString(),
  })
  youtubeClassificationService.addRule({
    ruleType: 'video',
    targetId: 'abcdefghijk',
    classification: 'Study',
    category: 'Productivity',
    isStudy: true,
    isEnabled: true,
    effectiveFrom: new Date(tCreate).toISOString(),
  })

  assert.equal(youtubeClassificationService.resolveVideoClassification({ videoId: 'AbCdEfGhIjK' }, tBeforeDisable).classification, 'Unproductive')
  assert.equal(youtubeClassificationService.resolveVideoClassification({ videoId: 'abcdefghijk' }, tBeforeDisable).classification, 'Study')

  // Disable AbCdEfGhIjK at 10:00 -> 09:00 stays Unproductive, 11:00 falls back
  youtubeClassificationService.updateRule(rUpper.id, {
    isEnabled: false,
    effectiveFrom: new Date(tDisable).toISOString(),
  })
  assert.equal(youtubeClassificationService.resolveVideoClassification({ videoId: 'AbCdEfGhIjK' }, tBeforeDisable).classification, 'Unproductive')
  assert.notEqual(youtubeClassificationService.resolveVideoClassification({ videoId: 'AbCdEfGhIjK' }, tAfterDisable).matchLevel, 'video')
})

test('5. Unknown historical closed cycles remain invariant under goal changes & >365d streaks are not capped', () => {
  const studyByDate: Record<string, number> = {
    '2026-11-25': 7500,
    '2026-11-26': 5400,
    '2026-11-27': 7200,
  }
  for (const goal of [7200, 3600, 10800]) {
    const res = calculateAuthoritativeStudyStreak({
      referenceCycleDate: '2026-11-27',
      activeCycleDate: '2026-11-27',
      isActiveCycleInProgress: true,
      dailyGoalSeconds: goal,
      getCycleStudySeconds: (d) => studyByDate[d] || 0,
      historicalQualifications: {},
    })
    // Closed cycles without recorded events are unknown (false), never retroactively qualified/revoked
    assert.equal(res.currentStreakDays, goal <= 7200 ? 1 : 0)
  }

  // >365-day uninterrupted streak (400 days)
  const hist400: Record<string, { achieved: boolean; targetSeconds?: number }> = {}
  const base = Date.UTC(2026, 10, 27)
  for (let i = 0; i < 400; i++) {
    const d = new Date(base - i * 86400000).toISOString().slice(0, 10)
    hist400[d] = { achieved: true, targetSeconds: 7200 }
  }
  const streak400 = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-11-27',
    activeCycleDate: '2026-11-27',
    isActiveCycleInProgress: true,
    dailyGoalSeconds: 7200,
    getCycleStudySeconds: () => 7200,
    historicalQualifications: hist400,
  })
  assert.equal(streak400.currentStreakDays, 400)
})

test('6. CycleService previewCycleShift uses authoritative Study union & applyCycleShiftImmediate rolls back on persistence failure', async () => {
  const { cycleService } = await import('../../src/core/services/cycle/CycleService')
  const { studyService } = await import('../../src/core/services/mock/mockStudyService')
  const { settingsService } = await import('../../src/core/services/mock/mockSettingsService')
  const { storageAdapter } = await import('../../src/core/services/storage/storageRegistry')

  localStorage.clear()
  dataModeService.setMode('real')
  settingsService.updateSettings({
    cycleResetTime: '00:00',
    cycleTimezone: 'UTC',
    weekStartDay: 'monday',
    cycleConfigurationVersion: 1,
  })

  const todayStr = new Date().toISOString().slice(0, 10)
  // Seed a Study Resource + tracking session (60m) overlapping a manual study session (60m) -> union is 60m (3600s), not 120m!
  ;(studyService as any).cachedResources = [
    {
      id: 'sr_cs_1',
      userId: 'usr_local_default',
      name: 'Obsidian',
      type: 'Application',
      isStudyEnabled: true,
      category: 'Notes',
      syncStatus: 'local_only',
      version: 1,
      createdAt: `${todayStr}T08:00:00.000Z`,
      updatedAt: `${todayStr}T08:00:00.000Z`,
      deletedAt: null,
    },
  ]
  ;(studyService as any).cachedSessions = [
    {
      id: 'ss_cs_1',
      userId: 'usr_local_default',
      title: 'Manual Notes',
      category: 'Notes',
      startTime: `${todayStr}T09:00:00.000Z`,
      endTime: `${todayStr}T10:00:00.000Z`,
      durationSeconds: 3600,
      status: 'Completed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: `${todayStr}T09:00:00.000Z`,
      updatedAt: `${todayStr}T10:00:00.000Z`,
      deletedAt: null,
    },
  ]
  ;(trackingService as any).cachedSessions = [
    {
      id: 'act_cs_1',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      source: 'desktop_agent',
      sourceType: 'app',
      appName: 'Obsidian',
      startTime: `${todayStr}T09:00:00.000Z`,
      endTime: `${todayStr}T10:00:00.000Z`,
      durationSeconds: 3600,
      detailLevel: 'detailed',
      classification: 'Study',
      category: 'Study',
      syncStatus: 'local_only',
      version: 1,
      createdAt: `${todayStr}T09:00:00.000Z`,
      updatedAt: `${todayStr}T10:00:00.000Z`,
      deletedAt: null,
    },
  ]
  ;(trackingService as any).cachedIdleSessions = []

  const preview = await cycleService.previewCycleShift('00:00', 'UTC', 'monday')
  assert.equal(preview.previousDailyStudySeconds, 3600)
  assert.equal(preview.newDailyStudySeconds, 3600)
  assert.equal(preview.willRevokeDailyGoal, false)

  // Verify persistence failure inside atomic transaction triggers rollback and reports success: false
  const origTx = storageAdapter.transaction.bind(storageAdapter)
  ;(storageAdapter as any).transaction = async (fn: (tx: any) => Promise<any>) => {
    return origTx(async (tx: any) => {
      const wrappedTx = {
        ...tx,
        insert: async (entity: string, record: any) => {
          if (entity === 'cycle_configurations') {
            throw new Error('Simulated disk full on cycle_configurations')
          }
          return tx.insert(entity, record)
        },
      }
      return fn(wrappedTx)
    })
  }
  try {
    const failedRes = await cycleService.applyCycleShiftImmediate('04:00', 'UTC', 'sunday')
    assert.equal(failedRes.success, false)
    assert.equal(settingsService.getSettings().cycleResetTime, '00:00')
    assert.equal(settingsService.getSettings().weekStartDay, 'monday')
  } finally {
    ;(storageAdapter as any).transaction = origTx
  }
})

test('7. getTopApps deducts idle/sleep and resolves overlapping foreground apps while preserving parent-browser subsets', () => {
  localStorage.clear()
  dataModeService.setMode('real')
  const d = '2026-11-28'
  ;(trackingService as any).cachedSessions = [
    {
      id: 'app_idle_1',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      source: 'desktop_agent',
      sourceType: 'app',
      appName: 'VS Code',
      startTime: `${d}T10:00:00.000Z`,
      endTime: `${d}T11:00:00.000Z`,
      durationSeconds: 3600,
      detailLevel: 'detailed',
      classification: 'Productive',
      category: 'Development',
      syncStatus: 'local_only',
      version: 1,
      createdAt: `${d}T10:00:00.000Z`,
      updatedAt: `${d}T11:00:00.000Z`,
      deletedAt: null,
    },
  ]
  ;(trackingService as any).cachedIdleSessions = [
    {
      id: 'idle_1',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      startTime: `${d}T10:15:00.000Z`,
      endTime: `${d}T10:30:00.000Z`,
      durationSeconds: 900,
      status: 'Confirmed',
      isSleep: false,
      createdAt: `${d}T10:30:00.000Z`,
      updatedAt: `${d}T10:30:00.000Z`,
      deletedAt: null,
    },
  ]
  const sumIdle = trackingService.getSummary(new Date(`${d}T12:00:00.000Z`), 'Daily')
  const topIdle = trackingService.getTopApps('Daily', new Date(`${d}T12:00:00.000Z`))
  assert.equal(sumIdle.totalMinutes, 45)
  assert.equal(topIdle[0]?.minutes, 45)

  ;(trackingService as any).cachedIdleSessions = []
  ;(trackingService as any).cachedSessions.push({
    id: 'app_overlap_2',
    userId: 'usr_local_default',
    deviceId: 'dev_desktop_local',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Figma',
    startTime: `${d}T10:00:00.000Z`,
    endTime: `${d}T11:00:00.000Z`,
    durationSeconds: 3600,
    detailLevel: 'detailed',
    classification: 'Productive',
    category: 'Design',
    syncStatus: 'local_only',
    version: 1,
    createdAt: `${d}T10:00:00.000Z`,
    updatedAt: `${d}T11:00:00.000Z`,
    deletedAt: null,
  })
  const sumOverlap = trackingService.getSummary(new Date(`${d}T12:00:00.000Z`), 'Daily')
  const topOverlap = trackingService.getTopApps('Daily', new Date(`${d}T12:00:00.000Z`))
  assert.equal(sumOverlap.totalMinutes, 60)
  assert.equal(topOverlap.reduce((acc, a) => acc + a.minutes, 0), 60)
})

test('8. Cross-cycle manual Study excludes overnight Windows Lock/Sleep before cycle clipping', async () => {
  const { calculateAuthoritativeStudyMetrics } = await import('../../src/core/utils/authoritativeStudyCalculation')
  const cycleConfig = { resetTime: '00:30', timezone: 'UTC', weekStartDay: 'monday' as const }
  const studySessions = [
    {
      id: 'ss_overnight',
      userId: 'usr_local_default',
      title: 'Overnight Study',
      category: 'Study',
      startTime: '2026-11-27T23:30:00.000Z',
      endTime: '2026-11-28T10:30:00.000Z',
      durationSeconds: 7200, // 2h net (1h before lock 23:30..00:30 + 1h after lock 09:30..10:30)
      status: 'Confirmed' as const,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: '2026-11-27T23:30:00.000Z',
      updatedAt: '2026-11-28T10:30:00.000Z',
      deletedAt: null,
    },
  ]
  const idleSessions = [
    {
      id: 'idle_lock_overnight',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      startTime: '2026-11-28T00:30:00.000Z',
      endTime: '2026-11-28T09:30:00.000Z',
      durationSeconds: 32400,
      status: 'Confirmed' as const,
      isSleep: true,
      context: 'Windows Lock Screen',
      createdAt: '2026-11-28T09:30:00.000Z',
      updatedAt: '2026-11-28T09:30:00.000Z',
      deletedAt: null,
    },
  ]
  const day1 = calculateAuthoritativeStudyMetrics({
    trackingSessions: [],
    studySessions,
    studyResources: [],
    idleSessions,
    cycleConfig,
    selectedDate: new Date('2026-11-27T12:00:00.000Z'),
    period: 'Daily',
  })
  const day2 = calculateAuthoritativeStudyMetrics({
    trackingSessions: [],
    studySessions,
    studyResources: [],
    idleSessions,
    cycleConfig,
    selectedDate: new Date('2026-11-28T12:00:00.000Z'),
    period: 'Daily',
  })
  assert.equal(day1.totalStudySeconds, 3600)
  assert.equal(day2.totalStudySeconds, 3600)
})

test('9. Alarm sound and volume preferences persist and test alarm does not alter Study sessions', async () => {
  const { soundService } = await import('../../src/core/feedback/soundService')
  const { studyService } = await import('../../src/core/services/mock/mockStudyService')
  localStorage.clear()
  const sessionsBefore = studyService.getSessions().length
  soundService.setPreferredAlarmSound('bell')
  soundService.setAlarmVolume(0.45)
  assert.equal(soundService.getPreferredAlarmSound(), 'bell')
  assert.equal(soundService.getAlarmVolume(), 0.45)
  soundService.startTestAlarm('bell', 0.45)
  soundService.stopTestAlarm()
  assert.equal(soundService.getSessions ? sessionsBefore : studyService.getSessions().length, sessionsBefore)
})
