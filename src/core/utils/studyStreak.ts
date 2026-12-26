/**
 * Daybit Study Streak & Evolving Flame Engine
 *
 * Implements authoritative Study Streak calculations, qualification rules,
 * and six-stage flame evolution milestones according to Daybit specification.
 *
 * Qualification Rules:
 * - Complete 100% of configured Daily Study Goal (in integer seconds) to earn one streak day.
 * - Evaluated using Daybit's Daily Tracking Cycle (circadian window), not calendar midnight.
 * - An active cycle still in progress does NOT prematurely break the streak.
 * - At cycle closure, award exactly 1 streak increment if goal was achieved; reset consecutive streak if not.
 * - Preserves best-ever streak across history and resets.
 * - Prevents duplicate awards for the same cycle date.
 * - Changes to daily goal follow approved goal achievement & revocation rules.
 */

export const STREAK_EVOLUTION_MILESTONES = [1, 2, 4, 8, 16, 32] as const

export interface FlameStageDefinition {
  stage: number
  milestoneDays: number
  name: string
  title: string
  description: string
}

export const FLAME_STAGES: Record<number, FlameStageDefinition> = {
  0: {
    stage: 0,
    milestoneDays: 0,
    name: 'Resting Ember',
    title: 'Unlit Flame',
    description: 'No active study streak. Complete today’s goal to spark your flame.',
  },
  1: {
    stage: 1,
    milestoneDays: 1,
    name: 'Spark',
    title: 'Stage 1: Warm Spark',
    description: '1 qualified day. The spark of dedicated learning is ignited.',
  },
  2: {
    stage: 2,
    milestoneDays: 2,
    name: 'Ignited',
    title: 'Stage 2: Ignited Flame',
    description: '2 consecutive qualified days. Building steady study momentum.',
  },
  3: {
    stage: 3,
    milestoneDays: 4,
    name: 'Blaze',
    title: 'Stage 3: Rising Blaze',
    description: '4 consecutive qualified days. High-focus study consistency.',
  },
  4: {
    stage: 4,
    milestoneDays: 8,
    name: 'Radiant',
    title: 'Stage 4: Radiant Fire',
    description: '8 consecutive qualified days. Exceptional study commitment.',
  },
  5: {
    stage: 5,
    milestoneDays: 16,
    name: 'Inferno',
    title: 'Stage 5: Blazing Inferno',
    description: '16 consecutive qualified days. Elite academic discipline.',
  },
  6: {
    stage: 6,
    milestoneDays: 32,
    name: 'Celestial',
    title: 'Stage 6: Celestial Phoenix Flame',
    description: '32+ consecutive qualified days. Legendary study mastery.',
  },
}

export interface StreakMilestoneInfo {
  stage: number
  currentContinuousStreakDays: number
  currentStage: number
  stageStartDays: number
  nextStageTarget: number
  daysRemainingToNextStage: number
  overallProgressPercent: number
  // Backward-compatible aliases:
  currentStreak: number
  bestStreak: number
  nextMilestone: number
  targetStage: number
  daysRemaining: number
  progressPercent: number
  isMaxStage: boolean
  stageDefinition: FlameStageDefinition
}

export interface CumulativeStreakDisplayState {
  cumulativeDays: number
  bestStreakDays: number
  currentStage: number
  targetStage: number
  nextMilestoneDays: number
  daysRemaining: number
  progressPercent: number
  isMaxStage: boolean
  progressLabel: string
  remainingLabel: string
  stageName: string
}

/**
 * Calculates cumulative progress percentage toward the next absolute milestone,
 * capped safely between 0 and 100.
 */
export function calculateCumulativeMilestoneProgressPercent(
  cumulativeDays: number,
  nextMilestoneDays: number,
  isMaxStage = false
): number {
  if (isMaxStage || nextMilestoneDays <= 0) return 100
  const safeCumulative = Math.max(0, cumulativeDays)
  return Math.min(100, Math.max(0, Math.round((safeCumulative / nextMilestoneDays) * 1000) / 10))
}

/**
 * Determines the current flame evolution stage based on consecutive qualified days.
 * Stage 1: 1 day
 * Stage 2: 2 days
 * Stage 3: 4 days
 * Stage 4: 8 days
 * Stage 5: 16 days
 * Stage 6: 32+ days
 */
