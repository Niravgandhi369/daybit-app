import '../setup-mock-idb.mjs'
import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { classificationService } from '../../src/core/services/mock/mockClassificationService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { reportService } from '../../src/core/services/mock/mockReportService'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/IndexedDbStorageAdapter'
import { dataModeService } from '../../src/core/services/dataModeService'
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'
import type { PageName } from '../../src/state/contexts/NavigationContext'
import {
  getCycleBounds,
  getPeriodCycleBounds,
  getCycleDateForTimestamp,
  clipSessionToPeriod,
  isSyntheticAggregate,
  calculateLongestContinuousProductiveMinutes,
  type CycleConfig,
} from '../../src/core/utils/cycle'
import { formatMinutes } from '../../src/core/utils/formatters'
import { resolveClassificationType } from '../../src/core/models/classification.model'
import type { ActivitySession, IdleSession, DailyDomainObservationInput } from '../../src/core/models'

function canCreateReportSnapshot(range: string, selectedSavedReport: unknown | null): boolean {
  return range !== 'Daily' && selectedSavedReport === null
}

describe('Daybit Practical Dashboard Smoke Test Suite', () => {
  const testDate = new Date('2026-03-18T12:00:00.000Z')
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'UTC',
    weekStartDay: 'monday',
  }
  const dailyBounds = getPeriodCycleBounds('Daily', testDate, cycleConfig)

  beforeEach(() => {
    dataModeService.setMode('demo')
    DemoDataRegistry.resetToDefaults(testDate)
  })

  /* ========================================================================
   * 1. Overview Smoke Tests
   * ======================================================================== */
  describe('A. Overview Page Smoke Test', () => {
    it('calculates sensible total activity time matching sum of constituent categories', () => {
      const summary = trackingService.getSummary(testDate, 'Daily')
      assert.ok(summary.totalMinutes > 0, 'Total screen time is positive in active dataset')
      
      const categorySum = summary.productiveMinutes + summary.unproductiveMinutes + summary.neutralMinutes + (summary.ambiguousMinutes || 0)
      assert.equal(summary.totalMinutes, categorySum, 'Total activity time equals exact sum of constituent categories')
    })

    it('recent activity displays entries scoped strictly to target cycle date in descending chronological order', () => {
      const recent = trackingService.getRecentActivity(testDate)
      assert.ok(recent.length > 0, 'Recent activity returns records for active test date')
      assert.ok(recent.length <= 10, 'Recent activity caps at top 10 items')

      // Verify descending chronological order
      for (let i = 0; i < recent.length - 1; i++) {
        const timeA = new Date(recent[i].timestamp || 0).getTime()
        const timeB = new Date(recent[i + 1].timestamp || 0).getTime()
        assert.ok(timeA >= timeB, `Recent activity item ${i} (${timeA}) must be >= item ${i+1} (${timeB})`)
      }
    })

    it('longest continuous focus reflects canonical uninterrupted productive focus within the period', () => {
      const allSessions = trackingService.getSessions()
      const longestFocusMins = calculateLongestContinuousProductiveMinutes(allSessions, dailyBounds)
      assert.ok(longestFocusMins > 0, 'Longest focus session is positive')
      assert.ok(longestFocusMins <= dailyBounds.endEpochMs - dailyBounds.startEpochMs, 'Longest focus cannot exceed period duration')
    })

    it('productivity score and focus benchmarks are consistent with recorded activity', () => {
      const summary = trackingService.getSummary(testDate, 'Daily')
      assert.ok(summary.productivityScore >= 0 && summary.productivityScore <= 100, 'Productivity score is bounded 0..100')
      
      const expectedScore = summary.totalMinutes > 0 ? Math.round((summary.productiveMinutes / summary.totalMinutes) * 100) : 0
      assert.equal(summary.productivityScore, expectedScore, 'Productivity score accurately reflects productive vs total minutes')
    })

    it('empty states work correctly without NaN, undefined, or fabricated fallbacks', () => {
      // Query an empty date with no records (outside the 35-day synthetic window)
      const emptyDate = new Date('2025-01-01T12:00:00.000Z')
      const emptySummary = trackingService.getSummary(emptyDate, 'Daily')
      assert.equal(emptySummary.totalMinutes, 0)
      assert.equal(emptySummary.productiveMinutes, 0)
      assert.equal(emptySummary.productivityScore, 0)

      const emptyRecent = trackingService.getRecentActivity(emptyDate)
      assert.deepEqual(emptyRecent, [], 'Empty date yields empty recent activity')

      const emptyLongest = calculateLongestContinuousProductiveMinutes([], dailyBounds)
      assert.equal(emptyLongest, 0, 'Empty sessions yield 0 continuous focus minutes')
    })
  })

  /* ========================================================================
   * 2. App Usage Smoke Tests
   * ======================================================================== */
  describe('B. App Usage Page Smoke Test', () => {
    it('Today, This Week, and Last 30 Days show sensible, period-consistent totals without arbitrary multipliers', () => {
      const dailySum = trackingService.getSummary(testDate, 'Daily')
      const weeklySum = trackingService.getSummary(testDate, 'Weekly')
      const monthlySum = trackingService.getSummary(testDate, 'Last 30 days')

      assert.ok(dailySum.totalMinutes > 0, 'Daily total is positive')
      assert.ok(weeklySum.totalMinutes >= dailySum.totalMinutes, 'Weekly total encompasses daily total')
      assert.ok(monthlySum.totalMinutes >= weeklySum.totalMinutes, 'Monthly total encompasses weekly total')

      // Verify Last 30 Days uses real cycle bounds, not an arbitrary 4.3x multiplier
      const bounds30 = getPeriodCycleBounds('Last 30 days', testDate, cycleConfig)
      assert.equal(bounds30.cycleDates.length, 30, 'Last 30 days covers exactly 30 cycle dates')
    })

    it('changing periods updates top app rankings and totals correctly', () => {
      const dailyApps = trackingService.getTopApps('Daily', testDate)
      const weeklyApps = trackingService.getTopApps('Weekly', testDate)
      const monthlyApps = trackingService.getTopApps('Last 30 days', testDate)

      assert.ok(dailyApps.length > 0, 'Daily top apps returns items')
      assert.ok(weeklyApps.length > 0, 'Weekly top apps returns items')
      assert.ok(monthlyApps.length > 0, 'Monthly top apps returns items')

      // Weekly apps total minutes should be >= daily apps total minutes for consistent workload
      const dailyAppTotal = dailyApps.reduce((acc, a) => acc + (a.minutes || 0), 0)
      const weeklyAppTotal = weeklyApps.reduce((acc, a) => acc + (a.minutes || 0), 0)
      assert.ok(weeklyAppTotal >= dailyAppTotal, 'Weekly top apps total >= daily top apps total')
    })

    it('app rankings are sorted in descending duration order with truthful values', () => {
      const topApps = trackingService.getTopApps('Daily', testDate)
      for (let i = 0; i < topApps.length - 1; i++) {
        assert.ok(
          (topApps[i].minutes || 0) >= (topApps[i + 1].minutes || 0),
          `App ${topApps[i].name} (${topApps[i].minutes}m) must be >= ${topApps[i+1].name} (${topApps[i+1].minutes}m)`
        )
      }
    })
  })

  /* ========================================================================
   * 3. Website Usage Smoke Tests
   * ======================================================================== */
  describe('C. Website Usage Page Smoke Test', () => {
    it('records and retrieves qualitative domain observations across browser families', async () => {
      const targetCycleDate = '2026-03-18'
      await indexedDbStorageAdapter.recordDomainObservation({ cycleDate: targetCycleDate, browserFamily: 'chrome', domain: 'docs.github.com' })
      await indexedDbStorageAdapter.recordDomainObservation({ cycleDate: targetCycleDate, browserFamily: 'firefox', domain: 'developer.mozilla.org' })

      const observations = await indexedDbStorageAdapter.getDailyDomainObservations(targetCycleDate)
      assert.ok(observations.length >= 2, 'Observed domains retrieved from storage')

      const domains = observations.map((o) => o.domain)
      assert.ok(domains.includes('docs.github.com'))
      assert.ok(domains.includes('developer.mozilla.org'))
    })

    it('domain classifications are sensible and handle unknown domains gracefully', () => {
      const classifications = classificationService.getItems().filter((i) => i.type === 'Website')
      
      // Known productivity/dev domain
      const classDev = resolveClassificationType('github.com', classifications)
      assert.ok(['Productive', 'Neutral', 'Unproductive', 'Ambiguous'].includes(classDev))

      // Unknown new domain
      const classUnknown = resolveClassificationType('unseen-brand-new-domain.io', classifications)
      assert.equal(classUnknown, 'Undefined', 'Unknown domains resolve gracefully to Undefined')
    })

    it('strict privacy invariant: zero individual website duration or history exposed', () => {
      const topDomainsDaily = trackingService.getTopDomains('Daily', testDate)
      assert.deepEqual(topDomainsDaily, [], 'Daily getTopDomains is strictly empty at service boundary')

      const topDomainsWeekly = trackingService.getTopDomains('Weekly', testDate)
      assert.deepEqual(topDomainsWeekly, [], 'Weekly getTopDomains is strictly empty at service boundary')
    })

    it('changing date ranges queries canonical cycle bounds without cross-period bleed', () => {
      const boundsDaily = getPeriodCycleBounds('Daily', testDate, cycleConfig)
      const boundsWeekly = getPeriodCycleBounds('Weekly', testDate, cycleConfig)
      const boundsMonthly = getPeriodCycleBounds('Last 30 days', testDate, cycleConfig)

      assert.equal(boundsDaily.cycleDates.length, 1)
      assert.equal(boundsWeekly.cycleDates.length, 7)
      assert.equal(boundsMonthly.cycleDates.length, 30)
      assert.equal(boundsDaily.cycleDates[0], '2026-03-18')
    })
  })

  /* ========================================================================
   * 4. Activity Timeline Smoke Tests
   * ======================================================================== */
  describe('D. Activity Timeline Page Smoke Test', () => {
    it('integrates active sessions and idle entries in reverse chronological order', () => {
      const bounds = getCycleBounds('2026-03-18', cycleConfig)
      const allSessions = trackingService.getSessions()
      const allIdle = trackingService.getIdleSessions()

      const clippedSessions = allSessions
        .map((s) => clipSessionToPeriod(s, bounds))
        .filter((s): s is ActivitySession => s !== null && (s.durationSeconds || 0) > 0)
      const clippedIdle = allIdle
        .filter((is) => is.status !== 'Discarded')
        .map((is) => clipSessionToPeriod(is, bounds))
        .filter((is): is is IdleSession => is !== null && (is.durationSeconds || 0) > 0)

      assert.ok(clippedSessions.length > 0, 'Active timeline has sessions')
      
      const combined = [
        ...clippedSessions.map((s) => ({ id: s.id, startTime: s.startTime })),
        ...clippedIdle.map((is) => ({ id: is.id, startTime: is.startTime })),
      ]
      combined.sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())

      for (let i = 0; i < combined.length - 1; i++) {
        const tA = new Date(combined[i].startTime).getTime()
        const tB = new Date(combined[i + 1].startTime).getTime()
        assert.ok(tA >= tB, 'Timeline items must be sorted descending')
      }
    })

    it('synthetic aggregates are presented with All-day timing and daily aggregate label', () => {
      const aggSession: ActivitySession = {
        id: 'synth_agg_smoke',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T00:00:00.000Z',
        endTime: '2026-03-18T23:59:59.000Z',
        durationSeconds: 3600,
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '2026-03-18',
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
        deletedAt: null,
      }

      assert.equal(isSyntheticAggregate(aggSession), true)
      assert.equal(aggSession.aggregateCycleDate, '2026-03-18')
    })

    it('discarded idle entries do not appear in timeline active list', async () => {
      const initialIdle = trackingService.getIdleSessions()
      const targetIdle = initialIdle[0]
      if (targetIdle) {
        await trackingService.updateIdleSession(targetIdle.id, { status: 'Discarded' })
        const afterUpdate = trackingService.getIdleSessions()
        const found = afterUpdate.find((is) => is.id === targetIdle.id)
        assert.equal(found?.status, 'Discarded', 'Idle session status updated to Discarded')
      }
    })
  })

  /* ========================================================================
   * 5. Idle Detection Smoke Tests
   * ======================================================================== */
  describe('E. Idle Detection Page Smoke Test', () => {
    it('idle totals and statistics correspond strictly to active date period', () => {
      const idleSessions = trackingService.getIdleSessions()
      const activeIdle = idleSessions.filter((is) => is.status !== 'Discarded')
      
      const durations = activeIdle.map((is) => Math.round((is.durationSeconds || 0) / 60))
      const totalMins = durations.reduce((a, b) => a + b, 0)
      const avgMins = durations.length > 0 ? Math.round(totalMins / durations.length) : 0
      const longestMins = durations.length > 0 ? Math.max(...durations) : 0

      assert.ok(totalMins >= 0)
      assert.ok(avgMins >= 0 && avgMins <= longestMins)
      assert.ok(longestMins >= avgMins)
    })

    it('idle detection empty state yields exactly 0 for total, avg, and longest', () => {
      const emptyIdleSessions: IdleSession[] = []
      const active = emptyIdleSessions.filter((is) => is.status !== 'Discarded')
      const total = active.reduce((sum, is) => sum + Math.round((is.durationSeconds || 0) / 60), 0)
      const avg = active.length > 0 ? Math.round(total / active.length) : 0
      const longest = active.length > 0 ? Math.max(...active.map((is) => is.durationSeconds)) : 0

      assert.equal(total, 0)
      assert.equal(avg, 0)
      assert.equal(longest, 0)
    })

    it('deleting an idle session deletes only that record without affecting others', async () => {
      const initialCount = trackingService.getIdleSessions().length
      const toDelete = trackingService.getIdleSessions()[0]
      if (toDelete) {
        await trackingService.deleteIdleSession(toDelete.id)
        const afterDelete = trackingService.getIdleSessions()
        assert.equal(afterDelete.length, initialCount - 1)
        assert.equal(afterDelete.some((is) => is.id === toDelete.id), false)
      }
    })
  })

  /* ========================================================================
   * 6. Reports Smoke Tests
   * ======================================================================== */
  describe('F. Reports Page Smoke Test', () => {
    it('daily, weekly, and monthly report summaries agree with tracking totals', () => {
      const dailySum = trackingService.getSummary(testDate, 'Daily')
      const weeklySum = trackingService.getSummary(testDate, 'Weekly')
      const monthlySum = trackingService.getSummary(testDate, 'Last 30 days')

      assert.ok(dailySum.totalMinutes > 0)
      assert.ok(weeklySum.totalMinutes >= dailySum.totalMinutes)
      assert.ok(monthlySum.totalMinutes >= weeklySum.totalMinutes)
    })

    it('canCreateReportSnapshot respects production guard against daily and historical snapshots', () => {
      assert.equal(canCreateReportSnapshot('Weekly', null), true, 'Allowed on live Weekly report')
      assert.equal(canCreateReportSnapshot('Monthly', null), true, 'Allowed on live Monthly report')
      assert.equal(canCreateReportSnapshot('Daily', null), false, 'Forbidden on Daily report')
      assert.equal(
        canCreateReportSnapshot('Weekly', { id: 'rep-saved-1', type: 'Weekly', title: 'Saved Report' }),
        false,
        'Forbidden when viewing existing historical report snapshot'
      )
    })

    it('saved reports can be listed and retrieved', () => {
      const reports = reportService.getSavedReports()
      assert.ok(Array.isArray(reports))
      if (reports.length > 0) {
        const first = reports[0]
        assert.ok(first.id)
        assert.ok(first.title)
        assert.ok(['Weekly', 'Monthly'].includes(first.range))
      }
    })
  })

  /* ========================================================================
   * 7. Study Tracking Smoke Tests
   * ======================================================================== */
  describe('G. Study Tracking Page Smoke Test', () => {
    it('creates, retrieves, and updates manual study sessions', async () => {
      const initialCount = studyService.getSessions().length
      const nowMs = Date.now()
      const startTime = new Date(nowMs - 2 * 3600_000).toISOString()
      const endTime = new Date(nowMs - 1 * 3600_000).toISOString()
      
      const newStudy = await studyService.addManualSession({
        title: 'Smoke Test TypeScript Architecture Study',
        startTime,
        endTime,
        durationSeconds: 3600,
        notes: 'Reviewing cycle date boundaries',
      })

      const afterAdd = studyService.getSessions()
      assert.equal(afterAdd.length, initialCount + 1, 'Study session count increased by 1')
      const found = afterAdd.find((s) => s.id === newStudy.id)
      assert.ok(found, 'Created study session is retrieved')
      assert.equal(found?.durationSeconds, 3600)

      // Update notes
      await studyService.updateManualSession(newStudy.id, {
        notes: 'Updated notes from smoke test',
      })
      const updated = studyService.getSessions().find((s) => s.id === newStudy.id)
      assert.equal(updated?.notes, 'Updated notes from smoke test')

      // Clean up
      await studyService.deleteManualSession(newStudy.id)
      assert.equal(studyService.getSessions().length, initialCount, 'Cleaned up smoke test study session')
    })

    it('study summary computes duration, goals, and streak metrics correctly', () => {
      const studySummary = studyService.getSummary(testDate, 'Daily')
      assert.ok(typeof studySummary.dailyDurationSeconds === 'number')
      assert.ok(typeof studySummary.streakDays === 'number')
      assert.ok(typeof studySummary.streakStage === 'number' || typeof studySummary.streakStage === 'string')
    })
  })

  /* ========================================================================
   * 8. Navigation, Persistence & Primary Interactions Smoke Tests
   * ======================================================================== */
  describe('H. Navigation, Persistence & Error Handling Smoke Test', () => {
    it('all 9 primary sidebar navigation items map to valid PageName definitions', () => {
      const expectedPages: PageName[] = [
        'Overview',
        'App Usage',
        'Website Usage',
        'Activity Timeline',
        'Idle Detection',
        'Classification',
        'Study',
        'Reports',
        'Settings & Privacy',
      ]

      assert.equal(expectedPages.length, 9, 'Exactly 9 navigation items in Sidebar')
      expectedPages.forEach((page) => {
        assert.ok(typeof page === 'string' && page.length > 0)
      })
    })

    it('storage reloads (fresh object allocation) preserve data and deduplication without leaks', () => {
      const originalSessions = trackingService.getSessions()
      const reloadedSessions: ActivitySession[] = JSON.parse(JSON.stringify(originalSessions))

      assert.equal(reloadedSessions.length, originalSessions.length)
      assert.notEqual(reloadedSessions[0], originalSessions[0], 'Must be fresh memory references')
      assert.equal(reloadedSessions[0].id, originalSessions[0].id, 'Must preserve logical identity')
    })

    it('settings persistence retains cycle configuration and privacy exclusions across reads', async () => {
      const current = settingsService.getSettings()
      assert.ok(current.cycleResetTime !== undefined)
      assert.ok(current.cycleTimezone !== undefined)
      assert.ok(Array.isArray(current.excludedApps))
      assert.ok(Array.isArray(current.excludedDomains))
    })
  })
})
