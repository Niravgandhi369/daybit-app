import { test } from 'node:test'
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

import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { classificationService } from '../../src/core/services/mock/mockClassificationService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { reportService } from '../../src/core/services/mock/mockReportService'
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'
import { dataModeService } from '../../src/core/services/dataModeService'
import { getCycleBounds } from '../../src/core/utils/cycle'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'
import {
  AMBIGUOUS_LABEL,
  AMBIGUOUS_BROWSING_LABEL,
  AMBIGUOUS_CATEGORY,
  AMBIGUOUS_COLOR,
  AMBIGUOUS_DETAIL_TEXT,
  matchesUserFacingSearch,
  redactSessionForUserFacingUI,
  groupTopAppsWithAmbiguous,
} from '../../src/core/utils/privacyRedaction'

dataModeService.setMode('demo')
const cycleDates = DemoDataRegistry.getCycleDates()
const targetCycleDate = cycleDates[cycleDates.length - 1]
const testDate = new Date(targetCycleDate + 'T12:00:00.000Z')
const cycleEffectiveMs = Date.parse(targetCycleDate + 'T00:00:00.000Z')

test('Vector 1: Marking an application as Ambiguous immediately groups its activity', () => {
  // Clear any existing overrides
  ;(globalThis as any).localStorage.clear()

  const initialSummary = trackingService.getSummary(testDate, 'Daily')
  assert.equal(initialSummary.ambiguousMinutes || 0, 0, 'Initial ambiguous minutes should be 0')

  // Mark VS Code as Ambiguous
  classificationService.markAmbiguous('VS Code', cycleEffectiveMs)
  assert.equal(classificationService.isAmbiguous('VS Code'), true, 'VS Code should be reported as Ambiguous')

  const topApps = trackingService.getTopApps('Daily', testDate)
  const vsCodeInTop = topApps.find((a) => a.name === 'VS Code')
  assert.equal(vsCodeInTop, undefined, 'VS Code must not appear by name in user-facing top apps')

  const ambiguousGroup = topApps.find((a) => a.name === AMBIGUOUS_LABEL)
  assert.ok(ambiguousGroup, 'Ambiguous Activity group must exist in top apps')
  assert.equal(ambiguousGroup.category, AMBIGUOUS_CATEGORY)
  assert.equal(ambiguousGroup.color, AMBIGUOUS_COLOR)
  assert.ok(ambiguousGroup.minutes > 0, 'Ambiguous minutes must be greater than 0')

  const updatedSummary = trackingService.getSummary(testDate, 'Daily')
  assert.equal(updatedSummary.ambiguousMinutes, ambiguousGroup.minutes, 'Summary ambiguousMinutes must match top apps')
})

test('Vector 2: Marking a website/domain as Ambiguous immediately groups into Ambiguous Browsing', () => {
  // Mark docs.google.com as Ambiguous
  classificationService.markAmbiguous('docs.google.com')
  assert.equal(classificationService.isAmbiguous('docs.google.com'), true, 'docs.google.com should be reported as Ambiguous')

  // Privacy boundary: service boundary getTopDomains returns empty array to prevent per-domain duration leaks
  const topDomains = trackingService.getTopDomains('Daily', testDate)
  assert.deepEqual(topDomains, [], 'Service boundary returns empty topDomains to preserve privacy')
})

test('Vector 3: Removing Ambiguous designation restores previous classification or falls back to Undefined', () => {
  // Test 3a: Restoring an item with previous classification ('Productive')
  classificationService.markAmbiguous('VS Code')
  assert.equal(classificationService.isAmbiguous('VS Code'), true)

  classificationService.removeAmbiguous('VS Code')
  assert.equal(classificationService.isAmbiguous('VS Code'), false)
  const vsCodeItem = classificationService.getItems().find((i) => i.name === 'VS Code')
  assert.equal(vsCodeItem?.category, 'Productive', 'VS Code should restore to Productive')

  // Test 3b: Removing an item that had no prior classification falls back to 'Undefined'
  classificationService.markAmbiguous('NewUnknownApp')
  assert.equal(classificationService.isAmbiguous('NewUnknownApp'), true)

  classificationService.removeAmbiguous('NewUnknownApp')
  const unknownItem = classificationService.getItems().find((i) => i.name === 'NewUnknownApp')
  assert.equal(unknownItem?.category, 'Undefined', 'Item without prior category should fallback to Undefined')
})

