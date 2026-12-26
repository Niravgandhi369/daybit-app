import type { StorageEntityName } from '../services/contracts/IStorageAdapter'

export type SyncOperationType = 'create' | 'update' | 'delete' | 'restore'

export type SyncQueueStatus =
  | 'pending'
  | 'processing'
  | 'synced'
  | 'retryable_failure'
  | 'permanent_failure'

/**
 * Authoritative Offline Sync Queue Item
 *
 * Persisted durably across SQLite (desktop) and IndexedDB (browser).
 * Contains all metadata required for deterministic, idempotent offline replication.
 */
export interface SyncQueueItem {
  readonly id: string
  readonly idempotencyKey: string
  readonly entity: StorageEntityName
  readonly entityId: string
  readonly operation: SyncOperationType
  readonly userId: string
  readonly deviceId: string
  readonly version: number
  readonly payload: unknown
  readonly status: SyncQueueStatus
  readonly retryCount: number
  readonly maxRetries: number
  readonly nextRetryAt: string | null
  readonly lastAttemptedAt: string | null
  readonly errorDetails: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

/**
 * Entity-level watermark tracking the latest acknowledged sync position
 */
export interface EntitySyncWatermark {
  readonly entity: StorageEntityName
  readonly lastSyncedPosition: string
  readonly lastSyncedAt: string
}

/**
 * Sync Progress and Stale Device Status
 */
export interface SyncProgressState {
  readonly deviceId: string
  readonly userId: string
  readonly lastSuccessfulSyncAt: string | null
  readonly isStaleDevice: boolean
  readonly watermarks: Record<StorageEntityName, EntitySyncWatermark>
}

/**
 * Conflict Resolution Strategy Taxonomy
 */
export type ConflictResolutionStrategy =
  | 'lww_watermark'
  | 'manual_precedence'
  | 'additive_aggregate'
  | 'version_newer'
  | 'preserved_for_review'

/**
 * Conflict Record
 * Preserves unresolvable or reconciled conflict metadata for offline safety.
 */
export interface ConflictRecord {
  readonly id: string
  readonly entity: StorageEntityName
  readonly entityId: string
  readonly localRecord: unknown
  readonly remoteRecord: unknown
  readonly resolutionStrategy: ConflictResolutionStrategy
  readonly resolvedRecord: unknown | null
  readonly conflictDetails: string
  readonly occurredAt: string
}

export interface SyncQueueSummary {
  readonly totalPending: number
  readonly totalProcessing: number
  readonly totalSynced: number
  readonly totalRetryableFailures: number
  readonly totalPermanentFailures: number
  readonly isStaleDevice: boolean
}

/**
 * Bounded exponential backoff with jitter (in milliseconds)
 * Base: 1,000ms, Multiplier: 2^retryCount, Max: 300,000ms (5 min)
 */
export function calculateBackoffMs(retryCount: number, baseMs = 1000, maxMs = 300000): number {
  const exp = Math.min(retryCount, 8)
  const exponential = Math.min(baseMs * Math.pow(2, exp), maxMs)
  // Jitter +/- 20%
  const jitter = exponential * (0.8 + Math.random() * 0.4)
  return Math.floor(Math.min(jitter, maxMs))
}

/**
 * Deterministic idempotency key for deduplication
 */
export function generateIdempotencyKey(
  entity: StorageEntityName,
  entityId: string,
  operation: SyncOperationType,
  version: number
): string {
  return `${entity}:${entityId}:${operation}:${version}`
}

/**
 * 30-Day Stale Device Quarantine Evaluator
 * If a device has not synced for > 30 days, it is quarantined to protect tombstones.
 */
export function isDeviceStale(lastSyncAt: string | null, maxOfflineDays = 30): boolean {
  if (!lastSyncAt) return false // Fresh device / uninitialized is not stale
  const lastSyncTime = new Date(lastSyncAt).getTime()
  if (isNaN(lastSyncTime)) return false
  const now = Date.now()
  const diffDays = (now - lastSyncTime) / (1000 * 60 * 60 * 24)
  return diffDays > maxOfflineDays
}

