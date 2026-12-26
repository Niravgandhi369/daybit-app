import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react'
import type {
  ActivitySession,
  ActivityTimelineEntry,
  DailyActivitySummary,
  IdleSession,
  Period,
  TopAppItem,
  TopDomainItem,
  PassiveActivityMode,
  PassiveActivityState,
  CustomIdleMode,
  EffectiveIdleModeResolution,
} from '../../core/models'
import { trackingService, customIdleModeService, settingsService, type NewManualSessionPayload } from '../../core/services'
import { dataModeService } from '../../core/services/dataModeService'
import { desktopBridge } from '../../core/desktop/desktopBridge'
import { getPeriodCycleBounds } from '../../core/utils/cycle'

export interface InactivityTrendResult {
  status: 'ready' | 'empty' | 'unavailable_basic_hourly'
  dailyAggregateSeconds?: number
  points: Array<{
    day: string
    awakeIdleMinutes: number
    sleepMinutes: number
    lockMinutes: number
    totalMinutes: number
  }>
}

interface TrackingContextValue {
  summary: DailyActivitySummary
  recentActivity: ActivityTimelineEntry[]
  sessions: ActivitySession[]
  topApps: TopAppItem[]
  topDomains: TopDomainItem[]
  idleSessions: IdleSession[]
  trendData: Array<{ day: string; apps: number; web: number; idle: number }>
  inactivityTrend: InactivityTrendResult
  isLoadingRange: boolean
  rangeError: string | null
  selectedDate: Date
  setSelectedDate: (date: Date) => void
  period: Period
  setPeriod: (period: Period) => void
  addManualSession: (payload: NewManualSessionPayload) => Promise<ActivitySession>
  updateSession: (id: string, patch: Partial<ActivitySession>) => Promise<ActivitySession>
  deleteSession: (id: string) => Promise<void>
  updateIdleSession: (id: string, patch: Partial<IdleSession>) => Promise<IdleSession>
  deleteIdleSession: (id: string) => Promise<void>
  passiveMode: PassiveActivityState | null
  setPassiveMode: (mode: PassiveActivityMode, maxMinutes?: number, studySessionId?: string | null) => Promise<void>
  clearPassiveMode: () => Promise<void>
  customIdleModes: CustomIdleMode[]
  effectiveIdleResolution: EffectiveIdleModeResolution
  activeIdleMode: CustomIdleMode | null
  refresh: () => void
}

export const TrackingContext = createContext<TrackingContextValue | null>(null)