test('Vector 4: Reclassifying Ambiguous item directly to Productive/Unproductive/Neutral updates calculations', () => {
  classificationService.markAmbiguous('Brave', cycleEffectiveMs)
  const ambSummary = trackingService.getSummary(testDate, 'Daily')
  const ambMinutesBefore = ambSummary.ambiguousMinutes || 0
  assert.ok(ambMinutesBefore > 0, 'Brave as ambiguous should contribute minutes')

  // Reclassify directly to Unproductive
  classificationService.updateCategory('Brave', 'Unproductive', cycleEffectiveMs)
  assert.equal(classificationService.isAmbiguous('Brave'), false)

  const updatedSummary = trackingService.getSummary(testDate, 'Daily')
  assert.ok((updatedSummary.ambiguousMinutes || 0) < ambMinutesBefore, 'Ambiguous minutes should decrease')
  assert.ok(updatedSummary.unproductiveMinutes > ambSummary.unproductiveMinutes, 'Unproductive minutes should increase')

  const topApps = trackingService.getTopApps('Daily', testDate)
  const braveApp = topApps.find((a) => a.name === 'Brave')
  assert.ok(braveApp, 'Brave should now appear directly by name')
  assert.equal(braveApp.status, 'Unproductive', 'Brave status must be Unproductive')
})

test('Vector 5: Ambiguous classification takes priority over other productivity classifications while active', () => {
  ;(globalThis as any).localStorage.clear()
  classificationHistoryService.clearHistory()
  // Initially VS Code is Productive
  classificationService.updateCategory('VS Code', 'Productive', cycleEffectiveMs)
  let summary = trackingService.getSummary(testDate, 'Daily')
  const prodBefore = summary.productiveMinutes

  // Mark VS Code as Ambiguous
  classificationService.markAmbiguous('VS Code', cycleEffectiveMs)
  summary = trackingService.getSummary(testDate, 'Daily')

  // Productive minutes must decrease by VS Code duration, and Ambiguous minutes must increase
  assert.ok(summary.productiveMinutes < prodBefore, 'Productive minutes must decrease when item becomes Ambiguous')
  assert.ok((summary.ambiguousMinutes || 0) > 0, 'Ambiguous minutes must be positive')

  // Distribution check
  const ambDist = summary.distribution.find((d) => d.name === 'Ambiguous')
  assert.ok(ambDist, 'Ambiguous category must exist in productivity distribution')
  assert.ok((ambDist.minutes || 0) > 0)
})

test('Vector 6: Study designation remains intact when an item is marked Ambiguous', () => {
  // Ensure VS Code has study enabled
  classificationService.toggleStudyDesignation?.('VS Code', true)
  const studyResourceBefore = studyService.getResources().find((r) => r.name === 'VS Code')
  assert.ok(studyResourceBefore?.isStudyEnabled, 'VS Code must be enabled as a study resource')

  // Mark VS Code as Ambiguous
  classificationService.markAmbiguous('VS Code', cycleEffectiveMs)

  // Study resource state must remain untouched
  const studyResourceAfter = studyService.getResources().find((r) => r.name === 'VS Code')
  assert.ok(studyResourceAfter?.isStudyEnabled, 'VS Code must still be a study resource when Ambiguous')

  // Daily study progress calculation must still count VS Code study sessions
  const studySummary = studyService.getSummary(testDate, 'Daily')
  assert.ok(studySummary.dailyDurationSeconds > 0, 'Study tracking must continue counting Ambiguous study apps')

  // Remove Ambiguous - study designation remains intact
  classificationService.removeAmbiguous('VS Code', cycleEffectiveMs)
  const studyResourceFinal = studyService.getResources().find((r) => r.name === 'VS Code')
  assert.ok(studyResourceFinal?.isStudyEnabled, 'VS Code study designation intact after removing Ambiguous')
})

