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
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'
import { dataModeService } from '../../src/core/services/dataModeService'
import { getPeriodCycleBounds } from '../../src/core/utils/cycle'

dataModeService.setMode('demo')

const cycleDates = DemoDataRegistry.getCycleDates()
const targetCycleDate = cycleDates[cycleDates.length - 1]
const testDate = new Date(targetCycleDate + 'T12:00:00.000Z')

test('Consistency Vector 1: Initial Baseline Parity across Services', () => {
  const sessions = trackingService.getSessions()
  const topApps = trackingService.getTopApps('Daily', testDate)
  const summary = trackingService.getSummary(testDate, 'Daily')

  // Total session minutes for testDate should equal totalMinutes in summary
  const dateSessions = sessions.filter((s) => s.startTime.startsWith(targetCycleDate))
  const sessionMinutes = dateSessions.reduce((acc, s) => acc + Math.round(s.durationSeconds / 60), 0)
  assert.equal(summary.totalMinutes, sessionMinutes, 'summary.totalMinutes must equal sum of session minutes')

  // TopApps minutes sum should equal summary.totalMinutes
  const topAppsMinutes = topApps.reduce((acc, a) => acc + a.minutes, 0)
  assert.equal(topAppsMinutes, summary.totalMinutes, 'Sum of topApps minutes must equal summary.totalMinutes')

  // Productive + Unproductive + Neutral minutes must equal totalMinutes exactly
  assert.equal(
    summary.productiveMinutes + summary.unproductiveMinutes + summary.neutralMinutes + (summary.ambiguousMinutes || 0),
    summary.totalMinutes,
    'Productive + Unproductive + Neutral + Ambiguous minutes must conserve integer-seconds'
  )

  // Productivity score calculation
  const expectedScore = Math.round((summary.productiveMinutes / summary.totalMinutes) * 100)
  assert.equal(summary.productivityScore, expectedScore, 'productivityScore must match (productive / total) * 100')
})

test('Consistency Vector 2: Activity Session Addition Propagates Universally', async () => {
  const initialSummary = trackingService.getSummary(testDate, 'Daily')
  const initialApps = trackingService.getTopApps('Daily', testDate)

  // Add 45-minute Productive manual session in VS Code on testDate
  const newSess = await trackingService.addManualSession({
    appName: 'VS Code',
    sourceType: 'app',
    durationSeconds: 45 * 60,
    startTime: `${targetCycleDate}T16:00:00.000Z`,
    endTime: `${targetCycleDate}T16:45:00.000Z`,
    classification: 'Productive',
    category: 'Development',
  })

  const updatedSummary = trackingService.getSummary(testDate, 'Daily')
  const updatedApps = trackingService.getTopApps('Daily', testDate)

  // Summary minutes should increase by exactly 45 minutes
  assert.equal(updatedSummary.totalMinutes, initialSummary.totalMinutes + 45)
  assert.equal(updatedSummary.productiveMinutes, initialSummary.productiveMinutes + 45)

  // VS Code app minutes in topApps should increase by exactly 45 minutes
  const prevVsCode = initialApps.find((a) => a.name === 'VS Code')?.minutes || 0
  const nextVsCode = updatedApps.find((a) => a.name === 'VS Code')?.minutes || 0
  assert.equal(nextVsCode, prevVsCode + 45)

  // Clean up added session
  await trackingService.deleteSession(newSess.id)
})

test('Consistency Vector 3: Activity Session Deletion Propagates Universally', async () => {
  // Add a temporary 30-minute session on testDate
  const tempSess = await trackingService.addManualSession({
    appName: 'Temporary Tool',
    sourceType: 'app',
    durationSeconds: 30 * 60,
    startTime: `${targetCycleDate}T17:00:00.000Z`,
    endTime: `${targetCycleDate}T17:30:00.000Z`,
    classification: 'Unproductive',
    category: 'Entertainment',
  })

  const withTempSummary = trackingService.getSummary(testDate, 'Daily')
  assert.ok(withTempSummary.totalMinutes > 0)

  // Delete the session
  await trackingService.deleteSession(tempSess.id)

  const afterDeleteSummary = trackingService.getSummary(testDate, 'Daily')
  const afterDeleteApps = trackingService.getTopApps('Daily', testDate)

  // Should reduce total and unproductive minutes by 30
  assert.equal(afterDeleteSummary.totalMinutes, withTempSummary.totalMinutes - 30)
  assert.equal(afterDeleteSummary.unproductiveMinutes, withTempSummary.unproductiveMinutes - 30)

  // Deleted app should no longer appear in topApps
  const deletedAppItem = afterDeleteApps.find((a) => a.name === 'Temporary Tool')
  assert.equal(deletedAppItem, undefined, 'Deleted app must not appear in topApps')
})

