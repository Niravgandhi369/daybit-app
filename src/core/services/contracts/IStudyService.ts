import type {
  ActiveStudyTimer,
  StudyGoal,
  StudyResource,
  StudySession,
  StudySessionReview,
  StudySummary,
} from '../../models/study.model'
import type { Period } from '../../models/summary.model'
import type { CycleConfig } from '../../models/cycle.model'

/**
 * Authoritative Study Service Contract
 *
 * Invariants:
 * - Decouples educational learning sessions from general productivity classifications.
 * - Standardizes all session durations and goal targets to integer seconds.
 * - Supports soft-deletion and tombstone restoration for resources and sessions.
 */
export interface IStudyService {
  initialize?(): Promise<void>

  // Study Resource Management
  getResources(options?: { includeDeleted?: boolean }): StudyResource[]
  toggleResource(id: string, enabled: boolean, effectiveTimestamp?: number | string): void
  addResource(name: string, type: 'Application' | 'Website', category?: string, effectiveTimestamp?: number | string): StudyResource
  deleteResource(id: string, effectiveTimestamp?: number | string): void
  restoreResource?(id: string, effectiveTimestamp?: number | string): void

  // Study Session Management (Standardized Integer Seconds)
  getSessions(options?: { includeDeleted?: boolean }): StudySession[]
  addManualSession(payload: {
    title: string
    startTime: string
    endTime: string
    durationSeconds: number
    notes?: string | null
    resourceId?: string | null
  }): Promise<StudySession>
  updateManualSession(id: string, patch: Partial<StudySession>): Promise<StudySession>
  deleteManualSession(id: string): Promise<void>
  restoreManualSession(id: string): Promise<void>

  // Study Session Review & Confirmation
  confirmSessionReview(id: string, review: StudySessionReview): Promise<StudySession>
  confirmBatchReview?(items: Array<{ id: string; review: StudySessionReview }>): Promise<StudySession[]>
  discardSessionReview?(id: string): Promise<void>
  discardBatchReview?(ids: string[]): Promise<void>
  refreshPendingSessionReview?(id: string): { session: StudySession; review: StudySessionReview; evidenceChanged: boolean } | null
  calculateSessionReview(
    startTime: string,
    endTime: string,
    grossDurationSeconds?: number,
    options?: { deductIdle?: boolean; deductSleep?: boolean; offlineStudySeconds?: number; activeSpans?: StudySessionReview['activeSpans'] }
  ): StudySessionReview
  getPendingReviewSessions(): StudySession[]
  getLegacyPausedTimer?(): ActiveStudyTimer | null
  resolveLegacyPausedTimer?(action: 'end_and_review' | 'discard'): Promise<StudySession[] | null>

  // Active Upward Timer Controls (No-Pause)
  getActiveTimer(): ActiveStudyTimer
  startTimer(
    title: string,
    options?: {
      mode?: 'timed' | 'stopwatch'
      targetDurationSeconds?: number | null
      alarmEnabled?: boolean
      alarmSound?: 'chime' | 'pulse' | 'bell' | 'gong'
      alarmVolume?: number
    }
  ): void
  pauseTimer(): void
  resumeTimer(): void
  endTimer(): Promise<StudySession[] | StudySession | null>
  checkAndFireTargetAlarm?(): { fired: boolean; alarmEventId: string; timer: ActiveStudyTimer } | null
  dismissAlarm?(): void
  markAlarmFired?(): void

  // Goals & Analytics (Standardized Integer Seconds)
  getGoals(): StudyGoal
  updateGoals(goals: Partial<StudyGoal>): void
  getSummary(selectedDate?: Date, period?: Period): StudySummary
  getTotalStudySecondsForCycleDates?(cycleDates: string[], cycleConfig?: CycleConfig): number

  // Subscription
  subscribe(listener: () => void): () => void
}
