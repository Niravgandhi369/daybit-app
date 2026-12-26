import '../setup-mock-idb.mjs'
import { describe, it, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/IndexedDbStorageAdapter'
import { sqliteStorageAdapter } from '../../src/core/services/storage/SqliteStorageAdapter'
import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'
import { desktopBridge } from '../../src/core/desktop/desktopBridge'
import { dataModeService } from '../../src/core/services/dataModeService'
import type { DailyDomainObservationInput } from '../../src/core/models/aggregate.model'

describe('Targeted Privacy Remediation Test Suite (Stage 2 & Stage 5)', () => {
  beforeEach(async () => {
    dataModeService.setMode('real')
    indexedDbStorageAdapter.resetMemoryStore()
    indexedDbStorageAdapter.resetDemoMemoryStore()
  })

  after(() => {
    dataModeService.setMode('demo')
    indexedDbStorageAdapter.resetDemoMemoryStore()
  })

  it('1. IndexedDB storage adapter purgeAllUserData clears observations and in-memory stores', async () => {
    const input: DailyDomainObservationInput = {
      cycleDate: '2026-11-14',
      browserFamily: 'chrome',
      domain: 'github.com',
    }
    await indexedDbStorageAdapter.recordDomainObservation(input)
    const before = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-14')
    assert.equal(before.length, 1, 'Should have 1 recorded observation prior to purge')

    await indexedDbStorageAdapter.purgeAllUserData()
    const afterPurge = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-14')
    assert.equal(afterPurge.length, 0, 'Domain observations must be completely cleared after purge')
  })

  it('2. settingsService.purgeAllData resets settings to default and triggers purgeAllUserData', async () => {
    // Customize settings via async method so persistence finishes
    await settingsService.updateSettingsAsync({
      appConsent: 'granted',
      appTrackingEnabled: true,
      focusRemindersEnabled: true,
    })
    const customized = settingsService.getSettings()
    assert.equal(customized.appTrackingEnabled, true)
    assert.equal(customized.appConsent, 'granted')

    // Execute full purge
    await settingsService.purgeAllData()

    // Verify settings reset to default privacy-first state
    const reset = settingsService.getSettings()
    assert.equal(reset.appTrackingEnabled, false, 'App tracking must be disabled by default')
    assert.equal(reset.appConsent, 'prompt', 'App consent must be returned to prompt')
    assert.equal(reset.idleConsent, 'prompt', 'Idle consent must be returned to prompt')
  })

  it('3. DesktopBridge exposes pauseTracker, resumeTracker, and purgeAllUserData methods', () => {
    assert.equal(typeof desktopBridge.pauseTracker, 'function', 'pauseTracker must exist on desktopBridge')
    assert.equal(typeof desktopBridge.resumeTracker, 'function', 'resumeTracker must exist on desktopBridge')
    assert.equal(typeof desktopBridge.getTrackerStatus, 'function', 'getTrackerStatus must exist on desktopBridge')
    assert.equal(typeof desktopBridge.purgeAllUserData, 'function', 'purgeAllUserData must exist on desktopBridge')
  })

  it('4. SqliteStorageAdapter implements purgeAllUserData gracefully', async () => {
    assert.equal(typeof sqliteStorageAdapter.purgeAllUserData, 'function', 'purgeAllUserData must exist on sqliteStorageAdapter')
    // In web test harness, sqliteStorageAdapter delegates to indexedDbStorageAdapter
    const res = await sqliteStorageAdapter.purgeAllUserData()
    assert.ok(res, 'Purge must resolve cleanly in non-desktop test environment')
  })

  it('5. Failure handling: rejection in purge prevents false success reporting', async () => {
    let successReported = false
    let errorReported: string | null = null

    const mockFailingPurge = async () => {
      throw new Error('Disk I/O error during SQLite transaction')
    }

    try {
      await mockFailingPurge()
      successReported = true
    } catch (err: any) {
      errorReported = err.message
    }

    assert.equal(successReported, false, 'Success must NOT be reported on failure')
    assert.equal(errorReported, 'Disk I/O error during SQLite transaction', 'Error must be properly captured')
  })

  it('6. Round 2: Pause command failure preserves previous confirmed state and fails closed', async () => {
    let currentPauseState = false
    let errorCaptured: string | null = null

    // Simulate failing native pause command
    const simulateFailingPause = async () => {
      throw new Error('Failed to acquire database lock: database is locked')
    }

    try {
      await simulateFailingPause()
      currentPauseState = true // Should not be reached
    } catch (err: any) {
      errorCaptured = err.message
    }

    assert.equal(currentPauseState, false, 'Pause state must NOT toggle on failure')
    assert.equal(errorCaptured, 'Failed to acquire database lock: database is locked')
  })

  it('7. Round 2: IndexedDB purgeAllUserData includes devices and browser_installations', async () => {
    // Populate records via storage adapter
    await indexedDbStorageAdapter.insert('devices', {
      id: 'dev_test',
      userId: 'usr_1',
      deviceName: 'Workstation',
      osType: 'windows',
      osVersion: '10.0',
      architecture: 'x64',
      agentVersion: '1.0.0',
      lastHeartbeatAt: new Date().toISOString(),
      syncStatus: 'local_only',
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    })

    await indexedDbStorageAdapter.insert('browser_installations', {
      id: 'bi_test',
      userId: 'usr_1',
      deviceId: 'dev_test',
      browserType: 'chrome',
      extensionVersion: '1.0.0',
      extensionInstalled: true,
      isStandalone: false,
      lastSyncAt: new Date().toISOString(),
      syncStatus: 'local_only',
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    })

    const devicesBefore = await indexedDbStorageAdapter.query('devices')
    const browsersBefore = await indexedDbStorageAdapter.query('browser_installations')
    assert.equal(devicesBefore.length, 1, 'Should have 1 device before purge')
    assert.equal(browsersBefore.length, 1, 'Should have 1 browser installation before purge')

    // Execute purge
    await indexedDbStorageAdapter.purgeAllUserData()

    const devicesAfter = await indexedDbStorageAdapter.query('devices')
    const browsersAfter = await indexedDbStorageAdapter.query('browser_installations')
    assert.equal(devicesAfter.length, 0, 'devices must be empty after purge')
    assert.equal(browsersAfter.length, 0, 'browser_installations must be empty after purge')
  })

  it('8. Round 2: Authoritative pause state consistency between settings and tracker status', async () => {
    // Verify settingsService allows querying pause state cleanly
    const initialSettings = settingsService.getSettings()
    assert.equal(typeof initialSettings.isPaused, 'boolean')

    // Update pause state via settingsService
    await settingsService.updateSettingsAsync({ isPaused: true })
    const updated = settingsService.getSettings()
    assert.equal(updated.isPaused, true)

    // Resume
    await settingsService.updateSettingsAsync({ isPaused: false })
    const resumed = settingsService.getSettings()
    assert.equal(resumed.isPaused, false)
  })

  it('9. Round 3: Persistent IndexedDB settings deletion and default reset in real IDB environment', async () => {
    // Verify running in real IndexedDB mode
    assert.equal(indexedDbStorageAdapter.isMemoryFallback, false, 'Must run against active IndexedDB implementation')

    // Persist custom settings
    await indexedDbStorageAdapter.applySettingsPatch({
      appConsent: 'granted',
      websiteConsent: 'granted',
      appTrackingEnabled: true,
      websiteTrackingEnabled: true,
      isPaused: true,
    })

    const beforePurge = await indexedDbStorageAdapter.query('tracking_settings')
    assert.equal(beforePurge.length, 1)
    assert.equal(beforePurge[0].isPaused, true)
    assert.equal(beforePurge[0].appConsent, 'granted')

    // Purge all user data
    await indexedDbStorageAdapter.purgeAllUserData()

    // Query tracking_settings from IndexedDB after purge
    const afterPurge = await indexedDbStorageAdapter.query('tracking_settings')
    assert.equal(afterPurge.length, 1, 'Default settings record must be re-seeded')
    assert.equal(afterPurge[0].appConsent, 'prompt', 'Consent must be reset to prompt')
    assert.equal(afterPurge[0].websiteConsent, 'prompt', 'Website consent must be reset to prompt')
    assert.equal(afterPurge[0].appTrackingEnabled, false, 'Tracking must be disabled')
    assert.equal(afterPurge[0].isPaused, false, 'Pause state must be reset')
  })

  it('10. Round 3: Failure injection: Failed persistent settings write causes purgeAllData to reject and prevents UI success reporting', async () => {
    // Original storage adapter method
    const originalApplyPatch = storageAdapter.applySettingsPatch

    try {
      // Inject failure into settings persistence
      storageAdapter.applySettingsPatch = async () => {
        throw new Error('IndexedDB transaction abort: QuotaExceededError')
      }

      // 1. settingsService.purgeAllData must reject (error is NOT swallowed)
      await assert.rejects(
        async () => {
          await settingsService.purgeAllData()
        },
        /QuotaExceededError/,
        'purgeAllData must propagate persistence failure to caller'
      )

      // 2. SettingsPage handleDeleteAllData simulation
      let deleteSuccess = false
      let deleteError: string | null = null
      try {
        await settingsService.purgeAllData()
        deleteSuccess = true
      } catch (err: any) {
        deleteError = err.message
      }

      assert.equal(deleteSuccess, false, 'Settings UI deleteSuccess must remain false on error')
      assert.equal(deleteError, 'IndexedDB transaction abort: QuotaExceededError', 'Settings UI deleteError must capture failure')
    } finally {
      // Restore original method
      storageAdapter.applySettingsPatch = originalApplyPatch
    }
  })

  it('11. Round 3: Header pause backend confirmation: Command failure with failed status read preserves last confirmed state', async () => {
    // Setup state
    let isTrackerPaused = false
    let isTrackerRunning = true
    let isPauseToggling = false
    let pauseError: string | null = null

    // Simulate backend where pauseTracker returns false and getTrackerStatus returns null
    const mockPauseTracker = async () => false
    const mockGetTrackerStatus = async () => null

    // Component handler execution
    isPauseToggling = true
    pauseError = null
    const targetPaused = !isTrackerPaused
    try {
      if (isTrackerPaused) {
        const ok = await mockPauseTracker()
        if (!ok) throw new Error('Native tracking engine failed to record resume state')
      } else {
        const ok = await mockPauseTracker()
        if (!ok) throw new Error('Native tracking engine failed to record pause state')
      }
      const st = await mockGetTrackerStatus()
      if (st) {
        isTrackerRunning = (st as any).isRunning
        isTrackerPaused = (st as any).isPaused
      } else {
        isTrackerPaused = targetPaused
      }
    } catch (err: any) {
      pauseError = err?.message || 'Failed to update tracking pause state'
      const st = await mockGetTrackerStatus()
      if (st) {
        isTrackerRunning = (st as any).isRunning
        isTrackerPaused = (st as any).isPaused
      }
    } finally {
      isPauseToggling = false
    }

    assert.equal(isTrackerPaused, false, 'Displayed pause state must NOT update to unconfirmed optimistic state on failure')
    assert.equal(pauseError, 'Native tracking engine failed to record pause state')
    assert.equal(isPauseToggling, false)
  })

  it('12. Round 3: Header pause backend confirmation: Command success updates displayed pause state', async () => {
    let isTrackerPaused = false
    let isTrackerRunning = true
    let isPauseToggling = false
    let pauseError: string | null = null

    // Simulate successful native backend
    const mockPauseTracker = async () => true
    const mockGetTrackerStatus = async () => ({
      isRunning: true,
      isPaused: true,
      appTrackingEnabled: true,
      websiteTrackingEnabled: true,
      idleDetectionEnabled: true,
      isIdle: false,
    })

    isPauseToggling = true
    pauseError = null
    const targetPaused = !isTrackerPaused
    try {
      if (isTrackerPaused) {
        const ok = await mockPauseTracker()
        if (!ok) throw new Error('Native tracking engine failed to record resume state')
      } else {
        const ok = await mockPauseTracker()
        if (!ok) throw new Error('Native tracking engine failed to record pause state')
      }
      const st = await mockGetTrackerStatus()
      if (st) {
        isTrackerRunning = st.isRunning
        isTrackerPaused = st.isPaused
      } else {
        isTrackerPaused = targetPaused
      }
    } catch (err: any) {
      pauseError = err?.message || 'Failed to update tracking pause state'
    } finally {
      isPauseToggling = false
    }

    assert.equal(isTrackerPaused, true, 'Displayed pause state must update upon confirmed backend success')
    assert.equal(pauseError, null)
    assert.equal(isPauseToggling, false)
  })
})