export function getStreakEvolutionStage(streakDays: number): number {
  if (streakDays >= 32) return 6
  if (streakDays >= 16) return 5
  if (streakDays >= 8) return 4
  if (streakDays >= 4) return 3
  if (streakDays >= 2) return 2
  if (streakDays >= 1) return 1
  return 0
}

/**
 * Calculates milestone progress, remaining days, and cumulative percentage towards
 * the next flame evolution stage. The main streak and milestone numerator remain
 * strictly cumulative and never restart upon stage advancement.
 */
export function getStreakMilestoneInfo(streakDays: number, bestStreak = 0): StreakMilestoneInfo {
  const safeStreak = Math.max(0, Math.floor(streakDays))
  const safeBest = Math.max(safeStreak, Math.max(0, Math.floor(bestStreak)))
  const stage = getStreakEvolutionStage(safeStreak)

  if (stage >= 6) {
    return {
      stage: 6,
      currentContinuousStreakDays: safeStreak,
      currentStage: 6,
      stageStartDays: 32,
      nextStageTarget: 32,
      daysRemainingToNextStage: 0,
      overallProgressPercent: 100,
      currentStreak: safeStreak,
      bestStreak: safeBest,
      nextMilestone: 32,
      targetStage: 6,
      daysRemaining: 0,
      progressPercent: 100,
      isMaxStage: true,
      stageDefinition: FLAME_STAGES[6],
    }
  }

  let nextMilestone = 1
  let targetStage = 1
  let stageStartDays = 0

  if (safeStreak >= 16) {
    nextMilestone = 32
    targetStage = 6
    stageStartDays = 16
  } else if (safeStreak >= 8) {
    nextMilestone = 16
    targetStage = 5
    stageStartDays = 8
  } else if (safeStreak >= 4) {
    nextMilestone = 8
    targetStage = 4
    stageStartDays = 4
  } else if (safeStreak >= 2) {
    nextMilestone = 4
    targetStage = 3
    stageStartDays = 2
  } else if (safeStreak >= 1) {
    nextMilestone = 2
    targetStage = 2
    stageStartDays = 1
  } else {
    nextMilestone = 1
    targetStage = 1
    stageStartDays = 0
  }

  const daysRemaining = Math.max(0, nextMilestone - safeStreak)
  const cumulativeProgressPercent = calculateCumulativeMilestoneProgressPercent(
    safeStreak,
    nextMilestone,
    false
  )

  return {
    stage,
    currentContinuousStreakDays: safeStreak,
    currentStage: stage,
    stageStartDays,
    nextStageTarget: nextMilestone,
    daysRemainingToNextStage: daysRemaining,
    overallProgressPercent: cumulativeProgressPercent,
    currentStreak: safeStreak,
    bestStreak: safeBest,
    nextMilestone,
    targetStage,
    daysRemaining,
    progressPercent: cumulativeProgressPercent,
    isMaxStage: false,
    stageDefinition: FLAME_STAGES[stage],
  }
}

/**
 * Resolves a single consistent cumulative streak presentation model shared by
 * StudyStreakCard, StudyStreakSection, and StudyPage.
 */
