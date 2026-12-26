import type {
  IStorageAdapter,
  IStorageTransaction,
  StorageEntityMap,
  StorageEntityName,
  TypedStorageQuerySpec,
  FieldTimestampWatermark,
  ComparisonOperator,
  SessionWatermark,
  CommitSessionActivityParams,
  CommitSessionActivityResult,
  UtcDateDelta,
} from '../contracts/IStorageAdapter.ts'
import type {
  TrackingSettings,
  DailyDomainAggregate,
  ActivitySession,
  BrowserFamily,
  DailyDomainObservation,
  DailyDomainObservationInput,
  WebsiteUsageSummary,
  BrowserWebsiteBreakdown,
  BrowserWebsiteItem,
  ActivityCategory,
  ClassificationType,
  StudySession,
} from '../../models/index.ts'
import type { CycleConfig } from '../../utils/cycle.ts'
import {
  canDiscardTimerSession,
  canMutateManualSession,
  isTimerOrigin,
  resolveEffectiveOriginType,
  validateManualSessionInsert,
  validateStudySessionUpdate,
} from '../../utils/studyLifecycle.ts'
import { generateIdempotencyKey, type SyncQueueItem } from '../../models/sync.model.ts'
import { dataModeService } from '../dataModeService.ts'
import { AccumulatorValidator } from '../../utils/accumulatorValidator.ts'
import { DemoDataRegistry } from '../demo/demoDataRegistry.ts'

export const DB_NAME = 'daybit_browser_db'
export const DB_VERSION = 7
export const IDB_RESTORE_MUTEX_LOCK = `daybit_idb_restore_mutex:${DB_NAME}`
export const IDB_WRITE_COORDINATOR_LOCK = `daybit_idb_rw_lock:${DB_NAME}`

type WebLockManager = {
  request: <T>(
    name: string,
    options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean },
    callback: (lock: unknown | null) => Promise<T>
  ) => Promise<T>
}

export const ALL_STORAGE_ENTITIES: readonly StorageEntityName[] = [
  'devices',
  'browser_installations',
  'tracking_settings',
  'daily_app_aggregates',
  'daily_domain_aggregates',
  'daily_idle_aggregates',
  'manual_activity_entries',
  'activity_sessions',
  'idle_sessions',
  'classification_rules',
  'saved_reports',
  'study_resources',
  'study_sessions',
  'study_goals',
  'study_timer_state',
  'cycle_configurations',
  'active_cycle_deltas',
  'goal_achievement_events',
  'notification_events',
  'session_watermarks',
  'daily_domain_observations',
] as const

type MemoryStore = {
  [K in StorageEntityName]: Map<string, StorageEntityMap[K]>
}

function createDefaultSettings(): TrackingSettings {
  return {
    id: 'settings_local',
    userId: 'usr-local-demo',
    deviceId: 'device_browser_local',
    appConsent: 'prompt',
    websiteConsent: 'prompt',
    idleConsent: 'prompt',
    appTrackingEnabled: false,
    websiteTrackingEnabled: false,
    idleDetectionEnabled: false,
    idleThresholdMinutes: 5,
    askWhenReturning: true,
    focusRemindersEnabled: false,
    trackingDetailLevel: 'basic',
    isPaused: false,
    pauseUntil: null,
    excludedApps: ['1Password', 'Messages'],
    excludedDomains: ['bank.example.com'],
    localRetentionDays: 90,
    tombstoneRetentionDays: 30,
    cloudSyncEnabled: false,
    encryptAtRest: true,
    cycleResetTime: '00:00',
    cycleTimezone: 'auto',
    cycleConfigurationVersion: 1,
    weekStartDay: 'monday',
    syncStatus: 'local_only',
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

function createInitialMemoryStore(): MemoryStore {
  const initialSettings = createDefaultSettings()
  const settingsMap = new Map<string, TrackingSettings>()
  settingsMap.set(initialSettings.id, initialSettings)

  return {
    activity_sessions: new Map(),
    idle_sessions: new Map(),
    study_sessions: new Map(),
    study_resources: new Map(),
    study_goals: new Map(),
    study_timer_state: new Map(),
    daily_app_aggregates: new Map(),
    daily_domain_aggregates: new Map(),
    daily_idle_aggregates: new Map(),
    manual_activity_entries: new Map(),
    tracking_settings: settingsMap,
    saved_reports: new Map(),
    classification_rules: new Map(),
    devices: new Map(),
    browser_installations: new Map(),
    cycle_configurations: new Map(),
    active_cycle_deltas: new Map(),
    goal_achievement_events: new Map(),
    notification_events: new Map(),
    session_watermarks: new Map(),
    daily_domain_observations: new Map(),
  }
}

function createInitialDemoMemoryStore(): MemoryStore {
  const store = createInitialMemoryStore()
  try {
    const demoObs = DemoDataRegistry.getDomainObservations()
    for (const obs of demoObs) {
      store.daily_domain_observations.set(obs.id, structuredClone(obs))
    }
  } catch {}
  return store
}

export interface DailyBrowserDomainAggregateItem {
  id: string
  cycleDate: string
  browserFamily: BrowserFamily
  domain: string
  activeSeconds: number
  category: ActivityCategory
  classification: ClassificationType
}

function createInitialDemoWebsiteDurationMap(): Map<string, DailyBrowserDomainAggregateItem> {
  const map = new Map<string, DailyBrowserDomainAggregateItem>()
  const sampleItems: Array<{ domain: string; browserFamily: BrowserFamily; seconds: number; category: ActivityCategory; classification: ClassificationType }> = [
    { domain: 'github.com', browserFamily: 'chrome', seconds: 2400, category: 'Development', classification: 'Productive' },
    { domain: 'github.com', browserFamily: 'brave', seconds: 1200, category: 'Development', classification: 'Productive' },
    { domain: 'stackoverflow.com', browserFamily: 'chrome', seconds: 1800, category: 'Development', classification: 'Productive' },
    { domain: 'figma.com', browserFamily: 'brave', seconds: 2100, category: 'Design', classification: 'Productive' },
    { domain: 'youtube.com', browserFamily: 'firefox', seconds: 1800, category: 'Entertainment', classification: 'Unproductive' },
    { domain: 'youtube.com', browserFamily: 'chrome', seconds: 600, category: 'Entertainment', classification: 'Unproductive' },
    { domain: 'docs.rs', browserFamily: 'brave', seconds: 900, category: 'Development', classification: 'Productive' },
    { domain: 'notion.so', browserFamily: 'chrome', seconds: 1500, category: 'Productivity', classification: 'Productive' },
    { domain: 'reddit.com', browserFamily: 'firefox', seconds: 1200, category: 'Browsing', classification: 'Neutral' },
  ]
  const today = new Date().toISOString().split('T')[0]
  for (const item of sampleItems) {
    const id = `${today}:${item.browserFamily}:${item.domain}`
    map.set(id, {
      id,
      cycleDate: today,
      activeSeconds: item.seconds,
      ...item,
    })
  }
  return map
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      const err = request.error
      if (err?.name === 'QuotaExceededError') {
        reject(new Error('[Daybit IndexedDB] Storage quota exceeded. Please free disk space.'))
      } else {
        reject(err || new Error('[Daybit IndexedDB] Request failed'))
      }
    }
  })
}

function transactionToPromise(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => {
      const err = tx.error
      if (err?.name === 'QuotaExceededError') {
        reject(new Error('[Daybit IndexedDB] Storage quota exceeded. Transaction aborted.'))
      } else {
        reject(err || new Error('[Daybit IndexedDB] Transaction failed'))
      }
    }
    tx.onabort = () => {
      reject(tx.error || new Error('[Daybit IndexedDB] Transaction aborted'))
    }
  })
}

/**
 * Authoritative Browser-Native IndexedDB Storage Adapter
 *
 * Implements `IStorageAdapter` adhering to NUPSF v0.1 & NIRAV-LEGAL-001 v2.0.
 *
 * Features:
 * 1. Native W3C IndexedDB transactions and schema versioning across all 14 domain entities.
 * 2. Origin-isolated browser storage persistence surviving reloads and tab closures.
 * 3. 100% strict type safety: ZERO `any`, ZERO compiler suppressions.
 * 4. Respects Basic Mode aggregate invariants vs Detailed Mode session isolation.
 * 5. Minimum 30-day tombstone retention horizon & unacknowledged tombstone protection.
 * 6. Field-level timestamp watermark reconciliation for settings synchronization.
 * 7. Resilient error handling (quota management, transaction rollback, graceful fallback).
 */
export class IndexedDbStorageAdapter implements IStorageAdapter {
  private static instance: IndexedDbStorageAdapter | null = null
  private db: IDBDatabase | null = null
  private initPromise: Promise<void> | null = null
  private isMemoryFallback = false
  private memoryStore: MemoryStore = createInitialMemoryStore()
  private demoMemoryStore: MemoryStore = createInitialDemoMemoryStore()
  private memoryBrowserDomainAggregates = new Map<string, DailyBrowserDomainAggregateItem>()
  private demoBrowserDomainAggregates: Map<string, DailyBrowserDomainAggregateItem> = createInitialDemoWebsiteDurationMap()
  private restoreActive = false
  private restoreBarrier: Promise<void> = Promise.resolve()
  private activeRestoreTokens = new Set<symbol>()

  public isRestoreActive(): boolean {
    return this.restoreActive
  }

  private getWebLocks(): WebLockManager | undefined {
    if (typeof navigator === 'undefined') return undefined
    const locks = (navigator as unknown as { locks?: WebLockManager }).locks
    return locks && typeof locks.request === 'function' ? locks : undefined
  }

  private isRealBrowserIdbRuntime(): boolean {
    return !this.isMemoryFallback && this.db !== null && typeof window !== 'undefined' && this.isIndexedDbAvailable()
  }

  private async waitForRestoreBarrier(): Promise<void> {
    while (this.restoreActive) {
      await this.restoreBarrier
    }
  }

  /**
   * Acquires an exclusive cross-context restore lock (plus in-runtime barrier)
   * across snapshot capture, atomic restore, and any recovery rollback.
   * Only callers holding a valid parentRestoreToken from an active enclosing
   * restore may re-enter without re-acquiring the lock; unrelated async
   * operations in the same runtime cannot inherit or bypass lock ownership.
   */
  public async withRestoreWriteBarrier<T>(
    work: (restoreToken: symbol) => Promise<T>,
    parentRestoreToken?: symbol
  ): Promise<T> {
    await this.initialize()

    if (parentRestoreToken !== undefined && this.activeRestoreTokens.has(parentRestoreToken)) {
      return await work(parentRestoreToken)
    }

    const webLocks = this.getWebLocks()
    if (this.isRealBrowserIdbRuntime() && !webLocks) {
      throw new Error(
        'Aborting restore: cross-context Web Locks coordination is unavailable in this browser context.'
      )
    }

    const runUnderInMemoryBarrier = async (): Promise<T> => {
      await this.waitForRestoreBarrier()
      let release!: () => void
      this.restoreBarrier = new Promise<void>((resolve) => {
        release = resolve
      })
      this.restoreActive = true
      const token = Symbol('idb_restore_owner')
      this.activeRestoreTokens.add(token)
      try {
        return await work(token)
      } finally {
        this.activeRestoreTokens.delete(token)
        this.restoreActive = false
        release()
      }
    }

    if (webLocks) {
      return await webLocks.request(
        IDB_RESTORE_MUTEX_LOCK,
        { mode: 'exclusive', ifAvailable: true },
        async (mutexLock) => {
          if (!mutexLock) {
            throw new Error(
              'Another browser tab or context is currently restoring a backup. Concurrent cross-context restore aborted.'
            )
          }
          return await webLocks.request(
            IDB_WRITE_COORDINATOR_LOCK,
            { mode: 'exclusive' },
            async () => await runUnderInMemoryBarrier()
          )
        }
      )
    }

    return await runUnderInMemoryBarrier()
  }

