/**
 * Daybit Global Cycle Reset Models
 * Authoritative domain models adhering to Phase 5.1 specification (D-01 through D-14).
 * Standards: NUPSF v0.1 & NIRAV-LEGAL-001 v2.0.
 */

export type WeekStartDay = 'monday' | 'sunday'

export interface CycleConfig {
  resetTime: string          // "HH:MM" (e.g. "00:00", "03:00", "22:00")
  timezone: string           // IANA timezone identifier (e.g. "America/New_York") or "auto"
  weekStartDay: WeekStartDay // "monday" (ISO 8601 default) or "sunday"
}

export interface CycleBounds {
  cycleDate: string          // Canonical Cycle Date "YYYY-MM-DD"
  startUtc: string           // ISO-8601 UTC timestamp
  endUtc: string             // ISO-8601 UTC timestamp
  startEpochMs: number       // Milliseconds since Unix epoch
  endEpochMs: number         // Milliseconds since Unix epoch
}

export interface WeekBounds {
  weekStartDate: string      // Canonical Cycle Date "YYYY-MM-DD" for start of week
  cycleDates: string[]       // Exactly 7 contiguous canonical Cycle Dates
  startUtc: string           // ISO-8601 UTC timestamp
  endUtc: string             // ISO-8601 UTC timestamp
  startEpochMs: number
  endEpochMs: number
}

export interface CycleIntervalSlice {
  cycleDate: string
  startUtc: string
  endUtc: string
  durationSeconds: number
  minuteSlot: number         // 0..1439
  dstPhase: 0 | 1            // 0 = first occurrence, 1 = repeated occurrence
}

export interface CycleConfiguration {
  id: string
  userId: string
  deviceId: string
  configurationVersion: number
  resetTime: string
  timezone: string
  weekStartDay: WeekStartDay
  effectiveTimestamp: string
  createdAt: string
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
}

/**
 * Ephemeral Basic Mode Aggregate Journal Entry (D-11 Approved)
 * Recorded in discrete minute accumulator bins.
 * Strictly purged atomically upon cycle sealing.
 * Zero URLs, zero window titles, zero browser tab details.
 */
export interface ActiveCycleDelta {
  id?: string
  userId: string
  cycleDate: string
  minuteSlot: number         // 0..1439
  dstPhase: 0 | 1            // 0 | 1 disambiguation for repeated fall-back minutes
  appName: string
  durationSeconds: number
}

/**
 * Dynamic Goal Achievement Audit Event (D-13 Option B Approved)
 */
export interface GoalAchievementEvent {
  id: string
  userId: string
  cycleDate: string
  goalType: 'daily' | 'weekly'
  targetSeconds: number
  achievedAt: string
  revokedAt?: string | null
  celebrated: boolean
}

export interface CycleShiftPreview {
  currentCycleDate: string
  newCycleDate: string
  rebalancedSeconds: number
  previousDailyStudySeconds: number
  newDailyStudySeconds: number
  willRevokeDailyGoal: boolean
  previousWeeklyStudySeconds: number
  newWeeklyStudySeconds: number
  willRevokeWeeklyGoal: boolean
}

export interface CycleShiftResult {
  success: boolean
  appliedResetTime: string
  appliedTimezone: string
  appliedWeekStartDay: WeekStartDay
  version: number
  rebalancedSeconds: number
  recalculatedCycleDate: string
}
