import type {
  ActivitySession,
  IdleSession,
  StudySession,
  StudyResource,
  StudyGoal,
  ActiveStudyTimerRecord,
  DailyAppAggregate,
  DailyDomainAggregate,
  DailyIdleAggregate,
  ManualActivityEntry,
  TrackingSettings,
  SavedReport,
  ClassificationRule,
  Device,
  BrowserInstallation,
  CycleConfiguration,
  ActiveCycleDelta,
  GoalAchievementEvent,
  ActivityCategory,
  ClassificationType,
  BrowserFamily,
  DailyDomainObservation,
  DailyDomainObservationInput,
  WebsiteUsageSummary,
  BrowserWebsiteBreakdown,
} from '../../models'

/**
 * Authoritative V4 Session Watermark (Option B)
 *
 * Persisted durably in IndexedDB session_watermarks store.
 * Authoritative record of cumulative verified seconds committed to aggregates.
 */
export interface SessionWatermark {
  readonly id: string                  // Primary key: sessionId
  readonly sessionId: string           // Session identifier
  readonly domain: string              // Tracked domain
  readonly date: string                // UTC date of the session or current interval (YYYY-MM-DD)
  readonly committedSeconds: number    // Cumulative verified seconds committed in IDB
  readonly committedByDate: Readonly<Record<string, number>> // Cumulative verified seconds per UTC calendar date
  readonly category: ActivityCategory
  readonly classification: ClassificationType
  readonly isStudy: boolean
  readonly lastIntervalEnd: string     // ISO timestamp of the last committed interval end
  readonly isFinalized: boolean        // True if session has concluded, false if in-flight
  readonly updatedAt: string           // ISO timestamp
}

export interface UtcDateDelta {
  readonly date: string          // YYYY-MM-DD UTC
  readonly seconds: number       // Seconds in this UTC calendar date
  readonly intervalStart: string // ISO string
  readonly intervalEnd: string   // ISO string
}

export interface CommitSessionActivityParams {
  readonly sessionId: string
  readonly domain: string
  readonly category: ActivityCategory
  readonly classification: ClassificationType
  readonly isStudy: boolean
  readonly totalSessionDuration: number         // Cumulative verified active seconds
  readonly deltasByDate?: readonly UtcDateDelta[] // Optional deltas by UTC day
  readonly cumulativeByDate?: Readonly<Record<string, number>> // Cumulative targets by UTC day
  readonly lastVerifiedActive: string           // ISO string
  readonly isFinalized: boolean                 // true if finalized, false if checkpoint
  readonly finalizationReason?: string          // Optional reason for session finalization
  readonly detailLevel: 'basic' | 'detailed'    // 'basic' or 'detailed'
  readonly sessionStartTime: string             // ISO string
  readonly userId?: string
  readonly deviceId?: string
  readonly browserInstallationId?: string
  readonly browserLabel?: string
  readonly expectedPriorCommittedSeconds?: number // Caller's cache committed watermark for authoritative reconciliation
}

export interface CommitSessionActivityResult {
  readonly committedSeconds: number
  readonly deltaApplied: number
  readonly isFinalized: boolean
  readonly watermark: SessionWatermark
}

/**
 * Strongly Typed Entity Registry Map
 * Enforces compile-time type safety across all 17 persistent Daybit entities.
 * Strictly eliminates any untyped entity strings or use of `any`.
 */
export interface StorageEntityMap {
  readonly activity_sessions: ActivitySession
  readonly idle_sessions: IdleSession
  readonly study_sessions: StudySession
  readonly study_resources: StudyResource
  readonly study_goals: StudyGoal
  readonly study_timer_state: ActiveStudyTimerRecord
  readonly daily_app_aggregates: DailyAppAggregate
  readonly daily_domain_aggregates: DailyDomainAggregate
  readonly daily_idle_aggregates: DailyIdleAggregate
  readonly manual_activity_entries: ManualActivityEntry
  readonly tracking_settings: TrackingSettings
  readonly saved_reports: SavedReport
  readonly classification_rules: ClassificationRule
  readonly devices: Device
  readonly browser_installations: BrowserInstallation
  readonly cycle_configurations: CycleConfiguration
  readonly active_cycle_deltas: ActiveCycleDelta
  readonly goal_achievement_events: GoalAchievementEvent
  readonly notification_events: {
    id: string
    eventKey: string
    eventType: string
    cycleDate: string | null
    title: string
    body: string
    deliveryStatus: string
    createdAt: string
    deliveredAt: string | null
  }
  readonly session_watermarks: SessionWatermark
  readonly daily_domain_observations: DailyDomainObservation
}

export type StorageEntityName = keyof StorageEntityMap

/**
 * Strongly Typed Comparison Operators (Zero use of `any`)
 */
export type ComparisonOperator<V> = {
  readonly eq?: V
  readonly neq?: V
  readonly in?: readonly V[]
  readonly gt?: V extends number | string ? V : never
  readonly gte?: V extends number | string ? V : never
  readonly lt?: V extends number | string ? V : never
  readonly lte?: V extends number | string ? V : never
  readonly isNull?: boolean
}

export type FieldFilter<V> = V | ComparisonOperator<V>

export type TypedEntityFilter<T> = {
  readonly [K in keyof T]?: FieldFilter<NonNullable<T[K]>>
}

