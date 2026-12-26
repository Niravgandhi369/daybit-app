import { invoke } from '@tauri-apps/api/core'
import { desktopBridge } from '../../desktop/desktopBridge.ts'
import type { StorageEntityName } from '../contracts/IStorageAdapter.ts'
import type {
  ISyncService,
  EnqueueChangeParams,
} from '../contracts/ISyncService.ts'
import {
  calculateBackoffMs,
  generateIdempotencyKey,
  isDeviceStale,
  type SyncQueueItem,
  type EntitySyncWatermark,
  type SyncQueueSummary,
  type ConflictRecord,
} from '../../models/sync.model.ts'
import { indexedDbStorageAdapter } from '../storage/IndexedDbStorageAdapter.ts'

interface SyncQueueMemoryStore {
  queue: Map<string, SyncQueueItem>
  watermarks: Map<string, EntitySyncWatermark>
  conflicts: Map<string, ConflictRecord>
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'))
  })
}

function transactionToPromise(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'))
  })
}

/**
 * Authoritative Offline Synchronization Service
 *
 * Implements `ISyncService` adhering to NUPSF v0.1 & NIRAV-LEGAL-001 v2.0.
 *
 * Capabilities:
 * 1. Dual-Engine execution: Native SQLite (desktop) via Rust IPC; IndexedDB (browser).
 * 2. Idempotent change tracking with deterministic FIFO ordering.
 * 3. Bounded exponential backoff with jitter and non-destructive failure recording.
 * 4. Crash recovery: resets in-flight processing records on restart.
 * 5. 30-day stale device quarantine evaluation.
 * 6. Conflict preservation & field-level watermark tracking.
 * 7. ZERO `any`, 100% strict type safety.
 */
export class SyncService implements ISyncService {
  private static instance: SyncService | null = null
  private isInitialized = false
  private memoryStore: SyncQueueMemoryStore = {
    queue: new Map(),
    watermarks: new Map(),
    conflicts: new Map(),
  }

  public static getInstance(): SyncService {
    if (!SyncService.instance) {
      SyncService.instance = new SyncService()
    }
    return SyncService.instance
  }

  private isDesktop(): boolean {
    return desktopBridge.isRunningInDesktop()
  }

  public async initialize(): Promise<void> {
    if (this.isInitialized) return

    if (this.isDesktop()) {
      // Crash recovery on desktop startup
      await invoke<number>('sync_recover_processing')
    } else {
      // Initialize IndexedDB schema
      await indexedDbStorageAdapter.initialize()
      await this.recoverProcessingItems()
    }

    this.isInitialized = true
  }

  public async enqueueChange(params: EnqueueChangeParams): Promise<SyncQueueItem> {
    await this.initialize()

    // Privacy Invariant: Basic mode cannot sync automatic granular session records
    if (params.entity === 'activity_sessions' || params.entity === 'idle_sessions') {
      const payloadObj = params.payload as { detailLevel?: string } | null
      if (payloadObj && payloadObj.detailLevel === 'basic') {
        throw new Error(
          `[Daybit Sync Privacy Invariant] Cannot persist or sync individual session records in Basic Mode. Entity: ${params.entity}`
        )
      }
    }

    if (this.isDesktop()) {
      return await invoke<SyncQueueItem>('sync_enqueue', {
        input: {
          entity: params.entity,
          entityId: params.entityId,
          operation: params.operation,
          userId: params.userId,
          deviceId: params.deviceId,
          version: params.version,
          payload: params.payload,
          maxRetries: params.maxRetries ?? 5,
        },
      })
    }

    // Browser IndexedDB / Memory execution
    const idempotencyKey = generateIdempotencyKey(
      params.entity,
      params.entityId,
      params.operation,
      params.version
    )
    const now = new Date().toISOString()
    const maxRetries = params.maxRetries ?? 5

    const db = indexedDbStorageAdapter.getDbInstance()
    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      // Memory Store execution
      let existingItem: SyncQueueItem | undefined
      for (const item of this.memoryStore.queue.values()) {
        if (item.idempotencyKey === idempotencyKey) {
          existingItem = item
          break
        }
      }

      if (existingItem) {
        const updated: SyncQueueItem = {
          ...existingItem,
          payload: structuredClone(params.payload),
          updatedAt: now,
        }
        this.memoryStore.queue.set(updated.id, updated)
        return structuredClone(updated)
      }

      const newItem: SyncQueueItem = {
        id: `queue_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        idempotencyKey,
        entity: params.entity,
        entityId: params.entityId,
        operation: params.operation,
        userId: params.userId,
        deviceId: params.deviceId,
        version: params.version,
        payload: structuredClone(params.payload),
        status: 'pending',
        retryCount: 0,
        maxRetries,
        nextRetryAt: null,
        lastAttemptedAt: null,
        errorDetails: null,
        createdAt: now,
        updatedAt: now,
      }
      this.memoryStore.queue.set(newItem.id, newItem)
      return structuredClone(newItem)
    }

    // Native IndexedDB execution
    const tx = db.transaction('sync_queue', 'readwrite')
    const store = tx.objectStore('sync_queue')
    const index = store.index('idempotencyKey')

    const existing = await requestToPromise(index.get(idempotencyKey))
    if (existing) {
      const existingItem = existing as SyncQueueItem
      const updated: SyncQueueItem = {
        ...existingItem,
        payload: structuredClone(params.payload),
        updatedAt: now,
      }
      store.put(updated)
      await transactionToPromise(tx)
      return structuredClone(updated)
    }

    const newItem: SyncQueueItem = {
      id: `queue_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      idempotencyKey,
      entity: params.entity,
      entityId: params.entityId,
      operation: params.operation,
      userId: params.userId,
      deviceId: params.deviceId,
      version: params.version,
      payload: structuredClone(params.payload),
      status: 'pending',
      retryCount: 0,
      maxRetries,
      nextRetryAt: null,
      lastAttemptedAt: null,
      errorDetails: null,
      createdAt: now,
      updatedAt: now,
    }
    store.add(newItem)
    await transactionToPromise(tx)
    return structuredClone(newItem)
  }

