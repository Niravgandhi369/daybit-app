import type { StorageEntityName } from './IStorageAdapter'
import type {
  SyncQueueItem,
  SyncOperationType,
  EntitySyncWatermark,
  SyncQueueSummary,
  ConflictRecord,
} from '../../models/sync.model'

export interface EnqueueChangeParams {
  readonly entity: StorageEntityName
  readonly entityId: string
  readonly operation: SyncOperationType
  readonly userId: string
  readonly deviceId: string
  readonly version: number
  readonly payload: unknown
  readonly maxRetries?: number
}

/**
 * Authoritative Offline Sync Service Contract
 *
 * Manages durable queue operations, bounded retry lifecycle, crash recovery,
 * conflict preservation, and stale device quarantine across SQLite & IndexedDB.
 */
export interface ISyncService {
  initialize(): Promise<void>

  /**
   * Enqueue a local mutation for offline replication.
   * Uses deterministic idempotency key to prevent duplicates upon retry.
   */
  enqueueChange(params: EnqueueChangeParams): Promise<SyncQueueItem>

  /**
   * Retrieve the next deterministic FIFO batch of pending/retryable items.
   * Bounded by batchSize and scheduled nextRetryAt.
   */
  getNextBatch(batchSize?: number): Promise<SyncQueueItem[]>

  /**
   * Mark a batch of items as actively processing.
   */
  markProcessing(ids: readonly string[]): Promise<void>

  /**
   * Acknowledge confirmed successful sync processing.
   * Updates queue items to 'synced' and marks corresponding entity sync_status as 'synced'.
   */
  acknowledgeSync(ids: readonly string[], syncedAt: string): Promise<void>

  /**
   * Record operation failure with structured error details.
   * Applies bounded exponential backoff with jitter, or marks 'permanent_failure'.
   */
  recordFailure(id: string, error: string, isPermanent?: boolean): Promise<void>

  /**
   * Retrieve summary statistics of queue state.
   */
  getQueueSummary(): Promise<SyncQueueSummary>

  /**
   * Retrieve all entity watermarks.
   */
  getWatermarks(): Promise<Record<StorageEntityName, EntitySyncWatermark>>

  /**
   * Update watermark for a specific entity after confirmed replication.
   */
  updateWatermark(entity: StorageEntityName, position: string, syncedAt?: string): Promise<void>

  /**
   * Safely record an unresolvable or reconciled conflict for audit trail.
   */
  recordConflict(conflict: Omit<ConflictRecord, 'id' | 'occurredAt'>): Promise<ConflictRecord>

  /**
   * Retrieve conflicts requiring review.
   */
  getUnresolvedConflicts(): Promise<ConflictRecord[]>

  /**
   * Crash Recovery: Reset items abandoned in 'processing' back to 'pending'.
   */
  recoverProcessingItems(): Promise<number>

  /**
   * Check if device is quarantined (> 30 days offline).
   */
  isDeviceStale(): Promise<boolean>
}