export interface TypedStorageQuerySpec<T> {
  readonly filter?: TypedEntityFilter<T>
  readonly includeDeleted?: boolean
  readonly orderBy?: { readonly field: keyof T; readonly direction: 'asc' | 'desc' }
  readonly limit?: number
  readonly offset?: number
}

/**
 * Field-level timestamp watermark for multi-device settings synchronization
 */
export interface FieldTimestampWatermark {
  readonly fieldName: string
  readonly updatedAt: string
}

/**
 * Atomic Storage Transaction Boundary
 */
export interface IStorageTransaction {
  getById<K extends StorageEntityName>(entity: K, id: string): Promise<StorageEntityMap[K] | null>
  insert<K extends StorageEntityName>(entity: K, record: StorageEntityMap[K]): Promise<StorageEntityMap[K]>
  update<K extends StorageEntityName>(
    entity: K,
    id: string,
    patch: Partial<StorageEntityMap[K]>
  ): Promise<StorageEntityMap[K]>
  softDelete<K extends StorageEntityName>(entity: K, id: string): Promise<void>
  restore<K extends StorageEntityName>(entity: K, id: string): Promise<void>
}

/**
 * Authoritative Storage Adapter Interface (Offline-First Storage Engine Boundary)
 * Designed for future SQLite (Desktop/Tauri) and IndexedDB (Browser Extension) implementations.
 */
export interface IStorageAdapter {
  // Initialization & Migrations
  initialize(): Promise<void>
  migrate(targetVersion?: number): Promise<void>
  getCurrentSchemaVersion(): Promise<number>

  // Typed Query & Retrieval
  query<K extends StorageEntityName>(
    entity: K,
    spec?: TypedStorageQuerySpec<StorageEntityMap[K]>
  ): Promise<StorageEntityMap[K][]>

  getById<K extends StorageEntityName>(
    entity: K,
    id: string
  ): Promise<StorageEntityMap[K] | null>

  // Mutations
  insert<K extends StorageEntityName>(
    entity: K,
    record: StorageEntityMap[K]
  ): Promise<StorageEntityMap[K]>

  update<K extends StorageEntityName>(
    entity: K,
    id: string,
    patch: Partial<StorageEntityMap[K]>
  ): Promise<StorageEntityMap[K]>

  // Atomic Transactions
  transaction<T>(work: (tx: IStorageTransaction) => Promise<T>): Promise<T>

  // Soft Deletion & Restoration
  softDelete<K extends StorageEntityName>(entity: K, id: string): Promise<void>
  restore<K extends StorageEntityName>(entity: K, id: string): Promise<void>

  // Sync Readiness & Tombstone Life Cycle
  getPendingSync<K extends StorageEntityName>(entity: K): Promise<StorageEntityMap[K][]>
  acknowledgeSync<K extends StorageEntityName>(
    entity: K,
    ids: readonly string[],
    syncedAt: string
  ): Promise<void>

  purgeAcknowledgedTombstones<K extends StorageEntityName>(
    entity: K,
    olderThanTimestamp: string
  ): Promise<number>

  // Settings Synchronization with Field-Level Timestamp Watermarks
  applySettingsPatch(
    patch: Partial<TrackingSettings>,
    watermarks?: readonly FieldTimestampWatermark[]
  ): Promise<TrackingSettings>

  // Purpose-Built V4 Atomic Session Persistence (Option B)
  commitSessionActivity?(params: CommitSessionActivityParams): Promise<CommitSessionActivityResult>

  // Daily Unique Domain Observations (Phase 2 DB-02 - Strictly Local-Only)
  recordDomainObservation(input: DailyDomainObservationInput): Promise<DailyDomainObservation>
  getDailyDomainObservations(cycleDate: string, browserFamily?: BrowserFamily): Promise<DailyDomainObservation[]>
  pruneDailyDomainObservations(cutoffCycleDate: string): Promise<number>
  deleteDailyDomainObservations(cycleDate?: string): Promise<number>

  // Website Duration Tracking (Stage 2 - Multi-Browser Non-Double-Counted)
  getWebsiteUsageSummaries(cycleDates: readonly string[], browserFamilyFilter?: BrowserFamily): Promise<WebsiteUsageSummary[]>
  getBrowserWebsiteBreakdowns(cycleDates: readonly string[]): Promise<BrowserWebsiteBreakdown[]>
  recordWebsiteDurationDelta(
    cycleDate: string,
    browserFamily: BrowserFamily,
    domain: string,
    durationDeltaSeconds: number,
    sessionId?: string,
    startTime?: string,
    endTime?: string,
    detailLevel?: string
  ): Promise<{ cycleDate: string; browserFamily: BrowserFamily; domain: string; activeSeconds: number; recordedDelta: number }>
  deleteWebsiteDurationData(cycleDate?: string, domain?: string): Promise<number>

  // Atomic User Data Purge (Stage 2 Privacy Remediation)
  purgeAllUserData?(): Promise<any>

  // Browser-local backup export & atomic restore
  exportAllStores?(): Promise<Record<string, unknown[]>>
  restoreAllStores?(data: Record<string, unknown[]>): Promise<void>
  getStoreCounts?(): Promise<Record<string, number>>
}

