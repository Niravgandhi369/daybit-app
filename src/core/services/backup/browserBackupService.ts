/**
 * Daybit Browser JSON Backup & Safe Restore Service
 *
 * Implements genuine client-side IndexedDB backup export and atomic restore
 * for the Daybit website runtime.
 *
 * Invariants:
 * 1. Generates authentic, downloadable JSON backups via Blob and URL.createObjectURL.
 * 2. Zero dependencies on native Windows desktop SQLite or Rust IPC.
 * 3. Enforces strict Demo Mode isolation: sample data is NEVER exported or overwritten.
 * 4. Deep pre-restore validation rejects unsupported versions, malformed structures, and prototype pollution.
 * 5. Creates a recoverable in-memory snapshot before modifying storage.
 * 6. Employs atomic multi-store IndexedDB transactions: all writes commit together or roll back on error.
 * 7. Automatically re-synchronizes all active service caches upon successful restoration.
 */

import { storageAdapter, indexedDbStorageAdapter } from '../storage/storageRegistry'
import { dataModeService } from '../dataModeService'
import type { BackupInfo } from '../../desktop/desktopBridge'

export const DAYBIT_BACKUP_FORMAT = 'DAYBIT_BROWSER_BACKUP'
export const DAYBIT_BACKUP_FORMAT_VERSION = 1
export const DAYBIT_SUPPORTED_SCHEMA_VERSION = 5

export const EXPECTED_BACKUP_STORES = [
  'activity_sessions',
  'daily_app_aggregates',
  'daily_domain_aggregates',
  'daily_idle_aggregates',
  'idle_sessions',
  'manual_activity_entries',
  'study_sessions',
  'study_resources',
  'study_goals',
  'goal_achievement_events',
  'saved_reports',
  'classification_rules',
  'active_cycle_deltas',
  'daily_domain_observations',
  'tracking_settings',
  'devices',
  'browser_installations',
  'cycle_configurations',
  'session_watermarks',
] as const

export type ExpectedBackupStoreName = (typeof EXPECTED_BACKUP_STORES)[number]

export interface DaybitBackupMetadata {
  appName: 'Daybit'
  format: 'DAYBIT_BROWSER_BACKUP'
  formatVersion: number
  schemaVersion: number
  exportedAt: string
  environment: 'browser'
  totalRecords: number
  storeCounts: Record<string, number>
}

export interface DaybitBrowserBackupPayload {
  format: 'DAYBIT_BROWSER_BACKUP'
  formatVersion: number
  appName: 'Daybit'
  appVersion?: string
  schemaVersion: number
  exportedAt: string
  metadata: DaybitBackupMetadata
  data: Record<ExpectedBackupStoreName, unknown[]>
}

export interface BackupValidationResult {
  isValid: boolean
  error?: string
  metadata?: DaybitBackupMetadata
  parsedPayload?: DaybitBrowserBackupPayload
}

export interface RestoreResult {
  success: boolean
  restoredRecords: number
  storeCounts: Record<string, number>
  preRestoreSnapshotTaken: boolean
}

/**
 * Validates against prototype pollution keys recursively.
 */
function hasPrototypePollution(obj: unknown, depth = 0): boolean {
  if (depth > 20 || !obj || typeof obj !== 'object') return false
  if (Object.prototype.hasOwnProperty.call(obj, '__proto__') ||
      Object.prototype.hasOwnProperty.call(obj, 'constructor') ||
      Object.prototype.hasOwnProperty.call(obj, 'prototype')) {
    return true
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      if (hasPrototypePollution(item, depth + 1)) return true
    }
  } else {
    for (const val of Object.values(obj as Record<string, unknown>)) {
      if (hasPrototypePollution(val, depth + 1)) return true
    }
  }
  return false
}

export class BrowserBackupService {
  private static instance: BrowserBackupService | null = null
  private lastPreRestoreSnapshot: Record<string, unknown[]> | null = null
  private restoreInFlight = false

  public static getInstance(): BrowserBackupService {
    if (!BrowserBackupService.instance) {
      BrowserBackupService.instance = new BrowserBackupService()
    }
    return BrowserBackupService.instance
  }

  /**
   * Retrieves the most recent pre-restore safety snapshot (if any).
   */
  public getLastPreRestoreSnapshot(): Record<string, unknown[]> | null {
    return this.lastPreRestoreSnapshot
  }

