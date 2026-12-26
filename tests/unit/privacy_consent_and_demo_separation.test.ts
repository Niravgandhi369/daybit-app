import { describe, it, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { MockSettingsService } from '../../src/core/services/mock/mockSettingsService'
import { MockTrackingService } from '../../src/core/services/mock/mockTrackingService'
import { MockStudyService } from '../../src/core/services/mock/mockStudyService'
import { MockReportService } from '../../src/core/services/mock/mockReportService'
import { MockClassificationService } from '../../src/core/services/mock/mockClassificationService'
import { DataModeService, dataModeService } from '../../src/core/services/dataModeService'
import { DemoDataRegistry, DEMO_SESSIONS } from '../../src/core/services/demo/demoDataRegistry'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/IndexedDbStorageAdapter'

describe('Stage 1 Privacy Consent & Demonstration Data Separation Suite', () => {
  beforeEach(async () => {
    // Reset data mode to real for isolated tests
    dataModeService.setMode('real')
    indexedDbStorageAdapter.resetMemoryStore()
    indexedDbStorageAdapter.resetDemoMemoryStore()
    if (typeof localStorage !== 'undefined') localStorage.clear()
  })

  after(() => {
    // Restore demo mode and reset demo container so baseline unit tests remain green
    dataModeService.setMode('demo')
    DemoDataRegistry.resetToDefaults()
    indexedDbStorageAdapter.resetDemoMemoryStore()
  })

  it('1. Fresh installation starts with tracking OFF and consent set to prompt', async () => {
    const settingsService = new MockSettingsService()
    await settingsService.initialize()
    const settings = settingsService.getSettings()

    assert.equal(settings.appConsent, 'prompt', 'App consent must be prompt on fresh install')
    assert.equal(settings.websiteConsent, 'prompt', 'Website consent must be prompt on fresh install')
    assert.equal(settings.idleConsent, 'prompt', 'Idle consent must be prompt on fresh install')
    assert.equal(settings.appTrackingEnabled, false, 'App tracking must be disabled by default')
    assert.equal(settings.websiteTrackingEnabled, false, 'Website tracking must be disabled by default')
    assert.equal(settings.idleDetectionEnabled, false, 'Idle detection must be disabled by default')
  })

  it('2. Tracking cannot be enabled without explicit granted consent', async () => {
    const settingsService = new MockSettingsService()
    await settingsService.initialize()

    // Attempt to turn on tracking while consent is still prompt
    settingsService.setAppTracking(true)
    assert.equal(settingsService.getSettings().appTrackingEnabled, false, 'App tracking cannot be enabled while consent is prompt')

    settingsService.setWebsiteTracking(true)
    assert.equal(settingsService.getSettings().websiteTrackingEnabled, false, 'Website tracking cannot be enabled while consent is prompt')

    settingsService.setIdleDetection(true)
    assert.equal(settingsService.getSettings().idleDetectionEnabled, false, 'Idle detection cannot be enabled while consent is prompt')

    // Attempt to force via updateSettings patch
    settingsService.updateSettings({ appTrackingEnabled: true, websiteTrackingEnabled: true, idleDetectionEnabled: true })
    assert.equal(settingsService.getSettings().appTrackingEnabled, false, 'updateSettings cannot bypass prompt consent')
    assert.equal(settingsService.getSettings().websiteTrackingEnabled, false, 'updateSettings cannot bypass prompt consent')
    assert.equal(settingsService.getSettings().idleDetectionEnabled, false, 'updateSettings cannot bypass prompt idle consent')
  })

  it('3. Granting explicit consent allows tracking, revoking immediately stops tracking per category', async () => {
    const settingsService = new MockSettingsService()
    await settingsService.initialize()

    // Grant explicit consent independently
    settingsService.setAppConsent('granted')
    settingsService.setAppTracking(true)
    assert.equal(settingsService.getSettings().appConsent, 'granted')
    assert.equal(settingsService.getSettings().appTrackingEnabled, true)
    assert.equal(settingsService.getSettings().websiteTrackingEnabled, false, 'Website tracking remains off')

    settingsService.setWebsiteConsent('granted')
    settingsService.setWebsiteTracking(true)
    assert.equal(settingsService.getSettings().websiteConsent, 'granted')
    assert.equal(settingsService.getSettings().websiteTrackingEnabled, true)

    settingsService.setIdleConsent('granted')
    settingsService.setIdleDetection(true)
    assert.equal(settingsService.getSettings().idleConsent, 'granted')
    assert.equal(settingsService.getSettings().idleDetectionEnabled, true)

    // Revoke app consent independently
    settingsService.setAppConsent('revoked')
    assert.equal(settingsService.getSettings().appConsent, 'revoked')
    assert.equal(settingsService.getSettings().appTrackingEnabled, false, 'Revoking app consent immediately halts app tracking')
    assert.equal(settingsService.getSettings().websiteTrackingEnabled, true, 'Website tracking remains unaffected')

    // Revoke website consent
    settingsService.setWebsiteConsent('revoked')
    assert.equal(settingsService.getSettings().websiteConsent, 'revoked')
    assert.equal(settingsService.getSettings().websiteTrackingEnabled, false)

    // Revoke idle consent
    settingsService.setIdleConsent('revoked')
    assert.equal(settingsService.getSettings().idleConsent, 'revoked')
    assert.equal(settingsService.getSettings().idleDetectionEnabled, false)
  })

  it('4. Corrupted or invalid consent fails safe to prompt and disabled tracking', async () => {
    const settingsService = new MockSettingsService()
    await settingsService.initialize()

    // Inject corrupted consent values
    const corruptedPatch = {
      appConsent: 'tampered_invalid_value' as any,
      appTrackingEnabled: true,
      websiteConsent: null as any,
      websiteTrackingEnabled: true,
      idleConsent: 12345 as any,
      idleDetectionEnabled: true,
    }
    const sanitized = settingsService.updateSettings(corruptedPatch)

    assert.equal(sanitized.appConsent, 'prompt', 'Corrupted consent must fail safe to prompt')
    assert.equal(sanitized.websiteConsent, 'prompt', 'Null consent must fail safe to prompt')
    assert.equal(sanitized.idleConsent, 'prompt', 'Non-string consent must fail safe to prompt')
    assert.equal(sanitized.appTrackingEnabled, false, 'Tracking must be disabled when consent is invalid')
    assert.equal(sanitized.websiteTrackingEnabled, false, 'Tracking must be disabled when consent is invalid')
    assert.equal(sanitized.idleDetectionEnabled, false, 'Idle detection must be disabled when consent is invalid')
  })

  it('5. Storage failure during consent update fails closed', async () => {
    const settingsService = new MockSettingsService()
    await settingsService.initialize()

    // Simulate storage failure during grant
    const originalApply = indexedDbStorageAdapter.applySettingsPatch.bind(indexedDbStorageAdapter)
    indexedDbStorageAdapter.applySettingsPatch = async () => {
      throw new Error('Disk quota exceeded / SQLite database locked')
    }

    try {
      await assert.rejects(
        async () => {
          await settingsService.updateSettingsAsync({
            appConsent: 'granted',
            appTrackingEnabled: true,
          })
        },
        /Settings persistence failed/,
        'Should reject and fail closed on persistence failure'
      )

      const settings = settingsService.getSettings()
      assert.equal(settings.appTrackingEnabled, false, 'Tracking must remain OFF when storage fails')
      assert.equal(settings.appConsent, 'prompt', 'Consent must revert to prompt when storage fails')
    } finally {
      indexedDbStorageAdapter.applySettingsPatch = originalApply
    }
  })

  it('6. Demonstration records are NEVER inserted into persistent storage tables', async () => {
    await indexedDbStorageAdapter.initialize()

    const trackingService = new MockTrackingService()
    const studyService = new MockStudyService()
    const reportService = new MockReportService()

    await Promise.all([
      trackingService.initialize(),
      studyService.initialize(),
      reportService.initialize(),
    ])

    // Inspect storageAdapter directly
    const storedSessions = await indexedDbStorageAdapter.query('activity_sessions')
    const storedIdle = await indexedDbStorageAdapter.query('idle_sessions')
    const storedReports = await indexedDbStorageAdapter.query('saved_reports')
    const storedStudyResources = await indexedDbStorageAdapter.query('study_resources')
    const storedStudySessions = await indexedDbStorageAdapter.query('study_sessions')

    // In a fresh installation, storage tables must NOT contain any demo data
    assert.equal(
      storedSessions.some((s) => s.isDemo || s.source === 'demo'),
      false,
      'Storage activity_sessions must contain zero demo records'
    )
    assert.equal(
      storedIdle.some((i) => i.isDemo),
      false,
      'Storage idle_sessions must contain zero demo records'
    )
    assert.equal(
      storedReports.some((r) => r.isDemo),
      false,
      'Storage saved_reports must contain zero demo records'
    )
    assert.equal(
      storedStudyResources.some((r) => r.isDemo),
      false,
      'Storage study_resources must contain zero demo records'
    )
    assert.equal(
      storedStudySessions.some((s) => s.isDemo),
      false,
      'Storage study_sessions must contain zero demo records'
    )
  })

  it('7. In Real Mode, service queries return ONLY real records without demo pollution', async () => {
    dataModeService.setMode('real')

    const trackingService = new MockTrackingService()
    const studyService = new MockStudyService()
    const reportService = new MockReportService()

    await Promise.all([
      trackingService.initialize(),
      studyService.initialize(),
      reportService.initialize(),
    ])

    const realSessions = trackingService.getSessions()
    assert.equal(
      realSessions.some((s) => s.isDemo || s.source === 'demo'),
      false,
      'Real mode getSessions() must strictly exclude demo sessions'
    )

    const realIdle = trackingService.getIdleSessions()
    assert.equal(
      realIdle.some((i) => i.isDemo),
      false,
      'Real mode getIdleSessions() must strictly exclude demo idle records'
    )

    const realReports = reportService.getSavedReports()
    assert.equal(
      realReports.some((r) => r.isDemo),
      false,
      'Real mode getSavedReports() must strictly exclude demo reports'
    )

    const realResources = studyService.getResources()
    assert.equal(
      realResources.some((r) => r.isDemo),
      false,
      'Real mode getResources() must strictly exclude demo resources'
    )
  })

  it('8. In Demo Mode, sample data is rendered without requiring tracking consent', async () => {
    const settingsService = new MockSettingsService()
    await settingsService.initialize()
    assert.equal(settingsService.getSettings().appConsent, 'prompt')
    assert.equal(settingsService.getSettings().appTrackingEnabled, false)

    // Switch to demo mode
    dataModeService.setMode('demo')
    assert.equal(dataModeService.isDemoMode(), true)

    const trackingService = new MockTrackingService()
    const studyService = new MockStudyService()
    const reportService = new MockReportService()

    const demoSessions = trackingService.getSessions()
    assert.ok(demoSessions.length > 0, 'Demo mode provides sample sessions')
    assert.ok(demoSessions.every((s) => s.isDemo || s.source === 'demo'), 'Every demo session is explicitly stamped isDemo')

    const demoIdle = trackingService.getIdleSessions()
    assert.ok(demoIdle.length > 0, 'Demo mode provides sample idle sessions')
    assert.ok(demoIdle.every((i) => i.isDemo), 'Every demo idle session is explicitly stamped isDemo')

    const demoReports = reportService.getSavedReports()
    assert.ok(demoReports.length > 0, 'Demo mode provides sample saved reports')
    assert.ok(demoReports.every((r) => r.isDemo), 'Every demo report is explicitly stamped isDemo')

    const demoResources = studyService.getResources()
    assert.ok(demoResources.length > 0, 'Demo mode provides sample study resources')
    assert.ok(demoResources.every((r) => r.isDemo), 'Every demo resource is explicitly stamped isDemo')
  })

  it('9. Demo Mode study mutations NEVER write to real durable storage', async () => {
    dataModeService.setMode('demo')
    const studyService = new MockStudyService()
    await studyService.initialize()

    // 1. Add study resource in Demo Mode
    const addedRes = studyService.addResource('Demo New Textbook', 'Application', 'Mathematics')
    assert.ok(addedRes.id.startsWith('sr-demo-'), 'Demo resource ID must be prefixed with sr-demo-')
    assert.equal(addedRes.isDemo, true)

    // 2. Toggle resource
    studyService.toggleResource(addedRes.id, false)

    // 3. Add manual study session in Demo Mode
    const now = new Date()
    const addedSess = await studyService.addManualSession({
      title: 'Demo Calc Session',
      startTime: new Date(now.getTime() - 25 * 60000).toISOString(),
      endTime: now.toISOString(),
      durationSeconds: 1500,
    })
    assert.ok(addedSess.id.startsWith('stud-demo-'), 'Demo study session ID must be prefixed with stud-demo-')
    assert.equal(addedSess.isDemo, true)

    // 4. Update, delete, restore study session
    await studyService.updateManualSession(addedSess.id, { notes: 'Updated notes' })
    await studyService.deleteManualSession(addedSess.id)
    await studyService.restoreManualSession(addedSess.id)

    // 5. Timer start and No-Pause policy in Demo Mode
    studyService.startTimer('Demo Active Timer Test')
    assert.throws(() => studyService.pauseTimer(), /not supported/)
    assert.throws(() => studyService.resumeTimer(), /not supported/)
    const timer = studyService.getActiveTimer()
    assert.ok(timer.isRunning)

    // 6. Update study goals in Demo Mode
    studyService.updateGoals({ dailyGoalSeconds: 7200 })
    assert.equal(studyService.getGoals().dailyGoalSeconds, 7200)

    // Switch to Real Mode and verify durable storage is 100% clean
    dataModeService.setMode('real')
    const realResources = await indexedDbStorageAdapter.query('study_resources')
    const realSessions = await indexedDbStorageAdapter.query('study_sessions')
    const realGoals = await indexedDbStorageAdapter.query('study_goals')

    assert.equal(realResources.some((r) => r.id === addedRes.id), false, 'Demo resource must not exist in real storage')
    assert.equal(realSessions.some((s) => s.id === addedSess.id), false, 'Demo study session must not exist in real storage')
    assert.equal(realGoals.some((g) => g.dailyGoalSeconds === 7200), false, 'Demo study goal edit must not exist in real storage')
  })

  it('10. Demo Mode activity and idle mutations NEVER write to real durable storage', async () => {
    dataModeService.setMode('demo')
    const trackingService = new MockTrackingService()
    await trackingService.initialize()

    // 1. Add manual session in Demo Mode
    const now = new Date()
    const demoAct = await trackingService.addManualSession({
      appName: 'Demo App Simulation',
      sourceType: 'app',
      durationSeconds: 1200,
      classification: 'Productive',
      category: 'Design',
      startTime: new Date(now.getTime() - 20 * 60000).toISOString(),
      endTime: now.toISOString(),
    })
    assert.ok(demoAct.id.startsWith('manual-demo-'), 'Demo manual activity ID must be prefixed with manual-demo-')
    assert.equal(demoAct.isDemo, true)

    // 2. Update, delete, restore session
    await trackingService.updateSession(demoAct.id, { windowTitle: 'Modified Title' })
    await trackingService.deleteSession(demoAct.id)
    await trackingService.restoreSession(demoAct.id)

    // 3. Mutate idle session in Demo Mode
    const demoIdleSessions = trackingService.getIdleSessions()
    if (demoIdleSessions.length > 0) {
      const targetIdle = demoIdleSessions[0]
      await trackingService.updateIdleSession(targetIdle.id, { notes: 'Demo idle notes' })
      await trackingService.deleteIdleSession(targetIdle.id)
      await trackingService.restoreIdleSession(targetIdle.id)
    }

    // Switch to Real Mode and verify durable storage is 100% clean
    dataModeService.setMode('real')
    const realSessions = await indexedDbStorageAdapter.query('activity_sessions')
    const realManual = await indexedDbStorageAdapter.query('manual_activity_entries')

    assert.equal(realSessions.some((s) => s.id === demoAct.id), false, 'Demo manual activity must not exist in real activity_sessions')
    assert.equal(realManual.some((m) => m.id.includes(demoAct.id)), false, 'Demo manual activity must not exist in real manual_activity_entries')
  })

  it('11. Demo Mode classification mutations do NOT write rules to real storage', async () => {
    dataModeService.setMode('demo')
    const classificationService = new MockClassificationService()
    await classificationService.initialize()

    // Mutate classification in Demo Mode
    classificationService.updateCategory('DemoTool.exe', 'Productive')
    classificationService.markAmbiguous('DemoAmbiguous.exe')
    classificationService.removeAmbiguous('DemoAmbiguous.exe')
    classificationService.addItem({
      name: 'CustomDemoTool',
      type: 'Application',
      category: 'Productive',
      isStudy: false,
    } as any)

    // Switch to Real Mode and inspect storage
    dataModeService.setMode('real')
    const realRules = await indexedDbStorageAdapter.query('classification_rules')
    assert.equal(
      realRules.some((r) => r.matchPattern.includes('DemoTool') || r.matchPattern.includes('DemoAmbiguous')),
      false,
      'Classification rules modified in Demo Mode must NOT be inserted into real storageAdapter'
    )
  })

  it('12. Empty Real Mode generates clean reports with zero fabricated sample metrics', async () => {
    dataModeService.setMode('real')
    const reportService = new MockReportService()
    await reportService.initialize()

    // Create report snapshot in empty Real Mode without supplying metrics
    const report = reportService.createReportSnapshot('Weekly', 'Week 45')

    assert.equal(report.isDemo, false)
    assert.equal(report.source, 'manual')
    assert.equal(report.score, 0, 'Empty Real Mode report must have score 0, never fabricated 70')
    assert.equal(report.focusSeconds, 0, 'Empty Real Mode report must have focusSeconds 0, never fabricated 29h')
    assert.equal(report.screenSeconds, 0, 'Empty Real Mode report must have screenSeconds 0, never fabricated 42h')
    assert.equal(report.bestDay, 'No activity recorded', 'Empty Real Mode bestDay must not be Wednesday 76%')
    assert.deepEqual(report.topApps, [], 'Empty Real Mode topApps must be empty array, never fabricated VS Code/Chrome/Figma')
    assert.deepEqual(report.trend, [], 'Empty Real Mode trend must be empty array, never fabricated P1/P2/P3')
  })

  it('13. Switching between modes is non-destructive and preserves real history intact', async () => {
    dataModeService.setMode('real')
    const trackingService = new MockTrackingService()
    await trackingService.initialize()

    // Add a genuine real manual session in Real Mode
    const now = new Date()
    const startTime = new Date(now.getTime() - 30 * 60000).toISOString()
    const endTime = now.toISOString()

    const realSession = await trackingService.addManualSession({
      appName: 'Real Project App',
      sourceType: 'app',
      durationSeconds: 1800,
      classification: 'Productive',
      category: 'Development',
      startTime,
      endTime,
    })

    assert.equal(realSession.isDemo, false)
    assert.equal(realSession.appName, 'Real Project App')

    // Verify it exists in Real Mode
    let realSessions = trackingService.getSessions()
    assert.ok(realSessions.some((s) => s.id === realSession.id))

    // Switch to Demo Mode: Demo sessions are visible, real session is not in demo list
    dataModeService.setMode('demo')
    const demoSessions = trackingService.getSessions()
    assert.ok(demoSessions.every((s) => s.isDemo || s.source === 'demo'))
    assert.equal(demoSessions.some((s) => s.id === realSession.id), false)

    // Switch back to Real Mode: Real session is preserved intact without loss
    dataModeService.setMode('real')
    realSessions = trackingService.getSessions()
    const restored = realSessions.find((s) => s.id === realSession.id)
    assert.ok(restored, 'Real session must persist intact across mode switches')
    assert.equal(restored?.durationSeconds, 1800)
    assert.equal(restored?.appName, 'Real Project App')
  })

  it('14. Failed revocation persistence fails closed and prevents reactivation on relaunch (F-02, F-05)', async () => {
    const settingsService = new MockSettingsService()
    await settingsService.initialize()

    // 1. Initially granted
    await settingsService.updateSettingsAsync({
      appConsent: 'granted',
      appTrackingEnabled: true,
    })
    assert.equal(settingsService.getSettings().appTrackingEnabled, true)

    // 2. Simulate storage failure during revocation
    const originalApply = indexedDbStorageAdapter.applySettingsPatch.bind(indexedDbStorageAdapter)
    indexedDbStorageAdapter.applySettingsPatch = async () => {
      throw new Error('Disk error during revocation write')
    }

    try {
      await assert.rejects(
        async () => {
          await settingsService.updateSettingsAsync({
            appConsent: 'revoked',
            appTrackingEnabled: false,
          })
        },
        /Revocation persistence failed/,
        'Revocation failure must reject with clear notification'
      )

      // In-memory collection MUST remain stopped (fail-closed)
      const current = settingsService.getSettings()
      assert.equal(current.appTrackingEnabled, false, 'Tracking must remain stopped locally upon revocation failure')

      // Relaunch simulation: fresh instance should enforce pending unconfirmed revocation
      const relaunchService = new MockSettingsService()
      await relaunchService.initialize()
      const relaunchedSettings = relaunchService.getSettings()
      assert.equal(relaunchedSettings.appTrackingEnabled, false, 'Startup must not reactivate tracking after failed revocation')
    } finally {
      indexedDbStorageAdapter.applySettingsPatch = originalApply
    }
  })

  it('15. Idle consent persistence failure fails closed (F-03)', async () => {
    const settingsService = new MockSettingsService()
    await settingsService.initialize()

    const originalApply = indexedDbStorageAdapter.applySettingsPatch.bind(indexedDbStorageAdapter)
    indexedDbStorageAdapter.applySettingsPatch = async () => {
      throw new Error('Storage write rejected')
    }

    try {
      await assert.rejects(
        async () => {
          await settingsService.updateSettingsAsync({
            idleConsent: 'granted',
            idleDetectionEnabled: true,
          })
        },
        /Settings persistence failed/,
        'Idle consent storage failure must reject'
      )

      const settings = settingsService.getSettings()
      assert.equal(settings.idleConsent, 'prompt', 'Idle consent must revert to prompt on persistence failure')
      assert.equal(settings.idleDetectionEnabled, false, 'Idle detection must remain disabled on persistence failure')
    } finally {
      indexedDbStorageAdapter.applySettingsPatch = originalApply
    }
  })

  it('16. Demo settings are partitioned and NEVER leak into Real Mode (F-09)', async () => {
    // 1. In Real Mode, settings are prompt / off
    dataModeService.setMode('real')
    const realService = new MockSettingsService()
    await realService.initialize()
    assert.equal(realService.getSettings().appConsent, 'prompt')
    assert.equal(realService.getSettings().appTrackingEnabled, false)

    // 2. Switch to Demo Mode and change settings
    dataModeService.setMode('demo')
    const demoService = new MockSettingsService()
    await demoService.initialize()
    await demoService.updateSettingsAsync({
      appConsent: 'granted',
      appTrackingEnabled: true,
    })
    assert.equal(demoService.getSettings().appConsent, 'granted')
    assert.equal(demoService.getSettings().appTrackingEnabled, true)

    // 3. Switch back to Real Mode: Real settings must remain untouched
    dataModeService.setMode('real')
    const recheckedRealService = new MockSettingsService()
    await recheckedRealService.initialize()
    assert.equal(recheckedRealService.getSettings().appConsent, 'prompt', 'Real Mode consent must not inherit Demo Mode grant')
    assert.equal(recheckedRealService.getSettings().appTrackingEnabled, false, 'Real Mode tracking must not inherit Demo Mode enabled state')
  })

  it('17. Demo study-designations are partitioned and NEVER appear in Real Mode (F-10)', async () => {
    const classificationService = new MockClassificationService()

    // 1. In Demo Mode, toggle a study designation on an existing default item
    dataModeService.setMode('demo')
    classificationService.toggleStudyDesignation('VS Code', true)

    let demoItems = classificationService.getItems()
    let demoTarget = demoItems.find((i) => i.name.toLowerCase() === 'vs code')
    assert.equal(demoTarget?.isStudy, true, 'Demo Mode must reflect study designation')

    // 2. Switch to Real Mode: Designation must be absent
    dataModeService.setMode('real')
    let realItems = classificationService.getItems()
    let realTarget = realItems.find((i) => i.name.toLowerCase() === 'vs code')
    assert.equal(realTarget?.isStudy, false, 'Real Mode must NOT reflect Demo Mode study designation')
  })

  it('18. Demo study activity NEVER increases the Real Mode best streak (F-11)', async () => {
    const studyService = new MockStudyService()
    await studyService.initialize()

    // 1. In Demo Mode, retrieve summary
    dataModeService.setMode('demo')
    const demoSummary = studyService.getSummary()
    assert.ok(demoSummary.bestStreakDays >= 0, 'Demo summary calculates streak from demo data')

    // 2. In Real Mode with 0 sessions, best streak must be 0
    dataModeService.setMode('real')
    const realSummary = studyService.getSummary()
    assert.equal(realSummary.streakDays, 0, 'Empty Real Mode streak must be 0')
    assert.equal(realSummary.bestStreakDays, 0, 'Empty Real Mode best streak must NEVER show demo streak')
  })
})
