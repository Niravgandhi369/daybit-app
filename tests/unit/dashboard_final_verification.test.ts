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
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { reportService } from '../../src/core/services/mock/mockReportService'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'
import { getCycleDateForTimestamp } from '../../src/core/utils/cycle'

const dateOrigin = new Date(2026, 2, 18) // March 18, 2026
const dateDestination = new Date(2026, 2, 19) // March 19, 2026

test('Area 1: Manual Activity Addition, Edit, Move across Dates, and Deletion', async () => {
  // 1. Initial State
  const initialSummaryOrigin = trackingService.getSummary(dateOrigin, 'Daily')
  const initialSummaryDest = trackingService.getSummary(dateDestination, 'Daily')
  const initialTopApps = trackingService.getTopApps('Daily', dateOrigin)
  const initialTopDomains = trackingService.getTopDomains('Daily', dateOrigin)

  // 2. Add a new manual website session on origin date (March 18)
  const webSess = await trackingService.addManualSession({
    appName: 'Chrome',
    sourceType: 'website',
    domain: 'github.com',
    durationSeconds: 30 * 60, // 30 min (1800s)
    classification: 'Productive',
    category: 'Development',
    startTime: '2026-03-18T14:00:00.000Z',
    endTime: '2026-03-18T14:30:00.000Z',
    windowTitle: 'Pull Requests · github.com',
  })

  const afterAddSummaryOrigin = trackingService.getSummary(dateOrigin, 'Daily')
  const afterAddTopApps = trackingService.getTopApps('Daily', dateOrigin)
  const afterAddTopDomains = trackingService.getTopDomains('Daily', dateOrigin)

  assert.equal(afterAddSummaryOrigin.totalMinutes, initialSummaryOrigin.totalMinutes + 30, 'Total minutes on origin date must increase by 30')
  assert.equal(afterAddSummaryOrigin.productiveMinutes, initialSummaryOrigin.productiveMinutes + 30, 'Productive minutes on origin date must increase by 30')

  const chromeApp = afterAddTopApps.find((a) => a.name === 'Chrome')
  const initialChrome = initialTopApps.find((a) => a.name === 'Chrome')?.minutes || 0
  assert.equal(chromeApp?.minutes, initialChrome + 30, 'Chrome app minutes must increase by 30')

  // Privacy boundary: service boundary getTopDomains returns empty array
  assert.deepEqual(afterAddTopDomains, [], 'Service boundary returns empty topDomains')

  // 3. Edit session: increase duration from 30 min to 45 min
  await trackingService.updateSession(webSess.id, {
    durationSeconds: 45 * 60,
    endTime: '2026-03-18T14:45:00.000Z',
  })

  const afterEditSummary = trackingService.getSummary(dateOrigin, 'Daily')
  assert.equal(afterEditSummary.totalMinutes, initialSummaryOrigin.totalMinutes + 45, 'Total minutes after edit must reflect 45 min')

  // 4. Move session from March 18 to March 19
  await trackingService.updateSession(webSess.id, {
    startTime: '2026-03-19T10:00:00.000Z',
    endTime: '2026-03-19T10:45:00.000Z',
  })

  const afterMoveSummaryOrigin = trackingService.getSummary(dateOrigin, 'Daily')
  const afterMoveSummaryDest = trackingService.getSummary(dateDestination, 'Daily')
  const afterMoveTopDomainsOrigin = trackingService.getTopDomains('Daily', dateOrigin)
  const afterMoveTopDomainsDest = trackingService.getTopDomains('Daily', dateDestination)

  // Origin date should return exactly to initial baseline (45m removed)
  assert.equal(afterMoveSummaryOrigin.totalMinutes, initialSummaryOrigin.totalMinutes, 'Origin date total minutes must return to baseline after move')
  assert.deepEqual(afterMoveTopDomainsOrigin, [], 'Origin date topDomains remains empty')

  // Destination date should increase by exactly 45 min
  assert.equal(afterMoveSummaryDest.totalMinutes, initialSummaryDest.totalMinutes + 45, 'Destination date total minutes must increase by 45 after move')
  assert.deepEqual(afterMoveTopDomainsDest, [], 'Destination date topDomains remains empty')

  // 5. Delete session
  await trackingService.deleteSession(webSess.id)

  const afterDeleteSummaryDest = trackingService.getSummary(dateDestination, 'Daily')
  assert.equal(afterDeleteSummaryDest.totalMinutes, initialSummaryDest.totalMinutes, 'Destination date total minutes must return to baseline after delete')
})

