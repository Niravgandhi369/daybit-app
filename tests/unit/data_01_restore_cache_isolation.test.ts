import test from 'node:test'
import assert from 'node:assert/strict'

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

import { dataModeService } from '../../src/core/services/dataModeService'
import { trackingService } from '../../src/core/services'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/storageRegistry'
import { browserBackupService } from '../../src/core/services/backup/browserBackupService'

function makeIdle(id: string, offsetSec: number, durSec: number) {
  const startMs = Date.now() - 3600_000 + offsetSec * 1000
  return {
    id,
    userId: 'u_data01',
    deviceId: 'd_data01',
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(startMs + durSec * 1000).toISOString(),
    durationSeconds: durSec,
    thresholdMinutes: 5,
    status: 'Confirmed' as const,
    context: `Idle ${id}`,
    syncStatus: 'local_only' as const,
    version: 1,
    createdAt: new Date(startMs).toISOString(),
    updatedAt: new Date(startMs).toISOString(),
    deletedAt: null,
  }
}

function makeActivity(id: string, appName: string, offsetSec: number, durSec: number) {
  const startMs = Date.now() - 3600_000 + offsetSec * 1000
  return {
    id,
    userId: 'u_data01',
    deviceId: 'd_data01',
    source: 'desktop_agent' as const,
    sourceType: 'app' as const,
    appName,
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(startMs + durSec * 1000).toISOString(),
    durationSeconds: durSec,
    detailLevel: 'detailed' as const,
    classification: 'Productive' as const,
    category: 'Development',
    syncStatus: 'local_only' as const,
    version: 1,
    createdAt: new Date(startMs).toISOString(),
    updatedAt: new Date(startMs).toISOString(),
    deletedAt: null,
  }
}

test('DATA-01: Authoritative restore replaces stale cached idle and activity sessions (older backup, empty backup, repeated reload, conflicting ID)', async () => {
  dataModeService.setMode('real')
  await indexedDbStorageAdapter.initialize()

  // 1. Seed [s1, s2] + [a1] and capture backup
  const s1 = makeIdle('d01_idle_1', 0, 120)
  const s2 = makeIdle('d01_idle_2', 200, 180)
  const a1 = makeActivity('d01_act_1', 'VS Code', 0, 300)
  await indexedDbStorageAdapter.restoreAllStores({
    idle_sessions: [s1, s2],
    activity_sessions: [a1],
  })
  await trackingService.loadFromStorage(true)
  assert.equal(trackingService.getIdleSessions().length, 2)
  assert.equal(trackingService.getSessions().length, 1)

  const olderBackupJson = JSON.stringify(await browserBackupService.buildBackupPayload())

  // 2. Add post-backup sessions s3 and a2 into storage and cache
  const s3 = makeIdle('d01_idle_3', 500, 300)
  const a2 = makeActivity('d01_act_2', 'Terminal', 400, 600)
  await indexedDbStorageAdapter.restoreAllStores({
    idle_sessions: [s1, s2, s3],
    activity_sessions: [a1, a2],
  })
  await trackingService.loadFromStorage(true)
  assert.equal(trackingService.getIdleSessions().length, 3)
  assert.equal(trackingService.getSessions().length, 2)

  // 3. Restore older backup -> post-backup s3 and a2 must NOT survive in cache
  const restoreOlder = await browserBackupService.restoreBrowserBackup(olderBackupJson, { allowDemoInTest: true })
  assert.equal(restoreOlder.success, true)
  const idleAfterOlder = trackingService.getIdleSessions()
  const actAfterOlder = trackingService.getSessions()
  assert.equal(idleAfterOlder.length, 2, 'Post-backup idle session s3 must not survive older backup restore')
  assert.equal(idleAfterOlder.some((s) => s.id === 'd01_idle_3'), false)
  assert.equal(actAfterOlder.length, 1, 'Post-backup activity session a2 must not survive older backup restore')
  assert.equal(actAfterOlder.some((s) => s.id === 'd01_act_2'), false)

  // 4. Restore valid empty backup -> cache must become empty (not retain s1, s2, a1)
  await indexedDbStorageAdapter.restoreAllStores({ idle_sessions: [], activity_sessions: [] })
  const emptyBackupJson = JSON.stringify(await browserBackupService.buildBackupPayload())
  await indexedDbStorageAdapter.restoreAllStores({ idle_sessions: [s1, s2], activity_sessions: [a1] })
  await trackingService.loadFromStorage(true)
  assert.equal(trackingService.getIdleSessions().length, 2)

  const restoreEmpty = await browserBackupService.restoreBrowserBackup(emptyBackupJson, { allowDemoInTest: true })
  assert.equal(restoreEmpty.success, true)
  assert.equal(trackingService.getIdleSessions().length, 0, 'Empty backup restore must clear cached idle sessions')
  assert.equal(trackingService.getSessions().length, 0, 'Empty backup restore must clear cached activity sessions')

  // 5. Conflicting ID & repeated forced reload remain idempotent with authoritative values
  const s1Updated = { ...s1, durationSeconds: 600 }
  await indexedDbStorageAdapter.restoreAllStores({ idle_sessions: [s1Updated], activity_sessions: [a1] })
  await trackingService.loadFromStorage(true)
  await trackingService.loadFromStorage(true)
  const afterConflict = trackingService.getIdleSessions()
  assert.equal(afterConflict.length, 1)
  assert.equal(afterConflict[0].durationSeconds, 600)

  // 6. Deleted session followed by forced reload does not reappear
  await trackingService.deleteIdleSession('d01_idle_1')
  assert.equal(trackingService.getIdleSessions().length, 0)
  await trackingService.loadFromStorage(true)
  assert.equal(trackingService.getIdleSessions().length, 0)
})