  /**
   * Acquires an independent shared cross-context write lock for ordinary Real-Mode mutations,
   * holding it until the underlying IndexedDB transaction completes or aborts.
   * Never bypassed by unrelated concurrent operations in the same runtime.
   */
  private async runWithSharedWriteLock<T>(work: () => Promise<T>): Promise<T> {
    if (dataModeService.isDemoMode()) {
      return await work()
    }

    await this.initialize()

    const webLocks = this.getWebLocks()
    if (this.isRealBrowserIdbRuntime() && webLocks) {
      return await webLocks.request(
        IDB_WRITE_COORDINATOR_LOCK,
        { mode: 'shared' },
        async () => {
          await this.waitForRestoreBarrier()
          return await work()
        }
      )
    }

    await this.waitForRestoreBarrier()
    return await work()
  }

  public resetDemoMemoryStore(): void {
    this.demoMemoryStore = createInitialDemoMemoryStore()
    this.demoBrowserDomainAggregates = createInitialDemoWebsiteDurationMap()
  }

  public resetMemoryStore(): void {
    this.memoryStore = createInitialMemoryStore()
    this.memoryBrowserDomainAggregates.clear()
  }

  public getRealMemoryStore(): MemoryStore {
    return this.memoryStore
  }

  public static getInstance(): IndexedDbStorageAdapter {
    if (!IndexedDbStorageAdapter.instance) {
      IndexedDbStorageAdapter.instance = new IndexedDbStorageAdapter()
    }
    return IndexedDbStorageAdapter.instance
  }

  private isIndexedDbAvailable(): boolean {
    const idb = typeof globalThis !== 'undefined' && globalThis.indexedDB ? globalThis.indexedDB : (typeof window !== 'undefined' ? window.indexedDB : undefined)
    return typeof idb !== 'undefined' && idb !== null
  }

  public getDbInstance(): IDBDatabase | null {
    return this.db
  }

  public isUsingMemoryFallback(): boolean {
    return this.isMemoryFallback
  }

  public async initialize(): Promise<void> {
    if (this.db || this.isMemoryFallback) return

    if (!this.initPromise) {
      this.initPromise = this.openDatabase()
    }
    await this.initPromise
  }