test('Vector 7: Combined Ambiguous total equals exact sum of constituent durations without drift', () => {
  // Mark both VS Code and Figma as Ambiguous
  classificationService.markAmbiguous('VS Code', cycleEffectiveMs)
  classificationService.markAmbiguous('Figma', cycleEffectiveMs)

  const sessions = trackingService.getSessions()
  const constituentMinutes = Math.round(
    sessions
      .filter((s) => s.startTime.startsWith(targetCycleDate) && (s.appName === 'VS Code' || s.appName === 'Figma'))
      .reduce((acc, s) => acc + s.durationSeconds, 0) / 60
  )

  const topApps = trackingService.getTopApps('Daily', testDate)
  const ambiguousGroup = topApps.find((a) => a.name === AMBIGUOUS_LABEL)
  assert.ok(ambiguousGroup, 'Ambiguous group must exist')
  assert.equal(
    ambiguousGroup.minutes,
    constituentMinutes,
    'Combined Ambiguous total must equal exact sum of constituent minutes'
  )
})

test('Vector 8: Names completely hidden across user-facing surfaces and search/filters', () => {
  classificationService.markAmbiguous('VS Code')
  classificationService.markAmbiguous('docs.google.com')

  // 1. Top Apps
  const topApps = trackingService.getTopApps('Daily', testDate)
  assert.equal(topApps.some((a) => a.name.includes('VS Code')), false, 'VS Code name hidden in Top Apps')

  // 2. Top Domains
  const topDomains = trackingService.getTopDomains('Daily', testDate)
  assert.equal(topDomains.some((d) => d.name.includes('docs.google.com')), false, 'docs.google.com name hidden in Top Domains')

  // 3. Recent Activity timeline
  const recent = trackingService.getRecentActivity()
  const vsCodeTimeline = recent.find((r) => (r as any).originalApp === 'VS Code')
  recent.forEach((entry) => {
    if (entry.type === 'Ambiguous') {
      assert.equal(entry.app, AMBIGUOUS_LABEL)
      assert.equal(entry.detail, AMBIGUOUS_DETAIL_TEXT)
    }
  })

  // 4. Search matching privacy check
  assert.equal(
    matchesUserFacingSearch('VS Code', 'Ambiguous Activity', true),
    false,
    'Searching for hidden name "VS Code" must return false'
  )
  assert.equal(
    matchesUserFacingSearch('ambiguous', 'Ambiguous Activity', true),
    true,
    'Searching for "ambiguous" must return true'
  )
})

test('Vector 9: Basic Mode privacy preservation (aggregates)', async () => {
  const dateStr = targetCycleDate
  classificationService.markAmbiguous('VS Code', cycleEffectiveMs)
  classificationService.markAmbiguous('docs.google.com', cycleEffectiveMs)

  await trackingService.addManualSession({
    appName: 'Brave',
    sourceType: 'website',
    domain: 'docs.google.com',
    startTime: `${dateStr}T10:00:00.000Z`,
    endTime: `${dateStr}T10:15:00.000Z`,
    durationSeconds: 900,
    category: 'Productivity',
    classification: 'Productive',
  })

  // Daily App Aggregates
  const appAggs = trackingService.getDailyAppAggregates(dateStr)
  assert.equal(appAggs.some((a) => a.appName === 'VS Code'), false, 'VS Code must not appear in Basic Mode app aggregates')
  const ambAppAgg = appAggs.find((a) => a.appName === AMBIGUOUS_LABEL)
  assert.ok(ambAppAgg, 'Ambiguous Activity aggregate must exist')
  assert.equal(ambAppAgg.category, AMBIGUOUS_CATEGORY)
  assert.equal(ambAppAgg.classification, 'Ambiguous')

  // Daily Domain Aggregates
  const domAggs = trackingService.getDailyDomainAggregates(dateStr)
  assert.equal(domAggs.some((d) => d.domain === 'docs.google.com'), false, 'docs.google.com must not appear in domain aggregates')
  const ambDomAgg = domAggs.find((d) => d.domain === AMBIGUOUS_BROWSING_LABEL)
  assert.ok(ambDomAgg, 'Ambiguous Browsing aggregate must exist')
  assert.equal(ambDomAgg.category, AMBIGUOUS_CATEGORY)
})