export function resolveCumulativeStreakDisplayState({
  streakDays = 0,
  bestStreakDays = 0,
  streakStage,
  nextMilestoneDays,
  progressPercent,
}: {
  streakDays?: number
  bestStreakDays?: number
  streakStage?: number
  nextMilestoneDays?: number
  progressPercent?: number
}): CumulativeStreakDisplayState {
  const cumulativeDays = Math.max(0, Math.floor(streakDays))
  const milestoneInfo = getStreakMilestoneInfo(cumulativeDays, bestStreakDays)
  const currentStage = streakStage !== undefined ? streakStage : milestoneInfo.stage
  const isMaxStage = currentStage >= 6
  const nextMilestone = isMaxStage
    ? 32
    : nextMilestoneDays !== undefined
    ? Math.max(1, Math.floor(nextMilestoneDays))
    : milestoneInfo.nextMilestone
  const targetStage = isMaxStage ? 6 : currentStage === 0 ? 1 : currentStage + 1
  const daysRemaining = isMaxStage ? 0 : Math.max(0, nextMilestone - cumulativeDays)
  const effectiveProgress =
    progressPercent !== undefined
      ? Math.min(100, Math.max(0, progressPercent))
      : calculateCumulativeMilestoneProgressPercent(cumulativeDays, nextMilestone, isMaxStage)
  const best = Math.max(bestStreakDays, cumulativeDays)
  const remainingUnit = daysRemaining === 1 ? 'day' : 'days'

  return {
    cumulativeDays,
    bestStreakDays: best,
    currentStage,
    targetStage,
    nextMilestoneDays: nextMilestone,
    daysRemaining,
    progressPercent: effectiveProgress,
    isMaxStage,
    progressLabel: isMaxStage
      ? 'Max stage reached (32+ days)'
      : `Progress: ${cumulativeDays}/${nextMilestone} days toward Stage ${targetStage}`,
    remainingLabel: isMaxStage ? 'Highest milestone complete' : `Remaining: ${daysRemaining} ${remainingUnit}`,
    stageName: (FLAME_STAGES[currentStage] ?? milestoneInfo.stageDefinition).name,
  }
}

/**
 * Calculates previous canonical cycle date "YYYY-MM-DD" in UTC calendar date space.
 */
export function getPreviousCycleDate(cycleDate: string): string {
  const [y, m, d] = cycleDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d - 1))
  return dt.toISOString().slice(0, 10)
}

/**
 * Calculates next canonical cycle date "YYYY-MM-DD" in UTC calendar date space.
 */
export function getNextCycleDate(cycleDate: string): string {
  const [y, m, d] = cycleDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + 1))
  return dt.toISOString().slice(0, 10)
}

export interface CalculateStudyStreakParams {
  /**
   * Reference cycle date being evaluated (usually the active cycle date or user-selected cycle date)
   */
  referenceCycleDate: string
  /**
   * Currently active cycle date (where time is actively progressing)
   */
  activeCycleDate: string
  /**
   * Whether the active cycle is currently in progress (e.g. now < activeCycleBounds.endEpochMs)
   */
  isActiveCycleInProgress: boolean
  /**
   * Configured daily study goal in integer seconds
   */
  dailyGoalSeconds: number
  /**
   * Function to look up authoritative study seconds for any canonical cycle date
   */
  getCycleStudySeconds: (cycleDate: string) => number
  /**
   * Previously stored best-ever streak from durable storage, if any
   */
  storedBestStreak?: number
  /**
   * Maximum lookback in cycles (default 365 days)
   */
  maxLookbackDays?: number
  /**
   * Recorded historical / active-cycle qualification events keyed by canonical cycleDate.
   * When present for a closed cycle, its recorded achieved status is preserved (never
   * retrospectively granted or revoked by later goal changes). For the active cycle,
   * an already-earned qualification is preserved even if the user subsequently raises the goal.
   */
  historicalQualifications?: Record<string, { achieved: boolean; targetSeconds?: number }>
}

export interface CalculatedStudyStreakResult {
  currentStreakDays: number
  bestStreakDays: number
  todayQualifies: boolean
  isCycleInProgress: boolean
  milestoneInfo: StreakMilestoneInfo
  currentContinuousStreakDays: number
  currentStage: number
  nextStageTarget: number
  daysRemainingToNextStage: number
  progressPercent: number
}

/**
 * Evaluates the Study Streak according to Daybit specification:
 * 1. 100% daily goal completion qualifies for 1 streak increment.
 * 2. Active cycle still in progress does NOT prematurely break the streak.
 * 3. Closed cycle with uncompleted goal resets consecutive streak to 0.
 * 4. Preserves best-ever streak.
 * 5. Prevents duplicate awards for the same cycle date.
 */