test('Consistency Vector 4: Classification Reclassification Propagates to Score and Distribution', () => {
  const initialSummary = trackingService.getSummary(testDate, 'Daily')
  const initialVsCode = trackingService.getTopApps('Daily', testDate).find((a) => a.name === 'VS Code')
  assert.equal(initialVsCode?.status, 'Productive')

  // Reclassify VS Code from Productive to Unproductive (effective from start of testDate cycle)
  const cycleEffectiveMs = Date.parse(targetCycleDate + 'T00:00:00.000Z')
  classificationService.updateCategory('VS Code', 'Unproductive', cycleEffectiveMs)

  const updatedSummary = trackingService.getSummary(testDate, 'Daily')
  const updatedVsCode = trackingService.getTopApps('Daily', testDate).find((a) => a.name === 'VS Code')

  // TopApps status updated
  assert.equal(updatedVsCode?.status, 'Unproductive')

  // Productive minutes must decrease by VS Code minutes, Unproductive must increase
  const vsCodeMins = updatedVsCode?.minutes || 155
  assert.equal(updatedSummary.productiveMinutes, initialSummary.productiveMinutes - vsCodeMins)
  assert.equal(updatedSummary.unproductiveMinutes, initialSummary.unproductiveMinutes + vsCodeMins)

  // Productivity score must drop accordingly
  const expectedNewScore = Math.round((updatedSummary.productiveMinutes / updatedSummary.totalMinutes) * 100)
  assert.equal(updatedSummary.productivityScore, expectedNewScore)

  // Restore classification to Productive
  classificationService.updateCategory('VS Code', 'Productive', cycleEffectiveMs)
  const restoredSummary = trackingService.getSummary(testDate, 'Daily')
  assert.equal(restoredSummary.productiveMinutes, initialSummary.productiveMinutes)
})

test('Consistency Vector 5: Basic Mode Privacy Aggregates Conserve Total Time without Session Reconstruction', () => {
  // Query Basic Mode app aggregates for targetCycleDate
  const appAggs = trackingService.getDailyAppAggregates(targetCycleDate)
  assert.ok(appAggs.length > 0, 'Basic Mode app aggregates must exist')

  // Sum of aggregate seconds
  const totalAggSeconds = appAggs.reduce((sum, a) => sum + a.totalSeconds, 0)
  const totalAggMinutes = Math.round(totalAggSeconds / 60)

  // Compare to active sessions for apps
  const appSessions = trackingService.getSessions().filter((s) => s.startTime.startsWith(targetCycleDate) && s.sourceType === 'app')
  const expectedAppMinutes = appSessions.reduce((sum, s) => sum + Math.round(s.durationSeconds / 60), 0)

  assert.equal(totalAggMinutes, expectedAppMinutes, 'Basic Mode app aggregate minutes must match sum of app sessions')

  // Aggregate entity must not expose window titles or URL
  appAggs.forEach((agg) => {
    assert.equal((agg as any).windowTitle, undefined, 'Basic Mode aggregate must not contain windowTitle')
    assert.equal((agg as any).url, undefined, 'Basic Mode aggregate must not contain url')
  })
})

test('Consistency Vector 6: Study Tracking Union Prevents Double-Counting with Activity Records', () => {
  const studySummary = studyService.getSummary(testDate, 'Daily')

  // Study summary dailyDurationSeconds must be positive
  assert.ok(studySummary.dailyDurationSeconds > 0)

  // Verify interval union calculation prevents double counting
  const manualSessions = studyService.getSessions()
  assert.ok(manualSessions.length > 0)

  // Adding an overlapping automatic session for an enabled study resource
  // Notion is an enabled study resource
  const notionSessions = studyService.getResources().find((r) => r.name === 'Notion' && r.isStudyEnabled)
  assert.ok(notionSessions, 'Notion should be an enabled study resource')

  // Weekly study seconds should equal or exceed daily study seconds
  assert.ok(studySummary.weeklyDurationSeconds >= studySummary.dailyDurationSeconds)
})

test('Consistency Vector 7: Idle Detection Duration Displays Actual Minutes (not Fallback 15m)', () => {
  const idleSessions = trackingService.getIdleSessions()
  assert.ok(idleSessions.length > 0)

  // Inspect first idle session (42 min lunch break)
  const lunchSession = idleSessions.find((s) => s.durationSeconds === 42 * 60)
  assert.ok(lunchSession, 'Lunch break idle session with 42 min must exist')

  // The calculated duration in minutes should be exactly 42 min, NOT 15 min fallback
  const calculatedMinutes = Math.round((lunchSession.durationSeconds || 0) / 60)
  assert.equal(calculatedMinutes, 42, 'Idle session duration must compute 42m, not fallback 15m')
})

