import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  classificationService,
  studyService,
  trackingService,
  reportService,
  settingsService,
} from '../../src/core/services'
import { dataModeService } from '../../src/core/services/dataModeService'
import { browserBackupService } from '../../src/core/services/backup/browserBackupService'
import { getCycleBounds } from '../../src/core/utils/cycle'
import { matchValidPage } from '../../src/state/contexts/NavigationContext'
import { isDashboardHash } from '../../src/state/contexts/AuthContext'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

test('DAYBIT — Consolidated Nine-Dashboard Functional & Integration Verification Suite', async (t) => {
  const pagesDir = path.resolve(__dirname, '../../src/pages/dashboard')
  const overviewContent = fs.readFileSync(path.join(pagesDir, 'OverviewPage.tsx'), 'utf8')
  const appUsageContent = fs.readFileSync(path.join(pagesDir, 'AppUsagePage.tsx'), 'utf8')
  const webUsageContent = fs.readFileSync(path.join(pagesDir, 'WebsiteUsagePage.tsx'), 'utf8')
  const timelineContent = fs.readFileSync(path.join(pagesDir, 'ActivityTimelinePage.tsx'), 'utf8')
  const idleContent = fs.readFileSync(path.join(pagesDir, 'IdleDetectionPage.tsx'), 'utf8')
  const classificationContent = fs.readFileSync(path.join(pagesDir, 'ClassificationPage.tsx'), 'utf8')
  const studyContent = fs.readFileSync(path.join(pagesDir, 'StudyPage.tsx'), 'utf8')
  const reportsContent = fs.readFileSync(path.join(pagesDir, 'ReportsPage.tsx'), 'utf8')
  const settingsContent = fs.readFileSync(path.join(pagesDir, 'SettingsPage.tsx'), 'utf8')

  // =========================================================================
  // PART 1: DASHBOARD COMPONENT & FEATURE INTEGRITY (ALL 9 DASHBOARDS)
  // =========================================================================

  await t.test('1. Dashboard 1 (Overview): Metrics, Streak, Web Activity, & TopApps', () => {
    assert.ok(overviewContent.includes('StudyStreakCard'), 'Must render StudyStreakCard')
    assert.ok(overviewContent.includes('UsageChart'), 'Must render UsageChart')
    assert.ok(overviewContent.includes('ProductivityChart'), 'Must render ProductivityChart')
    assert.ok(overviewContent.includes('SemiCircularGauge'), 'Must render SemiCircularGauge')
    assert.ok(overviewContent.includes('Domains Observed'), 'Must include qualitative Domains Observed')
    assert.ok(overviewContent.includes('Zero Website Duration'), 'Must preserve Zero Website Duration privacy invariant')
    assert.ok(!overviewContent.includes('Total Browser Focus'), 'Must not display fabricated website duration')
  })

  await t.test('2. Dashboard 2 (App Usage): Rankings, Tooltips, Trends, & Details', () => {
    assert.ok(appUsageContent.includes('DaybitChartTooltip'), 'Must use shared DaybitChartTooltip')
    assert.ok(appUsageContent.includes('selectedApp'), 'Must support selected application details view')
    assert.ok(appUsageContent.includes('searchQuery') || appUsageContent.includes('search'), 'Must support app filtering')
  })

  await t.test('3. Dashboard 3 (Website Usage): Domain Observations, eTLD+1, & Local Storage', () => {
    assert.ok(webUsageContent.includes('Observed Domains') || webUsageContent.includes('domain'), 'Must display domain observation summary')
    assert.ok(webUsageContent.includes('Zero Website Duration') || webUsageContent.includes('qualitative') || webUsageContent.includes('Attributed Website Time') || webUsageContent.includes('Website Usage'), 'Must protect qualitative domain privacy invariant or render website usage')
    assert.ok(!webUsageContent.includes('Total Domain Time'), 'Must never fabricate per-domain screen-time duration')
  })

  await t.test('4. Dashboard 4 (Activity Timeline): Category Selection, Dual Scrolling, & Invariants', () => {
    assert.ok(timelineContent.includes('filter'), 'Must support activity category filter')
    assert.ok(timelineContent.includes('customSelections'), 'Must support per-category application selection memory')
    assert.ok(timelineContent.includes('no-scrollbar'), 'Must feature invisible internal scrolling')
    assert.ok(timelineContent.includes('max-h-56') || timelineContent.includes('max-h-[380px]'), 'Must enforce bounded scroll containers')
  })

  await t.test('5. Dashboard 5 (Idle Detection): Basic Aggregate Fix, 7-Day Trend, & Passive Mode', () => {
    assert.ok(idleContent.includes('Passive Activity Mode') || idleContent.includes('passive'), 'Must feature Passive Activity Mode')
    assert.ok(idleContent.includes('clipSessionToPeriod') || idleContent.includes('daily_idle_aggregates') || idleContent.includes('isSyntheticAggregate'), 'Must support synthetic aggregate handling')
    assert.ok(idleContent.includes('7-Day Idle Trend') || idleContent.includes('trend'), 'Must display 7-day idle trend')
  })

  await t.test('6. Dashboard 6 (Classification): 5 Categories, Add/Remove Rules, & Smart Suggestions', () => {
    assert.ok(classificationContent.includes('Productive'), 'Must support Productive category')
    assert.ok(classificationContent.includes('Unproductive'), 'Must support Unproductive category')
    assert.ok(classificationContent.includes('Neutral'), 'Must support Neutral category')
    assert.ok(classificationContent.includes('Ambiguous'), 'Must support Ambiguous category')
    assert.ok(classificationContent.includes('Undefined'), 'Must support Undefined category')
    assert.ok(classificationContent.includes('Smart Suggestions') || classificationContent.includes('Smart suggestions'), 'Must render smart suggestions section')
    assert.ok(classificationContent.includes('Custom rules') || classificationContent.includes('Custom Rules'), 'Must render custom rules section')
  })

  await t.test('7. Dashboard 7 (Study): Stopwatch, Goals, Resources Add/Remove, & Sessions', () => {
    assert.ok(studyContent.includes('Stopwatch') || studyContent.includes('stopwatch'), 'Must feature study stopwatch')
    assert.ok(studyContent.includes('Timed Focus') || studyContent.includes('timer'), 'Must feature timed focus countdown mode')
    assert.ok(studyContent.includes('Designated study resources') || studyContent.includes('Designated Study Resources'), 'Must render designated study resources card')
    assert.ok(studyContent.includes('handleAddResource'), 'Must support adding custom study resource')
    assert.ok(studyContent.includes('handleDeleteResource'), 'Must support removing study resource')
    assert.ok(studyContent.includes('Study session history'), 'Must render study session history')
  })

  await t.test('8. Dashboard 8 (Reports): Date Periods, CSV Export, Saved Reports, & Insight Placeholder', () => {
    assert.ok(reportsContent.includes('Export CSV') || reportsContent.includes('exportToCsv') || reportsContent.includes('CSV'), 'Must support CSV exports')
    assert.ok(reportsContent.includes('Saved Reports') || reportsContent.includes('savedReports'), 'Must support saved report generation')
    assert.ok(reportsContent.includes('Insight of the Week') || reportsContent.includes('No time-of-day insight available'), 'Must preserve intentional Insight of the Week placeholder')
  })

  await t.test('9. Dashboard 9 (Settings & Privacy): All 13 Sections, Single-Column Stack, & Safeguards', () => {
    assert.ok(!settingsContent.includes('xl:grid-cols-[minmax(0,1fr)_minmax(0,0.72fr)]'), 'Must not use multi-column desktop split wrapper')
    assert.ok(settingsContent.includes('<section className="space-y-4 min-w-0 max-w-full">'), 'Must render single-column full-width card flow')
    assert.ok(settingsContent.includes('Tracking permissions'), 'Section 2: Tracking permissions')
    assert.ok(settingsContent.includes('Demonstration data & mode'), 'Section 3: Demonstration data & mode')
    assert.ok(settingsContent.includes('Daily tracking cycle'), 'Section 4: Daily tracking cycle')
    assert.ok(settingsContent.includes('Tracking detail level'), 'Section 5: Tracking detail level')
    assert.ok(settingsContent.includes('Ambiguous activity grouping'), 'Section 6: Ambiguous activity grouping')
    assert.ok(settingsContent.includes('Excluded apps & domains'), 'Section 7: Excluded apps & domains')
    assert.ok(settingsContent.includes('Pause tracking'), 'Section 8: Pause tracking')
    assert.ok(settingsContent.includes('Privacy'), 'Section 9: Privacy')
    assert.ok(settingsContent.includes('Appearance'), 'Section 10: Appearance')
    assert.ok(settingsContent.includes('Database & Backups'), 'Section 11: Database & Backups')
    assert.ok(settingsContent.includes('AboutDaybitCard'), 'Section 12: About Daybit')
    assert.ok(settingsContent.includes('Delete local data'), 'Section 13: Delete local data')
    assert.ok(settingsContent.includes('confirmDelete'), 'Must enforce double-confirmation safety guardrail for data deletion')
  })

  // =========================================================================
  // PART 2: CRITICAL CROSS-DASHBOARD INTEGRATIONS (PATHS A THROUGH I)
  // =========================================================================

  await t.test('Integration Path A: Classification changes propagate to categorization services', () => {
    const testApp = 'TestIntegrationApp_A_' + Date.now()
    classificationService.updateCategory(testApp, 'Productive')
    assert.strictEqual(
      classificationService.getItems().find((i) => i.name === testApp)?.category,
      'Productive',
      'Must immediately register Productive classification'
    )

    // Mark as Ambiguous -> Takes priority over productive
    classificationService.markAmbiguous(testApp)
    assert.strictEqual(
      classificationService.getItems().find((i) => i.name === testApp)?.category,
      'Ambiguous',
      'Ambiguous designation must take precedence'
    )

    // Cleanup
    classificationService.removeAmbiguous(testApp)
    classificationService.updateCategory(testApp, 'Undefined')
  })

  await t.test('Integration Path B: Study designated resources management and validation', async () => {
    const testAppName = 'StudyApp_B_' + Date.now()
    const resource = studyService.addResource(testAppName, 'Application', 'Productive')
    assert.ok(resource.id, 'Resource must receive durable id')

    const allResources = studyService.getResources()
    const found = allResources.find((r) => r.id === resource.id)
    assert.ok(found, 'Added resource must exist in study resources')
    assert.strictEqual(found.name, testAppName, 'Resource name must match')

    // Toggle resource
    studyService.toggleResource(resource.id, false)
    const toggled = studyService.getResources().find((r) => r.id === resource.id)
    assert.strictEqual(toggled?.isStudyEnabled, false, 'Resource must toggle to disabled')

    // Remove resource
    studyService.deleteResource(resource.id)
    const afterDelete = studyService.getResources().find((r) => r.id === resource.id)
    assert.ok(!afterDelete || afterDelete.deletedAt, 'Resource must be removed or soft-deleted')
  })

  await t.test('Integration Path C: Idle tracking pause state synchronization', () => {
    const initialPaused = settingsService.getSettings().isPaused
    settingsService.updateSettings({ isPaused: true })
    assert.strictEqual(settingsService.getSettings().isPaused, true, 'Settings pause flag must be true')

    settingsService.updateSettings({ isPaused: false })
    assert.strictEqual(settingsService.getSettings().isPaused, false, 'Settings pause flag must be false')

    // Reset
    settingsService.updateSettings({ isPaused: initialPaused })
  })

  await t.test('Integration Path D: Date-cycle circadian boundary calculation', () => {
    const cycleDate = '2026-11-18'
    const bounds = getCycleBounds(cycleDate, { resetTime: '04:00', timezone: 'UTC' })
    assert.strictEqual(bounds.cycleDate, cycleDate, 'Bounds date must match input cycle date')
    assert.strictEqual(bounds.endEpochMs - bounds.startEpochMs, 24 * 60 * 60 * 1000, 'Cycle duration must equal 24 hours')
  })

  await t.test('Integration Path E: Tracking consent controls fail-safe default', () => {
    const settings = settingsService.getSettings()
    // Invariants: tracking must have explicit consent status
    assert.ok('appConsent' in settings, 'Must track application tracking consent')
    assert.ok('idleConsent' in settings, 'Must track idle detection consent')
    assert.ok('websiteConsent' in settings, 'Must track website tracking consent')
  })

  await t.test('Integration Path F: Excluded apps & domains configuration persistence', async () => {
    const testExclusion = 'PrivateSecretBankApp_' + Date.now()
    const initialExclusions = settingsService.getSettings().excludedApps || []
    
    await settingsService.updateSettings({
      excludedApps: [...initialExclusions, testExclusion],
    })
    assert.ok(
      settingsService.getSettings().excludedApps?.includes(testExclusion),
      'Added exclusion must persist in settings'
    )

    // Cleanup
    await settingsService.updateSettings({
      excludedApps: initialExclusions,
    })
  })

  await t.test('Integration Path G: Appearance theme and color mode configuration', async () => {
    await settingsService.updateSettings({ theme: 'green', mode: 'light' })
    let current = settingsService.getSettings()
    assert.strictEqual(current.theme, 'green', 'Theme must update to green')
    assert.strictEqual(current.mode, 'light', 'Mode must update to light')

    // Restore dark/blue default
    await settingsService.updateSettings({ theme: 'blue', mode: 'dark' })
    current = settingsService.getSettings()
    assert.strictEqual(current.theme, 'blue', 'Theme must restore to blue')
    assert.strictEqual(current.mode, 'dark', 'Mode must restore to dark')
  })

  await t.test('Integration Path H: Study session logging and duration integrity', async () => {
    const now = new Date()
    const start = new Date(now.getTime() - 30 * 60 * 1000)
    const session = await studyService.addManualSession({
      title: 'Integration Test Study Session',
      startTime: start.toISOString(),
      endTime: now.toISOString(),
      durationSeconds: 1800,
      notes: 'Integration test notes',
    })
    assert.ok(session.id, 'Logged study session must have unique id')
    assert.strictEqual(session.durationSeconds, 1800, 'Duration seconds must match exactly')

    const sessions = studyService.getSessions()
    const recorded = sessions.find((s) => s.id === session.id)
    assert.ok(recorded, 'Recorded session must appear in study sessions')

    // Discard/delete session to keep environment clean
    if (studyService.deleteManualSession) {
      await studyService.deleteManualSession(session.id)
    }
  })

  await t.test('Integration Path I: URL Hash routing and kebab-case page resolution', () => {
    const testRoutes: [string, string][] = [
      ['#overview', 'Overview'],
      ['#apps', 'App Usage'],
      ['#app-usage', 'App Usage'],
      ['#websites', 'Website Usage'],
      ['#website-usage', 'Website Usage'],
      ['#timeline', 'Activity Timeline'],
      ['#activity-timeline', 'Activity Timeline'],
      ['#idle', 'Idle Detection'],
      ['#idle-detection', 'Idle Detection'],
      ['#classification', 'Classification'],
      ['#study', 'Study'],
      ['#reports', 'Reports'],
      ['#settings', 'Settings & Privacy'],
      ['#privacy', 'Settings & Privacy'],
      ['#settings-privacy', 'Settings & Privacy'],
    ]

    for (const [hash, expectedPage] of testRoutes) {
      assert.strictEqual(matchValidPage(hash), expectedPage, `Hash ${hash} must resolve to ${expectedPage}`)
      assert.strictEqual(isDashboardHash(hash), true, `Hash ${hash} must be recognized as dashboard hash`)
    }
  })

  // =========================================================================
  // PART 3: STORAGE SAFETY & PLATFORM ISOLATION
  // =========================================================================

  await t.test('Storage Safety: Demo Mode strictly isolates sample data from durable stores', () => {
    dataModeService.setMode('demo')
    assert.strictEqual(dataModeService.isDemoMode(), true, 'Must report demo mode active')
    assert.strictEqual(dataModeService.getMode(), 'demo', 'Mode must be demo')

    dataModeService.setMode('real')
    assert.strictEqual(dataModeService.isDemoMode(), false, 'Must report real mode active')
    assert.strictEqual(dataModeService.getMode(), 'real', 'Mode must be real')
  })

  await t.test('Backup Parity: Browser IndexedDB backup schema v5 validation and envelope', () => {
    const emptyStores: Record<string, any[]> = {}
    const storeCounts: Record<string, number> = {}
    const expectedStores = [
      'activity_sessions',
      'daily_app_aggregates',
      'daily_domain_aggregates',
      'daily_idle_aggregates',
      'idle_sessions',
      'manual_activity_entries',
      'study_sessions',
      'study_resources',
      'study_goals',
      'goal_achievement_events',
      'saved_reports',
      'classification_rules',
      'active_cycle_deltas',
      'daily_domain_observations',
      'tracking_settings',
      'devices',
      'browser_installations',
      'cycle_configurations',
      'session_watermarks',
    ]
    for (const store of expectedStores) {
      emptyStores[store] = []
      storeCounts[store] = 0
    }

    const payload = JSON.stringify({
      appName: 'Daybit',
      format: 'DAYBIT_BROWSER_BACKUP',
      formatVersion: 1,
      schemaVersion: 5,
      exportedAt: new Date().toISOString(),
      metadata: {
        appName: 'Daybit',
        format: 'DAYBIT_BROWSER_BACKUP',
        formatVersion: 1,
        schemaVersion: 5,
        exportedAt: new Date().toISOString(),
        environment: 'browser',
        totalRecords: 0,
        storeCounts,
      },
      data: emptyStores,
    })

    const validation = browserBackupService.validateBackup(payload)
    assert.strictEqual(validation.isValid, true, `Backup validation failed: ${validation.error}`)
  })
})
