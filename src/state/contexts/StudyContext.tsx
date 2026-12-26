import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react'
import type {
  ActiveStudyTimer,
  Period,
  StudyGoal,
  StudyResource,
  StudySession,
  StudySessionReview,
  StudySummary,
} from '../../core/models'
import { studyService, trackingService } from '../../core/services'
import { soundService, type AlarmSoundType } from '../../core/feedback'
import { TrackingContext } from './TrackingContext'

export interface CompletedAlarmInfo {
  title: string
  targetDurationSeconds: number
  elapsedSeconds: number
}

interface StudyContextValue {
  resources: StudyResource[]
  sessions: StudySession[]
  pendingReviews: StudySession[]
  summary: StudySummary
  goals: StudyGoal
  activeTimer: ActiveStudyTimer
  liveTimerSeconds: number
  isAlarmActive: boolean
  completedAlarmSession: CompletedAlarmInfo | null
  dismissAlarm: () => void
  getStudySummary: (selectedDate?: Date, period?: Period) => StudySummary
  toggleResource: (id: string, enabled: boolean) => void
  addResource: (name: string, type: 'Application' | 'Website', category?: string) => void
  deleteResource: (id: string) => void
  addManualSession: (payload: {
    title: string
    startTime: string
    endTime: string
    durationSeconds: number
    notes?: string | null
    resourceId?: string | null
  }) => Promise<StudySession>
  updateManualSession: (id: string, patch: Partial<StudySession>) => Promise<StudySession>
  deleteManualSession: (id: string) => Promise<void>
  confirmSessionReview: (id: string, review: StudySessionReview) => Promise<StudySession>
  confirmBatchReview: (items: Array<{ id: string; review: StudySessionReview }>) => Promise<StudySession[]>
  discardSessionReview: (id: string) => Promise<void>
  discardBatchReview: (ids: string[]) => Promise<void>
  refreshPendingSessionReview: (id: string) => { session: StudySession; review: StudySessionReview; evidenceChanged: boolean } | null
  legacyPausedTimer: ActiveStudyTimer | null
  resolveLegacyPausedTimer: (action: 'end_and_review' | 'discard') => Promise<StudySession[] | null>
  calculateSessionReview: (
    startTime: string,
    endTime: string,
    grossDurationSeconds?: number,
    options?: { deductIdle?: boolean; deductSleep?: boolean; offlineStudySeconds?: number; activeSpans?: StudySessionReview['activeSpans'] }
  ) => StudySessionReview
  startTimer: (
    title: string,
    options?: {
      mode?: 'timed' | 'stopwatch'
      targetDurationSeconds?: number | null
      alarmEnabled?: boolean
      alarmSound?: 'chime' | 'pulse' | 'bell' | 'gong'
      alarmVolume?: number
    }
  ) => void
  endTimer: () => Promise<StudySession[] | null>
  markAlarmFired?: () => void
  updateGoals: (goals: Partial<StudyGoal>) => void
}

const StudyContext = createContext<StudyContextValue | null>(null)
const StudyLiveTimerContext = createContext<number>(0)

