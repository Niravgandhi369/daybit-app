import { useState, useEffect, useCallback, useRef } from 'react'
import { soundService } from './soundService'
import type { ActiveStudyTimer, StudyGoal, StudySummary } from '../models/study.model'

export type StudyCompletionType =
  | 'session_completed'
  | 'daily_goal_achieved'
  | 'weekly_goal_achieved'
  | 'streak_milestone_achieved'

export interface GoalAchievement {
  id: string
  type: StudyCompletionType
  category: 'session' | 'daily' | 'weekly' | 'streak'
  title: string
  description: string
  durationLabel: string
  durationSeconds: number
  timestamp: string
  stage?: number
}

/**
 * Formats an integer number of seconds into an exact, human-readable study duration label.
 * Handles pure hours (e.g. "8 hr", "2 hr"), pure minutes (e.g. "45 min"), and compound durations (e.g. "12 hr 15 min", "3 hr 20 min").
 */
export function formatStudyDuration(totalSeconds: number): string {
  if (!totalSeconds || totalSeconds <= 0) return '0 min'
  const totalMinutes = Math.round(totalSeconds / 60)
  if (totalMinutes < 60) {
    return `${Math.max(1, totalMinutes)} min`
  }
  const hours = Math.floor(totalMinutes / 60)
  const remainingMinutes = totalMinutes % 60
  if (remainingMinutes === 0) {
    return `${hours} hr`
  }
  return `${hours} hr ${remainingMinutes} min`
}

function getTodayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function getWeekKey(): string {
  const d = new Date()
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1) // Monday of current week
  const monday = new Date(d.setDate(diff))
  return `w-${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`
}

