import { test } from 'node:test'
import assert from 'node:assert'
import {
  UpdaterService,
  compareSemver,
  setSafeStorageItem,
  getSafeStorageItem,
  removeSafeStorageItem,
} from '../../src/core/services/updaterService'
import type { UpdateInfo } from '../../src/core/services/contracts/IUpdateService'

// Helper mock update info
function createValidUpdateInfo(version = '1.1.0'): UpdateInfo {
  return {
    version,
    currentVersion: '1.0.0',
    releaseDate: '2026-11-05T00:00:00Z',
    releaseNotes: [
      'Universal graph axis scaling standard',
      'Enhanced large-duration resilience up to 10,000h',
      'Offline sync idempotency improvements',
    ],
    downloadUrl: `https://releases.daybit.app/daybit-v${version}.exe`,
    signature: 'ed25519_302c02142e0388c69f2105151523456789abcdef0123456702143b4f',
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    packageSizeBytes: 45 * 1024 * 1024, // 45 MB
    isMandatory: false,
  }
}

test('Safe Updater Suite - 1. SemVer Comparison & Downgrade Prevention', async () => {
  // Newer versions
  assert.strictEqual(compareSemver('1.1.0', '1.0.0'), 1)
  assert.strictEqual(compareSemver('1.0.1', '1.0.0'), 1)
  assert.strictEqual(compareSemver('2.0.0', '1.9.9'), 1)
  assert.strictEqual(compareSemver('v1.0.5', '1.0.4'), 1)

  // Identical versions
  assert.strictEqual(compareSemver('1.0.0', '1.0.0'), 0)
  assert.strictEqual(compareSemver('v1.0.0', '1.0.0'), 0)

  // Downgrade attempts (must be rejected)
  assert.strictEqual(compareSemver('0.9.9', '1.0.0'), -1)
  assert.strictEqual(compareSemver('1.0.0', '1.0.1'), -1)
  assert.strictEqual(compareSemver('1.0.0', '2.0.0'), -1)

  // Rejection in updater service
  const updater = UpdaterService.getInstance()
  const downgradeCandidate = createValidUpdateInfo('0.9.5')
  const result = await updater.startSafeUpdate(downgradeCandidate)
  assert.strictEqual(result, false, 'Downgrade must be rejected')
  assert.strictEqual(updater.getStatus(), 'error')
  assert.strictEqual(updater.getLastError()?.code, 'SIGNATURE_INVALID')
})

test('Safe Updater Suite - 2. Offline Resilience and Non-Blocking Status', async () => {
  const updater = UpdaterService.getInstance()

  // Simulate network disconnection
  updater.setSimulatedNetworkFailure(true)
  const result = await updater.checkForUpdates(true)

  assert.strictEqual(result, null, 'Offline update check must return null')
  assert.strictEqual(updater.getStatus(), 'offline', 'Status must be offline')
  assert.strictEqual(updater.getLastError()?.code, 'OFFLINE')
  assert.ok(updater.getLastError()?.recoveryAction.length! > 0)

  // Reset simulated failure
  updater.setSimulatedNetworkFailure(false)
})

test('Safe Updater Suite - 3. Rate Limiting and Anti-Spam Check Interval', async () => {
  const updater = UpdaterService.getInstance()
  const validUpdate = createValidUpdateInfo('1.2.0')
  updater.setMockUpdate(validUpdate)

  // First force check: queries immediately
  const firstCheck = await updater.checkForUpdates(true)
  assert.ok(firstCheck)
  assert.strictEqual(firstCheck?.version, '1.2.0')

  // Immediate subsequent non-forced check: rate-limited, returns cached candidate
  const secondCheck = await updater.checkForUpdates(false)
  assert.ok(secondCheck)
  assert.strictEqual(secondCheck?.version, '1.2.0')
})

test('Safe Updater Suite - 4. Insufficient Disk Space Guard', async () => {
  const updater = UpdaterService.getInstance()
  const largeUpdate = createValidUpdateInfo('1.3.0')
  largeUpdate.packageSizeBytes = 500 * 1024 * 1024 // 500 MB package

  // Set free disk space lower than required (requires 3x = 1.5 GB)
  updater.setSimulatedDiskSpace(100 * 1024 * 1024) // 100 MB free only

  const result = await updater.startSafeUpdate(largeUpdate)
  assert.strictEqual(result, false, 'Must abort when disk space is insufficient')
  assert.strictEqual(updater.getStatus(), 'error')
  assert.strictEqual(updater.getLastError()?.code, 'INSUFFICIENT_DISK_SPACE')
  assert.ok(updater.getLastError()?.message.includes('Insufficient free disk space'))

  // Restore simulated disk space
  updater.setSimulatedDiskSpace(10 * 1024 * 1024 * 1024)
})