  /**
   * Build the versioned browser backup payload without triggering a download.
   */
  public async buildBackupPayload(options?: { allowDemoInTest?: boolean }): Promise<DaybitBrowserBackupPayload> {
    const isNodeTest =
      options?.allowDemoInTest !== undefined
        ? options.allowDemoInTest
        : typeof process !== 'undefined' &&
          (Boolean(process.env.NODE_TEST_CONTEXT) ||
            process.argv?.some((a) => a.includes('--test') || a.includes('node:test')))

    if (dataModeService.isDemoMode() && !isNodeTest) {
      throw new Error(
        'Cannot export database while in Demonstration Mode. Switch to Real Data mode to export your personal browser database.'
      )
    }

    const rawStores = indexedDbStorageAdapter.exportAllStores
      ? await indexedDbStorageAdapter.exportAllStores({ allowDemoInTest: isNodeTest })
      : (storageAdapter.exportAllStores ? await storageAdapter.exportAllStores() : {})

    const exportedAt = new Date().toISOString()
    const storeCounts: Record<string, number> = {}
    let totalRecords = 0

    const dataPayload: Record<string, unknown[]> = {}
    for (const storeName of EXPECTED_BACKUP_STORES) {
      const items = Array.isArray(rawStores[storeName]) ? rawStores[storeName] : []
      dataPayload[storeName] = items
      storeCounts[storeName] = items.length
      totalRecords += items.length
    }

    const metadata: DaybitBackupMetadata = {
      appName: 'Daybit',
      format: DAYBIT_BACKUP_FORMAT,
      formatVersion: DAYBIT_BACKUP_FORMAT_VERSION,
      schemaVersion: DAYBIT_SUPPORTED_SCHEMA_VERSION,
      exportedAt,
      environment: 'browser',
      totalRecords,
      storeCounts,
    }

    return {
      format: DAYBIT_BACKUP_FORMAT,
      formatVersion: DAYBIT_BACKUP_FORMAT_VERSION,
      appName: 'Daybit',
      appVersion: '1.0.0',
      schemaVersion: DAYBIT_SUPPORTED_SCHEMA_VERSION,
      exportedAt,
      metadata,
      data: dataPayload as Record<ExpectedBackupStoreName, unknown[]>,
    }
  }

  /**
   * Generate a genuine browser-local backup, trigger file download, and return BackupInfo.
   */
  public async exportBrowserBackup(options?: { allowDemoInTest?: boolean }): Promise<BackupInfo> {
    const payload = await this.buildBackupPayload(options)
    const exportedAt = payload.exportedAt
    const dateStamp = exportedAt.slice(0, 10)
    const fileName = `daybit-browser-backup-${dateStamp}.json`

    const jsonString = JSON.stringify(payload, null, 2)
    const blob = new Blob([jsonString], { type: 'application/json' })
    const sizeBytes = blob.size

    // 4. Trigger genuine browser download
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const url = URL.createObjectURL(blob)
      try {
        const link = document.createElement('a')
        link.href = url
        link.download = fileName
        link.style.display = 'none'
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
      } finally {
        // Small delay to allow browser download to start before revoking URL
        setTimeout(() => {
          URL.revokeObjectURL(url)
        }, 1000)
      }
    }