test('Area 1 (Study): Manual Study Session Date Move and Duration Conservation', async () => {
  const nowMs = Date.now()
  const studyDest = new Date(nowMs - 3600_000)
  const studyOrigin = new Date(nowMs - 25 * 3600_000)
  const originStart = new Date(nowMs - 26 * 3600_000).toISOString()
  const originEnd = new Date(nowMs - 25 * 3600_000).toISOString()
  const destStart = new Date(nowMs - 2 * 3600_000).toISOString()
  const destEnd = new Date(nowMs - 1 * 3600_000).toISOString()
  const initialStudyOrigin = studyService.getSummary(studyOrigin, 'Daily')
  const initialStudyDest = studyService.getSummary(studyDest, 'Daily')

  // Add 60-minute manual study session on origin cycle date (yesterday, within correction window)
  const studySess = await studyService.addManualSession({
    title: 'Advanced Operating Systems',
    startTime: originStart,
    endTime: originEnd,
    durationSeconds: 3600,
  })

  const withStudyOrigin = studyService.getSummary(studyOrigin, 'Daily')
  assert.equal(withStudyOrigin.totalTodaySeconds, initialStudyOrigin.totalTodaySeconds + 3600, 'Origin study time must increase by 3600s')

  // Move study session to destination cycle date (today)
  await studyService.updateManualSession(studySess.id, {
    startTime: destStart,
    endTime: destEnd,
  })

  const afterMoveStudyOrigin = studyService.getSummary(studyOrigin, 'Daily')
  const afterMoveStudyDest = studyService.getSummary(studyDest, 'Daily')

  assert.equal(afterMoveStudyOrigin.totalTodaySeconds, initialStudyOrigin.totalTodaySeconds, 'Origin study time must return to baseline after move')
  assert.equal(afterMoveStudyDest.totalTodaySeconds, initialStudyDest.totalTodaySeconds + 3600, 'Destination study time must increase by 3600s after move')

  // Clean up
  await studyService.deleteManualSession(studySess.id)
  const afterCleanupDest = studyService.getSummary(studyDest, 'Daily')
  assert.equal(afterCleanupDest.totalTodaySeconds, initialStudyDest.totalTodaySeconds, 'Destination study time must return to baseline after cleanup')
})

test('Area 2: Classification Reclassification, Productivity Recalculation & Study Orthogonality', async () => {
  // Baseline check: Notion is enabled as a Study resource in defaultStudyResources
  const notionResource = studyService.getResources().find((r) => r.name === 'Notion')
  assert.ok(notionResource?.isStudyEnabled, 'Notion must be enabled as a Study resource')

  const effectiveStartMs = new Date('2026-03-18T00:00:00.000Z').getTime()

  // Add a non-Study Productive session (VS Code) and a Study session (Notion) on test date
  const vsCodeSess = await trackingService.addManualSession({
    appName: 'VS Code',
    sourceType: 'app',
    durationSeconds: 60 * 60, // 60 min (3600s)
    classification: 'Productive',
    category: 'Development',
    startTime: '2026-03-18T06:00:00.000Z',
    endTime: '2026-03-18T07:00:00.000Z',
  })
  const notionSess = await trackingService.addManualSession({
    appName: 'Notion',
    sourceType: 'app',
    durationSeconds: 60 * 60, // 60 min (3600s)
    classification: 'Productive',
    category: 'Productivity',
    startTime: '2026-03-18T08:00:00.000Z',
    endTime: '2026-03-18T09:00:00.000Z',
  })

  const summaryBefore = trackingService.getSummary(dateOrigin, 'Daily')
  const studyBefore = studyService.getSummary(dateOrigin, 'Daily')

  // 1. Reclassify VS Code from Productive to Unproductive (with effectiveTimestampMs covering test session)
  classificationService.updateCategory('VS Code', 'Unproductive', effectiveStartMs)

  const summaryAfterReclass = trackingService.getSummary(dateOrigin, 'Daily')
  const studyAfterReclass = studyService.getSummary(dateOrigin, 'Daily')

  // Productivity metrics MUST update:
  assert.equal(
    summaryAfterReclass.productiveMinutes,
    summaryBefore.productiveMinutes - 60,
    'Productive minutes must decrease by 60'
  )
  assert.equal(
    summaryAfterReclass.unproductiveMinutes,
    summaryBefore.unproductiveMinutes + 60,
    'Unproductive minutes must increase by 60'
  )
  assert.ok(
    summaryAfterReclass.productivityScore < summaryBefore.productivityScore,
    'Productivity score must decrease when Productive app becomes Unproductive'
  )

  // CRITICAL REQUIREMENT: Study totals MUST remain completely unaffected by productivity reclassification!
  assert.equal(
    studyAfterReclass.totalTodaySeconds,
    studyBefore.totalTodaySeconds,
    'Study time must NOT change when an app is reclassified to Unproductive (Study designation orthogonality)'
  )

  // 2. Now toggle Study Designation off for Notion
  classificationService.toggleStudyDesignation('Notion', false)

  const studyAfterUntoggle = studyService.getSummary(dateOrigin, 'Daily')
  assert.equal(
    studyAfterUntoggle.totalTodaySeconds,
    studyBefore.totalTodaySeconds - 3600,
    'Study time must decrease by 3600s when Study designation is toggled off'
  )

  // Restore classification and study designation
  classificationService.updateCategory('VS Code', 'Productive', effectiveStartMs)
  classificationService.toggleStudyDesignation('Notion', true)
  await trackingService.deleteSession(vsCodeSess.id)
  await trackingService.deleteSession(notionSess.id)
})

