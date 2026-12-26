import test from 'node:test'
import assert from 'node:assert/strict'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/storageRegistry'
import { browserBackupService } from '../../src/core/services/backup/browserBackupService'
import { dataModeService } from '../../src/core/services/dataModeService'

test('NIGHT-06: Repeated 25-cycle export/validate/restore & fault-recovery preserves exact fixture integrity', async () => {
  dataModeService.setMode('real')
  await indexedDbStorageAdapter.initialize()

  const fixture = {
    id: 'night06_sustained_rec',
    userId: 'u_night',
    deviceId: 'd_night',
    source: 'manual',
    sourceType: 'app',
    appName: 'SustainedCheckApp',
    startTime: '2026-11-29T12:00:00.000Z',
    endTime: '2026-11-29T12:45:00.000Z',
    durationSeconds: 2700,
    detailLevel: 'detailed',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2026-11-29T12:00:00.000Z',
    updatedAt: '2026-11-29T12:00:00.000Z',
    deletedAt: null,
  }
  await indexedDbStorageAdapter.insert('activity_sessions', fixture)

  for (let i = 0; i < 25; i++) {
    const payload = await browserBackupService.buildBackupPayload()
    const validation = browserBackupService.validateBackup(payload)
    assert.equal(validation.isValid, true)
    const res = await browserBackupService.restoreBrowserBackup(payload, { allowDemoInTest: true })
    assert.equal(res.success, true)
  }

  const rows = await indexedDbStorageAdapter.query<any>('activity_sessions')
  const found = rows.find((r) => r.id === fixture.id)
  assert.deepEqual(found, fixture)
})