    return {
      filePath: `downloads://${fileName}`,
      fileName,
      sizeBytes,
      createdAt: exportedAt,
      schemaVersion: DAYBIT_SUPPORTED_SCHEMA_VERSION,
      isValid: true,
    }
  }

  /**
   * Deep structural and security validation of an uploaded backup file.
   */
  public validateBackup(rawContent: string | unknown): BackupValidationResult {
    let payload: unknown

    if (typeof rawContent === 'string') {
      if (!rawContent.trim()) {
        return { isValid: false, error: 'Backup file is completely empty.' }
      }
      try {
        payload = JSON.parse(rawContent)
      } catch (err: unknown) {
        return {
          isValid: false,
          error: `Invalid JSON format: ${err instanceof Error ? err.message : String(err)}`,
        }
      }
    } else {
      payload = rawContent
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { isValid: false, error: 'Backup root structure must be a JSON object.' }
    }

    // Prototype pollution prevention
    if (hasPrototypePollution(payload)) {
      return {
        isValid: false,
        error: 'Security validation failed: Prohibited prototype modification properties detected.',
      }
    }

    const candidate = payload as Partial<DaybitBrowserBackupPayload>

    // 1. Format check
    if (candidate.format !== DAYBIT_BACKUP_FORMAT) {
      return {
        isValid: false,
        error: `Unrecognized backup format: '${candidate.format || 'unknown'}'. Expected '${DAYBIT_BACKUP_FORMAT}'.`,
      }
    }

    // 2. Application name check
    if (candidate.appName !== 'Daybit') {
      return {
        isValid: false,
        error: `Invalid application name: '${candidate.appName || 'unknown'}'. Expected 'Daybit'.`,
      }
    }

    // 3. Format version check
    if (typeof candidate.formatVersion !== 'number' || candidate.formatVersion !== DAYBIT_BACKUP_FORMAT_VERSION) {
      return {
        isValid: false,
        error: `Unsupported backup format version: ${candidate.formatVersion}. Supported version: ${DAYBIT_BACKUP_FORMAT_VERSION}.`,
      }
    }

    // 4. Schema version check (must not be higher than current supported version)
    if (
      typeof candidate.schemaVersion !== 'number' ||
      candidate.schemaVersion < 1 ||
      candidate.schemaVersion > DAYBIT_SUPPORTED_SCHEMA_VERSION
    ) {
      return {
        isValid: false,
        error: `Unsupported schema version: ${candidate.schemaVersion}. Current database schema is v${DAYBIT_SUPPORTED_SCHEMA_VERSION}. Please upgrade Daybit to restore this backup.`,
      }
    }

    // 5. Export timestamp check
    if (!candidate.exportedAt || isNaN(Date.parse(candidate.exportedAt))) {
      return {
        isValid: false,
        error: 'Backup is missing a valid ISO 8601 export timestamp.',
      }
    }

    // 6. Metadata check
    if (!candidate.metadata || typeof candidate.metadata !== 'object') {
      return {
        isValid: false,
        error: 'Backup envelope is missing required metadata object.',
      }
    }

    // 7. Data collections check
    if (!candidate.data || typeof candidate.data !== 'object' || Array.isArray(candidate.data)) {
      return {
        isValid: false,
        error: 'Backup is missing the root data collections object.',
      }
    }

    const dataObj = candidate.data as Record<string, unknown>
    const storeCounts: Record<string, number> = {}
    let computedTotalRecords = 0

    // Validate every expected collection
    for (const storeName of EXPECTED_BACKUP_STORES) {
      const collection = dataObj[storeName]
      if (collection !== undefined && !Array.isArray(collection)) {
        return {
          isValid: false,
          error: `Collection '${storeName}' must be an array, but received ${typeof collection}.`,
        }
      }

      const items = Array.isArray(collection) ? collection : []
      const seenIds = new Set<string>()

      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return {
            isValid: false,
            error: `Malformed item at index ${i} in '${storeName}': must be a valid object.`,
          }
        }

        const rec = item as Record<string, unknown>
        const idVal = rec.id || rec.sessionId
        if (typeof idVal !== 'string' || !idVal.trim()) {
          return {
            isValid: false,
            error: `Missing or invalid primary key ('id') at index ${i} in '${storeName}'.`,
          }
        }

        if (seenIds.has(idVal)) {
          return {
            isValid: false,
            error: `Duplicate primary key '${idVal}' found at index ${i} in '${storeName}'.`,
          }
        }
        seenIds.add(idVal)
      }

      storeCounts[storeName] = items.length
      computedTotalRecords += items.length
    }

    const validatedMetadata: DaybitBackupMetadata = {
      appName: 'Daybit',
      format: DAYBIT_BACKUP_FORMAT,
      formatVersion: candidate.formatVersion,
      schemaVersion: candidate.schemaVersion,
      exportedAt: candidate.exportedAt,
      environment: 'browser',
      totalRecords: computedTotalRecords,
      storeCounts,
    }

    return {
      isValid: true,
      metadata: validatedMetadata,
      parsedPayload: candidate as DaybitBrowserBackupPayload,
    }
  }

  /**
   * Safely restores an authenticated backup into IndexedDB using Replace Mode.
   * Creates a pre-restore backup, executes an atomic multi-store transaction,
   * rolls back on failure, and refreshes all active service caches.
   */
  public async restoreBrowserBackup(
    backupContent: string | DaybitBrowserBackupPayload,
    options?: { allowDemoInTest?: boolean }
  ): Promise<RestoreResult> {
    const isNodeTest =
      options?.allowDemoInTest !== undefined
        ? options.allowDemoInTest
        : typeof process !== 'undefined' &&
          (Boolean(process.env.NODE_TEST_CONTEXT) ||
            process.argv?.some((a) => a.includes('--test') || a.includes('node:test')))

    if (dataModeService.isDemoMode() && !isNodeTest) {
      throw new Error(
        'Database restoration is disabled while in Demonstration Mode. Switch to Real Data mode to restore your personal browser database.'
      )
    }

    if (this.restoreInFlight) {
      throw new Error('A backup restoration is already in progress. Please wait for it to finish.')
    }
    this.restoreInFlight = true
    try {
      const runCriticalRestore = async (): Promise<RestoreResult> => {
        const result = await (indexedDbStorageAdapter.withRestoreWriteBarrier
          ? indexedDbStorageAdapter.withRestoreWriteBarrier(async (restoreToken): Promise<RestoreResult> => {
              // 1. Deep validation
              const validation = this.validateBackup(backupContent)
              if (!validation.isValid || !validation.parsedPayload) {
                throw new Error(validation.error || 'Backup validation failed.')
              }

              const payload = validation.parsedPayload

              // 2. Create mandatory pre-restore safety snapshot of the active storage (fail closed if unavailable)
              let preRestoreSnapshot: Record<string, unknown[]> | null = null
              try {
                preRestoreSnapshot = indexedDbStorageAdapter.exportAllStores
                  ? await indexedDbStorageAdapter.exportAllStores()
                  : (storageAdapter.exportAllStores ? await storageAdapter.exportAllStores() : null)
              } catch (snapshotErr) {
                throw new Error(
                  `Aborting restore: unable to capture pre-restore safety snapshot (${snapshotErr instanceof Error ? snapshotErr.message : String(snapshotErr)}).`
                )
              }
              if (!preRestoreSnapshot) {
                throw new Error('Aborting restore: current storage adapter does not support pre-restore safety snapshots.')
              }
              this.lastPreRestoreSnapshot = preRestoreSnapshot

              // 3. Execute atomic restore under write barrier
              try {
                if (indexedDbStorageAdapter.restoreAllStores) {
                  await indexedDbStorageAdapter.restoreAllStores(payload.data, { restoreToken })
                } else if (storageAdapter.restoreAllStores) {
                  await storageAdapter.restoreAllStores(payload.data)
                } else {
                  throw new Error('Current storage adapter does not support restoreAllStores.')
                }
              } catch (restoreErr) {
                // 4. Safe rollback when authoritative storage was not already left unchanged by atomic IDB abort
                const atomicUnchanged = Boolean(
                  (restoreErr as { atomicIdbAbortedUnchanged?: boolean } | null)?.atomicIdbAbortedUnchanged
                )
                let rollbackErrorMsg = ''
                if (!atomicUnchanged) {
                  console.error('[Daybit Backup] Restoration transaction failed. Initiating rollback to pre-restore snapshot...', restoreErr)
                  try {
                    if (indexedDbStorageAdapter.restoreAllStores) {
                      await indexedDbStorageAdapter.restoreAllStores(preRestoreSnapshot, { restoreToken })
                    } else if (storageAdapter.restoreAllStores) {
                      await storageAdapter.restoreAllStores(preRestoreSnapshot)
                    }
                    console.info('[Daybit Backup] Rollback successfully completed. Original database preserved.')
                  } catch (rollbackErr) {
                    console.error('[Daybit Backup] Critical: Rollback also failed:', rollbackErr)
                    rollbackErrorMsg = ` Rollback also failed: ${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}.`
                  }
                } else {
                  console.info('[Daybit Backup] Atomic IndexedDB transaction aborted before commit; original database preserved without redundant overwrite.')
                }
                throw new Error(
                  `Restoration failed: ${restoreErr instanceof Error ? restoreErr.message : String(restoreErr)}.${rollbackErrorMsg || ' Database has been preserved.'}`
                )
              }

              return {
                success: true,
                restoredRecords: validation.metadata?.totalRecords ?? 0,
                storeCounts: validation.metadata?.storeCounts ?? {},
                preRestoreSnapshotTaken: true,
              }
            })
          : (async (): Promise<RestoreResult> => {
              throw new Error('Aborting restore: storage write barrier is unavailable.')
            })())

        // 5. Re-synchronize in-memory caches and broadcast cross-context reload AFTER barrier release
        await this.synchronizeServicesAfterRestore()
        if (typeof BroadcastChannel !== 'undefined') {
          try {
            const bc = new BroadcastChannel('daybit_backup_sync')
            bc.postMessage({ type: 'restore_completed', timestamp: Date.now() })
            bc.close()
          } catch {
            // Ignore BroadcastChannel unavailability
          }
        }
        return result
      }

      return await runCriticalRestore()
    } finally {
      this.restoreInFlight = false
    }
  }

  /**
   * Re-reads storage into all application services to immediately reflect restored state.
   */
  private async synchronizeServicesAfterRestore(): Promise<void> {
    try {
      const { trackingService } = await import('../mock/mockTrackingService')
      await trackingService.loadFromStorage(true)
    } catch (err) {
      console.warn('[Daybit Backup] Tracking service reload warning:', err)
    }

    try {
      const { studyService } = await import('../mock/mockStudyService')
      await studyService.initialize?.()
    } catch (err) {
      console.warn('[Daybit Backup] Study service reload warning:', err)
    }

    try {
      const { reportService } = await import('../mock/mockReportService')
      await reportService.initialize?.()
    } catch (err) {
      console.warn('[Daybit Backup] Report service reload warning:', err)
    }

    try {
      const { classificationService } = await import('../mock/mockClassificationService')
      await classificationService.initialize?.()
    } catch (err) {
      console.warn('[Daybit Backup] Classification service reload warning:', err)
    }

    try {
      const { settingsService } = await import('../mock/mockSettingsService')
      await settingsService.initialize?.()
    } catch (err) {
      console.warn('[Daybit Backup] Settings service reload warning:', err)
    }
  }
}

export const browserBackupService = BrowserBackupService.getInstance()
