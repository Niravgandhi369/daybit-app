export interface StudyResource {
  id: string
  userId: string
  name: string
  type: 'Application' | 'Website'
  isStudyEnabled: boolean
  category: string
  isDemo?: boolean
  source?: 'desktop_agent' | 'browser_extension' | 'manual' | 'demo'
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface StudySessionReview {
  activeSpans?: Array<{ start: number; end: number }>
  eligibleSpans?: Array<{ start: number; end: number }>
  grossDurationSeconds: number
  nonStudyAppSeconds: number
  awakeIdleSeconds: number
  sleepLockedSeconds: number
  resourceOverlapSeconds: number
  unattributedSeconds: number
  transitionGapSeconds?: number
  deductIdle: boolean
  deductSleep: boolean
  offlineStudySeconds?: number
  netContributionSeconds: number
  totalStudyIncrementSeconds: number
  topNonStudyApps?: Array<{ name: string; seconds: number }>
  topStudyResources?: Array<{ name: string; seconds: number }>
  confirmedAt?: string
  confirmed: boolean
}

export type StudySessionOriginType =
  | 'timer_timed'
  | 'timer_stopwatch'
  | 'manual_entry'
  | 'automatic'
  | 'legacy_pending'
  | 'legacy_paused'

export interface StudyCycleConfigSnapshot {
  cycleDate: string
  resetTime: string
  timezone: string
  weekStartDay: 'monday' | 'sunday'
  configurationVersion?: number
  startUtc: string
  endUtc: string
}

export interface StudySession {
  id: string
  userId: string
  deviceId: string
  source: 'automatic' | 'manual' | 'demo'
  originType?: StudySessionOriginType
  resourceId?: string | null
  title: string
  startTime: string
  endTime: string
  durationSeconds: number
  grossDurationSeconds?: number
  status?: 'confirmed' | 'pending_review' | 'discarded' | 'legacy_paused'
  review?: StudySessionReview
  notes?: string | null
  cycleDate?: string | null
  cycleConfigSnapshot?: StudyCycleConfigSnapshot | null
  historicalDailyGoalSeconds?: number | null
  historicalGoalEarned?: boolean | null
  isHistoricallyLocked?: boolean
  correctionDeadlineUtc?: string | null
  parentBatchId?: string | null
  evidenceRevision?: string | null
  timerMode?: 'timed' | 'stopwatch' | null
  targetDurationSeconds?: number | null
  alarmFired?: boolean
  alarmEventId?: string | null
  isDemo?: boolean
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface StudyGoal {
  id: string
  userId: string
  dailyGoalSeconds: number
  weeklyGoalSeconds: number
  isDemo?: boolean
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface ActiveStudyTimer {
  timerId?: string
  mode?: 'timed' | 'stopwatch'
  isRunning: boolean
  isPaused: boolean
  startedAt: string | null
  pausedAt: string | null
  accumulatedSeconds: number
  title: string
  targetDurationSeconds?: number | null
  alarmEnabled?: boolean
  alarmSound?: 'chime' | 'pulse' | 'bell' | 'gong'
  alarmVolume?: number
  alarmFired?: boolean
  alarmFiredAt?: string | null
  alarmDismissed?: boolean
  alarmDismissedAt?: string | null
  alarmEventId?: string | null
  initialStartedAt?: string | null
  activeSpans?: Array<{ start: string; end?: string | null }>
  endedAt?: string | null
  pendingBatchId?: string | null
  completedAt?: string | null
  completedSessionId?: string | null
}

export interface ActiveStudyTimerRecord extends ActiveStudyTimer {
  id: string
  userId: string
  updatedAt: string
}

export interface StudySummary {
  totalTodaySeconds: number
  dailyDurationSeconds: number
  weeklyDurationSeconds: number
  longestSessionSeconds: number
  dailyGoalProgressPercent: number
  remainingDailySeconds: number
  weeklyGoalProgressPercent: number
  streakDays: number
  bestStreakDays?: number
  streakStage?: number
  nextStreakMilestone?: number
  streakProgressPercent?: number
  currentContinuousStreakDays?: number
  currentStage?: number
  nextStageTarget?: number
  daysRemainingToNextStage?: number
  activeTimer: ActiveStudyTimer | null
  currentPeriodSeconds?: number
  previousPeriodSeconds?: number
  studyResourcesScreenSeconds?: number
  reviewedManualStudySeconds?: number
  pendingReviewCount?: number
  pendingReviewSeconds?: number
}