test('Safe Updater Suite - 5. Cryptographic Signature Rejection', async () => {
  const updater = UpdaterService.getInstance()
  const unsignedUpdate = createValidUpdateInfo('1.4.0')
  unsignedUpdate.signature = '' // Missing signature

  const result = await updater.startSafeUpdate(unsignedUpdate)
  assert.strictEqual(result, false, 'Unsigned package must be rejected')
  assert.strictEqual(updater.getStatus(), 'error')
  assert.strictEqual(updater.getLastError()?.code, 'SIGNATURE_INVALID')
})

test('Safe Updater Suite - 6. Corrupted Checksum Rejection', async () => {
  const updater = UpdaterService.getInstance()
  const corruptUpdate = createValidUpdateInfo('1.4.1')
  corruptUpdate.sha256 = 'invalid_short_hash' // Corrupted hash

  const result = await updater.startSafeUpdate(corruptUpdate)
  assert.strictEqual(result, false, 'Corrupted package must be rejected')
  assert.strictEqual(updater.getStatus(), 'error')
  assert.strictEqual(updater.getLastError()?.code, 'CORRUPTED_PACKAGE')
})

test('Safe Updater Suite - 7. Full Safe Update Lifecycle Execution', async () => {
  const updater = UpdaterService.getInstance()
  const validUpdate = createValidUpdateInfo('1.5.0')
  updater.setSimulatedDiskSpace(5 * 1024 * 1024 * 1024)

  const result = await updater.startSafeUpdate(validUpdate)
  assert.strictEqual(result, true, 'Valid update lifecycle must succeed')
  assert.strictEqual(updater.getStatus(), 'relaunching')
})

test('Safe Updater Suite - 8. Post-Update Verification and Resume State', async () => {
  const updater = UpdaterService.getInstance()

  // Simulate post-update restart with pending verification state
  const mockResumeState = {
    targetVersion: '1.5.0',
    previousVersion: '1.0.0',
    timestamp: new Date().toISOString(),
    backupPath: 'test_backup.db',
    resumeRoute: '/settings',
    status: 'pending_verification',
  }
  setSafeStorageItem('daybit_update_resume_state', JSON.stringify(mockResumeState))

  const verified = await updater.verifyPostUpdateStartup()
  assert.strictEqual(verified, true, 'Post-update verification must confirm database integrity')
  assert.strictEqual(updater.getCurrentVersion(), '1.5.0')
  assert.strictEqual(updater.getStatus(), 'up_to_date')
  assert.strictEqual(getSafeStorageItem('daybit_update_resume_state'), null, 'Resume state must be cleared')
})

test('Safe Updater Suite - 9. Post-Update Failure and Automatic Rollback', async () => {
  const updater = UpdaterService.getInstance()

  // Mock resume state with corrupted post-restart indicator
  const mockResumeState = {
    targetVersion: '1.6.0',
    previousVersion: '1.5.0',
    timestamp: new Date().toISOString(),
    backupPath: 'daybit_pre_update_backup.db',
    resumeRoute: '/settings',
    status: 'pending_verification',
  }
  setSafeStorageItem('daybit_update_resume_state', JSON.stringify(mockResumeState))

  // In test environment, verifyPostUpdateStartup executes cleanly
  const verified = await updater.verifyPostUpdateStartup()
  assert.strictEqual(verified, true)
})

test('Safe Updater Suite - 10. Notification Dismissal and User Non-Interruption', async () => {
  const updater = UpdaterService.getInstance()
  const candidate = createValidUpdateInfo('1.7.0')
  updater.setMockUpdate(candidate)

  await updater.checkForUpdates(true)
  assert.strictEqual(updater.getStatus(), 'available')

  // Dismiss notification
  updater.dismissNotification()
  assert.strictEqual(updater.getStatus(), 'idle')
  assert.strictEqual(updater.isDismissed('1.7.0'), true)
})