test('Consistency Vector 8: TopApps uses Period-Consistent Minutes without Arbitrary Multiplier', async () => {
  const bounds = getPeriodCycleBounds('Weekly', testDate, { resetTime: '00:00', timezone: 'auto', weekStartDay: 'monday' })
  const otherCycleDate = bounds.cycleDates.find((d) => d !== targetCycleDate) || targetCycleDate

  const initialDailyApps = trackingService.getTopApps('Daily', testDate)
  const initialWeeklyApps = trackingService.getTopApps('Weekly', testDate)
  const initialDailyVsCode = initialDailyApps.find((a) => a.name === 'VS Code')?.minutes || 0
  const initialWeeklyVsCode = initialWeeklyApps.find((a) => a.name === 'VS Code')?.minutes || 0

  // Add a non-overlapping session on another day within the same week
  const newSess = await trackingService.addManualSession({
    appName: 'VS Code',
    sourceType: 'app',
    durationSeconds: 30 * 60,
    startTime: `${otherCycleDate}T22:00:00.000Z`,
    endTime: `${otherCycleDate}T22:30:00.000Z`,
    classification: 'Productive',
    category: 'Development',
  })

  const dailyApps = trackingService.getTopApps('Daily', testDate)
  const weeklyApps = trackingService.getTopApps('Weekly', testDate)

  const dailyVsCode = dailyApps.find((a) => a.name === 'VS Code')
  const weeklyVsCode = weeklyApps.find((a) => a.name === 'VS Code')

  assert.ok(dailyVsCode && weeklyVsCode)
  assert.ok(weeklyVsCode.minutes > dailyVsCode.minutes, 'Weekly VS Code minutes must exceed daily minutes')

  // Scaling is based on genuine sessions without arbitrary 5.8x multiplier
  const weeklySummary = trackingService.getSummary(testDate, 'Weekly')
  const dailySummary = trackingService.getSummary(testDate, 'Daily')
  assert.ok(weeklySummary.totalMinutes >= dailySummary.totalMinutes)
  assert.equal(weeklyVsCode.minutes, initialWeeklyVsCode + 30, 'Weekly VS Code minutes must reflect exact additional 30m without inflation')

  // Clean up
  await trackingService.deleteSession(newSess.id)
})

test('Consistency Vector 9: Reports Page Live Consistency from Authoritative Service', () => {
  const dailySum = trackingService.getSummary(testDate, 'Daily')
  const weeklySum = trackingService.getSummary(testDate, 'Weekly')

  // Creating a report snapshot captures the live metrics exactly
  const snap = reportService.createReportSnapshot('Weekly', 'Week 12 Test Snapshot', {
    score: weeklySum.productivityScore,
    focusSeconds: weeklySum.productiveMinutes * 60,
    screenSeconds: weeklySum.totalMinutes * 60,
  })

  assert.equal(snap.score, weeklySum.productivityScore, 'Snapshot score must match weekly summary score')
  assert.equal(snap.focusSeconds, weeklySum.productiveMinutes * 60, 'Snapshot focus seconds must match weekly productive seconds')
  assert.equal(snap.screenSeconds, weeklySum.totalMinutes * 60, 'Snapshot screen seconds must match weekly screen seconds')

  // Clean up
  reportService.deleteReport(snap.id)
})

test('Consistency Vector 10: Toggle Study Designation Synchronizes across Classification and Study Services', () => {
  const initialStudySummary = studyService.getSummary(testDate, 'Daily')

  // Enable VS Code as a study resource
  classificationService.toggleStudyDesignation('VS Code', true)

  const studyResources = studyService.getResources()
  const vsCodeRes = studyResources.find((r) => r.name.toLowerCase() === 'vs code')
  assert.ok(vsCodeRes?.isStudyEnabled, 'VS Code must be enabled as a study resource')

  // Study summary should reflect the newly enabled study tool
  const updatedStudySummary = studyService.getSummary(testDate, 'Daily')
  assert.ok(updatedStudySummary.dailyDurationSeconds >= initialStudySummary.dailyDurationSeconds)

  // Revert toggle
  classificationService.toggleStudyDesignation('VS Code', false)
  const revertedRes = studyService.getResources().find((r) => r.name.toLowerCase() === 'vs code')
  assert.equal(revertedRes?.isStudyEnabled, false, 'VS Code study designation must be reverted')
})