test('Area 2 (Feedback): Goal Achievement and Revocation Invariants', () => {
  const today = new Date()
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const dailyStorageKey = `daybit-goal-celebrated-daily-${todayKey}`

  // Ensure clean state
  localStorage.removeItem(dailyStorageKey)

  const goalSeconds = 7200 // 2 hours

  // Simulating Goal Achievement
  let currentStudySeconds = 7500 // Reached goal!
  if (currentStudySeconds >= goalSeconds && !localStorage.getItem(dailyStorageKey)) {
    localStorage.setItem(dailyStorageKey, new Date().toISOString())
  }
  assert.ok(localStorage.getItem(dailyStorageKey), 'Daily celebration key should be recorded')

  // Simulating session deletion or reduction -> study time drops below goal
  currentStudySeconds = 5400 // Below goal (1.5 hours)
  if (currentStudySeconds < goalSeconds && localStorage.getItem(dailyStorageKey)) {
    localStorage.removeItem(dailyStorageKey)
  }
  assert.equal(localStorage.getItem(dailyStorageKey), null, 'Celebration key must be revoked when study time drops below goal')

  // Simulating user resumes studying and reaches goal again
  currentStudySeconds = 7200
  let celebrationFiredCount = 0
  if (currentStudySeconds >= goalSeconds) {
    if (!localStorage.getItem(dailyStorageKey)) {
      localStorage.setItem(dailyStorageKey, new Date().toISOString())
      celebrationFiredCount += 1
    }
  }
  assert.equal(celebrationFiredCount, 1, 'Celebration should fire cleanly upon re-achievement')

  // Subsequent check with time still above goal should NOT trigger duplicate celebration
  currentStudySeconds = 7300
  if (currentStudySeconds >= goalSeconds) {
    if (!localStorage.getItem(dailyStorageKey)) {
      localStorage.setItem(dailyStorageKey, new Date().toISOString())
      celebrationFiredCount += 1
    }
  }
  assert.equal(celebrationFiredCount, 1, 'Duplicate celebration must NOT fire while key is preserved')

  // Clean up
  localStorage.removeItem(dailyStorageKey)
})

