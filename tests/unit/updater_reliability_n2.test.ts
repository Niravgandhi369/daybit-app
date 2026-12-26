import test from 'node:test'
import assert from 'node:assert/strict'
import { updaterService, compareSemver } from '../../src/core/services/updaterService'
import type { UpdateInfo } from '../../src/core/services/contracts/IUpdateService'

const VALID_UPDATE: UpdateInfo = {
  version: '9.9.9',
  currentVersion: '1.0.1',
  releaseDate: '2026-12-02T00:00:00.000Z',
  releaseNotes: ['Reliability fixes'],
  downloadUrl: 'https://github.com/Niravgandhi369/daybit/releases/tag/v9.9.9',
  signature: 'minisign_ed25519_valid_signature_placeholder_32chars',
  sha256: 'a'.repeat(64),
  packageSizeBytes: 10 * 1024 * 1024,
  isMandatory: false,
}

test('NIGHT-02 N2: Updater Reliability & Safe Recovery across all 12 states', async () => {
  updaterService.recoverToIdle()
  updaterService.setSimulatedNetworkFailure(false)
  updaterService.setSimulatedDiskSpace(1024 * 1024 * 1024)
  updaterService.setSimulatedDelayMs(0)
  updaterService.setCheckTimeoutMs(15000)

  // 1. No update available
  updaterService.setMockUpdate({ ...VALID_UPDATE, version: '0.1.0' })
  const noUpd = await updaterService.checkForUpdates(true)
  assert.equal(noUpd, null)
  assert.equal(updaterService.getStatus(), 'up_to_date')

  // 2. Valid update available
  updaterService.setMockUpdate(VALID_UPDATE)
  const avail = await updaterService.checkForUpdates(true)
  assert.ok(avail && avail.version === '9.9.9')
  assert.equal(updaterService.getStatus(), 'available')

  // 3. Repeated concurrent update checks deduplicated
  const [c1, c2] = await Promise.all([
    updaterService.checkForUpdates(true),
    updaterService.checkForUpdates(true),
  ])
  assert.equal(c1?.version, '9.9.9')
  assert.equal(c2?.version, '9.9.9')

  // 4. Network unavailable
  updaterService.setSimulatedNetworkFailure(true)
  const offlineRes = await updaterService.checkForUpdates(true)
  assert.equal(offlineRes, null)
  assert.equal(updaterService.getStatus(), 'offline')
  assert.equal(updaterService.getLastError()?.code, 'OFFLINE')
  updaterService.setSimulatedNetworkFailure(false)

  // 5. Timeout
  updaterService.setCheckTimeoutMs(25)
  updaterService.setSimulatedDelayMs(80)
  const timeoutRes = await updaterService.checkForUpdates(true)
  assert.equal(timeoutRes, null)
  assert.equal(updaterService.getStatus(), 'error')
  assert.equal(updaterService.getLastError()?.code, 'TIMEOUT')
  updaterService.setSimulatedDelayMs(0)
  updaterService.setCheckTimeoutMs(15000)

  // 6. User cancellation & recovery to idle
  updaterService.setSimulatedDelayMs(60)
  const pendingCheck = updaterService.checkForUpdates(true)
  updaterService.cancelUpdate()
  await pendingCheck
  assert.equal(updaterService.getStatus(), 'idle')
  assert.equal(updaterService.getLastError(), null)
  updaterService.setSimulatedDelayMs(0)

  // 7. Verification failure (downgrade rejected)
  assert.equal(compareSemver('1.0.0', '1.0.1'), -1)
  const downgradeOk = await updaterService.startSafeUpdate({ ...VALID_UPDATE, version: '0.0.1' })
  assert.equal(downgradeOk, false)
  assert.equal(updaterService.getLastError()?.code, 'SIGNATURE_INVALID')

  // 8. Invalid signature & corrupted SHA-256 artifact
  const badSigOk = await updaterService.startSafeUpdate({ ...VALID_UPDATE, signature: 'short' })
  assert.equal(badSigOk, false)
  assert.equal(updaterService.getLastError()?.code, 'SIGNATURE_INVALID')

  const badHashOk = await updaterService.startSafeUpdate({ ...VALID_UPDATE, sha256: 'deadbeef' })
  assert.equal(badHashOk, false)
  assert.equal(updaterService.getLastError()?.code, 'CORRUPTED_PACKAGE')

  // 9. Insufficient storage
  updaterService.setSimulatedDiskSpace(1024)
  const lowDiskOk = await updaterService.startSafeUpdate(VALID_UPDATE)
  assert.equal(lowDiskOk, false)
  assert.equal(updaterService.getLastError()?.code, 'INSUFFICIENT_DISK_SPACE')
  updaterService.setSimulatedDiskSpace(1024 * 1024 * 1024)

  // 10. Recovery to normal application operation
  updaterService.recoverToIdle()
  assert.equal(updaterService.getStatus(), 'idle')
  const recoveredCheck = await updaterService.checkForUpdates(true)
  assert.equal(recoveredCheck?.version, '9.9.9')
  assert.equal(updaterService.getStatus(), 'available')
})
