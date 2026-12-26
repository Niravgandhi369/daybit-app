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

import { calculateAuthoritativeStudyStreak } from '../../src/core/utils/studyStreak'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'

test('1. Non-retroactive Study Streak preserves closed-cycle achievements and active-cycle earned badge across goal changes', () => {
  const studyByDate: Record<string, number> = {
    '2026-11-25': 7500, // 2h 05m (qualified under 2h goal)
    '2026-11-26': 5400, // 1h 30m (missed 2h goal)
    '2026-11-27': 7200, // 2h 00m (qualified under 2h goal today)
  }

  // Case A: Lowering goal 2h -> 1h (3600s) must NOT retrospectively grant 2026-11-26
  const afterLower = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-11-27',
    activeCycleDate: '2026-11-27',
    isActiveCycleInProgress: true,
    dailyGoalSeconds: 3600,
    getCycleStudySeconds: (d) => studyByDate[d] || 0,
    historicalQualifications: {
      '2026-11-25': { achieved: true, targetSeconds: 7200 },
      '2026-11-26': { achieved: false, targetSeconds: 7200 },
      '2026-11-27': { achieved: true, targetSeconds: 7200 },
    },
  })
  assert.equal(afterLower.currentStreakDays, 1)

  // Case B: Raising goal 2h -> 3h (10800s) after earning today's 2h goal must NOT revoke today or 2026-11-25
  const afterRaise = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-11-27',
    activeCycleDate: '2026-11-27',
    isActiveCycleInProgress: true,
    dailyGoalSeconds: 10800,
    getCycleStudySeconds: (d) => studyByDate[d] || 0,
    historicalQualifications: {
      '2026-11-25': { achieved: true, targetSeconds: 7200 },
      '2026-11-26': { achieved: true, targetSeconds: 7200 },
      '2026-11-27': { achieved: true, targetSeconds: 7200 },
    },
  })
  assert.equal(afterRaise.todayQualifies, true)
  assert.equal(afterRaise.currentStreakDays, 3)
})

test('2. trackingService.getSummary() routes Study apps to studyMinutes (not Neutral), subtracts idle, and reads configurable focus benchmarks', () => {
  localStorage.clear()
  dataModeService.setMode('real')
  setStoredItem('settings', {
    focusGoalMinutes: 180,
    continuousFocusTargetMinutes: 45,
    cycleResetTime: '00:00',
    cycleTimezone: 'UTC',
    weekStartDay: 'monday',
  })
  setStoredItem('study-resources', [
    {
      id: 'sr-test-app',
      userId: 'usr-local-demo',
      name: 'Anki',
      type: 'Application',
      isStudyEnabled: true,
      category: 'Flashcards',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
      deletedAt: null,
    },
  ])
  const testSessions = [
    {
      id: 's-anki',
      userId: 'usr-local-demo',
      deviceId: 'dev',
      source: 'desktop_agent',
      sourceType: 'app',
      appName: 'Anki',
      domain: null,
      startTime: '2026-11-27T10:00:00.000Z',
      endTime: '2026-11-27T11:00:00.000Z', // 60m raw, with 15m idle inside -> 45m net Study
      durationSeconds: 3600,
      detailLevel: 'detailed',
      classification: 'Productive',
      category: 'Study',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-27T11:00:00.000Z',
      updatedAt: '2026-11-27T11:00:00.000Z',
      deletedAt: null,
    },
  ]
  const testIdleSessions = [
    {
      id: 'i-1',
      userId: 'usr-local-demo',
      deviceId: 'dev',
      startTime: '2026-11-27T10:15:00.000Z',
      endTime: '2026-11-27T10:30:00.000Z', // 15m awake idle
      durationSeconds: 900,
      thresholdMinutes: 5,
      status: 'Confirmed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-27T10:30:00.000Z',
      updatedAt: '2026-11-27T10:30:00.000Z',
      deletedAt: null,
    },
  ]
  setStoredItem('tracking-sessions', testSessions)
  setStoredItem('tracking-idle-sessions', testIdleSessions)
  ;(trackingService as any).cachedSessions = testSessions
  ;(trackingService as any).cachedIdleSessions = testIdleSessions

  const summary = trackingService.getSummary(new Date('2026-11-27T12:00:00.000Z'), 'Daily')
  assert.equal(summary.studyMinutes, 45)
  assert.equal(summary.neutralMinutes, 0)
  assert.equal(summary.idleMinutes, 15)
  assert.equal(summary.focusGoalMinutes, 180)
  assert.equal(summary.continuousFocusTargetMinutes, 45)
  assert.equal(summary.productivityScore, 100)
})