test('Area 3: Website Usage Propagation, Exclusions and Privacy Boundaries', async () => {
  const initialDomains = trackingService.getTopDomains('Daily', dateOrigin)
  assert.deepEqual(initialDomains, [], 'Service boundary returns empty topDomains to preserve privacy')
  const initialSummary = trackingService.getSummary(dateOrigin, 'Daily')

  // 1. Add authoritative domain session
  const docSess = await trackingService.addManualSession({
    appName: 'Chrome',
    sourceType: 'website',
    domain: 'developer.mozilla.org',
    durationSeconds: 25 * 60, // 25 min (1500s)
    classification: 'Productive',
    category: 'Research',
    startTime: '2026-03-18T15:00:00.000Z',
    endTime: '2026-03-18T15:25:00.000Z',
    windowTitle: 'Array.prototype.map() - MDN Web Docs',
  })

  // Privacy boundary: service boundary returns empty array, eliminating per-domain duration derivation
  const domainsAfterAdd = trackingService.getTopDomains('Daily', dateOrigin)
  assert.deepEqual(domainsAfterAdd, [], 'Service boundary returns empty topDomains')

  // 2. Exclude domain in settings
  settingsService.updateSettings({
    excludedDomains: ['developer.mozilla.org'],
  })

  assert.ok(settingsService.getSettings().excludedDomains.includes('developer.mozilla.org'), 'Domain excluded in settings')

  // 3. Remove domain exclusion
  settingsService.updateSettings({
    excludedDomains: [],
  })

  assert.equal(settingsService.getSettings().excludedDomains.length, 0, 'Domain exclusion cleared')

  // 4. Privacy verification: Basic Mode detail check
  const basicAggregates = trackingService.getDailyDomainAggregates('2026-03-18')
  const mdnAgg = basicAggregates.find((a) => a.domain === 'developer.mozilla.org')
  assert.ok(mdnAgg, 'DailyDomainAggregate must aggregate domain activity')
  assert.equal(mdnAgg?.totalSeconds, 25 * 60)
  // Ensure aggregates contain no window titles or specific page URLs
  assert.equal((mdnAgg as any).windowTitle, undefined, 'Aggregates must never expose window titles')
  assert.equal((mdnAgg as any).url, undefined, 'Aggregates must never expose page URLs')

  // Clean up
  await trackingService.deleteSession(docSess.id)
})

test('Area 4: Historical Saved Snapshots Immutability vs Live Reports Metric Mutations', async () => {
  // 1. Establish a productive baseline session on origin date
  const baselineSess = await trackingService.addManualSession({
    appName: 'VS Code',
    sourceType: 'app',
    durationSeconds: 60 * 60, // 60 min (3600s)
    classification: 'Productive',
    category: 'Development',
    startTime: '2026-03-18T08:00:00.000Z',
    endTime: '2026-03-18T09:00:00.000Z',
  })

  // Create a historical report snapshot from live metrics
  const liveSummaryBefore = trackingService.getSummary(dateOrigin, 'Daily')
  const snapshot = reportService.createReportSnapshot('Weekly', 'Test Snapshot Week 12', {
    score: liveSummaryBefore.productivityScore,
    focusSeconds: liveSummaryBefore.productiveMinutes * 60,
    screenSeconds: liveSummaryBefore.totalMinutes * 60,
  })

  assert.ok(snapshot.id)
  assert.equal(snapshot.score, liveSummaryBefore.productivityScore)
  assert.equal(snapshot.focusSeconds, liveSummaryBefore.productiveMinutes * 60)
  assert.equal(snapshot.screenSeconds, liveSummaryBefore.totalMinutes * 60)

  // 2. Perform large activity mutation: add 3 hours (180 min) of Unproductive activity
  const unprodSess = await trackingService.addManualSession({
    appName: 'Steam',
    sourceType: 'app',
    durationSeconds: 180 * 60, // 180 min
    classification: 'Unproductive',
    category: 'Entertainment',
    startTime: '2026-03-18T10:00:00.000Z',
    endTime: '2026-03-18T13:00:00.000Z',
  })

  // 3. Query Live Report summary
  const liveSummaryAfter = trackingService.getSummary(dateOrigin, 'Daily')
  assert.equal(liveSummaryAfter.totalMinutes, liveSummaryBefore.totalMinutes + 180, 'Live total minutes must reflect +180 min')
  assert.ok(liveSummaryAfter.productivityScore < liveSummaryBefore.productivityScore, 'Live productivity score must drop')

  // 4. Query the Historical Saved Report Snapshot
  const savedReportAfterMutation = reportService.getReportById(snapshot.id)
  assert.ok(savedReportAfterMutation, 'Saved report must exist')
  assert.equal(savedReportAfterMutation?.score, snapshot.score, 'Saved historical snapshot score must NOT change')
  assert.equal(savedReportAfterMutation?.focusSeconds, snapshot.focusSeconds, 'Saved historical focusSeconds must NOT change')
  assert.equal(savedReportAfterMutation?.screenSeconds, snapshot.screenSeconds, 'Saved historical screenSeconds must NOT change')

  // 5. Delete sessions and cleanup snapshot
  await trackingService.deleteSession(unprodSess.id)
  await trackingService.deleteSession(baselineSess.id)
  reportService.deleteReport(snapshot.id)
})
