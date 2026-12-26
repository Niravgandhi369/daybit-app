import type {
  DailyActivitySummary,
  Period,
  ActivityTimelineEntry,
  TopAppItem,
  TopDomainItem,
  IdleSession,
  ActivitySession,
  ClassificationType,
  ActivityCategory,
  TrackingDetailLevel,
  ManualActivityIntent,
  ManualActivityEntry,
  DailyAppAggregate,
  DailyDomainAggregate,
  PassiveActivityMode,
  PassiveActivityState,
} from '../../models'

/**
 * Payload for adding a manual activity session or entry.
 * In Basic Mode: `intent` differentiates 'offline_meeting' from 'onscreen_reclassification',
 * and interval timestamps are optional without fabricating synthetic temporal data.
 * In Detailed Mode: records explicit [startTime, endTime] intervals.
 */
export type NewManualSessionPayload = {
  appName: string
  sourceType: 'app' | 'website'
  startTime?: string
  endTime?: string
  durationSeconds: number
  classification: ClassificationType
  category: ActivityCategory | string
  detailLevel?: TrackingDetailLevel
  intent?: ManualActivityIntent
  windowTitle?: string
  domain?: string
  notes?: string
}

/**
 * Authoritative Tracking Service Contract
 *
 * Privacy Invariants:
 * - Basic Mode: Automatic telemetry writes strictly to daily aggregate entities (DailyAppAggregate,
 *   DailyDomainAggregate, DailyIdleAggregate). It NEVER persists automatic individual ActivitySession
 *   records or intraday timestamps. Manual entries use duration budgeting.
 * - Detailed Mode: Automatic ActivitySession records are recorded with exact timestamps and
 *   Option B window title sanitization (IDEs/terminals sanitized; browsers/chat set to null).
 * - Multi-Browser: Website activity is a nested sub-attribution of host browser process time,
 *   preventing double-counting across multi-window and multi-monitor setups.
 */
export interface ITrackingService {
  initialize?(): Promise<void>
  loadFromStorage?(): Promise<void>

  // Analytical & Dashboard Queries
  getSummary(selectedDate: Date, period: Period): DailyActivitySummary
  getRecentActivity(selectedDate?: Date): ActivityTimelineEntry[]
  getSessions(options?: { includeDeleted?: boolean }): ActivitySession[]
  setSessions?(sessions: ActivitySession[]): void
  getTopApps(period?: Period, selectedDate?: Date): TopAppItem[]
  /**
   * Neutralized service-boundary query for top domains. Returns empty array []
   * to guarantee zero per-domain duration derivation under Daybit privacy architecture.
   */
  getTopDomains(period?: Period, selectedDate?: Date): TopDomainItem[]
  getIdleSessions(options?: { includeDeleted?: boolean }): IdleSession[]
  getTrendData(period?: Period, selectedDate?: Date): Array<{ day: string; apps: number; web: number; idle: number }>
  getReportTrend(range?: string): Array<{ period: string; score: number; focus: number; category?: string }>

  // Basic Mode Aggregate Queries
  getDailyAppAggregates?(date: string): DailyAppAggregate[]
  getDailyDomainAggregates?(date: string): DailyDomainAggregate[]

  // Activity Session Mutations (Detailed & Manual)
  addManualSession(session: NewManualSessionPayload): Promise<ActivitySession | ManualActivityEntry>
  updateSession(id: string, patch: Partial<ActivitySession>): Promise<ActivitySession>
  deleteSession(id: string): Promise<void>
  restoreSession(id: string): Promise<void>

  // Idle Session Mutations
  updateIdleSession(id: string, patch: Partial<IdleSession>): Promise<IdleSession>
  deleteIdleSession(id: string): Promise<void>
  restoreIdleSession(id: string): Promise<void>

  // Permissions & Operational Status
  isAppTrackingActive(): boolean
  isWebsiteTrackingActive(): boolean
  isIdleDetectionActive(): boolean
  getTrackingDetailLevel(): TrackingDetailLevel

  // Classification Updates
  updateClassification?(name: string, classification: ClassificationType): void

  // Passive Activity Mode
  getPassiveMode?(): PassiveActivityState | null
  setPassiveMode?(mode: PassiveActivityMode, maxMinutes?: number, studySessionId?: string | null): Promise<void>
  clearPassiveMode?(): Promise<void>

  // Subscriptions
  subscribe(listener: () => void): () => void
}
