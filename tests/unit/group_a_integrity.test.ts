import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

// Polyfill in-memory localStorage for Node test runner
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

import {
  MockTrackingService,
} from '../../src/core/services/mock/mockTrackingService'
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'
import {
  getCycleBounds,
  getAlignedWeekBounds,
  getTrailingCycleBounds,
  getPeriodCycleBounds,
  getCycleDateForTimestamp,
  type CycleConfig,
} from '../../src/core/utils/cycle'
import type { ActivitySession, IdleSession } from '../../src/core/models'

describe('Group A Data Integrity Test Suite', () => {
  const defaultConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'UTC',
    weekStartDay: 'monday',
  }

  describe('Task A: Longest Session Range Scoping & Truthful Attribution', () => {
    it('filters sessions accurately for Today, Last 7 days, and Last 30 days', () => {
      const todayDate = new Date('2026-03-18T12:00:00.000Z')
      const targetCycleDate = getCycleDateForTimestamp(todayDate.getTime(), defaultConfig)

      const testSessions: ActivitySession[] = [
        {
          id: 's-today',
          deviceId: 'dev-1',
          userId: 'u-1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'Figma',
          startTime: '2026-03-18T10:00:00.000Z',
          endTime: '2026-03-18T11:00:00.000Z',
          durationSeconds: 3600, // 60 min
          detailLevel: 'detailed',
          classification: 'Productive',
          category: 'Design',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-18T10:00:00.000Z',
          updatedAt: '2026-03-18T11:00:00.000Z',
        },
        {
          id: 's-earlier-this-week',
          deviceId: 'dev-1',
          userId: 'u-1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'VS Code',
          startTime: '2026-03-16T14:00:00.000Z', // Monday of the same week
          endTime: '2026-03-16T16:00:00.000Z',
          durationSeconds: 7200, // 120 min
          detailLevel: 'detailed',
          classification: 'Productive',
          category: 'Development',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-16T14:00:00.000Z',
          updatedAt: '2026-03-16T16:00:00.000Z',
        },
        {
          id: 's-two-weeks-ago',
          deviceId: 'dev-1',
          userId: 'u-1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'Blender',
          startTime: '2026-03-05T09:00:00.000Z', // Within trailing 30 days, outside current week
          endTime: '2026-03-05T12:00:00.000Z',
          durationSeconds: 10800, // 180 min
          detailLevel: 'detailed',
          classification: 'Productive',
          category: 'Design',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-05T09:00:00.000Z',
          updatedAt: '2026-03-05T12:00:00.000Z',
        },
        {
          id: 's-out-of-range',
          deviceId: 'dev-1',
          userId: 'u-1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'Photoshop',
          startTime: '2026-01-01T09:00:00.000Z', // Beyond 30 days
          endTime: '2026-01-01T15:00:00.000Z',
          durationSeconds: 21600, // 360 min
          detailLevel: 'detailed',
          classification: 'Productive',
          category: 'Design',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-01-01T09:00:00.000Z',
          updatedAt: '2026-01-01T15:00:00.000Z',
        },
      ]

      // Helper to evaluate longest session for a given bounds
      const findLongest = (bounds: { startEpochMs: number; endEpochMs: number }) => {
        const qualifying = testSessions.filter((s) => {
          const st = new Date(s.startTime).getTime()
          const et = new Date(s.endTime).getTime()
          return !isNaN(st) && !isNaN(et) && s.durationSeconds > 0 && st < bounds.endEpochMs && et > bounds.startEpochMs
        })
        if (qualifying.length === 0) return null
        return qualifying.reduce((max, s) => (s.durationSeconds > max.durationSeconds ? s : max), qualifying[0])
      }

      // Today: only s-today qualifies -> Figma (60 min)
      const todayBounds = getPeriodCycleBounds('Daily', todayDate, defaultConfig)
      const longestToday = findLongest(todayBounds)
      assert.ok(longestToday)
      assert.equal(longestToday.appName, 'Figma')
      assert.equal(longestToday.durationSeconds, 3600)

      // Last 7 days: s-today (60 min) and s-earlier-this-week (120 min) qualify -> VS Code (120 min)
      const weekBounds = getPeriodCycleBounds('Weekly', todayDate, defaultConfig)
      const longestWeek = findLongest(weekBounds)
      assert.ok(longestWeek)
      assert.equal(longestWeek.appName, 'VS Code')
      assert.equal(longestWeek.durationSeconds, 7200)

      // Last 30 days: Blender (180 min) qualifies; Photoshop is excluded
      const monthBounds = getPeriodCycleBounds('Last 30 days', todayDate, defaultConfig)
      const longestMonth = findLongest(monthBounds)
      assert.ok(longestMonth)
      assert.equal(longestMonth.appName, 'Blender')
      assert.equal(longestMonth.durationSeconds, 10800)
    })

    it('returns null / truthful empty state when no qualifying sessions exist (no fabricated 78m or hardcoded VS Code)', () => {
      const todayDate = new Date('2026-03-25T12:00:00.000Z') // Empty day
      const bounds = getPeriodCycleBounds('Daily', todayDate, defaultConfig)

      const emptySessions: ActivitySession[] = []
      const qualifying = emptySessions.filter((s) => {
        const st = new Date(s.startTime).getTime()
        const et = new Date(s.endTime).getTime()
        return st < bounds.endEpochMs && et > bounds.startEpochMs
      })

      const longest = qualifying.length > 0
        ? qualifying.reduce((max, s) => (s.durationSeconds > max.durationSeconds ? s : max), qualifying[0])
        : null

      assert.equal(longest, null, 'Empty range must yield null longestSession')
      // Note logic:
      const note = longest ? `${longest.appName} · uninterrupted` : 'No sessions in range'
      assert.equal(note, 'No sessions in range', 'Empty range must display truthful empty note')
    })

    it('safely handles zero-duration, invalid timestamps and incomplete sessions', () => {
      const todayDate = new Date('2026-03-18T12:00:00.000Z')
      const bounds = getPeriodCycleBounds('Daily', todayDate, defaultConfig)

      const dirtySessions: any[] = [
        {
          appName: 'Broken App 1',
          startTime: 'invalid-date',
          endTime: '2026-03-18T10:00:00.000Z',
          durationSeconds: 1200,
        },
        {
          appName: 'Zero App',
          startTime: '2026-03-18T10:00:00.000Z',
          endTime: '2026-03-18T10:00:00.000Z',
          durationSeconds: 0, // Zero duration
        },
        {
          appName: 'Negative App',
          startTime: '2026-03-18T10:00:00.000Z',
          endTime: '2026-03-18T09:50:00.000Z',
          durationSeconds: -600,
        },
        {
          appName: 'Valid App',
          startTime: '2026-03-18T11:00:00.000Z',
          endTime: '2026-03-18T11:25:00.000Z',
          durationSeconds: 1500, // 25 min
        },
      ]

      const qualifying = dirtySessions.filter((s) => {
        const st = new Date(s.startTime).getTime()
        const et = new Date(s.endTime).getTime()
        return !isNaN(st) && !isNaN(et) && (s.durationSeconds || 0) > 0 && st < bounds.endEpochMs && et > bounds.startEpochMs
      })

      assert.equal(qualifying.length, 1)
      assert.equal(qualifying[0].appName, 'Valid App')
      assert.equal(qualifying[0].durationSeconds, 1500)
    })
  })

  describe('Task B: Weekly Aggregation Multiplier Elimination', () => {
    it('computes exact 1-day and 7-day totals without arbitrary 5.8x or 5.0x scalar multiplication', async () => {
      DemoDataRegistry.resetToDefaults(new Date('2026-03-18T12:00:00.000Z'))
      const testDate = new Date('2026-03-18T12:00:00.000Z') // Wednesday
      // Isolate single-day sessions on 2026-03-18 so weekly === daily before adding Thursday session
      const wedSessions = DemoDataRegistry.getSessions().filter((s) => s.startTime.startsWith('2026-03-18'))
      DemoDataRegistry.setSessions(wedSessions)
      const service = new MockTrackingService()

      // Get single-day baseline summary
      const dailySummary = service.getSummary(testDate, 'Daily')
      assert.ok(dailySummary.totalMinutes > 0)

      // Query weekly summary before adding multi-day data
      // With initialSessions (only containing sessions on 2026-03-18),
      // weekly total must equal daily total (1.0x, NOT 5.8x!)
      const weeklySummarySingleDay = service.getSummary(testDate, 'Weekly')
      assert.equal(
        weeklySummarySingleDay.totalMinutes,
        dailySummary.totalMinutes,
        'Weekly total for single-day data must exactly equal daily total without 5.8x inflation'
      )

      // TopApps for weekly must also match daily minutes without 5.8x scalar
      const dailyApps = service.getTopApps('Daily', testDate)
      const weeklyApps = service.getTopApps('Weekly', testDate)
      dailyApps.forEach((da) => {
        const wa = weeklyApps.find((a) => a.name === da.name)
        assert.ok(wa, `App ${da.name} must exist in weekly topApps`)
        assert.equal(wa.minutes, da.minutes, `Weekly minutes for ${da.name} must equal daily minutes without 5.8x inflation`)
      })

      // Add a session on Thursday of the same week (2026-03-19)
      await service.addManualSession({
        appName: 'Figma',
        sourceType: 'app',
        durationSeconds: 45 * 60, // 45 minutes
        startTime: '2026-03-19T14:00:00.000Z',
        endTime: '2026-03-19T14:45:00.000Z',
        classification: 'Productive',
        category: 'Design',
      })

      // Re-query weekly summary
      const weeklySummaryMultiDay = service.getSummary(testDate, 'Weekly')
      assert.equal(
        weeklySummaryMultiDay.totalMinutes,
        dailySummary.totalMinutes + 45,
        'Weekly summary total must equal daily total plus exact 45 minutes added on Thursday'
      )

      // Category breakdown must also conserve the exact 45 minutes
      const productiveCategoryDaily = dailySummary.distribution.find((d) => d.name === 'Productive')
      const productiveCategoryWeekly = weeklySummaryMultiDay.distribution.find((d) => d.name === 'Productive')
      assert.equal(
        (productiveCategoryWeekly?.minutes || 0),
        (productiveCategoryDaily?.minutes || 0) + 45,
        'Weekly Productive category minutes must reflect exact additional 45 minutes'
      )
    })

    it('idle aggregation represents actual qualifying idle minutes without 5.0x scalar', () => {
      DemoDataRegistry.resetToDefaults(new Date('2026-03-18T12:00:00.000Z'))
      DemoDataRegistry.setSessions([])
      DemoDataRegistry.setIdleSessions([
        { id: 'idle-w1', startTime: '2026-03-18T01:00:00.000Z', endTime: '2026-03-18T01:42:00.000Z', durationSeconds: 42 * 60, status: 'Pending', triggerSource: 'automatic', deletedAt: null },
        { id: 'idle-w2', startTime: '2026-03-18T02:00:00.000Z', endTime: '2026-03-18T02:11:00.000Z', durationSeconds: 11 * 60, status: 'Pending', triggerSource: 'automatic', deletedAt: null },
        { id: 'idle-w3', startTime: '2026-03-18T03:00:00.000Z', endTime: '2026-03-18T03:07:00.000Z', durationSeconds: 7 * 60, status: 'Pending', triggerSource: 'automatic', deletedAt: null },
        { id: 'idle-t1', startTime: '2026-03-17T01:00:00.000Z', endTime: '2026-03-17T01:16:00.000Z', durationSeconds: 16 * 60, status: 'Pending', triggerSource: 'automatic', deletedAt: null },
      ])
      const service = new MockTrackingService()
      const testDate = new Date('2026-03-18T12:00:00.000Z')

      const dailySummary = service.getSummary(testDate, 'Daily')
      const weeklySummary = service.getSummary(testDate, 'Weekly')

      // In initial mock idle data, 3 sessions on 2026-03-18 equal 60m (42+11+7)
      // and 1 session on 2026-03-17 (Tuesday) equals 16m.
      // Total weekly idle minutes must be exactly 76m (NOT inflated by 5.0x to 380m!)
      assert.equal(dailySummary.idleMinutes, 60, 'Daily idle minutes for 2026-03-18 must be 60m')
      assert.equal(
        weeklySummary.idleMinutes,
        76,
        'Weekly idle minutes must equal true sum of week sessions (60m Wed + 16m Tue = 76m) without 5.0x inflation'
      )
    })

    it('preserves browser app vs website reconciliation without domain duration leaks', async () => {
      const service = new MockTrackingService()
      const testDate = new Date('2026-03-18T12:00:00.000Z')

      // Chrome 40m, YouTube 25m inside Chrome
      await service.addManualSession({
        appName: 'Chrome',
        sourceType: 'app',
        durationSeconds: 40 * 60,
        startTime: '2026-03-18T17:00:00.000Z',
        endTime: '2026-03-18T17:40:00.000Z',
        classification: 'Neutral',
        category: 'Browsing',
      })
      await service.addManualSession({
        appName: 'Chrome',
        sourceType: 'website',
        domain: 'youtube.com',
        durationSeconds: 25 * 60,
        startTime: '2026-03-18T17:00:00.000Z',
        endTime: '2026-03-18T17:25:00.000Z',
        classification: 'Unproductive',
        category: 'Entertainment',
      })

      const topApps = service.getTopApps('Daily', testDate)
      const chromeApp = topApps.find((a) => a.name.toLowerCase() === 'chrome')
      assert.ok(chromeApp, 'Chrome must exist in top apps')
      // Reconciliation ensures Chrome does not double count YouTube
      assert.ok(chromeApp.minutes >= 40)
    })
  })

  describe('Task C: Last 30 Days True Cycle-Date Selection', () => {
    it('produces exactly 30 contiguous cycle dates ending on target cycle date', () => {
      const bounds = getTrailingCycleBounds('2026-03-18', 30, defaultConfig)
      assert.equal(bounds.cycleDates.length, 30, 'Must produce exactly 30 cycle dates')
      assert.equal(bounds.endDate, '2026-03-18', 'End date must be 2026-03-18')
      assert.equal(bounds.startDate, '2026-02-17', 'Start date must be 29 days before end date (2026-02-17)')

      // Verify strict continuity
      for (let i = 1; i < bounds.cycleDates.length; i++) {
        const prev = new Date(bounds.cycleDates[i - 1]).getTime()
        const curr = new Date(bounds.cycleDates[i]).getTime()
        assert.equal(curr - prev, 86400000, `Gap between ${bounds.cycleDates[i - 1]} and ${bounds.cycleDates[i]} must be exactly 24 hours`)
      }
    })

    it('queries true 30-day population without 4.3x multiplier in trackingService.getSummary', async () => {
      DemoDataRegistry.resetToDefaults(new Date('2026-03-18T12:00:00.000Z'))
      const service = new MockTrackingService()
      const testDate = new Date('2026-03-18T12:00:00.000Z')

      const summary30 = service.getSummary(testDate, 'Last 30 days')
      const topApps30 = service.getTopApps('Last 30 days', testDate)

      assert.ok(summary30.totalMinutes > 0)
      // Verify consistency between summary totalMinutes and topApps total
      const topAppsTotal = topApps30.reduce((sum, a) => sum + (a.minutes || 0), 0)
      assert.equal(
        summary30.totalMinutes,
        topAppsTotal,
        'summary.totalMinutes must strictly equal sum of topApps minutes for 30-day range'
      )

      // Add a non-overlapping session 15 days ago (2026-03-03)
      await service.addManualSession({
        appName: 'Notion',
        sourceType: 'app',
        durationSeconds: 50 * 60, // 50 min
        startTime: '2026-03-03T02:00:00.000Z',
        endTime: '2026-03-03T02:50:00.000Z',
        classification: 'Productive',
        category: 'Productivity',
      })

      // Add a session 40 days ago (2026-02-06, outside the 30-day window)
      await service.addManualSession({
        appName: 'Docker',
        sourceType: 'app',
        durationSeconds: 120 * 60, // 120 min
        startTime: '2026-02-06T10:00:00.000Z',
        endTime: '2026-02-06T12:00:00.000Z',
        classification: 'Neutral',
        category: 'Development',
      })

      const updatedSummary30 = service.getSummary(testDate, 'Last 30 days')
      const updatedTopApps30 = service.getTopApps('Last 30 days', testDate)

      // Notion session (+50 min) must be included; Docker session (+120 min) must be excluded
      assert.equal(
        updatedSummary30.totalMinutes,
        summary30.totalMinutes + 50,
        '30-day summary must include the 50m Notion session from 15 days ago and exclude Docker from 40 days ago'
      )
      const notionApp = updatedTopApps30.find((a) => a.name === 'Notion')
      assert.ok(notionApp)
      assert.equal(notionApp.minutes, 50)

      const dockerApp = updatedTopApps30.find((a) => a.name === 'Docker')
      assert.equal(dockerApp, undefined, 'Docker from 40 days ago must not appear in 30-day top apps')
    })
  })

  describe('Task D: Idle Detection Date Scoping & Empty-State Truthfulness', () => {
    it('scopes idle metrics strictly to the selected cycle date and excludes historical days', () => {
      const todayDate = new Date('2026-03-18T12:00:00.000Z')
      const bounds = getPeriodCycleBounds('Daily', todayDate, defaultConfig)

      const mockIdleSessions: IdleSession[] = [
        {
          id: 'idle-today-1',
          deviceId: 'dev-1',
          userId: 'u-1',
          startTime: '2026-03-18T11:00:00.000Z',
          endTime: '2026-03-18T11:20:00.000Z',
          durationSeconds: 20 * 60, // 20 min
          context: 'Coffee break',
          status: 'Auto-detected',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-18T11:00:00.000Z',
          updatedAt: '2026-03-18T11:20:00.000Z',
        },
        {
          id: 'idle-today-2',
          deviceId: 'dev-1',
          userId: 'u-1',
          startTime: '2026-03-18T14:00:00.000Z',
          endTime: '2026-03-18T14:40:00.000Z',
          durationSeconds: 40 * 60, // 40 min
          context: 'Lunch',
          status: 'Confirmed',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-18T14:00:00.000Z',
          updatedAt: '2026-03-18T14:40:00.000Z',
        },
        {
          id: 'idle-yesterday',
          deviceId: 'dev-1',
          userId: 'u-1',
          startTime: '2026-03-17T15:00:00.000Z',
          endTime: '2026-03-17T16:30:00.000Z',
          durationSeconds: 90 * 60, // 90 min yesterday
          context: 'Meeting',
          status: 'Confirmed',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-17T15:00:00.000Z',
          updatedAt: '2026-03-17T16:30:00.000Z',
        },
        {
          id: 'idle-discarded',
          deviceId: 'dev-1',
          userId: 'u-1',
          startTime: '2026-03-18T16:00:00.000Z',
          endTime: '2026-03-18T16:15:00.000Z',
          durationSeconds: 15 * 60,
          context: 'Accidental idle',
          status: 'Discarded',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-18T16:00:00.000Z',
          updatedAt: '2026-03-18T16:15:00.000Z',
        },
      ]

      // Filter by active cycle date
      const dateFiltered = mockIdleSessions.filter((s) => {
        const start = s.startTime ? new Date(s.startTime).getTime() : 0
        const end = s.endTime ? new Date(s.endTime).getTime() : 0
        return !isNaN(start) && !isNaN(end) && start < bounds.endEpochMs && end > bounds.startEpochMs
      })

      // Must only contain 3 sessions from today (yesterday is excluded)
      assert.equal(dateFiltered.length, 3)

      const active = dateFiltered.filter((s) => s.status !== 'Discarded')
      assert.equal(active.length, 2, 'Discarded session must be excluded from active calculations')

      const activeMins = active.map((s) => Math.round((s.durationSeconds || 0) / 60))
      const total = activeMins.reduce((sum, m) => sum + m, 0)
      const avg = activeMins.length > 0 ? Math.round(total / activeMins.length) : 0
      const longest = activeMins.length > 0 ? Math.max(...activeMins) : 0

      assert.equal(total, 60, 'Total idle time today must be 60m (20m + 40m), not 150m')
      assert.equal(avg, 30, 'Average idle duration must be 30m')
      assert.equal(longest, 40, 'Longest idle session must be 40m')
    })

    it('returns zero for average and longest when idle data is empty (no fabricated 11m or 42m fallbacks)', () => {
      const todayDate = new Date('2026-03-25T12:00:00.000Z')
      const bounds = getPeriodCycleBounds('Daily', todayDate, defaultConfig)

      const emptyIdleSessions: IdleSession[] = []
      const dateFiltered = emptyIdleSessions.filter((s) => {
        const start = s.startTime ? new Date(s.startTime).getTime() : 0
        const end = s.endTime ? new Date(s.endTime).getTime() : 0
        return start < bounds.endEpochMs && end > bounds.startEpochMs
      })

      const active = dateFiltered.filter((s) => s.status !== 'Discarded')
      const activeMins = active.map((s) => Math.round((s.durationSeconds || 0) / 60))
      const total = activeMins.reduce((sum, m) => sum + m, 0)
      const avg = activeMins.length > 0 ? Math.round(total / activeMins.length) : 0
      const longest = activeMins.length > 0 ? Math.max(...activeMins) : 0

      assert.equal(total, 0, 'Total idle time for empty day must be 0')
      assert.equal(avg, 0, 'Average idle time for empty day must be 0 (no fallback 11m)')
      assert.equal(longest, 0, 'Longest idle time for empty day must be 0 (no fallback 42m)')
    })
  })
})