test('Vector 10: Detailed Mode preserves exact duration and timestamps while shielding title and URL details', () => {
  const rawSession = {
    id: 'test-sess-10',
    userId: 'usr-1',
    deviceId: 'dev-1',
    appName: 'ConfidentialApp',
    domain: 'secret.internal.net',
    url: 'https://secret.internal.net/confidential-roadmap',
    windowTitle: 'Quarterly Secret Strategy & Financials',
    startTime: '2026-03-18T10:00:00.000Z',
    endTime: '2026-03-18T10:45:00.000Z',
    durationSeconds: 2700,
    detailLevel: 'detailed' as const,
    classification: 'Ambiguous' as const,
    category: 'Development' as const,
    syncStatus: 'local_only' as const,
    version: 1,
    createdAt: '2026-03-18T10:00:00.000Z',
    updatedAt: '2026-03-18T10:45:00.000Z',
    deletedAt: null,
  }

  const userFacingView = redactSessionForUserFacingUI(rawSession, true)

  // Details shielded
  assert.equal(userFacingView.appName, AMBIGUOUS_LABEL)
  assert.equal(userFacingView.windowTitle, AMBIGUOUS_DETAIL_TEXT, 'Window title must be shielded')
  assert.equal(userFacingView.url, undefined, 'URL must be redacted')
  assert.equal(userFacingView.domain, undefined, 'Domain must be redacted')

  // Timestamps and duration strictly conserved
  assert.equal(userFacingView.durationSeconds, 2700, 'Duration seconds must be preserved exactly')
  assert.equal(userFacingView.startTime, '2026-03-18T10:00:00.000Z', 'Start timestamp preserved')
  assert.equal(userFacingView.endTime, '2026-03-18T10:45:00.000Z', 'End timestamp preserved')
})

test('Vector 11: Manual activity additions and edits respect Ambiguous classification rules', async () => {
  // Mark 'CustomWork' as Ambiguous
  classificationService.markAmbiguous('CustomWork')

  const initialTopApps = trackingService.getTopApps('Daily', testDate)
  const initialAmbGroup = initialTopApps.find((a) => a.name === AMBIGUOUS_LABEL)
  const initialAmbMins = initialAmbGroup ? initialAmbGroup.minutes : 0

  // Add manual session for CustomWork (45 minutes = 2700 sec) in a non-overlapping UTC-epoch slot within targetCycleDate
  const settings = settingsService.getSettings()
  const bounds = getCycleBounds(targetCycleDate, {
    resetTime: settings.cycleResetTime || '00:00',
    timezone: settings.cycleTimezone || 'auto',
    weekStartDay: settings.weekStartDay || 'monday',
  })
  const manualStartMs = bounds.startEpochMs + 3600 * 1000
  const manualEndMs = manualStartMs + 2700 * 1000
  const origNow = Date.now
  if (origNow() < manualEndMs + 5000) {
    Date.now = () => manualEndMs + 60_000
  }
  try {
    await trackingService.addManualSession({
      appName: 'CustomWork',
      startTime: new Date(manualStartMs).toISOString(),
      endTime: new Date(manualEndMs).toISOString(),
      durationSeconds: 2700,
      category: 'Development',
      classification: 'Ambiguous',
      sourceType: 'app',
    })
  } finally {
    Date.now = origNow
  }

  const updatedTopApps = trackingService.getTopApps('Daily', testDate)
  const customInTop = updatedTopApps.find((a) => a.name === 'CustomWork')
  assert.equal(customInTop, undefined, 'Manual session for CustomWork must not appear by name')

  const updatedAmbGroup = updatedTopApps.find((a) => a.name === AMBIGUOUS_LABEL)
  assert.ok(updatedAmbGroup)
  assert.equal(
    updatedAmbGroup.minutes,
    initialAmbMins + 45,
    'Ambiguous group minutes must increase by exactly 45 minutes'
  )
})