  public async getNextBatch(batchSize = 50): Promise<SyncQueueItem[]> {
    await this.initialize()

    if (this.isDesktop()) {
      return await invoke<SyncQueueItem[]>('sync_get_next_batch', { batchSize })
    }

    const now = new Date()
    const db = indexedDbStorageAdapter.getDbInstance()

    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      const candidates = Array.from(this.memoryStore.queue.values()).filter((item) => {
        if (item.status === 'pending') return true
        if (item.status === 'retryable_failure') {
          if (!item.nextRetryAt) return true
          return new Date(item.nextRetryAt) <= now
        }
        return false
      })

      candidates.sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1))
      return structuredClone(candidates.slice(0, batchSize))
    }

    const tx = db.transaction('sync_queue', 'readonly')
    const store = tx.objectStore('sync_queue')
    const rawItems = await requestToPromise(store.getAll())
    const candidates = ((rawItems as SyncQueueItem[]) || []).filter((item) => {
      if (item.status === 'pending') return true
      if (item.status === 'retryable_failure') {
        if (!item.nextRetryAt) return true
        return new Date(item.nextRetryAt) <= now
      }
      return false
    })

    candidates.sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1))
    return structuredClone(candidates.slice(0, batchSize))
  }

  public async markProcessing(ids: readonly string[]): Promise<void> {
    await this.initialize()
    if (ids.length === 0) return

    if (this.isDesktop()) {
      await invoke<void>('sync_mark_processing', { ids: Array.from(ids) })
      return
    }

    const now = new Date().toISOString()
    const db = indexedDbStorageAdapter.getDbInstance()

    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      const idSet = new Set(ids)
      for (const [id, item] of this.memoryStore.queue.entries()) {
        if (idSet.has(id)) {
          this.memoryStore.queue.set(id, {
            ...item,
            status: 'processing',
            lastAttemptedAt: now,
            updatedAt: now,
          })
        }
      }
      return
    }

    const tx = db.transaction('sync_queue', 'readwrite')
    const store = tx.objectStore('sync_queue')

    for (const id of ids) {
      const item = (await requestToPromise(store.get(id))) as SyncQueueItem | undefined
      if (item) {
        store.put({
          ...item,
          status: 'processing',
          lastAttemptedAt: now,
          updatedAt: now,
        })
      }
    }

    await transactionToPromise(tx)
  }

  public async acknowledgeSync(ids: readonly string[], syncedAt: string): Promise<void> {
    await this.initialize()
    if (ids.length === 0) return

    if (this.isDesktop()) {
      await invoke<void>('sync_acknowledge', { ids: Array.from(ids), syncedAt })
      return
    }

    const db = indexedDbStorageAdapter.getDbInstance()
    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      const idSet = new Set(ids)
      for (const [id, item] of this.memoryStore.queue.entries()) {
        if (idSet.has(id)) {
          this.memoryStore.queue.set(id, {
            ...item,
            status: 'synced',
            updatedAt: syncedAt,
          })
        }
      }
      return
    }

    const tx = db.transaction('sync_queue', 'readwrite')
    const store = tx.objectStore('sync_queue')

    for (const id of ids) {
      const item = (await requestToPromise(store.get(id))) as SyncQueueItem | undefined
      if (item) {
        store.put({
          ...item,
          status: 'synced',
          updatedAt: syncedAt,
        })
      }
    }

    await transactionToPromise(tx)
  }

  public async recordFailure(id: string, error: string, isPermanent = false): Promise<void> {
    await this.initialize()

    if (this.isDesktop()) {
      await invoke<void>('sync_record_failure', { id, error, isPermanent })
      return
    }

    const now = new Date().toISOString()
    const db = indexedDbStorageAdapter.getDbInstance()

    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      const item = this.memoryStore.queue.get(id)
      if (!item) return

      const nextRetryCount = item.retryCount + 1
      const shouldBePermanent = isPermanent || nextRetryCount >= item.maxRetries

      if (shouldBePermanent) {
        this.memoryStore.queue.set(id, {
          ...item,
          status: 'permanent_failure',
          retryCount: nextRetryCount,
          errorDetails: error,
          updatedAt: now,
        })
      } else {
        const backoffMs = calculateBackoffMs(nextRetryCount)
        const nextRetryAt = new Date(Date.now() + backoffMs).toISOString()
        this.memoryStore.queue.set(id, {
          ...item,
          status: 'retryable_failure',
          retryCount: nextRetryCount,
          nextRetryAt,
          errorDetails: error,
          updatedAt: now,
        })
      }
      return
    }

    const tx = db.transaction('sync_queue', 'readwrite')
    const store = tx.objectStore('sync_queue')
    const item = (await requestToPromise(store.get(id))) as SyncQueueItem | undefined
    if (!item) return

    const nextRetryCount = item.retryCount + 1
    const shouldBePermanent = isPermanent || nextRetryCount >= item.maxRetries

    if (shouldBePermanent) {
      store.put({
        ...item,
        status: 'permanent_failure',
        retryCount: nextRetryCount,
        errorDetails: error,
        updatedAt: now,
      })
    } else {
      const backoffMs = calculateBackoffMs(nextRetryCount)
      const nextRetryAt = new Date(Date.now() + backoffMs).toISOString()
      store.put({
        ...item,
        status: 'retryable_failure',
        retryCount: nextRetryCount,
        nextRetryAt,
        errorDetails: error,
        updatedAt: now,
      })
    }

    await transactionToPromise(tx)
  }

  public async getQueueSummary(): Promise<SyncQueueSummary> {
    await this.initialize()

    if (this.isDesktop()) {
      return await invoke<SyncQueueSummary>('sync_get_summary')
    }

    const db = indexedDbStorageAdapter.getDbInstance()
    let items: SyncQueueItem[] = []

    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      items = Array.from(this.memoryStore.queue.values())
    } else {
      const tx = db.transaction('sync_queue', 'readonly')
      const store = tx.objectStore('sync_queue')
      items = ((await requestToPromise(store.getAll())) as SyncQueueItem[]) || []
    }

    let totalPending = 0
    let totalProcessing = 0
    let totalSynced = 0
    let totalRetryable = 0
    let totalPermanent = 0

    for (const item of items) {
      if (item.status === 'pending') totalPending += 1
      else if (item.status === 'processing') totalProcessing += 1
      else if (item.status === 'synced') totalSynced += 1
      else if (item.status === 'retryable_failure') totalRetryable += 1
      else if (item.status === 'permanent_failure') totalPermanent += 1
    }

    const isStale = await this.isDeviceStale()

    return {
      totalPending,
      totalProcessing,
      totalSynced,
      totalRetryableFailures: totalRetryable,
      totalPermanentFailures: totalPermanent,
      isStaleDevice: isStale,
    }
  }

  public async getWatermarks(): Promise<Record<StorageEntityName, EntitySyncWatermark>> {
    await this.initialize()

    if (this.isDesktop()) {
      const list = await invoke<Array<{ entity: StorageEntityName; lastSyncedPosition: string; lastSyncedAt: string }>>(
        'sync_get_watermarks'
      )
      const map: Partial<Record<StorageEntityName, EntitySyncWatermark>> = {}
      for (const w of list) {
        map[w.entity] = w
      }
      return map as Record<StorageEntityName, EntitySyncWatermark>
    }

    const db = indexedDbStorageAdapter.getDbInstance()
    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      const map: Partial<Record<StorageEntityName, EntitySyncWatermark>> = {}
      for (const [entity, w] of this.memoryStore.watermarks.entries()) {
        map[entity as StorageEntityName] = w
      }
      return map as Record<StorageEntityName, EntitySyncWatermark>
    }

    const tx = db.transaction('sync_watermarks', 'readonly')
    const store = tx.objectStore('sync_watermarks')
    const rawItems = (await requestToPromise(store.getAll())) as EntitySyncWatermark[]
    const map: Partial<Record<StorageEntityName, EntitySyncWatermark>> = {}
    for (const w of rawItems || []) {
      map[w.entity] = w
    }
    return map as Record<StorageEntityName, EntitySyncWatermark>
  }

  public async updateWatermark(
    entity: StorageEntityName,
    position: string,
    syncedAt?: string
  ): Promise<void> {
    await this.initialize()

    if (this.isDesktop()) {
      await invoke<void>('sync_update_watermark', {
        entity,
        position,
        syncedAt: syncedAt ?? null,
      })
      return
    }

    const now = syncedAt ?? new Date().toISOString()
    const watermark: EntitySyncWatermark = {
      entity,
      lastSyncedPosition: position,
      lastSyncedAt: now,
    }

    const db = indexedDbStorageAdapter.getDbInstance()
    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      this.memoryStore.watermarks.set(entity, watermark)
      return
    }

    const tx = db.transaction('sync_watermarks', 'readwrite')
    const store = tx.objectStore('sync_watermarks')
    store.put(watermark)
    await transactionToPromise(tx)
  }

  public async recordConflict(
    conflict: Omit<ConflictRecord, 'id' | 'occurredAt'>
  ): Promise<ConflictRecord> {
    await this.initialize()

    if (this.isDesktop()) {
      const id = await invoke<string>('sync_record_conflict', { input: conflict })
      return {
        id,
        occurredAt: new Date().toISOString(),
        ...conflict,
      }
    }

    const now = new Date().toISOString()
    const id = `conflict_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const record: ConflictRecord = {
      id,
      occurredAt: now,
      ...conflict,
    }

    const db = indexedDbStorageAdapter.getDbInstance()
    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      this.memoryStore.conflicts.set(id, record)
      return structuredClone(record)
    }

    const tx = db.transaction('sync_conflicts', 'readwrite')
    const store = tx.objectStore('sync_conflicts')
    store.add(record)
    await transactionToPromise(tx)
    return structuredClone(record)
  }

  public async getUnresolvedConflicts(): Promise<ConflictRecord[]> {
    await this.initialize()

    const db = indexedDbStorageAdapter.getDbInstance()
    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      return structuredClone(Array.from(this.memoryStore.conflicts.values()))
    }

    const tx = db.transaction('sync_conflicts', 'readonly')
    const store = tx.objectStore('sync_conflicts')
    const raw = (await requestToPromise(store.getAll())) as ConflictRecord[]
    return structuredClone(raw || [])
  }

  public async recoverProcessingItems(): Promise<number> {
    if (this.isDesktop()) {
      return await invoke<number>('sync_recover_processing')
    }

    const now = new Date().toISOString()
    const db = indexedDbStorageAdapter.getDbInstance()

    if (!db || indexedDbStorageAdapter.isUsingMemoryFallback()) {
      let recovered = 0
      for (const [id, item] of this.memoryStore.queue.entries()) {
        if (item.status === 'processing') {
          this.memoryStore.queue.set(id, {
            ...item,
            status: 'pending',
            updatedAt: now,
          })
          recovered += 1
        }
      }
      return recovered
    }

    const tx = db.transaction('sync_queue', 'readwrite')
    const store = tx.objectStore('sync_queue')
    const all = ((await requestToPromise(store.getAll())) as SyncQueueItem[]) || []
    let recovered = 0

    for (const item of all) {
      if (item.status === 'processing') {
        store.put({
          ...item,
          status: 'pending',
          updatedAt: now,
        })
        recovered += 1
      }
    }

    await transactionToPromise(tx)
    return recovered
  }

  public async isDeviceStale(): Promise<boolean> {
    const watermarks = await this.getWatermarks()
    let latestSync: string | null = null

    for (const w of Object.values(watermarks)) {
      if (!latestSync || w.lastSyncedAt > latestSync) {
        latestSync = w.lastSyncedAt
      }
    }

    return isDeviceStale(latestSync, 30)
  }
}

export const syncService = SyncService.getInstance()