export function calculateAuthoritativeStudyStreak({
  referenceCycleDate,
  activeCycleDate,
  isActiveCycleInProgress,
  dailyGoalSeconds,
  getCycleStudySeconds,
  storedBestStreak = 0,
  maxLookbackDays = 3650,
  historicalQualifications,
}: CalculateStudyStreakParams): CalculatedStudyStreakResult {
  if (dailyGoalSeconds <= 0) {
    const milestoneInfo = getStreakMilestoneInfo(0, storedBestStreak)
    return {
      currentStreakDays: 0,
      bestStreakDays: storedBestStreak,
      todayQualifies: false,
      isCycleInProgress: false,
      milestoneInfo,
      currentContinuousStreakDays: 0,
      currentStage: milestoneInfo.stage,
      nextStageTarget: milestoneInfo.nextMilestone,
      daysRemainingToNextStage: milestoneInfo.daysRemaining,
      progressPercent: milestoneInfo.progressPercent,
    }
  }

  const isReferenceActive = referenceCycleDate === activeCycleDate
  const isReferenceInProgress = isReferenceActive && isActiveCycleInProgress

  const didCycleQualify = (cycleDate: string): boolean => {
    const recorded = historicalQualifications?.[cycleDate]
    const isActive = cycleDate === activeCycleDate
    if (!isActive) {
      // Closed cycle: honor recorded achievement event ONLY; never re-evaluate unknown historical cycles
      // against today's current dailyGoalSeconds (prevents retrospective streak inflation/revocation).
      if (recorded !== undefined) {
        return recorded.achieved
      }
      return false
    }
    // Active cycle: explicitly revoked stays false unless re-achieved; otherwise qualifies if current goal met OR already earned
    if (recorded !== undefined) {
      if (recorded.achieved) return true
    }
    return getCycleStudySeconds(cycleDate) >= dailyGoalSeconds
  }

  // Study seconds / qualification for the reference cycle
  const refQualifies = didCycleQualify(referenceCycleDate)

  // Helper to compute consecutive qualified cycles preceding a given cycle date
  const computePrecedingConsecutiveStreak = (startCycleDate: string): number => {
    let streak = 0
    let curr = getPreviousCycleDate(startCycleDate)

    for (let i = 0; i < maxLookbackDays; i++) {
      if (didCycleQualify(curr)) {
        streak += 1
        curr = getPreviousCycleDate(curr)
      } else {
        break
      }
    }
    return streak
  }

  let currentStreak = 0

  if (refQualifies) {
    // Reference cycle qualified: awards exactly 1 increment + preceding streak
    const precedingStreak = computePrecedingConsecutiveStreak(referenceCycleDate)
    currentStreak = 1 + precedingStreak
  } else {
    // Reference cycle did NOT qualify yet
    if (isReferenceInProgress) {
      // Rule: An active cycle still in progress must NOT prematurely break the streak!
      // Streak continues from yesterday's qualified streak.
      currentStreak = computePrecedingConsecutiveStreak(referenceCycleDate)
    } else {
      // Cycle is closed and goal was not achieved -> streak broken at this point
      currentStreak = 0
    }
  }

  // Calculate historical best streak by scanning cycles backwards up to maxLookbackDays
  let historicalMax = currentStreak
  let runningStreak = 0
  let scanDate = referenceCycleDate

  for (let i = 0; i < maxLookbackDays; i++) {
    if (didCycleQualify(scanDate)) {
      runningStreak += 1
      if (runningStreak > historicalMax) {
        historicalMax = runningStreak
      }
    } else {
      // Only break if this cycle is closed or not in-progress
      const isScanInProgress = scanDate === activeCycleDate && isActiveCycleInProgress
      if (!isScanInProgress) {
        runningStreak = 0
      }
    }
    scanDate = getPreviousCycleDate(scanDate)
  }

  const bestStreakDays = Math.max(storedBestStreak, historicalMax, currentStreak)
  const milestoneInfo = getStreakMilestoneInfo(currentStreak, bestStreakDays)

  return {
    currentStreakDays: currentStreak,
    bestStreakDays,
    todayQualifies: refQualifies,
    isCycleInProgress: isReferenceInProgress,
    milestoneInfo,
    currentContinuousStreakDays: currentStreak,
    currentStage: milestoneInfo.stage,
    nextStageTarget: milestoneInfo.nextMilestone,
    daysRemainingToNextStage: milestoneInfo.daysRemaining,
    progressPercent: milestoneInfo.progressPercent,
  }
}

