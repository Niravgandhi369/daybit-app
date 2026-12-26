import test from 'node:test'
import assert from 'node:assert/strict'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/storageRegistry'
import { browserBackupService } from '../../src/core/services/backup/browserBackupService'
import { dataModeService } from '../../src/core/services/dataModeService'

test('NIGHT-02 & NIGHT-03: Browser restore enforces pre-restore snapshot, concurrency guard, QuotaExceeded rollback, and recovery', async () => {
  dataModeService.setMode('real')
  await indexedDbStorageAdapter.initialize()

  const knownGood = {
    id: 'night02_good_session',
    userId: 'u_night',
    deviceId: 'd_night',
    source: 'manual',
    sourceType: 'app',
    appName: 'KnownGoodApp',
    startTime: '2026-11-29T10:00:00.000Z',
    endTime: '2026-11-29T10:30:00.000Z',
    durationSeconds: 1800,
    detailLevel: 'detailed',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2026-11-29T10:00:00.000Z',
    updatedAt: '2026-11-29T10:00:00.000Z',
    deletedAt: null,
  }
  await indexedDbStorageAdapter.insert('activity_sessions', knownGood)
  const validBackup = await browserBackupService.buildBackupPayload()

  const origExport = indexedDbStorageAdapter.exportAllStores.bind(indexedDbStorageAdapter)
  const origRestore = indexedDbStorageAdapter.restoreAllStores.bind(indexedDbStorageAdapter)

  // 1. Fail-closed on invalid backup & release restoreInFlight guard
  await assert.rejects(
    () => browserBackupService.restoreBrowserBackup('{"invalid":true}', { allowDemoInTest: true }),
    /Unrecognized backup format/i,
  )

  // 2. Fail-closed if pre-restore safety snapshot fails (and release restoreInFlight guard)
  indexedDbStorageAdapter.exportAllStores = async () => {
    throw new Error('Simulated IDB read failure before restore')
  }
  await assert.rejects(
    () => browserBackupService.restoreBrowserBackup(validBackup, { allowDemoInTest: true }),
    /unable to capture pre-restore safety snapshot/,
  )
  indexedDbStorageAdapter.exportAllStores = origExport

  // 2. Concurrent restore rejection
  let releaseRestore!: () => void
  const gate = new Promise<void>((r) => { releaseRestore = r })
  indexedDbStorageAdapter.restoreAllStores = async (data, opts) => {
    await gate
    return origRestore(data, opts)
  }
  const firstCall = browserBackupService.restoreBrowserBackup(validBackup, { allowDemoInTest: true })
  await assert.rejects(
    () => browserBackupService.restoreBrowserBackup(validBackup, { allowDemoInTest: true }),
    /already in progress/,
  )
  releaseRestore()
  await firstCall

  // 3. Low-storage / QuotaExceededError during restore triggers rollback and preserves knownGood
  let failNextRestore = true
  indexedDbStorageAdapter.restoreAllStores = async (data, opts) => {
    if (failNextRestore) {
      failNextRestore = false
      const err = new Error('QuotaExceededError: Insufficient storage space')
      err.name = 'QuotaExceededError'
      throw err
    }
    return origRestore(data, opts)
  }
  await assert.rejects(
    () => browserBackupService.restoreBrowserBackup(validBackup, { allowDemoInTest: true }),
    /QuotaExceededError/,
  )
  indexedDbStorageAdapter.restoreAllStores = origRestore

  const rowsAfterRollback = await indexedDbStorageAdapter.query<any>('activity_sessions')
  const preserved = rowsAfterRollback.find((r) => r.id === knownGood.id)
  assert.deepEqual(preserved, knownGood, 'Pre-existing valid record must survive failed restore via rollback')

  // 4. Subsequent restore succeeds once storage availability returns
  const recovered = await browserBackupService.restoreBrowserBackup(validBackup, { allowDemoInTest: true })
  assert.equal(recovered.success, true)

  // 5. Ordinary write triggered DURING a failing restore waits for write barrier and is NOT overwritten by rollback
  let restoreStartedResolve!: () => void
  const restoreStarted = new Promise<void>((r) => { restoreStartedResolve = r })
  indexedDbStorageAdapter.restoreAllStores = async () => {
    restoreStartedResolve()
    await new Promise((r) => setTimeout(r, 30))
    throw new Error('QuotaExceededError: simulated concurrent restore failure')
  }
  const failingRestorePromise = browserBackupService.restoreBrowserBackup(validBackup, { allowDemoInTest: true })
  await restoreStarted

  // Launch concurrent ordinary write while restore is active (and rollback will run when restore fails)
  const concurrentWriteRec = {
    ...knownGood,
    id: 'night02_concurrent_write_during_fail',
    appName: 'ConcurrentSafeApp',
  }
  const writePromise = indexedDbStorageAdapter.insert('activity_sessions', concurrentWriteRec as any)

  await assert.rejects(() => failingRestorePromise, /QuotaExceededError/)
  indexedDbStorageAdapter.restoreAllStores = origRestore
  await writePromise

  const rowsAfterConcurrentWrite = await indexedDbStorageAdapter.query<any>('activity_sessions')
  assert.ok(rowsAfterConcurrentWrite.some((r) => r.id === knownGood.id), 'Pre-restore record preserved')
  assert.ok(
    rowsAfterConcurrentWrite.some((r) => r.id === concurrentWriteRec.id),
    'Concurrent ordinary write during failing restore must NOT be overwritten by rollback',
  )

  // 6. Cross-context navigator.locks coordination fails closed when another tab holds the lock
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      locks: {
        request: async (_name: string, _opts: unknown, cb: (lock: null) => Promise<unknown>) => cb(null),
      },
    },
  })
  try {
    await assert.rejects(
      () => browserBackupService.restoreBrowserBackup(validBackup, { allowDemoInTest: true }),
      /Another browser tab or context/i,
    )
  } finally {
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc)
    }
  }
})