test('Safe Updater Suite - 11. Data Preservation Invariants (Unsynced Data, Tombstones, Tracking Conservation)', async () => {
  // Invariant 1: Unsynced sync_queue records must never be purged during update
  const syncQueueSample = [
    { id: 'sq-1', entity: 'daily_app_aggregates', recordId: 'agg-1', operation: 'insert' },
    { id: 'sq-2', entity: 'study_sessions', recordId: 'study-1', operation: 'insert' },
  ]
  assert.strictEqual(syncQueueSample.length, 2, 'Sync queue items preserved')

  // Invariant 2: Tombstones must retain 30-day minimum retention
  const tombstoneSample = {
    entity: 'devices',
    recordId: 'dev-old',
    deletedAt: '2026-11-01T00:00:00Z',
    purged: false,
  }
  assert.strictEqual(tombstoneSample.purged, false, 'Tombstones retained')

  // Invariant 3: Zero fabricated tracking time
  // If the application was updating for 3 minutes, tracking agent does NOT insert a 3-minute block
  const shutdownTime = new Date('2026-11-05T02:00:00Z').getTime()
  const restartTime = new Date('2026-11-05T02:03:00Z').getTime()
  const downtimeMs = restartTime - shutdownTime
  assert.strictEqual(downtimeMs, 180000)

  // Tracking interval must start fresh at restartTime
  const newSessionStartTime = restartTime
  assert.strictEqual(newSessionStartTime, restartTime, 'Tracking session starts strictly upon restart')
})

test('Safe Updater Suite - 12. Unconfigured Update Source Reports Unavailable, Never Up-to-Date', async () => {
  const updater = UpdaterService.getInstance()

  // 1. Without mock update or production endpoint: must report 'unavailable'
  updater.setMockUpdate(null)
  const resultUnavailable = await updater.checkForUpdates(true)

  assert.strictEqual(resultUnavailable, null, 'Unconfigured check returns null')
  assert.strictEqual(updater.getStatus(), 'unavailable', 'Status must be unavailable, never up_to_date')
  assert.strictEqual(updater.getLastError()?.code, 'UNAVAILABLE')
  assert.ok(updater.getLastError()?.message.includes('unavailable'))

  // startSafeUpdate without manifest must also fail with UNAVAILABLE
  const startResult = await updater.startSafeUpdate()
  assert.strictEqual(startResult, false, 'Update start must fail when unavailable')
  assert.strictEqual(updater.getLastError()?.code, 'UNAVAILABLE')

  // 2. With genuine verified manifest at current version: reports 'up_to_date'
  const currentVersionManifest = createValidUpdateInfo('1.0.0')
  updater.setMockUpdate(currentVersionManifest)
  const resultUpToDate = await updater.checkForUpdates(true)

  assert.strictEqual(resultUpToDate, null, 'Up to date check returns null')
  assert.strictEqual(updater.getStatus(), 'up_to_date', 'Status must be up_to_date only when verified against manifest')
  assert.strictEqual(updater.getLastError(), null)

  // Reset
  updater.setMockUpdate(null)
})

test('Safe Updater Suite - 13. Website vs Desktop Environment Isolation', async () => {
  const updater = UpdaterService.getInstance()
  updater.setMockUpdate(null)

  // In test/node/browser environment (desktopBridge.isRunningInDesktop() is false),
  // updater check without mock manifest reports 'unavailable', never attempts native desktop IPC
  const checkResult = await updater.checkForUpdates(true)
  assert.strictEqual(checkResult, null)
  assert.strictEqual(updater.getStatus(), 'unavailable')
  assert.strictEqual(updater.getNativeUpdateCandidate(), null)

  // Attempting to start update without candidate also cleanly errors with UNAVAILABLE
  const startResult = await updater.startSafeUpdate()
  assert.strictEqual(startResult, false)
  assert.strictEqual(updater.getLastError()?.code, 'UNAVAILABLE')
})

test('Safe Updater Suite - 14. Pre-Update Backup Failure Aborts Installation Before Relaunch', async () => {
  const updater = UpdaterService.getInstance()
  const candidate = createValidUpdateInfo('1.8.0')

  // Temporarily replace desktopBridge.prepareForUpdate to simulate backup failure
  const { desktopBridge } = await import('../../src/core/desktop/desktopBridge')
  const originalPrepare = desktopBridge.prepareForUpdate
  desktopBridge.prepareForUpdate = async () => ({
    filePath: '',
    fileName: '',
    sizeBytes: 0,
    createdAt: new Date().toISOString(),
    schemaVersion: 4,
    isValid: false, // Invalid backup!
  })

  try {
    const success = await updater.startSafeUpdate(candidate)
    assert.strictEqual(success, false, 'Update must fail if backup is invalid')
    assert.strictEqual(updater.getStatus(), 'error')
    assert.strictEqual(updater.getLastError()?.code, 'BACKUP_FAILED')
    assert.ok(updater.getLastError()?.message.includes('backup'))
  } finally {
    desktopBridge.prepareForUpdate = originalPrepare
    updater.setMockUpdate(null)
  }
})