export function StudyProvider({ children }: { children: React.ReactNode }) {
  const [version, setVersion] = useState(0)
  const [liveSeconds, setLiveSeconds] = useState(0)
  const [isAlarmActive, setIsAlarmActive] = useState(false)
  const [completedAlarmSession, setCompletedAlarmSession] = useState<CompletedAlarmInfo | null>(null)

  const dismissAlarm = useCallback(() => {
    soundService.stopAlarmLoop()
    setIsAlarmActive(false)
    studyService.dismissAlarm?.()
  }, [])

  useEffect(() => {
    const unsubStudy = studyService.subscribe(() => {
      setVersion((v) => v + 1)
    })
    const unsubTracking = trackingService.subscribe(() => {
      setVersion((v) => v + 1)
    })
    return () => {
      unsubStudy()
      unsubTracking()
    }
  }, [])

  const activeTimer = useMemo(() => {
    return studyService.getActiveTimer()
  }, [version])

  // Application-wide authoritative upward Study Timer ticker, wake reconciliation, and target-threshold alarm
  useEffect(() => {
    if (!activeTimer.isRunning || activeTimer.isPaused) {
      setLiveSeconds(activeTimer.accumulatedSeconds)
      return
    }

    // Recover un-dismissed alarm banner on reload/mount without duplicating sound/notification if already dismissed
    if (activeTimer.alarmFired && !activeTimer.alarmDismissed && activeTimer.targetDurationSeconds) {
      setIsAlarmActive(true)
      setCompletedAlarmSession({
        title: activeTimer.title,
        targetDurationSeconds: activeTimer.targetDurationSeconds,
        elapsedSeconds: activeTimer.targetDurationSeconds,
      })
    }

    const evaluateTick = () => {
      const now = Date.now()
      const start = activeTimer.startedAt ? new Date(activeTimer.startedAt).getTime() : now
      const currentTick = activeTimer.accumulatedSeconds + Math.max(0, Math.floor((now - start) / 1000))
      setLiveSeconds(currentTick)

      if (
        activeTimer.targetDurationSeconds &&
        activeTimer.targetDurationSeconds > 0 &&
        !activeTimer.alarmFired &&
        currentTick >= activeTimer.targetDurationSeconds
      ) {
        const res = studyService.checkAndFireTargetAlarm?.()
        if (res && res.fired) {
          setIsAlarmActive(true)
          setCompletedAlarmSession({
            title: activeTimer.title,
            targetDurationSeconds: activeTimer.targetDurationSeconds,
            elapsedSeconds: currentTick,
          })
          if (activeTimer.alarmEnabled) {
            if (typeof activeTimer.alarmVolume === 'number') {
              soundService.setAlarmVolume?.(activeTimer.alarmVolume)
            }
            soundService.startAlarmLoop(
              (activeTimer.alarmSound as AlarmSoundType) || soundService.getPreferredAlarmSound()
            )
          }
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try {
              new Notification('Daybit — Study Target Reached', {
                body: `"${activeTimer.title}" reached its target duration. Timer continues running until you end it.`,
                tag: res.alarmEventId,
              })
            } catch {
              // Ignore notification errors on restricted environments
            }
          }
        }
      }
    }

    evaluateTick()
    const interval = setInterval(evaluateTick, 1000)
    const handleVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        evaluateTick()
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrFocus)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleVisibilityOrFocus)
    }

    return () => {
      clearInterval(interval)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleVisibilityOrFocus)
      }
    }
  }, [activeTimer])

  const resources = useMemo(() => {
    return studyService.getResources()
  }, [version])

  const sessions = useMemo(() => {
    return studyService.getSessions()
  }, [version])

  const pendingReviews = useMemo(() => {
    return sessions.filter((s) => s.status === 'pending_review' && s.deletedAt === null)
  }, [sessions])

  const goals = useMemo(() => {
    return studyService.getGoals()
  }, [version])

  const tracking = useContext(TrackingContext)
  const selectedDate = tracking?.selectedDate
  const period = tracking?.period

  const summary = useMemo(() => {
    return studyService.getSummary(selectedDate, period)
  }, [selectedDate, period, version])

  const toggleResource = useCallback((id: string, enabled: boolean) => {
    studyService.toggleResource(id, enabled)
  }, [])

  const addResource = useCallback((name: string, type: 'Application' | 'Website', category?: string) => {
    studyService.addResource(name, type, category)
  }, [])

  const deleteResource = useCallback((id: string) => {
    studyService.deleteResource(id)
  }, [])

  const addManualSession = useCallback(
    async (payload: {
      title: string
      startTime: string
      endTime: string
      durationSeconds: number
      notes?: string | null
      resourceId?: string | null
    }) => {
      return await studyService.addManualSession(payload)
    },
    [],
  )

  const updateManualSession = useCallback(async (id: string, patch: Partial<StudySession>) => {
    return await studyService.updateManualSession(id, patch)
  }, [])

  const deleteManualSession = useCallback(async (id: string) => {
    await studyService.deleteManualSession(id)
  }, [])

  const confirmSessionReview = useCallback(async (id: string, review: StudySessionReview) => {
    return await studyService.confirmSessionReview(id, review)
  }, [])

  const confirmBatchReview = useCallback(
    async (items: Array<{ id: string; review: StudySessionReview }>) => {
      if (studyService.confirmBatchReview) {
        return await studyService.confirmBatchReview(items)
      }
      const res: StudySession[] = []
      for (const item of items) {
        res.push(await studyService.confirmSessionReview(item.id, item.review))
      }
      return res
    },
    [],
  )

  const discardSessionReview = useCallback(async (id: string) => {
    if (studyService.discardSessionReview) {
      await studyService.discardSessionReview(id)
    } else {
      await studyService.deleteManualSession(id)
    }
  }, [])

  const discardBatchReview = useCallback(async (ids: string[]) => {
    if (studyService.discardBatchReview) {
      await studyService.discardBatchReview(ids)
    } else {
      for (const id of ids) {
        await studyService.deleteManualSession(id)
      }
    }
  }, [])

  const refreshPendingSessionReview = useCallback((id: string) => {
    return studyService.refreshPendingSessionReview?.(id) ?? null
  }, [])

  const legacyPausedTimer = useMemo(() => {
    return studyService.getLegacyPausedTimer?.() ?? null
  }, [version])

  const resolveLegacyPausedTimer = useCallback(async (action: 'end_and_review' | 'discard') => {
    return (await studyService.resolveLegacyPausedTimer?.(action)) ?? null
  }, [])

  const calculateSessionReview = useCallback(
    (
      startTime: string,
      endTime: string,
      grossDurationSeconds?: number,
      options?: { deductIdle?: boolean; deductSleep?: boolean; offlineStudySeconds?: number; activeSpans?: StudySessionReview['activeSpans'] }
    ) => {
      return studyService.calculateSessionReview(startTime, endTime, grossDurationSeconds, options)
    },
    [version]
  )

  const startTimer = useCallback(
    (
      title: string,
      options?: {
        mode?: 'timed' | 'stopwatch'
        targetDurationSeconds?: number | null
        alarmEnabled?: boolean
        alarmSound?: 'chime' | 'pulse' | 'bell' | 'gong'
        alarmVolume?: number
      }
    ) => {
      studyService.startTimer(title, options)
    },
    []
  )

  const endTimer = useCallback(async (): Promise<StudySession[] | null> => {
    dismissAlarm()
    setCompletedAlarmSession(null)
    const res = await studyService.endTimer()
    if (!res) return null
    return Array.isArray(res) ? res : [res]
  }, [dismissAlarm])

  const markAlarmFired = useCallback(() => {
    studyService.markAlarmFired?.()
  }, [])

  const updateGoals = useCallback((newGoals: Partial<StudyGoal>) => {
    studyService.updateGoals(newGoals)
  }, [])

  const getStudySummary = useCallback(
    (selectedDate?: Date, period?: Period) => {
      return studyService.getSummary(selectedDate, period)
    },
    [version],
  )

  const value = useMemo(
    () => ({
      resources,
      sessions,
      pendingReviews,
      summary,
      goals,
      activeTimer,
      liveTimerSeconds: 0,
      isAlarmActive,
      completedAlarmSession,
      dismissAlarm,
      getStudySummary,
      toggleResource,
      addResource,
      deleteResource,
      addManualSession,
      updateManualSession,
      deleteManualSession,
      confirmSessionReview,
      confirmBatchReview,
      discardSessionReview,
      discardBatchReview,
      refreshPendingSessionReview,
      legacyPausedTimer,
      resolveLegacyPausedTimer,
      calculateSessionReview,
      startTimer,
      endTimer,
      markAlarmFired,
      updateGoals,
    }),
    [
      resources,
      sessions,
      pendingReviews,
      summary,
      goals,
      activeTimer,
      isAlarmActive,
      completedAlarmSession,
      dismissAlarm,
      getStudySummary,
      toggleResource,
      addResource,
      deleteResource,
      addManualSession,
      updateManualSession,
      deleteManualSession,
      confirmSessionReview,
      confirmBatchReview,
      discardSessionReview,
      discardBatchReview,
      refreshPendingSessionReview,
      legacyPausedTimer,
      resolveLegacyPausedTimer,
      calculateSessionReview,
      startTimer,
      endTimer,
      markAlarmFired,
      updateGoals,
    ],
  )

  return (
    <StudyContext.Provider value={value}>
      <StudyLiveTimerContext.Provider value={liveSeconds}>
        {children}
      </StudyLiveTimerContext.Provider>
    </StudyContext.Provider>
  )
}

export function useStudy(): StudyContextValue {
  const ctx = useContext(StudyContext)
  if (!ctx) throw new Error('useStudy must be used within a StudyProvider')
  return ctx
}

export function useStudyLiveTimerSeconds(): number {
  return useContext(StudyLiveTimerContext)
}