  private async openDatabase(): Promise<void> {
    if (!this.isIndexedDbAvailable()) {
      console.warn('[Daybit Storage] IndexedDB unavailable in current runtime. Using in-memory fallback.')
      this.isMemoryFallback = true
      return
    }

    try {
      const idbFactory = typeof globalThis !== 'undefined' && globalThis.indexedDB 
        ? globalThis.indexedDB 
        : (typeof window !== 'undefined' ? window.indexedDB : null)
      if (!idbFactory) {
        throw new Error('[Daybit IndexedDB] IndexedDB factory unavailable')
      }
      const openRequest = idbFactory.open(DB_NAME, DB_VERSION)

      openRequest.onupgradeneeded = (event) => {
        const db = openRequest.result
        const oldVersion = event.oldVersion
        console.info(`[Daybit IndexedDB] Upgrading schema from v${oldVersion} to v${DB_VERSION}...`)

        // 1. devices
        if (!db.objectStoreNames.contains('devices')) {
          const store = db.createObjectStore('devices', { keyPath: 'id' })
          store.createIndex('userId', 'userId', { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 2. browser_installations
        if (!db.objectStoreNames.contains('browser_installations')) {
          const store = db.createObjectStore('browser_installations', { keyPath: 'id' })
          store.createIndex('userId', 'userId', { unique: false })
          store.createIndex('deviceId', 'deviceId', { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
        }

        // 3. tracking_settings
        if (!db.objectStoreNames.contains('tracking_settings')) {
          const store = db.createObjectStore('tracking_settings', { keyPath: 'id' })
          store.createIndex('userId', 'userId', { unique: false })
          store.createIndex('user_device', ['userId', 'deviceId'], { unique: true })
        }

        // 4. daily_app_aggregates
        if (!db.objectStoreNames.contains('daily_app_aggregates')) {
          const store = db.createObjectStore('daily_app_aggregates', { keyPath: 'id' })
          store.createIndex('user_date', ['userId', 'date'], { unique: false })
          store.createIndex('user_device_date_app', ['userId', 'deviceId', 'date', 'appName'], { unique: true })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 5. daily_domain_aggregates
        if (!db.objectStoreNames.contains('daily_domain_aggregates')) {
          const store = db.createObjectStore('daily_domain_aggregates', { keyPath: 'id' })
          store.createIndex('user_date', ['userId', 'date'], { unique: false })
          store.createIndex('user_device_date_domain', ['userId', 'deviceId', 'date', 'domain'], { unique: true })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 6. daily_idle_aggregates
        if (!db.objectStoreNames.contains('daily_idle_aggregates')) {
          const store = db.createObjectStore('daily_idle_aggregates', { keyPath: 'id' })
          store.createIndex('user_date', ['userId', 'date'], { unique: false })
          store.createIndex('user_device_date', ['userId', 'deviceId', 'date'], { unique: true })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 7. manual_activity_entries
        if (!db.objectStoreNames.contains('manual_activity_entries')) {
          const store = db.createObjectStore('manual_activity_entries', { keyPath: 'id' })
          store.createIndex('user_date', ['userId', 'date'], { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 8. activity_sessions
        if (!db.objectStoreNames.contains('activity_sessions')) {
          const store = db.createObjectStore('activity_sessions', { keyPath: 'id' })
          store.createIndex('user_startTime', ['userId', 'startTime'], { unique: false })
          store.createIndex('user_appName', ['userId', 'appName'], { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 9. idle_sessions
        if (!db.objectStoreNames.contains('idle_sessions')) {
          const store = db.createObjectStore('idle_sessions', { keyPath: 'id' })
          store.createIndex('user_startTime', ['userId', 'startTime'], { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 10. classification_rules
        if (!db.objectStoreNames.contains('classification_rules')) {
          const store = db.createObjectStore('classification_rules', { keyPath: 'id' })
          store.createIndex('userId', 'userId', { unique: false })
          store.createIndex('user_priority', ['userId', 'priority'], { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
        }

        // 11. saved_reports
        if (!db.objectStoreNames.contains('saved_reports')) {
          const store = db.createObjectStore('saved_reports', { keyPath: 'id' })
          store.createIndex('user_date', ['userId', 'date'], { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 12. study_resources
        if (!db.objectStoreNames.contains('study_resources')) {
          const store = db.createObjectStore('study_resources', { keyPath: 'id' })
          store.createIndex('userId', 'userId', { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 13. study_sessions
        if (!db.objectStoreNames.contains('study_sessions')) {
          const store = db.createObjectStore('study_sessions', { keyPath: 'id' })
          store.createIndex('user_startTime', ['userId', 'startTime'], { unique: false })
          store.createIndex('resourceId', 'resourceId', { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // 14. study_goals
        if (!db.objectStoreNames.contains('study_goals')) {
          const store = db.createObjectStore('study_goals', { keyPath: 'id' })
          store.createIndex('userId', 'userId', { unique: false })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
          store.createIndex('deletedAt', 'deletedAt', { unique: false })
        }

        // Version 2: Sync Queue, Watermarks, and Conflicts (Phase 3C)
        if (!db.objectStoreNames.contains('sync_queue')) {
          const store = db.createObjectStore('sync_queue', { keyPath: 'id' })
          store.createIndex('idempotencyKey', 'idempotencyKey', { unique: true })
          store.createIndex('status', 'status', { unique: false })
          store.createIndex('by_fetch', ['status', 'createdAt'], { unique: false })
          store.createIndex('entity', 'entity', { unique: false })
        }

        if (!db.objectStoreNames.contains('sync_watermarks')) {
          db.createObjectStore('sync_watermarks', { keyPath: 'entity' })
        }

        if (!db.objectStoreNames.contains('sync_conflicts')) {
          const store = db.createObjectStore('sync_conflicts', { keyPath: 'id' })
          store.createIndex('entity', 'entity', { unique: false })
        }

        // Version 3: Global Cycle Reset Baseline (Phase 5.1)
        if (!db.objectStoreNames.contains('cycle_configurations')) {
          const store = db.createObjectStore('cycle_configurations', { keyPath: 'id' })
          store.createIndex('userId', 'userId', { unique: false })
          store.createIndex('user_version', ['userId', 'configurationVersion'], { unique: true })
          store.createIndex('syncStatus', 'syncStatus', { unique: false })
        }

        if (!db.objectStoreNames.contains('active_cycle_deltas')) {
          const store = db.createObjectStore('active_cycle_deltas', { keyPath: 'id' })
          store.createIndex('user_cycle', ['userId', 'cycleDate'], { unique: false })
        }

        if (!db.objectStoreNames.contains('goal_achievement_events')) {
          const store = db.createObjectStore('goal_achievement_events', { keyPath: 'id' })
          store.createIndex('user_cycle_goal', ['userId', 'cycleDate', 'goalType'], { unique: false })
        }

        if (!db.objectStoreNames.contains('notification_events')) {
          const store = db.createObjectStore('notification_events', { keyPath: 'id' })
          store.createIndex('eventKey', 'eventKey', { unique: true })
          store.createIndex('cycleDate', 'cycleDate', { unique: false })
        }

        // Version 4: Extension Tracking V4 Session Watermarks (Option B)
        if (!db.objectStoreNames.contains('session_watermarks')) {
          const store = db.createObjectStore('session_watermarks', { keyPath: 'id' })
          store.createIndex('sessionId', 'sessionId', { unique: true })
          store.createIndex('domain', 'domain', { unique: false })
          store.createIndex('date', 'date', { unique: false })
          store.createIndex('isFinalized', 'isFinalized', { unique: false })
        }

        // Version 5: Daily Unique Domain Observations (Phase 2 DB-02 - Strictly Local-Only)
        if (!db.objectStoreNames.contains('daily_domain_observations')) {
          const store = db.createObjectStore('daily_domain_observations', { keyPath: 'id' })
          store.createIndex('cycleDate', 'cycleDate', { unique: false })
          store.createIndex('cycleDate_browserFamily', ['cycleDate', 'browserFamily'], { unique: false })
          store.createIndex('identity', ['cycleDate', 'browserFamily', 'domain'], { unique: true })
        }

        // Version 6: Study Session Lifecycle & Historical Cycle Integrity
        const upgradeTx = openRequest.transaction
        if (upgradeTx && db.objectStoreNames.contains('study_sessions')) {
          const studyStore = upgradeTx.objectStore('study_sessions')
          if (!studyStore.indexNames.contains('cycleDate')) {
            studyStore.createIndex('cycleDate', 'cycleDate', { unique: false })
          }
          if (!studyStore.indexNames.contains('parentBatchId')) {
            studyStore.createIndex('parentBatchId', 'parentBatchId', { unique: false })
          }
        }
        if (!db.objectStoreNames.contains('study_timer_state')) {
          db.createObjectStore('study_timer_state', { keyPath: 'id' })
        }
      }

      this.db = await requestToPromise(openRequest)
      this.db.onversionchange = () => {
        this.db?.close()
        this.db = null
        this.initPromise = null
        console.warn('[Daybit IndexedDB] Database version change detected. Connection closed.')
      }

      await this.ensureInitialSettings()
    } catch (err) {
      console.warn('[Daybit Storage] Failed to initialize IndexedDB. Falling back to in-memory mode:', err)
      this.isMemoryFallback = true
    }
  }

  private async ensureInitialSettings(): Promise<void> {
    if (!this.db) return

    const tx = this.db.transaction('tracking_settings', 'readwrite')
    const store = tx.objectStore('tracking_settings')
    const count = await requestToPromise(store.count())

    if (count === 0) {
      const defaultSettings = createDefaultSettings()
      store.add(defaultSettings)
      await transactionToPromise(tx)
    } else {
      // Backfill any missing cycle fields on existing record
      const allRecords = await requestToPromise(store.getAll())
      if (allRecords.length > 0) {
        const record = allRecords[0] as TrackingSettings
        let updated = false
        if (record.cycleResetTime === undefined) {
          record.cycleResetTime = '00:00'
          record.cycleTimezone = 'auto'
          record.cycleConfigurationVersion = 1
          record.weekStartDay = 'monday'
          updated = true
        }
        if (updated) {
          store.put(record)
          await transactionToPromise(tx)
        }
      }
    }
  }

  public async migrate(targetVersion?: number): Promise<void> {
    await this.initialize()
    void targetVersion
  }

  public async getCurrentSchemaVersion(): Promise<number> {
    await this.initialize()
    if (this.db) {
      return this.db.version
    }
    return DB_VERSION
  }

  public async query<K extends StorageEntityName>(
    entity: K,
    spec?: TypedStorageQuerySpec<StorageEntityMap[K]>
  ): Promise<StorageEntityMap[K][]> {
    if (dataModeService.isDemoMode()) {
      return this.queryMemory(entity, spec, this.demoMemoryStore)
    }

    await this.initialize()

    if (this.isMemoryFallback || !this.db) {
      return this.queryMemory(entity, spec, this.memoryStore)
    }

    const tx = this.db.transaction(entity, 'readonly')
    const store = tx.objectStore(entity)
    const rawItems = await requestToPromise(store.getAll())
    let items = (rawItems as StorageEntityMap[K][]) || []

    // Soft deletion filter
    if (!spec?.includeDeleted) {
      items = items.filter((item) => {
        const record = item as { deletedAt?: string | null }
        return record.deletedAt === null || record.deletedAt === undefined
      })
    }

    // Spec filters
    if (spec?.filter) {
      items = items.filter((item) => {
        for (const [key, filterValue] of Object.entries(spec.filter!)) {
          const itemVal = (item as unknown as Record<string, unknown>)[key]

          if (filterValue !== null && typeof filterValue === 'object' && !Array.isArray(filterValue)) {
            const op = filterValue as ComparisonOperator<unknown>
            if (op.isNull !== undefined) {
              const isNull = itemVal === null || itemVal === undefined
              if (op.isNull !== isNull) return false
            }
            if (op.eq !== undefined && itemVal !== op.eq) return false
            if (op.neq !== undefined && itemVal === op.neq) return false
            if (op.in !== undefined && !op.in.includes(itemVal)) return false
            if (op.gt !== undefined && !((itemVal as number) > (op.gt as number))) return false
            if (op.gte !== undefined && !((itemVal as number) >= (op.gte as number))) return false
            if (op.lt !== undefined && !((itemVal as number) < (op.lt as number))) return false
            if (op.lte !== undefined && !((itemVal as number) <= (op.lte as number))) return false
          } else if (filterValue !== undefined) {
            if (itemVal !== filterValue) return false
          }
        }
        return true
      })
    }

    // Order By
    if (spec?.orderBy) {
      const { field, direction } = spec.orderBy
      items.sort((a, b) => {
        const valA = (a as unknown as Record<string, unknown>)[field as string]
        const valB = (b as unknown as Record<string, unknown>)[field as string]
        if (valA === valB) return 0
        if (valA === null || valA === undefined) return 1
        if (valB === null || valB === undefined) return -1
        const cmp = valA > valB ? 1 : -1
        return direction === 'desc' ? -cmp : cmp
      })
    }

    // Offset & Limit
    const offset = spec?.offset ?? 0
    if (offset > 0) {
      items = items.slice(offset)
    }
    if (spec?.limit !== undefined && spec.limit >= 0) {
      items = items.slice(0, spec.limit)
    }

    return structuredClone(items)
  }

  public async getById<K extends StorageEntityName>(
    entity: K,
    id: string
  ): Promise<StorageEntityMap[K] | null> {
    if (dataModeService.isDemoMode()) {
      const map = this.demoMemoryStore[entity] as Map<string, StorageEntityMap[K]>
      const item = map.get(id)
      return item ? structuredClone(item) : null
    }

    await this.initialize()

    if (this.isMemoryFallback || !this.db) {
      const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
      const item = map.get(id)
      return item ? structuredClone(item) : null
    }

    const tx = this.db.transaction(entity, 'readonly')
    const store = tx.objectStore(entity)
    const result = await requestToPromise(store.get(id))
    return result ? structuredClone(result as StorageEntityMap[K]) : null
  }

  private canonicalYouTubeMatchPattern(pattern?: string): string | null {
    if (!pattern || !pattern.startsWith('youtube:')) return null
    if (pattern.startsWith('youtube:channel:@')) {
      return `youtube:channel:@${pattern.slice('youtube:channel:@'.length).toLowerCase()}`
    }
    return pattern
  }

  private async getActiveCycleConfigForStudy(): Promise<CycleConfig> {
    try {
      const settingsList = await this.query('tracking_settings')
      const s = settingsList[0] as TrackingSettings | undefined
      if (s) {
        return {
          resetTime: s.cycleResetTime || '00:00',
          timezone: s.cycleTimezone || 'auto',
          weekStartDay: s.weekStartDay || 'monday',
        }
      }
    } catch {
      // Fallback to default UTC midnight config
    }
    return { resetTime: '00:00', timezone: 'auto', weekStartDay: 'monday' }
  }

  private async normalizeAndValidateStudyInsert(record: StudySession): Promise<StudySession> {
    if (record.source === 'automatic' || record.source === 'demo') return record
    const origin = resolveEffectiveOriginType(record)
    if (isTimerOrigin(origin) || record.status === 'pending_review' || record.status === 'legacy_paused') {
      return record
    }
    const cfg = await this.getActiveCycleConfigForStudy()
    const check = validateManualSessionInsert(record, cfg)
    if (!check.ok) {
      throw new Error(check.error)
    }
    return {
      ...record,
      originType: record.originType || 'manual_entry',
      cycleDate: record.cycleDate || check.cycleDate,
      correctionDeadlineUtc: check.correctionDeadlineUtc,
      cycleConfigSnapshot: record.cycleConfigSnapshot || check.cycleConfigSnapshot,
    }
  }

  private async validateAndNormalizeStudyUpdate(
    existing: StudySession,
    patch: Partial<StudySession>,
  ): Promise<Partial<StudySession>> {
    const cfg = await this.getActiveCycleConfigForStudy()
    const check = validateStudySessionUpdate(existing, patch, cfg)
    if (!check.ok) {
      throw new Error(check.error)
    }
    return check.normalizedPatch
  }

  private async validateStudySoftDeleteOrRestore(
    existing: StudySession,
  ): Promise<void> {
    if (existing.source === 'automatic' || existing.source === 'demo') return
    const origin = resolveEffectiveOriginType(existing)
    if (existing.status === 'pending_review' || existing.status === 'legacy_paused') return
    const cfg = await this.getActiveCycleConfigForStudy()
    if (isTimerOrigin(origin)) {
      const check = canDiscardTimerSession(existing, cfg)
      if (!check.allowed) throw new Error(check.reason)
      return
    }
    const mut = canMutateManualSession(existing, cfg)
    if (!mut.allowed) throw new Error(mut.reason)
  }

  public async insert<K extends StorageEntityName>(
    entity: K,
    record: StorageEntityMap[K]
  ): Promise<StorageEntityMap[K]> {
    if (dataModeService.isDemoMode()) {
      if (entity === 'classification_rules') {
        const rec = record as unknown as { id: string; matchType?: string; matchPattern?: string; deletedAt?: string | null }
        if (rec.matchType === 'url_pattern' && !rec.deletedAt) {
          const canon = this.canonicalYouTubeMatchPattern(rec.matchPattern)
          if (canon) {
            const existing = await this.query('classification_rules')
            const duplicate = existing.find((r) => {
              const rule = r as unknown as { id: string; matchType?: string; matchPattern?: string; deletedAt?: string | null }
              return (
                rule.id !== rec.id &&
                !rule.deletedAt &&
                rule.matchType === 'url_pattern' &&
                this.canonicalYouTubeMatchPattern(rule.matchPattern) === canon
              )
            })
            if (duplicate) {
              throw new Error(`Duplicate classification_rule for canonical pattern "${canon}"`)
            }
          }
        }
      }
      const map = this.demoMemoryStore[entity] as Map<string, StorageEntityMap[K]>
      const clone = structuredClone(record)
      map.set((record as { id: string }).id, clone)
      return structuredClone(clone)
    }

    return await this.runWithSharedWriteLock(async () => {
      if (entity === 'classification_rules') {
        const rec = record as unknown as { id: string; matchType?: string; matchPattern?: string; deletedAt?: string | null }
        if (rec.matchType === 'url_pattern' && !rec.deletedAt) {
          const canon = this.canonicalYouTubeMatchPattern(rec.matchPattern)
          if (canon) {
            const existing = await this.query('classification_rules')
            const duplicate = existing.find((r) => {
              const rule = r as unknown as { id: string; matchType?: string; matchPattern?: string; deletedAt?: string | null }
              return (
                rule.id !== rec.id &&
                !rule.deletedAt &&
                rule.matchType === 'url_pattern' &&
                this.canonicalYouTubeMatchPattern(rule.matchPattern) === canon
              )
            })
            if (duplicate) {
              throw new Error(`Duplicate classification_rule for canonical pattern "${canon}"`)
            }
          }
        }
      }

      if (entity === 'study_sessions') {
        record = (await this.normalizeAndValidateStudyInsert(record as unknown as StudySession)) as unknown as StorageEntityMap[K]
      }

      if (this.isMemoryFallback || !this.db) {
        const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
        const clone = structuredClone(record)
        map.set((record as { id: string }).id, clone)
        return structuredClone(clone)
      }

      const tx = this.db.transaction(entity, 'readwrite')
      const store = tx.objectStore(entity)
      const clone = structuredClone(record)
      store.add(clone)
      await transactionToPromise(tx)
      return structuredClone(clone)
    })
  }

  public async update<K extends StorageEntityName>(
    entity: K,
    id: string,
    patch: Partial<StorageEntityMap[K]>
  ): Promise<StorageEntityMap[K]> {
    if (dataModeService.isDemoMode()) {
      const map = this.demoMemoryStore[entity] as Map<string, StorageEntityMap[K]>
      const existing = map.get(id)
      if (!existing) {
        throw new Error(`Record ${id} in ${entity} not found`)
      }
      const updated = {
        ...existing,
        ...patch,
        updatedAt: new Date().toISOString(),
      } as StorageEntityMap[K]
      map.set(id, updated)
      return structuredClone(updated)
    }

    return await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
        const existing = map.get(id)
        if (!existing) {
          throw new Error(`Record ${id} in ${entity} not found`)
        }
        const effectivePatch =
          entity === 'study_sessions'
            ? ((await this.validateAndNormalizeStudyUpdate(
                existing as unknown as StudySession,
                patch as unknown as Partial<StudySession>,
              )) as Partial<StorageEntityMap[K]>)
            : patch
        const updated = {
          ...existing,
          ...effectivePatch,
          updatedAt: new Date().toISOString(),
        } as StorageEntityMap[K]
        map.set(id, updated)
        return structuredClone(updated)
      }

      const cycleCfgForStudy = entity === 'study_sessions' ? await this.getActiveCycleConfigForStudy() : null
      const tx = this.db.transaction(entity, 'readwrite')
      const store = tx.objectStore(entity)
      const existing = await requestToPromise(store.get(id))
      if (!existing) {
        throw new Error(`Record with id '${id}' not found in '${entity}'`)
      }

      let effectivePatch = patch
      if (entity === 'study_sessions' && cycleCfgForStudy) {
        const check = validateStudySessionUpdate(
          existing as unknown as StudySession,
          patch as unknown as Partial<StudySession>,
          cycleCfgForStudy,
        )
        if (!check.ok) {
          throw new Error(check.error)
        }
        effectivePatch = check.normalizedPatch as Partial<StorageEntityMap[K]>
      }

      const updated = {
        ...(existing as StorageEntityMap[K]),
        ...effectivePatch,
        updatedAt: new Date().toISOString(),
      }
      store.put(updated)
      await transactionToPromise(tx)
      return structuredClone(updated as StorageEntityMap[K])
    })
  }

  public async softDelete<K extends StorageEntityName>(entity: K, id: string): Promise<void> {
    if (entity === 'daily_domain_observations') {
      throw new Error('daily_domain_observations does not support soft deletion')
    }
    if (dataModeService.isDemoMode()) {
      const map = this.demoMemoryStore[entity] as Map<string, StorageEntityMap[K]>
      const existing = map.get(id)
      if (!existing) return
      const now = new Date().toISOString()
      const updated = {
        ...existing,
        deletedAt: now,
        updatedAt: now,
        syncStatus: 'pending_sync',
      } as StorageEntityMap[K]
      map.set(id, updated)
      return
    }

    await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
        const existing = map.get(id)
        if (!existing) return
        if (entity === 'study_sessions') {
          await this.validateStudySoftDeleteOrRestore(existing as unknown as StudySession)
        }
        const now = new Date().toISOString()
        const updated = {
          ...existing,
          deletedAt: now,
          updatedAt: now,
          syncStatus: 'pending_sync',
        } as StorageEntityMap[K]
        map.set(id, updated)
        return
      }

      const cycleCfgForStudy = entity === 'study_sessions' ? await this.getActiveCycleConfigForStudy() : null
      const tx = this.db.transaction(entity, 'readwrite')
      const store = tx.objectStore(entity)
      const existing = await requestToPromise(store.get(id))
      if (!existing) return
      if (entity === 'study_sessions' && cycleCfgForStudy) {
        const sess = existing as unknown as StudySession
        if (sess.source !== 'automatic' && sess.source !== 'demo' && sess.status !== 'pending_review' && sess.status !== 'legacy_paused') {
          const origin = resolveEffectiveOriginType(sess)
          if (isTimerOrigin(origin)) {
            const check = canDiscardTimerSession(sess, cycleCfgForStudy)
            if (!check.allowed) throw new Error(check.reason)
          } else {
            const mut = canMutateManualSession(sess, cycleCfgForStudy)
            if (!mut.allowed) throw new Error(mut.reason)
          }
        }
      }

      const now = new Date().toISOString()
      const updated = {
        ...(existing as StorageEntityMap[K]),
        deletedAt: now,
        updatedAt: now,
        syncStatus: 'pending_sync',
      }
      store.put(updated)
      await transactionToPromise(tx)
    })
  }

  public async restore<K extends StorageEntityName>(entity: K, id: string): Promise<void> {
    if (entity === 'daily_domain_observations') {
      throw new Error('daily_domain_observations does not support restoration')
    }
    if (dataModeService.isDemoMode()) {
      const map = this.demoMemoryStore[entity] as Map<string, StorageEntityMap[K]>
      const existing = map.get(id)
      if (!existing) return
      const now = new Date().toISOString()
      const updated = {
        ...existing,
        deletedAt: null,
        updatedAt: now,
        syncStatus: 'pending_sync',
      } as StorageEntityMap[K]
      map.set(id, updated)
      return
    }

    await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
        const existing = map.get(id)
        if (!existing) return
        const now = new Date().toISOString()
        const updated = {
          ...existing,
          deletedAt: null,
          updatedAt: now,
          syncStatus: 'pending_sync',
        } as StorageEntityMap[K]
        map.set(id, updated)
        return
      }

      const tx = this.db.transaction(entity, 'readwrite')
      const store = tx.objectStore(entity)
      const existing = await requestToPromise(store.get(id))
      if (!existing) return

      const now = new Date().toISOString()
      const updated = {
        ...(existing as StorageEntityMap[K]),
        deletedAt: null,
        updatedAt: now,
        syncStatus: 'pending_sync',
      }
      store.put(updated)
      await transactionToPromise(tx)
    })
  }

  public async getPendingSync<K extends StorageEntityName>(entity: K): Promise<StorageEntityMap[K][]> {
    if (entity === 'daily_domain_observations') {
      return []
    }
    return await this.query(entity, {
      includeDeleted: true,
      filter: {
        syncStatus: 'pending_sync',
      } as unknown as TypedStorageQuerySpec<StorageEntityMap[K]>['filter'],
    })
  }

  public async acknowledgeSync<K extends StorageEntityName>(
    entity: K,
    ids: readonly string[],
    syncedAt: string
  ): Promise<void> {
    if (entity === 'daily_domain_observations') {
      return
    }
    if (dataModeService.isDemoMode()) {
      if (ids.length === 0) return
      const map = this.demoMemoryStore[entity] as Map<string, StorageEntityMap[K]>
      const idSet = new Set(ids)
      for (const [id, item] of map.entries()) {
        if (idSet.has(id)) {
          const rec = item as unknown as Record<string, unknown>
          rec.syncStatus = 'synced'
          rec.lastSyncedAt = syncedAt
          rec.updatedAt = syncedAt
        }
      }
      return
    }

    if (ids.length === 0) return

    await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
        const idSet = new Set(ids)
        for (const [id, item] of map.entries()) {
          if (idSet.has(id)) {
            const rec = item as unknown as Record<string, unknown>
            rec.syncStatus = 'synced'
            rec.lastSyncedAt = syncedAt
            rec.updatedAt = syncedAt
          }
        }
        return
      }

      const tx = this.db.transaction(entity, 'readwrite')
      const store = tx.objectStore(entity)

      for (const id of ids) {
        const existing = await requestToPromise(store.get(id))
        if (existing) {
          const updated = {
            ...(existing as Record<string, unknown>),
            syncStatus: 'synced',
            lastSyncedAt: syncedAt,
            updatedAt: syncedAt,
          }
          store.put(updated)
        }
      }

      await transactionToPromise(tx)
    })
  }

  public async purgeAcknowledgedTombstones<K extends StorageEntityName>(
    entity: K,
    olderThanTimestamp: string
  ): Promise<number> {
    if (entity === 'daily_domain_observations') {
      return 0
    }
    if (dataModeService.isDemoMode()) {
      const map = this.demoMemoryStore[entity] as Map<string, StorageEntityMap[K]>
      let purgedCount = 0
      for (const [id, item] of Array.from(map.entries())) {
        const rec = item as { deletedAt?: string | null; syncStatus?: string }
        if (
          rec.deletedAt !== null &&
          rec.deletedAt !== undefined &&
          rec.syncStatus === 'synced' &&
          rec.deletedAt < olderThanTimestamp
        ) {
          map.delete(id)
          purgedCount += 1
        }
      }
      return purgedCount
    }

    return await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
        let purgedCount = 0
        for (const [id, item] of Array.from(map.entries())) {
          const rec = item as { deletedAt?: string | null; syncStatus?: string }
          if (
            rec.deletedAt !== null &&
            rec.deletedAt !== undefined &&
            rec.syncStatus === 'synced' &&
            rec.deletedAt < olderThanTimestamp
          ) {
            map.delete(id)
            purgedCount += 1
          }
        }
        return purgedCount
      }

      const tx = this.db.transaction(entity, 'readwrite')
      const store = tx.objectStore(entity)
      const rawItems = await requestToPromise(store.getAll())
      let purgedCount = 0

      for (const raw of (rawItems as { id: string; deletedAt?: string | null; syncStatus?: string }[])) {
        if (
          raw.deletedAt !== null &&
          raw.deletedAt !== undefined &&
          raw.syncStatus === 'synced' &&
          raw.deletedAt < olderThanTimestamp
        ) {
          store.delete(raw.id)
          purgedCount += 1
        }
      }

      await transactionToPromise(tx)
      return purgedCount
    })
  }

  public async applySettingsPatch(
    patch: Partial<TrackingSettings>,
    watermarks?: readonly FieldTimestampWatermark[]
  ): Promise<TrackingSettings> {
    if (dataModeService.isDemoMode()) {
      const settingsMap = this.demoMemoryStore.tracking_settings
      const current = settingsMap.get('settings_local') || Array.from(settingsMap.values())[0] || createDefaultSettings()
      const updated: TrackingSettings = {
        ...current,
        ...patch,
        updatedAt: new Date().toISOString(),
      }
      settingsMap.set(updated.id, updated)
      return structuredClone(updated)
    }

    return await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const settingsMap = this.memoryStore.tracking_settings
        const current = settingsMap.get('settings_local') || Array.from(settingsMap.values())[0] || createDefaultSettings()

        const allowedPatch: Record<string, unknown> = {}
        for (const [key, val] of Object.entries(patch)) {
          let canApply = true
          if (watermarks) {
            const wm = watermarks.find((w) => w.fieldName === key)
            if (wm && wm.updatedAt < current.updatedAt) {
              canApply = false
            }
          }
          if (canApply) {
            allowedPatch[key] = val
          }
        }

        const updated = {
          ...current,
          ...allowedPatch,
          updatedAt: new Date().toISOString(),
        }
        settingsMap.set(updated.id, updated)
        return structuredClone(updated)
      }

      const tx = this.db.transaction('tracking_settings', 'readwrite')
      const store = tx.objectStore('tracking_settings')
      const all = await requestToPromise(store.getAll())
      const current = (all[0] as TrackingSettings) || createDefaultSettings()

      const allowedPatch: Record<string, unknown> = {}
      for (const [key, val] of Object.entries(patch)) {
        let canApply = true
        if (watermarks) {
          const wm = watermarks.find((w) => w.fieldName === key)
          if (wm && wm.updatedAt < current.updatedAt) {
            canApply = false
          }
        }
        if (canApply) {
          allowedPatch[key] = val
        }
      }

      const updated: TrackingSettings = {
        ...current,
        ...allowedPatch,
        updatedAt: new Date().toISOString(),
      }
      store.put(updated)
      await transactionToPromise(tx)
      return structuredClone(updated)
    })
  }

  public async transaction<T>(work: (tx: IStorageTransaction) => Promise<T>): Promise<T> {
    if (dataModeService.isDemoMode()) {
      const txBoundary: IStorageTransaction = {
        getById: async <K extends StorageEntityName>(entity: K, id: string) => {
          return await this.getById(entity, id)
        },
        insert: async <K extends StorageEntityName>(entity: K, record: StorageEntityMap[K]) => {
          return await this.insert(entity, record)
        },
        update: async <K extends StorageEntityName>(
          entity: K,
          id: string,
          patch: Partial<StorageEntityMap[K]>
        ) => {
          return await this.update(entity, id, patch)
        },
        softDelete: async <K extends StorageEntityName>(entity: K, id: string) => {
          return await this.softDelete(entity, id)
        },
        restore: async <K extends StorageEntityName>(entity: K, id: string) => {
          return await this.restore(entity, id)
        },
      }
      return await work(txBoundary)
    }

    return await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const snapshot: MemoryStore = {
          activity_sessions: new Map(this.memoryStore.activity_sessions),
          idle_sessions: new Map(this.memoryStore.idle_sessions),
          study_sessions: new Map(this.memoryStore.study_sessions),
          study_resources: new Map(this.memoryStore.study_resources),
          study_goals: new Map(this.memoryStore.study_goals),
          study_timer_state: new Map(this.memoryStore.study_timer_state),
          daily_app_aggregates: new Map(this.memoryStore.daily_app_aggregates),
          daily_domain_aggregates: new Map(this.memoryStore.daily_domain_aggregates),
          daily_idle_aggregates: new Map(this.memoryStore.daily_idle_aggregates),
          manual_activity_entries: new Map(this.memoryStore.manual_activity_entries),
          tracking_settings: new Map(this.memoryStore.tracking_settings),
          saved_reports: new Map(this.memoryStore.saved_reports),
          classification_rules: new Map(this.memoryStore.classification_rules),
          devices: new Map(this.memoryStore.devices),
          browser_installations: new Map(this.memoryStore.browser_installations),
          cycle_configurations: new Map(this.memoryStore.cycle_configurations),
          active_cycle_deltas: new Map(this.memoryStore.active_cycle_deltas),
          goal_achievement_events: new Map(this.memoryStore.goal_achievement_events),
          notification_events: new Map(this.memoryStore.notification_events),
          session_watermarks: new Map(this.memoryStore.session_watermarks),
          daily_domain_observations: new Map(this.memoryStore.daily_domain_observations),
        }

        const txBoundary: IStorageTransaction = {
          getById: async <K extends StorageEntityName>(entity: K, id: string) => {
            return await this.getById(entity, id)
          },
          insert: async <K extends StorageEntityName>(entity: K, record: StorageEntityMap[K]) => {
            const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
            const clone = structuredClone(record)
            map.set((record as { id: string }).id, clone)
            return structuredClone(clone)
          },
          update: async <K extends StorageEntityName>(
            entity: K,
            id: string,
            patch: Partial<StorageEntityMap[K]>
          ) => {
            const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
            const existing = map.get(id)
            if (!existing) {
              throw new Error(`Record ${id} in ${entity} not found`)
            }
            const updated = {
              ...existing,
              ...patch,
              updatedAt: new Date().toISOString(),
            } as StorageEntityMap[K]
            map.set(id, updated)
            return structuredClone(updated)
          },
          softDelete: async <K extends StorageEntityName>(entity: K, id: string) => {
            const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
            const existing = map.get(id)
            if (!existing) return
            const now = new Date().toISOString()
            map.set(id, {
              ...existing,
              deletedAt: now,
              updatedAt: now,
              syncStatus: 'pending_sync',
            } as StorageEntityMap[K])
          },
          restore: async <K extends StorageEntityName>(entity: K, id: string) => {
            const map = this.memoryStore[entity] as Map<string, StorageEntityMap[K]>
            const existing = map.get(id)
            if (!existing) return
            const now = new Date().toISOString()
            map.set(id, {
              ...existing,
              deletedAt: null,
              updatedAt: now,
              syncStatus: 'pending_sync',
            } as StorageEntityMap[K])
          },
        }

        try {
          return await work(txBoundary)
        } catch (error) {
          this.memoryStore = snapshot
          throw error
        }
      }

      const idbTx = this.db.transaction(ALL_STORAGE_ENTITIES, 'readwrite')

      const txBoundary: IStorageTransaction = {
        getById: async <K extends StorageEntityName>(entity: K, id: string) => {
          const store = idbTx.objectStore(entity)
          const res = await requestToPromise(store.get(id))
          return res ? (structuredClone(res) as StorageEntityMap[K]) : null
        },
        insert: async <K extends StorageEntityName>(entity: K, record: StorageEntityMap[K]) => {
          const store = idbTx.objectStore(entity)
          const clone = structuredClone(record)
          store.add(clone)
          return clone
        },
        update: async <K extends StorageEntityName>(
          entity: K,
          id: string,
          patch: Partial<StorageEntityMap[K]>
        ) => {
          const store = idbTx.objectStore(entity)
          const existing = await requestToPromise(store.get(id))
          if (!existing) {
            throw new Error(`Record with id '${id}' not found in '${entity}'`)
          }
          const updated = {
            ...(existing as StorageEntityMap[K]),
            ...patch,
            updatedAt: new Date().toISOString(),
          }
          store.put(updated)
          return structuredClone(updated)
        },
        softDelete: async <K extends StorageEntityName>(entity: K, id: string) => {
          const store = idbTx.objectStore(entity)
          const existing = await requestToPromise(store.get(id))
          if (existing) {
            const now = new Date().toISOString()
            const updated = {
              ...(existing as StorageEntityMap[K]),
              deletedAt: now,
              updatedAt: now,
              syncStatus: 'pending_sync',
            }
            store.put(updated)
          }
        },
        restore: async <K extends StorageEntityName>(entity: K, id: string) => {
          const store = idbTx.objectStore(entity)
          const existing = await requestToPromise(store.get(id))
          if (existing) {
            const now = new Date().toISOString()
            const updated = {
              ...(existing as StorageEntityMap[K]),
              deletedAt: null,
              updatedAt: now,
              syncStatus: 'pending_sync',
            }
            store.put(updated)
          }
        },
      }

      try {
        const result = await work(txBoundary)
        await transactionToPromise(idbTx)
        return result
      } catch (error) {
        try {
          idbTx.abort()
        } catch {
          // Transaction may already be finished or inactive
        }
        throw error
      }
    })
  }

  private queryMemory<K extends StorageEntityName>(
    entity: K,
    spec?: TypedStorageQuerySpec<StorageEntityMap[K]>,
    sourceStore?: MemoryStore
  ): StorageEntityMap[K][] {
    const store = sourceStore ?? (dataModeService.isDemoMode() ? this.demoMemoryStore : this.memoryStore)
    const map = store[entity] as Map<string, StorageEntityMap[K]>
    let items = Array.from(map.values())

    if (!spec?.includeDeleted) {
      items = items.filter((item) => {
        const record = item as { deletedAt?: string | null }
        return record.deletedAt === null || record.deletedAt === undefined
      })
    }

    if (spec?.filter) {
      items = items.filter((item) => {
        for (const [key, filterValue] of Object.entries(spec.filter!)) {
          const itemVal = (item as unknown as Record<string, unknown>)[key]

          if (filterValue !== null && typeof filterValue === 'object' && !Array.isArray(filterValue)) {
            const op = filterValue as ComparisonOperator<unknown>
            if (op.isNull !== undefined) {
              const isNull = itemVal === null || itemVal === undefined
              if (op.isNull !== isNull) return false
            }
            if (op.eq !== undefined && itemVal !== op.eq) return false
            if (op.neq !== undefined && itemVal === op.neq) return false
            if (op.in !== undefined && !op.in.includes(itemVal)) return false
            if (op.gt !== undefined && !((itemVal as number) > (op.gt as number))) return false
            if (op.gte !== undefined && !((itemVal as number) >= (op.gte as number))) return false
            if (op.lt !== undefined && !((itemVal as number) < (op.lt as number))) return false
            if (op.lte !== undefined && !((itemVal as number) <= (op.lte as number))) return false
          } else if (filterValue !== undefined) {
            if (itemVal !== filterValue) return false
          }
        }
        return true
      })
    }

    if (spec?.orderBy) {
      const { field, direction } = spec.orderBy
      items.sort((a, b) => {
        const valA = (a as unknown as Record<string, unknown>)[field as string]
        const valB = (b as unknown as Record<string, unknown>)[field as string]
        if (valA === valB) return 0
        if (valA === null || valA === undefined) return 1
        if (valB === null || valB === undefined) return -1
        const cmp = valA > valB ? 1 : -1
        return direction === 'desc' ? -cmp : cmp
      })
    }

    const offset = spec?.offset ?? 0
    if (offset > 0) {
      items = items.slice(offset)
    }
    if (spec?.limit !== undefined && spec.limit >= 0) {
      items = items.slice(0, spec.limit)
    }

    return structuredClone(items)
  }

  /**
   * Purpose-Built V4 Atomic Session Persistence (Option B)
   *
   * Executes atomic aggregate updates, session watermark updates, detailed session creation,
   * and offline sync-queue writes in a single unified IndexedDB transaction.
   *
   * Invariants:
   * 1. IndexedDB session_watermarks is authoritative for committed progress.
   * 2. Per-date UTC aggregate accounting: deltas applied strictly to their respective UTC day.
   * 3. Basic Mode Privacy Invariant: strictly ZERO granular records written to activity_sessions.
   * 4. Idempotent: repeated calls with identical or lower duration produce zero duplicate deltas.
   * 5. All-or-nothing rollback on any transaction abort or storage quota rejection.
   */
  public async commitSessionActivity(
    params: CommitSessionActivityParams
  ): Promise<CommitSessionActivityResult> {
    return await this.runWithSharedWriteLock(async () => {
      await this.initialize()
      const now = new Date().toISOString()
      const userId = params.userId || 'usr-local-demo'
      const deviceId = params.deviceId || 'device_browser_local'

      // Finding 3: Memory fallback does not provide durable persistence.
      // Refuse website activity commits when only in-memory fallback is available.
      if (this.isMemoryFallback || !this.db) {
        throw new Error('Durable IndexedDB is unavailable; cannot commit website activity')
      }

      // B. NATIVE INDEXEDDB UNIFIED ATOMIC TRANSACTION
      const tx = this.db.transaction(
        ['daily_domain_aggregates', 'session_watermarks', 'activity_sessions', 'sync_queue'],
        'readwrite'
      )
    const ddaStore = tx.objectStore('daily_domain_aggregates')
    const swStore = tx.objectStore('session_watermarks')
    const asStore = tx.objectStore('activity_sessions')
    const sqStore = tx.objectStore('sync_queue')

    try {
      const existingWmRaw = await requestToPromise(swStore.get(params.sessionId))
      const existingWm = existingWmRaw as SessionWatermark | undefined

      // Finding 2: Validate immutable session identity
      if (existingWm) {
        if (existingWm.sessionId !== params.sessionId || existingWm.domain !== params.domain) {
          throw new Error(
            `Session identity mismatch: cannot update watermark with different session ID or domain (expected ${existingWm.sessionId}/${existingWm.domain}, got ${params.sessionId}/${params.domain})`
          )
        }

        // Finding 5: Validate authoritative watermark's own total-to-date integrity
        if (
          typeof existingWm.committedSeconds !== 'number' ||
          !Number.isFinite(existingWm.committedSeconds) ||
          !Number.isInteger(existingWm.committedSeconds) ||
          existingWm.committedSeconds < 0
        ) {
          throw new Error(
            `Authoritative watermark baseline integrity violation: invalid committedSeconds (${String(existingWm.committedSeconds)})`
          )
        }

        if (existingWm.committedByDate && typeof existingWm.committedByDate === 'object') {
          let wmDateSum = 0
          for (const [dateKey, sec] of Object.entries(existingWm.committedByDate)) {
            if (typeof sec !== 'number' || !Number.isFinite(sec) || !Number.isInteger(sec) || sec < 0) {
              throw new Error(
                `Authoritative watermark baseline integrity violation: invalid duration for date ${dateKey}: ${String(sec)}`
              )
            }
            wmDateSum += sec
          }
          if (wmDateSum !== existingWm.committedSeconds) {
            throw new Error(
              `Authoritative watermark baseline integrity violation: sum of committedByDate (${wmDateSum}) does not match committedSeconds (${existingWm.committedSeconds})`
            )
          }
        }
      }

      // Finding 5: Reconcile caller cache committed metadata against authoritative watermark if present
      const previouslyCommittedTotal = existingWm ? existingWm.committedSeconds : 0
      if (existingWm && params.expectedPriorCommittedSeconds !== undefined) {
        if (params.expectedPriorCommittedSeconds !== previouslyCommittedTotal) {
          throw new Error(
            `Watermark reconciliation failure: caller cache committed metadata (${params.expectedPriorCommittedSeconds}) does not match authoritative watermark (${previouslyCommittedTotal})`
          )
        }
      }

      // Finding 2: Derive existing cumulative baseline per date (backward compatibility)
      let existingCommittedByDate: Record<string, number> = {}
      if (existingWm) {
        if (existingWm.committedByDate && typeof existingWm.committedByDate === 'object') {
          existingCommittedByDate = { ...existingWm.committedByDate }
        } else if (existingWm.date) {
          existingCommittedByDate = { [existingWm.date]: existingWm.committedSeconds }
        }
      }

      // Finding 2: Build cumulative targets per UTC date bucket
      let targetByDate: Record<string, number> = {}
      if (params.cumulativeByDate) {
        targetByDate = { ...params.cumulativeByDate }
      } else if (params.deltasByDate && params.deltasByDate.length > 0) {
        targetByDate = { ...existingCommittedByDate }
        for (const item of params.deltasByDate) {
          targetByDate[item.date] = (targetByDate[item.date] || 0) + item.seconds
        }
      } else {
        const d = params.lastVerifiedActive.split('T')[0] || params.sessionStartTime.split('T')[0]
        targetByDate = { ...existingCommittedByDate }
        if (params.totalSessionDuration > previouslyCommittedTotal) {
          targetByDate[d] = (targetByDate[d] || 0) + (params.totalSessionDuration - previouslyCommittedTotal)
        }
      }

      // Stage 1 Phase 1 Invariant: Shared Fail-Closed Accumulator Validator
      AccumulatorValidator.assertValid(
        {
          accumulatedActiveSeconds: params.totalSessionDuration,
          activeSecondsByDate: targetByDate,
          committedSeconds: previouslyCommittedTotal,
        },
        'IndexedDbStorageAdapter.commitSessionActivity',
        existingWm ? { committedSeconds: previouslyCommittedTotal, committedByDate: existingCommittedByDate } : undefined
      )

      // Finding 6: Idempotency check with full transaction awaiting
      const deltaToApply = params.totalSessionDuration - previouslyCommittedTotal
      if (deltaToApply === 0 && params.isFinalized === (existingWm?.isFinalized ?? false)) {
        await transactionToPromise(tx)
        return {
          committedSeconds: previouslyCommittedTotal,
          deltaApplied: 0,
          isFinalized: params.isFinalized,
          watermark: existingWm!,
        }
      }

      // 1. Daily domain aggregates: increment by targetSec - prevSec
      const dates = Object.keys(targetByDate).sort()
      for (const date of dates) {
        const targetSec = targetByDate[date]
        const prevSec = existingCommittedByDate[date] || 0
        const incrementSec = targetSec - prevSec

        if (incrementSec > 0) {
          const ddaId = `dda_${date}_${params.domain.replace(/[^a-z0-9]/gi, '_')}`
          const existingDdaRaw = await requestToPromise(ddaStore.get(ddaId))
          if (existingDdaRaw) {
            const existingDda = existingDdaRaw as DailyDomainAggregate
            const newVersion = existingDda.version + 1
            const updatedDda: DailyDomainAggregate = {
              ...existingDda,
              totalSeconds: existingDda.totalSeconds + incrementSec,
              version: newVersion,
              syncStatus: 'pending_sync',
              updatedAt: now,
            }
            ddaStore.put(updatedDda)

            const idempotencyKey = generateIdempotencyKey(
              'daily_domain_aggregates',
              ddaId,
              'update',
              newVersion
            )
            const queueItem: SyncQueueItem = {
              id: `queue_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
              idempotencyKey,
              entity: 'daily_domain_aggregates',
              entityId: ddaId,
              operation: 'update',
              userId,
              deviceId,
              version: newVersion,
              payload: updatedDda,
              status: 'pending',
              retryCount: 0,
              maxRetries: 5,
              nextRetryAt: null,
              lastAttemptedAt: null,
              errorDetails: null,
              createdAt: now,
              updatedAt: now,
            }
            sqStore.put(queueItem)
          } else {
            const newDda: DailyDomainAggregate = {
              id: ddaId,
              userId,
              deviceId,
              date: date,
              domain: params.domain,
              appName: params.browserLabel || 'Browser',
              category: params.category,
              classification: params.classification,
              totalSeconds: incrementSec,
              syncStatus: 'pending_sync',
              version: 1,
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
            }
            ddaStore.add(newDda)

            const idempotencyKey = generateIdempotencyKey(
              'daily_domain_aggregates',
              ddaId,
              'create',
              1
            )
            const queueItem: SyncQueueItem = {
              id: `queue_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
              idempotencyKey,
              entity: 'daily_domain_aggregates',
              entityId: ddaId,
              operation: 'create',
              userId,
              deviceId,
              version: 1,
              payload: newDda,
              status: 'pending',
              retryCount: 0,
              maxRetries: 5,
              nextRetryAt: null,
              lastAttemptedAt: null,
              errorDetails: null,
              createdAt: now,
              updatedAt: now,
            }
            sqStore.put(queueItem)
          }
        }
      }

      // 2. Authoritative V4 Session Watermark with committedByDate
      const watermarkDate =
        dates[dates.length - 1] ||
        params.lastVerifiedActive.split('T')[0] ||
        params.sessionStartTime.split('T')[0]
      const updatedWm: SessionWatermark = {
        id: params.sessionId,
        sessionId: params.sessionId,
        domain: params.domain,
        date: watermarkDate,
        committedSeconds: params.totalSessionDuration,
        committedByDate: Object.freeze({ ...targetByDate }),
        category: params.category,
        classification: params.classification,
        isStudy: params.isStudy,
        lastIntervalEnd: params.lastVerifiedActive,
        isFinalized: params.isFinalized,
        updatedAt: now,
      }
      swStore.put(updatedWm)

      // 3. Activity Sessions (Detailed Mode ONLY)
      if (
        params.detailLevel === 'detailed' &&
        params.isFinalized &&
        params.totalSessionDuration > 0
      ) {
        const existingSession = await requestToPromise(asStore.get(params.sessionId))
        if (!existingSession) {
          const sessionRecord: ActivitySession = {
            id: params.sessionId,
            userId,
            deviceId,
            browserInstallationId: params.browserInstallationId,
            source: 'browser_extension',
            sourceType: 'website',
            appName: params.browserLabel || 'Browser',
            domain: params.domain,
            startTime: params.sessionStartTime,
            endTime: params.lastVerifiedActive,
            durationSeconds: params.totalSessionDuration,
            detailLevel: 'detailed',
            windowTitle: null,
            url: null,
            classification: params.classification,
            category: params.category,
            syncStatus: 'pending_sync',
            version: 1,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          }
          asStore.add(sessionRecord)

          const idempotencyKey = generateIdempotencyKey(
            'activity_sessions',
            params.sessionId,
            'create',
            1
          )
          const queueItem: SyncQueueItem = {
            id: `queue_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            idempotencyKey,
            entity: 'activity_sessions',
            entityId: params.sessionId,
            operation: 'create',
            userId,
            deviceId,
            version: 1,
            payload: sessionRecord,
            status: 'pending',
            retryCount: 0,
            maxRetries: 5,
            nextRetryAt: null,
            lastAttemptedAt: null,
            errorDetails: null,
            createdAt: now,
            updatedAt: now,
          }
          sqStore.put(queueItem)
        }
      }

      await transactionToPromise(tx)

      return {
        committedSeconds: params.totalSessionDuration,
        deltaApplied: deltaToApply,
        isFinalized: params.isFinalized,
        watermark: structuredClone(updatedWm),
      }
      } catch (err) {
        try {
          tx.abort()
        } catch {
          // Transaction may already be finished or inactive
        }
        throw err
      }
    })
  }

  // ----------------- DOMAIN OBSERVATION METHODS (Phase 2 DB-02) -----------------

  public async recordDomainObservation(
    input: DailyDomainObservationInput
  ): Promise<DailyDomainObservation> {
    await this.initialize()
    validateDomainObservationInput(input)

    const cycleDate = input.cycleDate
    const browserFamily = input.browserFamily
    const domain = input.domain.trim().toLowerCase()
    const id = `${cycleDate}:${browserFamily}:${domain}`
    const now = new Date().toISOString()

    // 1. Demo Mode Isolation
    if (dataModeService.isDemoMode()) {
      const map = this.demoMemoryStore.daily_domain_observations
      const existing = map.get(id)
      const record: DailyDomainObservation = {
        id,
        cycleDate,
        browserFamily,
        domain,
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
      }
      map.set(id, record)
      return structuredClone(record)
    }

    // 2. Real Mode (Protected by Shared Cross-Context Write Lock)
    return await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const map = this.memoryStore.daily_domain_observations
        const existing = map.get(id)
        const record: DailyDomainObservation = {
          id,
          cycleDate,
          browserFamily,
          domain,
          createdAt: existing ? existing.createdAt : now,
          updatedAt: now,
        }
        map.set(id, record)
        return structuredClone(record)
      }

      // 3. Persistent IndexedDB
      const tx = this.db.transaction('daily_domain_observations', 'readwrite')
      const store = tx.objectStore('daily_domain_observations')

      const existing = await requestToPromise<DailyDomainObservation | undefined>(store.get(id))
      const record: DailyDomainObservation = {
        id,
        cycleDate,
        browserFamily,
        domain,
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
      }

      store.put(record)
      await transactionToPromise(tx)
      return record
    })
  }

  public async getDailyDomainObservations(
    cycleDate: string,
    browserFamily?: BrowserFamily
  ): Promise<DailyDomainObservation[]> {
    await this.initialize()
    if (!cycleDate || !/^\d{4}-\d{2}-\d{2}$/.test(cycleDate)) {
      throw new Error(`Invalid cycleDate: '${cycleDate}'. Expected format YYYY-MM-DD.`)
    }

    // 1. Demo Mode Isolation
    if (dataModeService.isDemoMode()) {
      const map = this.demoMemoryStore.daily_domain_observations
      const results: DailyDomainObservation[] = []
      for (const item of map.values()) {
        if (item.cycleDate === cycleDate && (!browserFamily || item.browserFamily === browserFamily)) {
          results.push(structuredClone(item))
        }
      }
      results.sort((a, b) => a.domain.localeCompare(b.domain))
      return results
    }

    // 2. In-Memory Fallback
    if (this.isMemoryFallback || !this.db) {
      const map = this.memoryStore.daily_domain_observations
      const results: DailyDomainObservation[] = []
      for (const item of map.values()) {
        if (item.cycleDate === cycleDate && (!browserFamily || item.browserFamily === browserFamily)) {
          results.push(structuredClone(item))
        }
      }
      results.sort((a, b) => a.domain.localeCompare(b.domain))
      return results
    }

    // 3. Persistent IndexedDB
    const tx = this.db.transaction('daily_domain_observations', 'readonly')
    const store = tx.objectStore('daily_domain_observations')
    let all: DailyDomainObservation[] = []
    if (store.indexNames?.contains?.('cycleDate')) {
      const idx = store.index('cycleDate')
      all = await requestToPromise<DailyDomainObservation[]>(idx.getAll(cycleDate))
    } else {
      all = await requestToPromise<DailyDomainObservation[]>(store.getAll())
      all = all.filter((r) => r.cycleDate === cycleDate)
    }

    if (browserFamily) {
      all = all.filter((r) => r.browserFamily === browserFamily)
    }
    all.sort((a, b) => a.domain.localeCompare(b.domain))
    return all
  }

  public async pruneDailyDomainObservations(cutoffCycleDate: string): Promise<number> {
    await this.initialize()
    if (!cutoffCycleDate || !/^\d{4}-\d{2}-\d{2}$/.test(cutoffCycleDate)) {
      throw new Error(`Invalid cutoffCycleDate: '${cutoffCycleDate}'. Expected format YYYY-MM-DD.`)
    }

    // 1. Demo Mode Isolation
    if (dataModeService.isDemoMode()) {
      const map = this.demoMemoryStore.daily_domain_observations
      let count = 0
      for (const [id, item] of Array.from(map.entries())) {
        if (item.cycleDate < cutoffCycleDate) {
          map.delete(id)
          count++
        }
      }
      return count
    }

    // 2. Real Mode (Protected by Shared Cross-Context Write Lock)
    return await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const map = this.memoryStore.daily_domain_observations
        let count = 0
        for (const [id, item] of Array.from(map.entries())) {
          if (item.cycleDate < cutoffCycleDate) {
            map.delete(id)
            count++
          }
        }
        return count
      }

      // 3. Persistent IndexedDB
      const tx = this.db.transaction('daily_domain_observations', 'readwrite')
      const store = tx.objectStore('daily_domain_observations')
      const all = await requestToPromise<DailyDomainObservation[]>(store.getAll())
      let count = 0
      for (const item of all) {
        if (item.cycleDate < cutoffCycleDate) {
          store.delete(item.id)
          count++
        }
      }
      await transactionToPromise(tx)
      return count
    })
  }

  public async deleteDailyDomainObservations(cycleDate?: string): Promise<number> {
    await this.initialize()
    if (cycleDate && !/^\d{4}-\d{2}-\d{2}$/.test(cycleDate)) {
      throw new Error(`Invalid cycleDate: '${cycleDate}'. Expected format YYYY-MM-DD.`)
    }

    // 1. Demo Mode Isolation
    if (dataModeService.isDemoMode()) {
      const map = this.demoMemoryStore.daily_domain_observations
      let count = 0
      for (const [id, item] of Array.from(map.entries())) {
        if (!cycleDate || item.cycleDate === cycleDate) {
          map.delete(id)
          count++
        }
      }
      return count
    }

    // 2. Real Mode (Protected by Shared Cross-Context Write Lock)
    return await this.runWithSharedWriteLock(async () => {
      if (this.isMemoryFallback || !this.db) {
        const map = this.memoryStore.daily_domain_observations
        let count = 0
        for (const [id, item] of Array.from(map.entries())) {
          if (!cycleDate || item.cycleDate === cycleDate) {
            map.delete(id)
            count++
          }
        }
        return count
      }

      // 3. Persistent IndexedDB
      const tx = this.db.transaction('daily_domain_observations', 'readwrite')
      const store = tx.objectStore('daily_domain_observations')
      if (!cycleDate) {
        const count = await requestToPromise<number>(store.count())
        store.clear()
        await transactionToPromise(tx)
        return count
      }

      const all = await requestToPromise<DailyDomainObservation[]>(store.getAll())
      let count = 0
      for (const item of all) {
        if (item.cycleDate === cycleDate) {
          store.delete(item.id)
          count++
        }
      }
      await transactionToPromise(tx)
      return count
    })
  }

  public async getWebsiteUsageSummaries(
    cycleDates: readonly string[],
    browserFamilyFilter?: BrowserFamily
  ): Promise<WebsiteUsageSummary[]> {
    await this.initialize()
    const map = dataModeService.isDemoMode()
      ? this.demoBrowserDomainAggregates
      : this.memoryBrowserDomainAggregates

    const datesSet = new Set(cycleDates)
    const domainMap = new Map<string, {
      domain: string
      totalSeconds: number
      category: ActivityCategory
      classification: ClassificationType
      byBrowser: Map<BrowserFamily, number>
    }>()

    for (const item of map.values()) {
      if (!datesSet.has(item.cycleDate)) continue
      if (browserFamilyFilter && item.browserFamily !== browserFamilyFilter) continue

      let entry = domainMap.get(item.domain)
      if (!entry) {
        entry = {
          domain: item.domain,
          totalSeconds: 0,
          category: item.category,
          classification: item.classification,
          byBrowser: new Map(),
        }
        domainMap.set(item.domain, entry)
      }
      entry.totalSeconds += item.activeSeconds
      entry.byBrowser.set(
        item.browserFamily,
        (entry.byBrowser.get(item.browserFamily) || 0) + item.activeSeconds
      )
    }

    const result: WebsiteUsageSummary[] = Array.from(domainMap.values()).map((entry) => ({
      domain: entry.domain,
      totalSeconds: entry.totalSeconds,
      category: entry.category,
      classification: entry.classification,
      byBrowser: Array.from(entry.byBrowser.entries()).map(([bf, sec]) => ({
        browserFamily: bf,
        seconds: sec,
      })),
    }))

    result.sort((a, b) => b.totalSeconds - a.totalSeconds)
    return result
  }

  public async getBrowserWebsiteBreakdowns(
    cycleDates: readonly string[]
  ): Promise<BrowserWebsiteBreakdown[]> {
    await this.initialize()
    const browserDefs: Array<{ family: BrowserFamily; displayName: string; color: string; exeNames: string[] }> = [
      { family: 'chrome', displayName: 'Google Chrome', color: '#4285F4', exeNames: ['chrome', 'chrome.exe'] },
      { family: 'firefox', displayName: 'Mozilla Firefox', color: '#FF7139', exeNames: ['firefox', 'firefox.exe'] },
      { family: 'edge', displayName: 'Microsoft Edge', color: '#0078D7', exeNames: ['edge', 'msedge', 'msedge.exe'] },
      { family: 'brave', displayName: 'Brave Browser', color: '#FB542B', exeNames: ['brave', 'brave.exe'] },
    ]

    const store = dataModeService.isDemoMode() ? this.demoMemoryStore : this.memoryStore
    const durationMap = dataModeService.isDemoMode() ? this.demoBrowserDomainAggregates : this.memoryBrowserDomainAggregates
    const datesSet = new Set(cycleDates)

    const breakdowns: BrowserWebsiteBreakdown[] = []

    for (const b of browserDefs) {
      // 1. Authoritative screen time from daily_app_aggregates
      let browserForegroundSeconds = 0
      for (const app of store.daily_app_aggregates.values()) {
        if (datesSet.has(app.date) && b.exeNames.includes(app.appName.toLowerCase())) {
          browserForegroundSeconds += app.totalSeconds
        }
      }

      // 2. Attributed websites
      const domainMap = new Map<string, { seconds: number; category: ActivityCategory; classification: ClassificationType }>()
      for (const item of durationMap.values()) {
        if (datesSet.has(item.cycleDate) && item.browserFamily === b.family) {
          const existing = domainMap.get(item.domain)
          if (existing) {
            existing.seconds += item.activeSeconds
          } else {
            domainMap.set(item.domain, {
              seconds: item.activeSeconds,
              category: item.category,
              classification: item.classification,
            })
          }
        }
      }

      const domains: BrowserWebsiteItem[] = Array.from(domainMap.entries()).map(([domain, data]) => ({
        domain,
        seconds: data.seconds,
        category: data.category,
        classification: data.classification,
      }))
      domains.sort((a, b) => b.seconds - a.seconds)

      let attributedWebsiteSeconds = domains.reduce((acc, d) => acc + d.seconds, 0)
      if (browserForegroundSeconds > 0 && attributedWebsiteSeconds > browserForegroundSeconds) {
        attributedWebsiteSeconds = browserForegroundSeconds
      }
      if (browserForegroundSeconds < attributedWebsiteSeconds) {
        browserForegroundSeconds = attributedWebsiteSeconds
      }

      const unclassifiedSeconds = Math.max(0, browserForegroundSeconds - attributedWebsiteSeconds)

      breakdowns.push({
        browserFamily: b.family,
        displayName: b.displayName,
        color: b.color,
        browserForegroundSeconds,
        attributedWebsiteSeconds,
        unclassifiedSeconds,
        domains,
      })
    }

    return breakdowns
  }

  public async recordWebsiteDurationDelta(
    cycleDate: string,
    browserFamily: BrowserFamily,
    domain: string,
    durationDeltaSeconds: number,
    _sessionId?: string,
    _startTime?: string,
    _endTime?: string,
    _detailLevel?: string
  ): Promise<{ cycleDate: string; browserFamily: BrowserFamily; domain: string; activeSeconds: number; recordedDelta: number }> {
    await this.initialize()
    validateDomainObservationInput({ cycleDate, browserFamily, domain })
    const map = dataModeService.isDemoMode() ? this.demoBrowserDomainAggregates : this.memoryBrowserDomainAggregates
    const id = `${cycleDate}:${browserFamily}:${domain}`
    const existing = map.get(id)
    const newActiveSeconds = (existing?.activeSeconds || 0) + durationDeltaSeconds

    map.set(id, {
      id,
      cycleDate,
      browserFamily,
      domain,
      activeSeconds: newActiveSeconds,
      category: existing?.category || 'Browsing',
      classification: existing?.classification || 'Productive',
    })

    // Also record domain observation so presence is updated
    await this.recordDomainObservation({ cycleDate, browserFamily, domain })

    return {
      cycleDate,
      browserFamily,
      domain,
      activeSeconds: newActiveSeconds,
      recordedDelta: durationDeltaSeconds,
    }
  }

  public async deleteWebsiteDurationData(cycleDate?: string, domain?: string): Promise<number> {
    await this.initialize()
    const map = dataModeService.isDemoMode() ? this.demoBrowserDomainAggregates : this.memoryBrowserDomainAggregates
    let count = 0
    for (const [id, item] of Array.from(map.entries())) {
      if ((!cycleDate || item.cycleDate === cycleDate) && (!domain || item.domain === domain)) {
        map.delete(id)
        count++
      }
    }
    return count
  }

  public async purgeAllUserData(): Promise<any> {
    await this.initialize()
    return await this.runWithSharedWriteLock(async () => {
      this.resetDemoMemoryStore()
      this.resetMemoryStore()

      if (this.db) {
        const userStores = [
          'daily_app_aggregates',
          'daily_domain_aggregates',
          'daily_idle_aggregates',
          'manual_activity_entries',
          'activity_sessions',
          'idle_sessions',
          'classification_rules',
          'saved_reports',
          'study_resources',
          'study_sessions',
          'study_goals',
          'study_timer_state',
          'sync_queue',
          'sync_conflicts',
          'sync_watermarks',
          'active_cycle_deltas',
          'goal_achievement_events',
          'daily_domain_observations',
          'devices',
          'browser_installations',
          'cycle_configurations',
          'session_watermarks',
          'tracking_settings',
        ]

        const availableStores = userStores.filter((name) => this.db!.objectStoreNames.contains(name))
        if (availableStores.length > 0) {
          const tx = this.db.transaction(availableStores, 'readwrite')
          for (const storeName of availableStores) {
            if (storeName === 'tracking_settings') {
              tx.objectStore('tracking_settings').clear()
              tx.objectStore('tracking_settings').put(createDefaultSettings())
            } else {
              tx.objectStore(storeName).clear()
            }
          }
          await transactionToPromise(tx)
        }
      }

      return { totalRecordsDeleted: 0 }
    })
  }

  /**
   * Export all real persisted user data across all available stores in a single read transaction.
   * Adheres strictly to Demo Isolation Invariant: DemoDataRegistry / demoMemoryStore is NEVER exported.
   */
  public async exportAllStores(options?: { allowDemoInTest?: boolean }): Promise<Record<string, unknown[]>> {
    const isNodeTest =
      options?.allowDemoInTest !== undefined
        ? options.allowDemoInTest
        : typeof process !== 'undefined' &&
          (Boolean(process.env.NODE_TEST_CONTEXT) ||
            process.argv?.some((a) => a.includes('--test') || a.includes('node:test')))

    if (dataModeService.isDemoMode() && !isNodeTest) {
      throw new Error('[Daybit Storage] Cannot export backup while in Demo Mode. Real user data is isolated.')
    }

    await this.initialize()

    const exportStores = [
      'activity_sessions',
      'daily_app_aggregates',
      'daily_domain_aggregates',
      'daily_idle_aggregates',
      'idle_sessions',
      'manual_activity_entries',
      'study_sessions',
      'study_resources',
      'study_goals',
      'study_timer_state',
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
    ]

    const result: Record<string, unknown[]> = {}

    if (this.db) {
      const availableStores = exportStores.filter((name) => this.db!.objectStoreNames.contains(name))
      if (availableStores.length > 0) {
        const tx = this.db.transaction(availableStores, 'readonly')
        for (const storeName of availableStores) {
          const store = tx.objectStore(storeName)
          const items = await requestToPromise(store.getAll())
          result[storeName] = (items as unknown[]) || []
        }
        await transactionToPromise(tx)
      }
    } else {
      // Memory fallback: export real memory store
      for (const storeName of exportStores) {
        const map = this.memoryStore[storeName as StorageEntityName] as Map<string, unknown> | undefined
        result[storeName] = map ? Array.from(map.values()).map((v) => structuredClone(v)) : []
      }
    }

    // Ensure all defined stores exist as arrays in the result map
    for (const storeName of exportStores) {
      if (!result[storeName]) {
        result[storeName] = []
      }
    }

    return result
  }

  /**
   * Restore all persisted user data across all available stores atomically.
   * In IndexedDB, all writes run inside a single atomic multi-store readwrite transaction.
   * If any store operation fails or is aborted, IndexedDB rolls back completely.
   */
  public async restoreAllStores(
    data: Record<string, unknown[]>,
    options?: { restoreToken?: symbol }
  ): Promise<void> {
    if (dataModeService.isDemoMode()) {
      throw new Error('[Daybit Storage] Cannot restore backup while in Demo Mode. Real user data is isolated.')
    }

    const executeRestore = async (): Promise<void> => {
      await this.initialize()

      const restoreStores = [
        'activity_sessions',
        'daily_app_aggregates',
        'daily_domain_aggregates',
        'daily_idle_aggregates',
        'idle_sessions',
        'manual_activity_entries',
        'study_sessions',
        'study_resources',
        'study_goals',
        'study_timer_state',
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
      ]

      if (this.db) {
        const availableStores = restoreStores.filter((name) => this.db!.objectStoreNames.contains(name))
        if (availableStores.length > 0) {
          const tx = this.db.transaction(availableStores, 'readwrite')
          for (const storeName of availableStores) {
            const store = tx.objectStore(storeName)
            store.clear()
            const records = data[storeName]
            if (Array.isArray(records)) {
              for (const record of records) {
                store.put(record)
              }
            }
          }
          try {
            await transactionToPromise(tx)
          } catch (txErr) {
            if (txErr && typeof txErr === 'object') {
              (txErr as { atomicIdbAbortedUnchanged?: boolean }).atomicIdbAbortedUnchanged = true
            }
            throw txErr
          }
        }
      }

      // Keep memory fallback store in sync with the restored data
      for (const storeName of restoreStores) {
        const map = this.memoryStore[storeName as StorageEntityName]
        if (map) {
          map.clear()
          const records = data[storeName]
          if (Array.isArray(records)) {
            for (const item of records) {
              const rec = item as { id?: string; sessionId?: string }
              const key = rec.id || rec.sessionId
              if (key) {
                map.set(key, structuredClone(item as any))
              }
            }
          }
        }
      }
    }

    if (options?.restoreToken !== undefined && this.activeRestoreTokens.has(options.restoreToken)) {
      await executeRestore()
      return
    }
    await this.withRestoreWriteBarrier(executeRestore)
  }

  /**
   * Quick non-destructive store record count inspection.
   */
  public async getStoreCounts(): Promise<Record<string, number>> {
    await this.initialize()
    const stores = [
      'activity_sessions',
      'daily_app_aggregates',
      'daily_domain_aggregates',
      'daily_idle_aggregates',
      'idle_sessions',
      'manual_activity_entries',
      'study_sessions',
      'study_resources',
      'study_goals',
      'study_timer_state',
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
    ]
    const counts: Record<string, number> = {}

    if (this.db) {
      const available = stores.filter((n) => this.db!.objectStoreNames.contains(n))
      if (available.length > 0) {
        const tx = this.db.transaction(available, 'readonly')
        for (const name of available) {
          const cnt = await requestToPromise(tx.objectStore(name).count())
          counts[name] = cnt
        }
        await transactionToPromise(tx)
      }
    } else {
      for (const name of stores) {
        const map = this.memoryStore[name as StorageEntityName]
        counts[name] = map ? map.size : 0
      }
    }

    return counts
  }
}

function validateDomainObservationInput(input: DailyDomainObservationInput): void {
  if (!input || typeof input !== 'object') {
    throw new Error('Observation input must be an object')
  }
  // Validate cycleDate (YYYY-MM-DD)
  if (!input.cycleDate || !/^\d{4}-\d{2}-\d{2}$/.test(input.cycleDate)) {
    throw new Error(`Invalid cycleDate: '${input.cycleDate}'. Expected format YYYY-MM-DD.`)
  }
  const parts = input.cycleDate.split('-').map(Number)
  if (parts.length !== 3 || parts[0] < 2000 || parts[0] > 2100 || parts[1] < 1 || parts[1] > 12 || parts[2] < 1 || parts[2] > 31) {
    throw new Error(`Out of range cycleDate: '${input.cycleDate}'`)
  }

  // Validate browserFamily
  const validFamilies: BrowserFamily[] = ['chrome', 'firefox', 'edge', 'brave']
  if (!validFamilies.includes(input.browserFamily)) {
    throw new Error(`Invalid browserFamily: '${input.browserFamily}'. Must be one of: chrome, firefox, edge, brave.`)
  }

  // Validate domain
  if (!input.domain || typeof input.domain !== 'string') {
    throw new Error('Domain must be a non-empty string')
  }
  const d = input.domain.trim().toLowerCase()
  if (!d) {
    throw new Error('Domain cannot be empty')
  }
  if (d.length > 253) {
    throw new Error(`Domain exceeds 253 characters: '${d}'`)
  }
  if (d.includes('://') || d.includes('/') || d.includes('\\') || d.includes('?') || d.includes('#') || d.includes(':') || d.includes('@') || /\s/.test(d)) {
    throw new Error(`Domain '${input.domain}' contains forbidden URL/URI components`)
  }
  if (d.startsWith('.') || d.endsWith('.') || d.startsWith('-') || d.endsWith('-')) {
    throw new Error(`Domain '${input.domain}' cannot start or end with dot or hyphen`)
  }
  if (!d.includes('.')) {
    throw new Error(`Domain '${input.domain}' is missing top-level domain separator`)
  }
  if (d === 'localhost' || d.endsWith('.localhost') || d.endsWith('.local') || d.endsWith('.internal') || d.endsWith('.lan')) {
    throw new Error(`Domain '${input.domain}' is a local or internal host`)
  }
  const isIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(d)
  if (isIp) {
    throw new Error(`Domain '${input.domain}' is an IP address, not an eTLD+1 domain`)
  }
  for (const label of d.split('.')) {
    if (!label || label.length > 63) {
      throw new Error(`Domain '${input.domain}' has invalid label length`)
    }
    if (label.startsWith('-') || label.endsWith('-')) {
      throw new Error(`Domain label '${label}' cannot start or end with hyphen`)
    }
    if (!/^[a-z0-9-]+$/.test(label)) {
      throw new Error(`Domain label '${label}' contains invalid characters`)
    }
  }
}

export const indexedDbStorageAdapter = IndexedDbStorageAdapter.getInstance()