export function TrackingProvider({ children }: { children: React.ReactNode }) {
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date())
  const [period, setPeriod] = useState<Period>('Daily')
  const [version, setVersion] = useState(0)
  const [nativeResolution, setNativeResolution] = useState<EffectiveIdleModeResolution | null>(null)
  const [isLoadingRange, setIsLoadingRange] = useState(false)
  const [rangeError, setRangeError] = useState<string | null>(null)

  const refresh = useCallback(() => {
    setVersion((v) => v + 1)
  }, [])

  useEffect(() => {
    let subscribed = true
    let receivedUpdate = false
    const unsubscribeTracking = trackingService.subscribe(() => {
      receivedUpdate = true
      refresh()
    })
    const unsubscribeCustomModes = customIdleModeService.subscribe(() => {
      refresh()
    })
    const unsubscribeSettings = settingsService.subscribe(() => {
      refresh()
    })

    // Catch a snapshot that finished loading before this effect subscribed.
    void trackingService.initialize().then(() => {
      if (subscribed && !receivedUpdate) refresh()
    })

    return () => {
      subscribed = false
      unsubscribeTracking()
      unsubscribeCustomModes()
      unsubscribeSettings()
    }
  }, [refresh])

  useEffect(() => {
    let timerId: ReturnType<typeof setTimeout> | null = null
    let isMounted = true

    const fetchNativeResolution = async () => {
      if (!desktopBridge.isRunningInDesktop() || !isMounted) return
      try {
        const raw = await desktopBridge.getEffectiveIdleResolution()
        if (!raw && isMounted) setNativeResolution(null)
        if (raw && isMounted) {
          const modes = customIdleModeService.getModes()
          const matched = modes.find((m) => m.id === raw.matchedModeId) || (raw.matchedModeName ? {
            id: raw.matchedModeId || 'active',
            name: raw.matchedModeName,
            thresholdMinutes: raw.effectiveThresholdMinutes,
            isEnabled: true,
            resources: [],
            createdAt: '',
            updatedAt: '',
          } : null)

          setNativeResolution({
            effectiveThresholdMinutes: raw.effectiveThresholdMinutes,
            matchType: raw.matchType === 'general' ? 'fallback' : (raw.matchType as any),
            matchedMode: matched,
            matchedModeId: raw.matchedModeId,
            matchedModeName: raw.matchedModeName,
            matchedResourceValue: raw.matchedResourceValue || undefined,
            fallbackThresholdMinutes: raw.generalThresholdMinutes,
            generalThresholdMinutes: raw.generalThresholdMinutes,
            recentRules: raw.recentRules,
            hasConflict: raw.hasConflict,
            conflictExplanation: raw.conflictExplanation || undefined,
          })
        }
      } catch { }
    }

    const schedulePoll = (delayMs: number) => {
      if (!isMounted) return
      if (typeof document !== 'undefined' && document.hidden) {
        timerId = null
        return
      }
      timerId = setTimeout(async () => {
        timerId = null
        try {
          if (typeof document === 'undefined' || !document.hidden) {
            await trackingService.loadFromStorage?.()
            await fetchNativeResolution()
          }
        } catch { }
        if (isMounted && (typeof document === 'undefined' || !document.hidden)) {
          schedulePoll(30000)
        }
      }, delayMs)
    }

    schedulePoll(30000)
    void fetchNativeResolution()

    // Progressive on-demand date range loading when selectedDate or period changes
    return (() => {
      const handleVisibilityChange = () => {
        if (!document.hidden && isMounted) {
          if (timerId) {
            clearTimeout(timerId)
            timerId = null
          }
          trackingService.loadFromStorage?.().catch(() => { })
          void fetchNativeResolution()
          schedulePoll(30000)
        } else if (document.hidden && timerId) {
          clearTimeout(timerId)
          timerId = null
        }
      }
      document.addEventListener('visibilitychange', handleVisibilityChange)

      return () => {
        isMounted = false
        if (timerId) clearTimeout(timerId)
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
    })()
  }, [])

  const rangeRequestSeqRef = React.useRef(0)

  useEffect(() => {
    let active = true
    const reqSeq = ++rangeRequestSeqRef.current
    const s = settingsService.getSettings()
    const bounds = getPeriodCycleBounds(period, selectedDate, {
      resetTime: s.cycleResetTime || '00:00',
      timezone: s.cycleTimezone || 'auto',
      weekStartDay: s.weekStartDay || 'monday',
    })
    const ensure = (trackingService as any).ensureDateRangeLoaded
    if (typeof ensure === 'function') {
      setIsLoadingRange(true)
      setRangeError(null)
      ensure.call(trackingService, bounds.startEpochMs, bounds.endEpochMs)
        .then(() => {
          if (active && reqSeq === rangeRequestSeqRef.current) setIsLoadingRange(false)
        })
        .catch((err: unknown) => {
          if (active && reqSeq === rangeRequestSeqRef.current) {
            setRangeError(err instanceof Error ? err.message : 'Failed to load tracking range.')
            setIsLoadingRange(false)
          }
        })
    }
    return () => {
      active = false
    }
  }, [period, selectedDate])

  const summary = useMemo(() => {
    return trackingService.getSummary(selectedDate, period)
  }, [selectedDate, period, version])

  const recentActivity = useMemo(() => {
    return trackingService.getRecentActivity(selectedDate)
  }, [selectedDate, version])

  const sessions = useMemo(() => {
    return trackingService.getSessions()
  }, [version])

  const topApps = useMemo(() => {
    return trackingService.getTopApps(period, selectedDate)
  }, [period, selectedDate, version])

  const topDomains = useMemo(() => {
    // Privacy boundary: per-domain duration calculation is neutralized through shared context
    return []
  }, [])

  const idleSessions = useMemo(() => {
    return trackingService.getIdleSessions()
  }, [version])

  const trendData = useMemo(() => {
    return trackingService.getTrendData(period, selectedDate)
  }, [period, selectedDate, version])

  const inactivityTrend = useMemo((): InactivityTrendResult => {
    const fn = (trackingService as any).getInactivityTrend
    if (typeof fn === 'function') {
      return fn.call(trackingService, period, selectedDate)
    }
    const pts = trendData.map((d) => ({
      day: d.day,
      awakeIdleMinutes: d.idle,
      sleepMinutes: 0,
      lockMinutes: 0,
      totalMinutes: d.idle,
    }))
    return { status: pts.some((p) => p.totalMinutes > 0) ? 'ready' : 'empty', points: pts }
  }, [period, selectedDate, version, trendData])

  const addManualSession = useCallback(async (payload: NewManualSessionPayload) => {
    return await trackingService.addManualSession(payload)
  }, [])

  const updateSession = useCallback(async (id: string, patch: Partial<ActivitySession>) => {
    return await trackingService.updateSession(id, patch)
  }, [])

  const deleteSession = useCallback(async (id: string) => {
    await trackingService.deleteSession(id)
  }, [])

  const updateIdleSession = useCallback(async (id: string, patch: Partial<IdleSession>) => {
    return await trackingService.updateIdleSession(id, patch)
  }, [])

  const deleteIdleSession = useCallback(async (id: string) => {
    await trackingService.deleteIdleSession(id)
  }, [])

  const passiveMode = useMemo(() => {
    return trackingService.getPassiveMode ? trackingService.getPassiveMode() : null
  }, [version])

  const setPassiveMode = useCallback(async (mode: PassiveActivityMode, maxMinutes?: number, studySessionId?: string | null) => {
    if (trackingService.setPassiveMode) {
      await trackingService.setPassiveMode(mode, maxMinutes, studySessionId)
      setVersion((v) => v + 1)
    }
  }, [])

  const clearPassiveMode = useCallback(async () => {
    if (trackingService.clearPassiveMode) {
      await trackingService.clearPassiveMode()
      setVersion((v) => v + 1)
    }
  }, [])

  const customIdleModes = useMemo(() => {
    return customIdleModeService.getModes()
  }, [version])

  const effectiveIdleResolution = useMemo((): EffectiveIdleModeResolution => {
    if (desktopBridge.isRunningInDesktop() && !dataModeService.isDemoMode()) {
      return nativeResolution ?? {
        effectiveThresholdMinutes: 0, fallbackThresholdMinutes: 0, matchType: 'pending', matchedMode: null,
      }
    }
    const currentApp = recentActivity[0]?.app || null
    const currentDomain = (recentActivity[0] as any)?.domain || null
    const configuredThreshold = settingsService.getSettings()?.idleThresholdMinutes
    const fallback =
      typeof configuredThreshold === 'number' && configuredThreshold > 0
        ? configuredThreshold
        : (summary as any)?.idleThresholdMinutes || 5
    return customIdleModeService.resolveEffective(currentApp, currentDomain, fallback)
  }, [nativeResolution, customIdleModes, recentActivity, summary, version])

  const activeIdleMode = effectiveIdleResolution.matchedMode

  const value = useMemo(
    () => ({
      summary,
      recentActivity,
      sessions,
      topApps,
      topDomains,
      idleSessions,
      trendData,
      inactivityTrend,
      isLoadingRange,
      rangeError,
      selectedDate,
      setSelectedDate,
      period,
      setPeriod,
      addManualSession,
      updateSession,
      deleteSession,
      updateIdleSession,
      deleteIdleSession,
      passiveMode,
      setPassiveMode,
      clearPassiveMode,
      customIdleModes,
      effectiveIdleResolution,
      activeIdleMode,
      refresh,
    }),
    [
      summary,
      recentActivity,
      sessions,
      topApps,
      topDomains,
      idleSessions,
      trendData,
      inactivityTrend,
      isLoadingRange,
      rangeError,
      selectedDate,
      period,
      addManualSession,
      updateSession,
      deleteSession,
      updateIdleSession,
      deleteIdleSession,
      passiveMode,
      setPassiveMode,
      clearPassiveMode,
      customIdleModes,
      effectiveIdleResolution,
      activeIdleMode,
      refresh,
    ],
  )

  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>
}

export function useTracking(): TrackingContextValue {
  const ctx = useContext(TrackingContext)
  if (!ctx) throw new Error('useTracking must be used within a TrackingProvider')
  return ctx
}