export function useGoalFeedback(
  summary: StudySummary,
  goals: StudyGoal,
  activeTimer?: ActiveStudyTimer | null,
  liveTimerSeconds?: number
) {
  const [queue, setQueue] = useState<GoalAchievement[]>([])
  const isInitialMount = useRef(true)

  const dismiss = useCallback(() => {
    setQueue((prev) => prev.slice(1))
  }, [])

  const enqueueAchievement = useCallback((achievement: GoalAchievement) => {
    setQueue((prev) => {
      // Prevent duplicate notification in the active queue
      if (prev.some((item) => item.id === achievement.id)) {
        return prev
      }
      return [...prev, achievement]
    })
  }, [])

  // Mount effect to seed storage keys for already-achieved historical goals so page reloads do not trigger false alarms
  useEffect(() => {
    if (isInitialMount.current) {
      const todayKey = getTodayKey()
      const weekKey = getWeekKey()

      const dailyStorageKey = `daybit-goal-celebrated-daily-${todayKey}`
      if (goals.dailyGoalSeconds > 0 && summary.totalTodaySeconds >= goals.dailyGoalSeconds) {
        if (!localStorage.getItem(dailyStorageKey)) {
          localStorage.setItem(dailyStorageKey, new Date().toISOString())
        }
      } else if (goals.dailyGoalSeconds > 0 && summary.totalTodaySeconds < goals.dailyGoalSeconds) {
        if (localStorage.getItem(dailyStorageKey)) {
          localStorage.removeItem(dailyStorageKey)
        }
      }

      const weeklyStorageKey = `daybit-goal-celebrated-weekly-${weekKey}`
      if (goals.weeklyGoalSeconds > 0 && summary.weeklyDurationSeconds >= goals.weeklyGoalSeconds) {
        if (!localStorage.getItem(weeklyStorageKey)) {
          localStorage.setItem(weeklyStorageKey, new Date().toISOString())
        }
      } else if (goals.weeklyGoalSeconds > 0 && summary.weeklyDurationSeconds < goals.weeklyGoalSeconds) {
        if (localStorage.getItem(weeklyStorageKey)) {
          localStorage.removeItem(weeklyStorageKey)
        }
      }

      // If a timed session is already over its target duration on cold mount, seed its key
      if (
        activeTimer?.isRunning &&
        activeTimer.targetDurationSeconds &&
        activeTimer.targetDurationSeconds > 0 &&
        (liveTimerSeconds ?? 0) >= activeTimer.targetDurationSeconds
      ) {
        const timerStartKey = activeTimer.startedAt || 'session-initial'
        const sessionStorageKey = `daybit-goal-celebrated-session-${timerStartKey}`
        if (!localStorage.getItem(sessionStorageKey)) {
          localStorage.setItem(sessionStorageKey, new Date().toISOString())
        }
      }

      // If a streak milestone is already achieved on cold mount, seed its key
      if (summary.streakStage && summary.streakStage > 0) {
        const stageStorageKey = `daybit-streak-stage-celebrated-${summary.streakStage}`
        if (!localStorage.getItem(stageStorageKey)) {
          localStorage.setItem(stageStorageKey, new Date().toISOString())
        }
      }

      isInitialMount.current = false
    }
  }, [goals.dailyGoalSeconds, goals.weeklyGoalSeconds, summary.totalTodaySeconds, summary.weeklyDurationSeconds, summary.streakStage, activeTimer, liveTimerSeconds])

  // 1. Timed Focus Session Completion Detector
  // Strictly checks for active timed session (targetDurationSeconds > 0). Stopwatch sessions (targetDurationSeconds = null) NEVER trigger this.
  useEffect(() => {
    if (isInitialMount.current) return

    if (
      activeTimer?.isRunning &&
      activeTimer.targetDurationSeconds &&
      activeTimer.targetDurationSeconds > 0 &&
      liveTimerSeconds !== undefined &&
      liveTimerSeconds >= activeTimer.targetDurationSeconds
    ) {
      const timerStartKey = activeTimer.startedAt || 'session-active'
      const sessionStorageKey = `daybit-goal-celebrated-session-${timerStartKey}`
      const alreadyCelebrated = localStorage.getItem(sessionStorageKey)

      if (!alreadyCelebrated) {
        localStorage.setItem(sessionStorageKey, new Date().toISOString())

        // Play celebration audio if alarm isn't already handling the tone
        if (!activeTimer.alarmEnabled) {
          soundService.playGoalCelebration()
        }

        const formattedDuration = formatStudyDuration(activeTimer.targetDurationSeconds)
        enqueueAchievement({
          id: `session-${timerStartKey}`,
          type: 'session_completed',
          category: 'session',
          title: 'Focus Session Completed!',
          description: `Congratulations! You completed your ${formattedDuration} timed focus session.`,
          durationLabel: formattedDuration,
          durationSeconds: activeTimer.targetDurationSeconds,
          timestamp: new Date().toISOString(),
        })
      }
    }
  }, [
    activeTimer?.isRunning,
    activeTimer?.targetDurationSeconds,
    activeTimer?.startedAt,
    activeTimer?.alarmEnabled,
    liveTimerSeconds,
    enqueueAchievement,
  ])

  // 2. Daily & Weekly Study Goals Completion Detector
  useEffect(() => {
    if (isInitialMount.current) return

    const todayKey = getTodayKey()
    const weekKey = getWeekKey()

    // Daily Study Goal Achievement
    if (
      goals.dailyGoalSeconds > 0 &&
      summary.totalTodaySeconds >= goals.dailyGoalSeconds
    ) {
      const dailyStorageKey = `daybit-goal-celebrated-daily-${todayKey}`
      const alreadyCelebrated = localStorage.getItem(dailyStorageKey)

      if (!alreadyCelebrated) {
        localStorage.setItem(dailyStorageKey, new Date().toISOString())
        soundService.playGoalCelebration()

        const formattedDailyGoal = formatStudyDuration(goals.dailyGoalSeconds)
        enqueueAchievement({
          id: `daily-${todayKey}`,
          type: 'daily_goal_achieved',
          category: 'daily',
          title: 'Daily Study Goal Achieved!',
          description: `Great job! You achieved your daily study target of ${formattedDailyGoal}.`,
          durationLabel: formattedDailyGoal,
          durationSeconds: goals.dailyGoalSeconds,
          timestamp: new Date().toISOString(),
        })
      }
    } else if (goals.dailyGoalSeconds > 0 && summary.totalTodaySeconds < goals.dailyGoalSeconds) {
      // Achievement revocation: if study time drops below goal, clean up celebration marker
      const dailyStorageKey = `daybit-goal-celebrated-daily-${todayKey}`
      if (localStorage.getItem(dailyStorageKey)) {
        localStorage.removeItem(dailyStorageKey)
      }
      setQueue((prev) => prev.filter((item) => item.id !== `daily-${todayKey}`))
    }

    // Weekly Study Goal Achievement
    if (
      goals.weeklyGoalSeconds > 0 &&
      summary.weeklyDurationSeconds >= goals.weeklyGoalSeconds
    ) {
      const weeklyStorageKey = `daybit-goal-celebrated-weekly-${weekKey}`
      const alreadyCelebrated = localStorage.getItem(weeklyStorageKey)

      if (!alreadyCelebrated) {
        localStorage.setItem(weeklyStorageKey, new Date().toISOString())
        soundService.playGoalCelebration()

        const formattedWeeklyGoal = formatStudyDuration(goals.weeklyGoalSeconds)
        enqueueAchievement({
          id: `weekly-${weekKey}`,
          type: 'weekly_goal_achieved',
          category: 'weekly',
          title: 'Weekly Study Goal Achieved!',
          description: `Impressive dedication! You completed your weekly goal of ${formattedWeeklyGoal}.`,
          durationLabel: formattedWeeklyGoal,
          durationSeconds: goals.weeklyGoalSeconds,
          timestamp: new Date().toISOString(),
        })
      }
    } else if (goals.weeklyGoalSeconds > 0 && summary.weeklyDurationSeconds < goals.weeklyGoalSeconds) {
      // Achievement revocation: if study time drops below weekly goal, clean up celebration marker
      const weeklyStorageKey = `daybit-goal-celebrated-weekly-${weekKey}`
      if (localStorage.getItem(weeklyStorageKey)) {
        localStorage.removeItem(weeklyStorageKey)
      }
      setQueue((prev) => prev.filter((item) => item.id !== `weekly-${weekKey}`))
    }
  }, [
    summary.totalTodaySeconds,
    summary.weeklyDurationSeconds,
    goals.dailyGoalSeconds,
    goals.weeklyGoalSeconds,
    enqueueAchievement,
  ])

  // 3. Flame Evolution Milestone Detector (Stages 1 through 6)
  useEffect(() => {
    if (isInitialMount.current) return
    const stage = summary.streakStage
    if (!stage || stage <= 0) return

    const stageStorageKey = `daybit-streak-stage-celebrated-${stage}`
    const alreadyCelebrated = localStorage.getItem(stageStorageKey)

    if (!alreadyCelebrated) {
      localStorage.setItem(stageStorageKey, new Date().toISOString())
      soundService.playGoalCelebration()

      const days = summary.streakDays
      enqueueAchievement({
        id: `streak-stage-${stage}`,
        type: 'streak_milestone_achieved',
        category: 'streak',
        title: `Flame Evolution: Stage ${stage} Reached!`,
        description: `Magnificent consistency! You have achieved a ${days}-day consecutive study streak.`,
        durationLabel: `${days} ${days === 1 ? 'day' : 'days'}`,
        durationSeconds: days * 86400,
        timestamp: new Date().toISOString(),
        stage,
      })
    }
  }, [summary.streakStage, summary.streakDays, enqueueAchievement])

  // Auto-dismiss current notification after 6.5s
  const currentAchievement = queue.length > 0 ? queue[0] : null
  useEffect(() => {
    if (!currentAchievement) return
    const timer = setTimeout(() => {
      dismiss()
    }, 6500)
    return () => clearTimeout(timer)
  }, [currentAchievement, dismiss])

  return { achievement: currentAchievement, dismiss }
}