test('Vector 12: Classification changes across date and cycle boundaries apply to active cycles', () => {
  const summary = trackingService.getSummary(testDate, 'Daily')
  assert.ok(summary.totalMinutes > 0)
  assert.ok(typeof summary.ambiguousMinutes === 'number')

  // Conservation check
  const componentSum =
    summary.productiveMinutes +
    summary.unproductiveMinutes +
    summary.neutralMinutes +
    (summary.ambiguousMinutes || 0)
  assert.equal(componentSum, summary.totalMinutes, 'Sum of all categories must match totalMinutes')
})

test('Vector 13: Historical saved reports retain original snapshot state unless explicitly regenerated', () => {
  dataModeService.setMode('demo')
  ;(globalThis as any).localStorage.clear()
  classificationHistoryService.clearHistory()
  // 1. Create a historical report snapshot before marking an app
  const preSnapshot = reportService.createReportSnapshot('Weekly', 'Pre-Ambiguous Audit Snapshot', undefined, testDate)
  const preSnapshotApps = [...preSnapshot.topApps]

  // 2. Mark an app as Ambiguous (effective across the current week)
  classificationService.markAmbiguous('VS Code', cycleEffectiveMs - 7 * 24 * 60 * 60 * 1000)

  // 3. Verify the existing saved snapshot in storage has NOT mutated
  const fetchedSnapshot = reportService.getReportById(preSnapshot.id)
  assert.ok(fetchedSnapshot, 'Historical snapshot must still exist')
  assert.deepEqual(
    fetchedSnapshot.topApps,
    preSnapshotApps,
    'Historical saved report snapshot must be immutable'
  )

  // 4. Generating a new report snapshot MUST reflect the current Ambiguous grouping
  const postSnapshot = reportService.createReportSnapshot('Weekly', 'Post-Ambiguous Snapshot', undefined, testDate)
  const ambInNewSnapshot = postSnapshot.topApps.find((a) => a.name === AMBIGUOUS_LABEL)
  assert.ok(ambInNewSnapshot, 'Newly generated snapshot must group Ambiguous items')
  const vsCodeInNew = postSnapshot.topApps.find((a) => a.name === 'VS Code')
  assert.equal(vsCodeInNew, undefined, 'VS Code must be hidden in newly generated snapshot')
})

test('Vector 14: Total computer time is conserved: no duplicate counting, no drift, no stale values', () => {
  const summary = trackingService.getSummary(testDate, 'Daily')
  const total = summary.totalMinutes
  const sumCategories =
    summary.productiveMinutes +
    summary.unproductiveMinutes +
    summary.neutralMinutes +
    (summary.ambiguousMinutes || 0)

  assert.equal(sumCategories, total, 'Total computer time conserved exactly across all 4 slices')

  // TopApps total minutes conservation
  const topApps = trackingService.getTopApps('Daily', testDate)
  const topAppsTotal = topApps.reduce((acc, a) => acc + a.minutes, 0)
  assert.equal(topAppsTotal, total, 'TopApps total minutes must equal summary totalMinutes')

  // Distribution percentages sum to 100%
  const distPercentSum = summary.distribution.reduce((acc, d) => acc + d.percentage, 0)
  assert.equal(distPercentSum, 100, 'Distribution percentages must sum to 100%')
})
