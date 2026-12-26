import { useState, useMemo, useRef, useEffect } from 'react'
import {
  Check,
  ChevronDown,
  Clock3,
  Filter,
  GraduationCap,
  Info,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
  EyeOff,
} from 'lucide-react'
import { PageIntro } from '../../components/layout'
import { useSettings, useTracking, useStudy } from '../../state'
import { getCycleBounds, getCycleDateForTimestamp, clipSessionToPeriod, isSyntheticAggregate, type CycleConfig } from '../../core/utils/cycle'
import type { ActivitySession, IdleSession } from '../../core/models'
import { getStoredItem } from '../../core/utils/storage'
import type { ClassificationType } from '../../core/models'
import { AppUsagePieChart, processAppUsageSlices } from '../../components/charts'
import { formatMinutes, formatDurationPrecise } from '../../core/utils/formatters'
import { useChartPalette } from '../../core/theme/chartPalette'
import {
  AMBIGUOUS_LABEL,
  AMBIGUOUS_BROWSING_LABEL,
  AMBIGUOUS_CATEGORY,
  AMBIGUOUS_COLOR,
  AMBIGUOUS_DETAIL_TEXT,
} from '../../core/utils/privacyRedaction'
import { useBatchAppMetadata } from '../../core/services/appMetadataService'
import { classificationHistoryService } from '../../core/services/classificationHistoryService'
import { timelineDurationWidth } from '../../core/utils/timelineDuration'
import { getOverrideForTarget, isTargetStudyResource } from '../../core/utils/targetAliases'
import { calculateIntervalUnionSeconds } from '../../core/utils/authoritativeStudyCalculation'

interface TimelineSessionItem {
  id: string
  originalId?: string
  time: string
  duration: string
  durationMinutes: number
  durationSeconds?: number
  title: string
  detail: string
  color: string
  width: string
  type: 'Productive' | 'Neutral' | 'Unproductive' | 'Idle' | 'Ambiguous' | 'Study'
  source: 'app' | 'website' | 'idle' | 'manual'
  isStudy?: boolean
  rawStartTime?: string
  rawStartTimeMs?: number
  rawEndTime?: string
  rawEndTimeMs?: number
  appName?: string
  iconDataUrl?: string | null
}

interface HourlyActivityGroup {
  hour: number
  label: string
  isCurrentHour: boolean
  totalSeconds: number
  rawTotalSeconds: number
  isExceedingCapacity: boolean
  totalMinutes: number
  sessionCount: number
  topAppName: string | null
  sessions: TimelineSessionItem[]
}

const timelineTimeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
})

function formatHourRangeLabel(hour: number): string {
  const ampm = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour % 12 === 0 ? 12 : hour % 12
  return `${displayHour}:00–${displayHour}:59 ${ampm}`
}

function formatHourDuration(seconds: number): string {
  if (seconds < 180) return formatDurationPrecise(seconds)
  const totalMins = Math.round(seconds / 60)
  const h = Math.floor(totalMins / 60)
  const m = totalMins % 60
  if (h > 0 && m > 0) return `${h}h ${m}m`
  if (h > 0) return `${h}h`
  return `${m}m`
}

export function ActivityTimelinePage() {
  const { settings } = useSettings()
  const { sessions: rawSessions, idleSessions: rawIdleSessions, summary, topApps, selectedDate, addManualSession, deleteSession, deleteIdleSession } = useTracking()
  const { resources: studyResources, sessions: studyManualSessions } = useStudy()
  const [filter, setFilter] = useState<'All activity' | 'Productive' | 'Websites' | 'Idle' | 'Study' | 'Ambiguous'>('All activity')
  const [manualOpen, setManualOpen] = useState(false)
  const [activeApp, setActiveApp] = useState<string | null>(null)
  const [showPrivacyInfo, setShowPrivacyInfo] = useState(false)

  // Live hour rollover tracker
  const [nowHour, setNowHour] = useState(() => new Date().getHours())

  useEffect(() => {
    const interval = setInterval(() => {
      const h = new Date().getHours()
      setNowHour((prev) => (prev !== h ? h : prev))
    }, 10000)
    return () => clearInterval(interval)
  }, [])

  const isToday = useMemo(() => {
    const now = new Date()
    return (
      selectedDate.getFullYear() === now.getFullYear() &&
      selectedDate.getMonth() === now.getMonth() &&
      selectedDate.getDate() === now.getDate()
    )
  }, [selectedDate])

  // Hourly collapsible manual toggle state
  const [manualToggledHours, setManualToggledHours] = useState<Record<number, boolean>>({})

  // Reset manual overrides when user navigates to another date
  useEffect(() => {
    setManualToggledHours({})
  }, [selectedDate])

  const [historyVersion, setHistoryVersion] = useState(0)
  useEffect(() => {
    return classificationHistoryService.subscribe(() => {
      setHistoryVersion((v) => v + 1)
    })
  }, [])

  // Progressive bounded rendering per hour to prevent DOM explosion and WebView2 memory bloat
  const INITIAL_HOUR_PAGE_SIZE = 50
  const [hourVisibleLimits, setHourVisibleLimits] = useState<Record<number, number>>({})

  const getVisibleCountForHour = (hour: number) => {
    return hourVisibleLimits[hour] || INITIAL_HOUR_PAGE_SIZE
  }

  const handleLoadMoreForHour = (hour: number, total: number) => {
    setHourVisibleLimits((prev) => {
      const current = prev[hour] || INITIAL_HOUR_PAGE_SIZE
      return {
        ...prev,
        [hour]: Math.min(current + 50, total),
      }
    })
  }

  const handleShowFewerForHour = (hour: number) => {
    setHourVisibleLimits((prev) => ({
      ...prev,
      [hour]: INITIAL_HOUR_PAGE_SIZE,
    }))
  }

  const isHourExpanded = (hour: number): boolean => {
    if (manualToggledHours[hour] !== undefined) {
      return manualToggledHours[hour]
    }
    return isToday && hour === nowHour
  }

  const toggleHour = (hour: number) => {
    setManualToggledHours((prev) => {
      const current = isHourExpanded(hour)
      return {
        ...prev,
        [hour]: !current,
      }
    })
  }

  const enabledStudyNames = useMemo(() => {
    return new Set(studyResources.filter((r) => r.isStudyEnabled).map((r) => r.name.toLowerCase().trim()))
  }, [studyResources])

  const appNames = useMemo(() => {
    const set = new Set<string>()
    for (const s of rawSessions) {
      if (s.appName) set.add(s.appName)
    }
    for (const a of topApps) {
      if (a.name) set.add(a.name)
    }
    return Array.from(set)
  }, [rawSessions, topApps])

  const { getFriendlyName, getIconDataUrl } = useBatchAppMetadata(appNames)

  // Application selector state
  const [selectorOpen, setSelectorOpen] = useState(false)
  const [selectorSearch, setSelectorSearch] = useState('')
  const selectorRef = useRef<HTMLDivElement>(null)
  const [customSelections, setCustomSelections] = useState<Partial<Record<string, string[]>>>({})

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (selectorRef.current && !selectorRef.current.contains(e.target as Node)) {
        setSelectorOpen(false)
      }
    }
    if (selectorOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [selectorOpen])

  // 1. Determine eligible applications strictly for the currently selected category
  const filteredTopApps = useMemo(() => {
    if (filter === 'All activity') return topApps
    if (filter === 'Productive') return topApps.filter((a) => a.status === 'Productive')
    if (filter === 'Websites') return topApps.filter((a) => a.category === 'Browsing' || a.name.toLowerCase().includes('chrome') || a.name.toLowerCase().includes('browser') || a.name.includes('.'))
    if (filter === 'Idle') return topApps.filter((a) => a.name.toLowerCase().includes('idle') || a.category === 'Idle')
    if (filter === 'Study') return topApps.filter((a) => a.category === 'Study' || enabledStudyNames.has(a.name.toLowerCase().trim()))
    if (filter === 'Ambiguous') return topApps.filter((a) => a.status === 'Ambiguous' || a.name.toLowerCase().includes('ambiguous'))
    return topApps
  }, [topApps, filter, enabledStudyNames])

  // Map metadata and friendly names to eligible items
  const filteredTopAppsWithFriendly = useMemo(() => {
    return filteredTopApps.map((a) => ({
      ...a,
      name: getFriendlyName(a.name),
      rawName: a.name,
      iconDataUrl: getIconDataUrl(a.name),
    }))
  }, [filteredTopApps, getFriendlyName, getIconDataUrl])

  // 2. Active selection: defaults to ALL eligible items in the active category, or respects customized selection
  const selectedAppNames = useMemo(() => {
    const custom = customSelections[filter]
    if (custom !== undefined) {
      const eligibleSet = new Set(filteredTopAppsWithFriendly.map((a) => a.name))
      return new Set(custom.filter((name) => eligibleSet.has(name)))
    }
    // Default: all eligible items for the active category are selected
    return new Set(filteredTopAppsWithFriendly.map((a) => a.name))
  }, [customSelections, filter, filteredTopAppsWithFriendly])

  // 3. The subset of applications selected for display
  const selectedTopApps = useMemo(() => {
    return filteredTopAppsWithFriendly.filter((a) => selectedAppNames.has(a.name))
  }, [filteredTopAppsWithFriendly, selectedAppNames])

  // 4. Authoritative recalculated slice data and percentages (sums to 100% when nonempty)
  const appSlicesData = useMemo(() => {
    return processAppUsageSlices(selectedTopApps)
  }, [selectedTopApps])

  // Total minutes of the entire active category (unfiltered)
  const categoryTotalMinutes = useMemo(() => {
    return filteredTopAppsWithFriendly.reduce((sum, a) => sum + (a.minutes || 0), 0)
  }, [filteredTopAppsWithFriendly])

  // Handlers for selection
  const handleToggleApp = (name: string) => {
    const current = new Set(selectedAppNames)
    if (current.has(name)) {
      current.delete(name)
    } else {
      current.add(name)
    }
    setCustomSelections((prev) => ({
      ...prev,
      [filter]: Array.from(current),
    }))
  }

  const handleSelectAll = () => {
    setCustomSelections((prev) => ({
      ...prev,
      [filter]: filteredTopAppsWithFriendly.map((a) => a.name),
    }))
  }

  const handleClearSelection = () => {
    setCustomSelections((prev) => ({
      ...prev,
      [filter]: [],
    }))
  }

  // Filtered dropdown options based on search query
  const filteredDropdownApps = useMemo(() => {
    if (!selectorSearch.trim()) return filteredTopAppsWithFriendly
    const q = selectorSearch.toLowerCase().trim()
    return filteredTopAppsWithFriendly.filter(
      (a) => a.name.toLowerCase().includes(q) || (a.category && a.category.toLowerCase().includes(q))
    )
  }, [filteredTopAppsWithFriendly, selectorSearch])

  // Manual session form state
  const [activityTitle, setActivityTitle] = useState('')
  const [activityCategory, setActivityCategory] = useState<'Development' | 'Design' | 'Communication' | 'Research' | 'Meeting'>('Meeting')
  const [activityTime, setActivityTime] = useState('2:30 PM')
  const [activityDuration, setActivityDuration] = useState('45 min')
  const [formError, setFormError] = useState('')

  const chartPalette = useChartPalette()

  const colorMap: Record<string, string> = {
    Development: chartPalette.categories.Development,
    Design: chartPalette.categories.Design,
    Communication: chartPalette.categories.Communication,
    Research: chartPalette.categories.Productivity,
    Meeting: chartPalette.categories.Other,
    Media: chartPalette.categories.Media,
  }

  const sessions: TimelineSessionItem[] = useMemo(() => {
    const cycleConfig: CycleConfig = {
      resetTime: settings.cycleResetTime || '00:00',
      timezone: settings.cycleTimezone || 'auto',
      weekStartDay: settings.weekStartDay || 'monday',
    }
    const targetCycleDate = getCycleDateForTimestamp(selectedDate.getTime(), cycleConfig)
    const bounds = getCycleBounds(targetCycleDate, cycleConfig)

    const dateSessions = [
      ...rawSessions.filter((s) => isSyntheticAggregate(s) && s.aggregateCycleDate === targetCycleDate),
      ...rawSessions
        .filter((s) => !isSyntheticAggregate(s))
        .map((s) => clipSessionToPeriod(s, bounds))
        .filter((s): s is ActivitySession => s !== null && (s.durationSeconds || 0) > 0),
    ]

    const overrides = getStoredItem<Record<string, ClassificationType>>('classification-overrides', {})

    const appTimelineItems: TimelineSessionItem[] = dateSessions.map((s) => {
      const mins = Math.max(1, Math.round(s.durationSeconds / 60))
      const isSynthetic = isSyntheticAggregate(s)
      const timeStr = isSynthetic
        ? 'All-day'
        : timelineTimeFormatter.format(new Date(s.endTime))
      const rawStartTimeMs = s.startTime ? new Date(s.startTime).getTime() : 0
      const rawEndTimeMs = s.endTime ? new Date(s.endTime).getTime() : (rawStartTimeMs + (s.durationSeconds || 60) * 1000)
      const appLower = s.appName.toLowerCase().trim()
      const domainLower = s.domain?.toLowerCase().trim()
      const effectiveClass =
        (s.domain ? classificationHistoryService.getEffectiveClassification(s.domain, rawStartTimeMs) : undefined) ||
        (s.domain ? getOverrideForTarget(overrides, s.domain) : undefined) ||
        classificationHistoryService.getEffectiveClassification(s.appName, rawStartTimeMs) ||
        getOverrideForTarget(overrides, s.appName) ||
        s.classification
      const isAmbiguous = effectiveClass === 'Ambiguous'
      const isStudy =
        (s.domain ? classificationHistoryService.isDesignatedStudyAt(s.domain, rawStartTimeMs) : false) ||
        (s.domain ? isTargetStudyResource(enabledStudyNames, s.domain) : false) ||
        classificationHistoryService.isDesignatedStudyAt(s.appName, rawStartTimeMs) ||
        isTargetStudyResource(enabledStudyNames, s.appName) ||
        (s.category as string) === 'Study'

      const friendlyName = getFriendlyName(s.appName)
      const iconDataUrl = getIconDataUrl(s.appName)

      if (isAmbiguous) {
        return {
          id: s.id,
          originalId: s.id,
          time: timeStr,
          duration: formatDurationPrecise(s.durationSeconds),
          durationMinutes: mins,
          durationSeconds: s.durationSeconds,
          title: AMBIGUOUS_LABEL,
          detail: isSynthetic ? `${AMBIGUOUS_LABEL} · Daily aggregate total` : AMBIGUOUS_DETAIL_TEXT,
          color: AMBIGUOUS_COLOR,
          width: timelineDurationWidth(s.durationSeconds),
          type: 'Ambiguous',
          source: s.source === 'manual' ? 'manual' : s.sourceType === 'website' ? 'website' : 'app',
          isStudy,
          rawStartTime: s.startTime,
          rawStartTimeMs,
          rawEndTime: s.endTime,
          rawEndTimeMs,
          appName: s.appName,
          iconDataUrl: null,
        }
      }

      return {
        id: s.id,
        originalId: s.id,
        time: timeStr,
        duration: formatDurationPrecise(s.durationSeconds),
        durationMinutes: mins,
        durationSeconds: s.durationSeconds,
        title: friendlyName,
        detail: isSynthetic ? `${friendlyName} · Daily aggregate total` : (s.windowTitle || s.domain || `${friendlyName} · ${s.category}`),
        color: isStudy ? chartPalette.categories.Study : (colorMap[s.category] || chartPalette.categories.Other),
        width: timelineDurationWidth(s.durationSeconds),
        type: (isStudy ? 'Study' : (effectiveClass as any)),
        source: s.source === 'manual' ? 'manual' : s.sourceType === 'website' ? 'website' : 'app',
        isStudy,
        rawStartTime: s.startTime,
        rawStartTimeMs,
        rawEndTime: s.endTime,
        rawEndTimeMs,
        appName: s.appName,
        iconDataUrl,
      }
    })

    const existingIds = new Set(appTimelineItems.map((item) => item.id))
    const dateStudyManualSessions = studyManualSessions
      .map((ms) => clipSessionToPeriod(ms as any, bounds))
      .filter((ms): ms is typeof ms & { durationSeconds: number } => ms !== null && (ms.durationSeconds || 0) > 0)

    const manualStudyTimelineItems: TimelineSessionItem[] = dateStudyManualSessions
      .filter((ms) => !existingIds.has(ms.id))
      .map((ms) => {
        const mins = Math.max(1, Math.round(ms.durationSeconds / 60))
        const timeStr = timelineTimeFormatter.format(new Date(ms.endTime))
        const rawStartTimeMs = ms.startTime ? new Date(ms.startTime).getTime() : 0
        const rawEndTimeMs = ms.endTime ? new Date(ms.endTime).getTime() : (rawStartTimeMs + (ms.durationSeconds || 60) * 1000)
        return {
          id: ms.id,
          originalId: ms.id,
          time: timeStr,
          duration: formatDurationPrecise(ms.durationSeconds),
          durationMinutes: mins,
          durationSeconds: ms.durationSeconds,
          title: ms.title,
          detail: ms.notes || 'Focused study session',
          color: chartPalette.categories.Study,
          width: timelineDurationWidth(ms.durationSeconds),
          type: 'Study',
          source: 'manual',
          isStudy: true,
          rawStartTime: ms.startTime,
          rawStartTimeMs,
          rawEndTime: ms.endTime,
          rawEndTimeMs,
        }
      })

    const dateIdleSessions = rawIdleSessions
      .filter((is) => is.status !== 'Discarded')
      .map((is) => clipSessionToPeriod(is, bounds))
      .filter((is): is is IdleSession => is !== null && (is.durationSeconds || 0) > 0)

    const idleTimelineItems: TimelineSessionItem[] = dateIdleSessions
      .filter((is) => !existingIds.has(is.id))
      .map((is) => {
        const mins = Math.max(1, Math.round(is.durationSeconds / 60))
        const timeStr = timelineTimeFormatter.format(new Date(is.endTime))
        const rawStartTimeMs = is.startTime ? new Date(is.startTime).getTime() : 0
        const rawEndTimeMs = is.endTime ? new Date(is.endTime).getTime() : (rawStartTimeMs + (is.durationSeconds || 60) * 1000)
        const isLock = Boolean(is.context && /lock/i.test(is.context))
        return {
          id: is.id,
          originalId: is.id,
          time: timeStr,
          duration: formatDurationPrecise(is.durationSeconds),
          durationMinutes: mins,
          durationSeconds: is.durationSeconds,
          title: isLock ? 'Sleep Time (Locked)' : 'Idle Time',
          detail: isLock ? 'Workstation locked (Win + L) · Sleep Time' : (is.context ? `${is.context} · ${is.status || 'Auto-detected'}` : `Idle period · ${is.status || 'Auto-detected'}`),
          color: isLock ? '#6366F1' : (chartPalette.categories.Other || '#94A3B8'),
          width: timelineDurationWidth(is.durationSeconds),
          type: 'Idle',
          source: 'idle',
          isStudy: false,
          rawStartTime: is.startTime,
          rawStartTimeMs,
          rawEndTime: is.endTime,
          rawEndTimeMs,
        }
      })

    const combined = [...appTimelineItems, ...manualStudyTimelineItems, ...idleTimelineItems]
    combined.sort((a, b) => {
      return (b.rawStartTimeMs || 0) - (a.rawStartTimeMs || 0)
    })
    return combined
  }, [rawSessions, rawIdleSessions, studyManualSessions, enabledStudyNames, selectedDate, settings.cycleResetTime, settings.cycleTimezone, settings.weekStartDay, chartPalette, getFriendlyName, getIconDataUrl, historyVersion])

  const displayDayTitle = useMemo(() => {
    return selectedDate.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    })
  }, [selectedDate])

  const filteredSessions = useMemo(() => {
    if (filter === 'Productive') return sessions.filter((s) => s.type === 'Productive')
    if (filter === 'Websites') return sessions.filter((s) => s.type !== 'Ambiguous' && (s.source === 'website' || s.detail.includes('Chrome') || s.detail.includes('.com')))
    if (filter === 'Idle') return sessions.filter((s) => s.type === 'Idle' || s.source === 'idle')
    if (filter === 'Study') return sessions.filter((s) => s.type === 'Study' || s.isStudy)
    if (filter === 'Ambiguous') return sessions.filter((s) => s.type === 'Ambiguous')
    return sessions
  }, [sessions, filter])

  const filteredTotalMinutes = useMemo(() => {
    return filteredSessions.reduce((acc, s) => acc + (s.durationMinutes || 0), 0)
  }, [filteredSessions])

  const hourlyGroups = useMemo<HourlyActivityGroup[]>(() => {
    const targetYear = selectedDate.getFullYear()
    const targetMonth = selectedDate.getMonth()
    const targetDate = selectedDate.getDate()

    const hourSlicesMap: Record<number, TimelineSessionItem[]> = {}
    for (let h = 0; h < 24; h++) {
      hourSlicesMap[h] = []
    }
    const allDaySessions: TimelineSessionItem[] = []

    for (const session of filteredSessions) {
      if (session.time === 'All-day' || !session.rawStartTimeMs) {
        allDaySessions.push(session)
        continue
      }

      const sStart = session.rawStartTimeMs
      const sEnd = session.rawEndTimeMs || (sStart + (session.durationSeconds || 60) * 1000)
      const origDurSec = (session.durationSeconds && session.durationSeconds > 0)
        ? session.durationSeconds
        : Math.max(1, Math.round((sEnd - sStart) / 1000))
      const totalMs = Math.max(1000, sEnd - sStart)

      const overlaps: { hour: number; cStart: number; cEnd: number; overlapMs: number }[] = []
      for (let h = 0; h < 24; h++) {
        const hStart = new Date(targetYear, targetMonth, targetDate, h, 0, 0, 0).getTime()
        const hEnd = new Date(targetYear, targetMonth, targetDate, h + 1, 0, 0, 0).getTime()
        if (sStart < hEnd && sEnd > hStart) {
          const cStart = Math.max(sStart, hStart)
          const cEnd = Math.min(sEnd, hEnd)
          overlaps.push({ hour: h, cStart, cEnd, overlapMs: cEnd - cStart })
        }
      }

      if (overlaps.length === 0) {
        const sessHour = new Date(sStart).getHours()
        const targetH = Math.max(0, Math.min(23, sessHour))
        hourSlicesMap[targetH].push({
          ...session,
          id: `${session.id}:h${targetH}`,
          originalId: session.originalId || session.id,
          durationSeconds: origDurSec,
        })
        continue
      }

      let remainingSec = origDurSec
      overlaps.forEach((ov, idx) => {
        let clippedSec: number
        if (overlaps.length === 1) {
          clippedSec = origDurSec
        } else if (idx === overlaps.length - 1) {
          clippedSec = Math.max(1, remainingSec)
        } else {
          const prop = Math.round(origDurSec * (ov.overlapMs / totalMs))
          clippedSec = Math.max(1, Math.min(remainingSec - (overlaps.length - 1 - idx), prop))
          remainingSec -= clippedSec
        }

        const clippedMins = Math.max(1, Math.round(clippedSec / 60))
        hourSlicesMap[ov.hour].push({
          ...session,
          id: `${session.id}:h${ov.hour}`,
          originalId: session.originalId || session.id,
          time: timelineTimeFormatter.format(new Date(ov.cStart)),
          duration: formatDurationPrecise(clippedSec),
          durationMinutes: clippedMins,
          durationSeconds: clippedSec,
          width: timelineDurationWidth(clippedSec),
          rawStartTimeMs: ov.cStart,
          rawEndTimeMs: ov.cEnd,
        })
      })
    }

    const groups: HourlyActivityGroup[] = []

    if (allDaySessions.length > 0) {
      const totalSec = allDaySessions.reduce((acc, s) => acc + (s.durationSeconds || s.durationMinutes * 60), 0)
      groups.push({
        hour: -1,
        label: 'All-day Aggregates',
        isCurrentHour: false,
        totalSeconds: totalSec,
        rawTotalSeconds: totalSec,
        isExceedingCapacity: false,
        totalMinutes: Math.round(totalSec / 60),
        sessionCount: allDaySessions.length,
        topAppName: allDaySessions[0]?.title || null,
        sessions: allDaySessions,
      })
    }

    const now = new Date()

    for (let h = 23; h >= 0; h--) {
      const hourSessions = hourSlicesMap[h]
      const isCurrent = isToday && h === nowHour
      if (hourSessions.length === 0 && !isCurrent) continue

      hourSessions.sort((a, b) => (b.rawStartTimeMs || 0) - (a.rawStartTimeMs || 0))

      const rawTotalSec = hourSessions.reduce((acc, s) => acc + (s.durationSeconds || 0), 0)
      const nonChildRawSec = hourSessions
        .filter((s) => s.source !== 'website')
        .reduce((acc, s) => acc + (s.durationSeconds || 0), 0)

      // Elapsed capacity of this hour: for past hours 3600s; for current hour elapsed seconds so far
      const hourStartMs = new Date(targetYear, targetMonth, targetDate, h, 0, 0, 0).getTime()
      const hourEndMs = hourStartMs + 3600 * 1000
      const hourCapacitySec = (isToday && h === nowHour)
        ? Math.min(3600, Math.max(60, Math.floor((now.getTime() - hourStartMs) / 1000)))
        : 3600

      const timedIntervals = hourSessions
        .filter((s) => s.rawStartTimeMs && s.rawEndTimeMs && s.rawEndTimeMs > s.rawStartTimeMs)
        .map((s) => ({
          start: Math.max(hourStartMs, s.rawStartTimeMs!),
          end: Math.min(hourEndMs, s.rawEndTimeMs!),
        }))
        .filter((iv) => iv.end > iv.start)
      const unionElapsedSec = timedIntervals.length > 0
        ? Math.min(hourCapacitySec, calculateIntervalUnionSeconds(timedIntervals))
        : Math.min(rawTotalSec, hourCapacitySec)

      const isExceedingCapacity = nonChildRawSec > hourCapacitySec
      const boundedTotalSec = unionElapsedSec

      const appDurations: Record<string, number> = {}
      for (const s of hourSessions) {
        const name = s.title || s.appName
        if (name && s.type !== 'Idle') {
          appDurations[name] = (appDurations[name] || 0) + (s.durationSeconds || 0)
        }
      }

      let topApp: string | null = null
      let maxDur = 0
      for (const [name, dur] of Object.entries(appDurations)) {
        if (dur > maxDur) {
          maxDur = dur
          topApp = name
        }
      }

      groups.push({
        hour: h,
        label: formatHourRangeLabel(h),
        isCurrentHour: isCurrent,
        totalSeconds: boundedTotalSec,
        rawTotalSeconds: rawTotalSec,
        isExceedingCapacity,
        totalMinutes: Math.round(boundedTotalSec / 60),
        sessionCount: hourSessions.length,
        topAppName: topApp,
        sessions: hourSessions,
      })
    }

    return groups
  }, [filteredSessions, selectedDate, nowHour, isToday])

  const allExpanded = useMemo(() => {
    if (hourlyGroups.length === 0) return false
    return hourlyGroups.every((g) => isHourExpanded(g.hour))
  }, [hourlyGroups, manualToggledHours, isToday, nowHour])

  const handleToggleAllHours = () => {
    const nextState = !allExpanded
    const updated: Record<number, boolean> = {}
    hourlyGroups.forEach((g) => {
      updated[g.hour] = nextState
    })
    setManualToggledHours(updated)
  }

  const timeBlocks = useMemo(() => {
    const fmt = (m: number) => {
      const safe = Math.max(0, Math.round(m))
      const h = Math.floor(safe / 60)
      const rem = safe % 60
      return h > 0 ? `${h}h ${rem}m` : `${rem}m`
    }

    if (filter === 'All activity') {
      const studyM = summary.studyMinutes || 0
      const prodM = summary.productiveMinutes || 0
      const neutM = summary.neutralMinutes || 0
      const unprodM = summary.unproductiveMinutes || 0
      const ambM = summary.ambiguousMinutes || 0
      const pureIdleM = summary.awakeIdleMinutes || 0
      const sleepLockedM = summary.sleepLockedMinutes || 0
      const totalM = studyM + prodM + neutM + unprodM + ambM + pureIdleM + sleepLockedM || 1

      const blocks: Array<{ name: string; time: string; value: string }> = []
      if (studyM > 0) {
        blocks.push({ name: 'Study', time: fmt(studyM), value: `${Math.round((studyM / totalM) * 100)}%` })
      }
      blocks.push(
        { name: 'Productive', time: fmt(prodM), value: `${Math.round((prodM / totalM) * 100)}%` },
        { name: 'Neutral', time: fmt(neutM), value: `${Math.round((neutM / totalM) * 100)}%` },
      )
      if (unprodM > 0) {
        blocks.push({ name: 'Unproductive', time: fmt(unprodM), value: `${Math.round((unprodM / totalM) * 100)}%` })
      }
      if (ambM > 0) {
        blocks.push({ name: 'Ambiguous', time: fmt(ambM), value: `${Math.round((ambM / totalM) * 100)}%` })
      }
      if (pureIdleM > 0) {
        blocks.push({ name: 'Idle', time: fmt(pureIdleM), value: `${Math.round((pureIdleM / totalM) * 100)}%` })
      }
      if (sleepLockedM > 0) {
        blocks.push({ name: 'Sleep & Locked', time: fmt(sleepLockedM), value: `${Math.round((sleepLockedM / totalM) * 100)}%` })
      }
      return blocks
    }

    const sumUniqueSeconds = (items: TimelineSessionItem[]) => {
      const intervals: Array<{ start: number; end: number }> = []
      let syntheticSec = 0
      for (const s of items) {
        if (s.rawStartTimeMs && s.rawEndTimeMs && s.rawEndTimeMs > s.rawStartTimeMs) {
          intervals.push({ start: s.rawStartTimeMs, end: s.rawEndTimeMs })
        } else {
          syntheticSec += s.durationSeconds ?? ((s.durationMinutes || 0) * 60)
        }
      }
      return syntheticSec + (intervals.length > 0 ? calculateIntervalUnionSeconds(intervals) : 0)
    }

    const ambItems: TimelineSessionItem[] = []
    const studyItems: TimelineSessionItem[] = []
    const prodItems: TimelineSessionItem[] = []
    const unprodItems: TimelineSessionItem[] = []
    const idleItems: TimelineSessionItem[] = []
    const sleepLockedItems: TimelineSessionItem[] = []
    const neutItems: TimelineSessionItem[] = []

    filteredSessions.forEach((s) => {
      if (s.type === 'Ambiguous') ambItems.push(s)
      else if (s.isStudy) studyItems.push(s)
      else if (s.type === 'Productive') prodItems.push(s)
      else if (s.type === 'Unproductive') unprodItems.push(s)
      else if (s.type === 'Idle') {
        idleItems.push(s)
        if (s.source === 'idle' && (s.title?.includes('Sleep') || (s.detail && /lock/i.test(s.detail)))) {
          sleepLockedItems.push(s)
        }
      } else neutItems.push(s)
    })

    const prodM = Math.round(sumUniqueSeconds(prodItems) / 60)
    const neutM = Math.round(sumUniqueSeconds(neutItems) / 60)
    const idleM = Math.round(sumUniqueSeconds(idleItems) / 60)
    const ambM = Math.round(sumUniqueSeconds(ambItems) / 60)
    const unprodM = Math.round(sumUniqueSeconds(unprodItems) / 60)
    const studyM = Math.round(sumUniqueSeconds(studyItems) / 60)
    const sleepLockedM = Math.round(sumUniqueSeconds(sleepLockedItems) / 60)
    const pureIdleM = Math.max(0, idleM - sleepLockedM)
    const totalM = prodM + neutM + idleM + ambM + unprodM + studyM || 1

    const blocks: { name: string; time: string; value: string }[] = []
    if (filter === 'Productive') {
      if (prodM > 0) blocks.push({ name: 'General Productive', time: fmt(prodM), value: `${Math.round((prodM / totalM) * 100)}%` })
      if (studyM > 0) blocks.push({ name: 'Study', time: fmt(studyM), value: `${Math.round((studyM / totalM) * 100)}%` })
    } else if (filter === 'Study') {
      blocks.push({ name: 'Study', time: fmt(studyM || prodM), value: '100%' })
    } else if (filter === 'Idle') {
      if (sleepLockedM > 0 && pureIdleM > 0) {
        blocks.push({ name: 'Awake Idle', time: fmt(pureIdleM), value: `${Math.round((pureIdleM / (pureIdleM + sleepLockedM)) * 100)}%` })
        blocks.push({ name: 'Sleep & Locked Time', time: fmt(sleepLockedM), value: `${Math.round((sleepLockedM / (pureIdleM + sleepLockedM)) * 100)}%` })
      } else if (sleepLockedM > 0) {
        blocks.push({ name: 'Sleep & Locked Time', time: fmt(sleepLockedM), value: '100%' })
      } else {
        blocks.push({ name: 'Idle Time', time: fmt(idleM), value: '100%' })
      }
    } else if (filter === 'Ambiguous') {
      blocks.push({ name: 'Ambiguous Activity', time: fmt(ambM), value: '100%' })
    } else if (filter === 'Websites') {
      blocks.push({ name: 'Web Activity', time: fmt(totalM), value: '100%' })
    }
    if (blocks.length === 0) {
      blocks.push({ name: filter, time: fmt(totalM), value: '100%' })
    }
    return blocks
  }, [summary, filteredSessions, filter])

  const handleSaveBlock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activityTitle.trim()) {
      setFormError('Please enter what you worked on.')
      return
    }

    // Parse duration string to seconds
    let durSec = 1800
    const matchMin = activityDuration.match(/(\d+)\s*(?:m|min)/i)
    const matchHr = activityDuration.match(/(\d+)\s*(?:h|hr)/i)
    if (matchHr || matchMin) {
      const hrs = matchHr ? parseInt(matchHr[1], 10) : 0
      const mins = matchMin ? parseInt(matchMin[1], 10) : 0
      durSec = (hrs * 60 + mins) * 60
    }
    if (durSec <= 0) durSec = 1800

    const now = new Date()
    const start = new Date(now.getTime() - durSec * 1000)

    try {
      await addManualSession({
        appName: activityTitle.trim(),
        sourceType: 'app',
        startTime: start.toISOString(),
        endTime: now.toISOString(),
        durationSeconds: durSec,
        classification: activityCategory === 'Communication' ? 'Neutral' : 'Productive',
        category: activityCategory,
        windowTitle: `Manual activity: ${activityTitle.trim()} (${activityCategory})`,
      })

      setActivityTitle('')
      setFormError('')
      setManualOpen(false)
    } catch (err: any) {
      setFormError(err.message || 'Failed to save activity block.')
    }
  }

  const handleDeleteSession = async (session: TimelineSessionItem, e: React.MouseEvent) => {
    e.stopPropagation()
    const targetId = session.originalId || session.id
    if (session.source === 'idle') {
      await deleteIdleSession(targetId)
    } else {
      await deleteSession(targetId)
    }
  }

  const timelineSpanText = useMemo(() => {
    const validSessions = filteredSessions.filter(
      (s) => !s.id.startsWith('agg_') && !s.id.startsWith('synth_') && s.time !== 'All-day' && s.rawStartTimeMs
    )
    if (validSessions.length === 0) return 'Active cycle'
    let earliest = Infinity
    let latest = -Infinity
    for (const s of validSessions) {
      const t = s.rawStartTimeMs!
      if (t < earliest) earliest = t
      if (t > latest) latest = t
    }
    if (earliest === Infinity || latest === -Infinity) return 'Active cycle'
    const startStr = timelineTimeFormatter.format(new Date(earliest))
    const endStr = timelineTimeFormatter.format(new Date(latest))
    return `${startStr} – ${endStr}`
  }, [filteredSessions])

  return (
    <>
      <PageIntro
        eyebrow="Session timeline"
        title="Your day, block by block"
        description="Explore every focused session, context switch, break, and manual activity in chronological order."
        action={
          <button onClick={() => setManualOpen(!manualOpen)} className="primary-button w-full sm:w-auto" type="button">
            <Plus className="size-4" /> {manualOpen ? 'Cancel' : 'Add activity'}
          </button>
        }
      />
      <section className="card p-3.5 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5 sm:gap-2">
            {(['All activity', 'Productive', 'Websites', 'Idle', 'Study', 'Ambiguous'] as const).map((item) => (
              <button
                key={item}
                onClick={() => setFilter(item)}
                className={`rounded-lg px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold transition ${
                  filter === item
                    ? 'gradient-bg text-white'
                    : 'bg-[var(--hover)] text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                {item}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
            <Clock3 className="size-4" /> {timelineSpanText}
          </div>
        </div>

        {manualOpen && (
          <form onSubmit={handleSaveBlock} className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--soft-accent)] p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold text-[var(--text)]">Log manual activity block</span>
              <button type="button" onClick={() => setManualOpen(false)} className="text-[var(--muted)] hover:text-[var(--text)]">
                <X className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div className="sm:col-span-2">
                <input
                  value={activityTitle}
                  onChange={(e) => {
                    setActivityTitle(e.target.value)
                    if (formError) setFormError('')
                  }}
                  className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  placeholder="What did you work on? (e.g. Client planning meeting)"
                />
              </div>
              <div>
                <select
                  value={activityCategory}
                  onChange={(e) => setActivityCategory(e.target.value as any)}
                  className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 text-xs font-semibold text-[var(--text)] outline-none"
                >
                  <option value="Development">Development</option>
                  <option value="Design">Design</option>
                  <option value="Communication">Communication</option>
                  <option value="Research">Research</option>
                  <option value="Meeting">Meeting</option>
                </select>
              </div>
              <div className="flex gap-2">
                <input
                  value={activityTime}
                  onChange={(e) => setActivityTime(e.target.value)}
                  placeholder="2:30 PM"
                  className="h-10 w-1/2 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 text-center text-xs text-[var(--text)] outline-none"
                />
                <input
                  value={activityDuration}
                  onChange={(e) => setActivityDuration(e.target.value)}
                  placeholder="45 min"
                  className="h-10 w-1/2 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 text-center text-xs text-[var(--text)] outline-none"
                />
              </div>
            </div>
            {formError && <div className="mt-2 text-xs text-[#E06D6D]">{formError}</div>}
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)]"
              >
                Cancel
              </button>
              <button type="submit" className="primary-button h-8 px-4 text-xs font-semibold">
                Save block
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Main Activity Breakdown or Live Timeline Section */}
      <section className="mt-4">
        <div className="card min-w-0 p-4 sm:p-6">
          {/* 1. Existing section heading and compact Basic Mode indicator */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="section-title">{displayDayTitle}</span>
                {settings.trackingDetailLevel === 'basic' && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--soft-accent)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                    <span className="size-1.5 rounded-full bg-[var(--accent)] shrink-0" />
                    Basic Mode · Daily aggregates only
                    <button
                      type="button"
                      onClick={() => setShowPrivacyInfo((prev) => !prev)}
                      title="Privacy information"
                      aria-label="Toggle Basic Mode privacy information"
                      className="ml-0.5 grid size-4 place-items-center rounded-full hover:bg-[var(--hover)] text-[var(--muted)] hover:text-[var(--text)] transition cursor-pointer"
                    >
                      <Info className="size-3.5" />
                    </button>
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-[var(--muted)]">
                {settings.trackingDetailLevel === 'basic'
                  ? `${filter !== 'All activity' ? `Showing ${filter} · ` : ''}Daily application usage breakdown (${filteredTopApps.length} apps)`
                  : `${sessions.length} total sessions · ${filter !== 'All activity' ? `Filtered by ${filter} (${filteredSessions.length} sessions, ${formatMinutes(filteredTotalMinutes)})` : `All activity (${formatMinutes(filteredTotalMinutes)})`}${hourlyGroups.length > 0 ? ` · ${hourlyGroups.length} active ${hourlyGroups.length === 1 ? 'hour' : 'hours'}` : ''}`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {settings.trackingDetailLevel !== 'basic' && hourlyGroups.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleAllHours}
                  className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-1 text-xs font-semibold text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover)] transition cursor-pointer"
                >
                  {allExpanded ? 'Collapse all hours' : 'Expand all hours'}
                </button>
              )}
              <span className="status-pill">{settings.trackingDetailLevel === 'basic' ? 'Basic Mode' : 'Live timeline'}</span>
            </div>
          </div>

          {/* 2. Privacy information available through the small information control */}
          {settings.trackingDetailLevel === 'basic' && showPrivacyInfo && (
            <div className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--soft-accent)] p-3 sm:p-3.5 text-xs text-[var(--muted)] leading-relaxed flex items-start justify-between gap-3 animate-in fade-in duration-150">
              <div className="flex items-start gap-2.5">
                <Info className="size-4 text-[var(--accent)] shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-[var(--text)]">Basic Mode Privacy Protection: </span>
                  In Basic Mode, individual intraday session blocks, window titles, and URLs are shielded from tracking to preserve your privacy (NIRAV-LEGAL-001 &amp; NUPSF compliant). Daily application totals are tracked below without granular timestamps.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPrivacyInfo(false)}
                className="text-[var(--muted)] hover:text-[var(--text)] p-0.5 rounded transition shrink-0 cursor-pointer"
                aria-label="Close privacy information"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )}

          {settings.trackingDetailLevel === 'basic' ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--soft-accent)] p-4 sm:p-6">
              {/* Header control bar for Daily Application Usage Breakdown */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-[var(--border)]/70">
                <div>
                  <div className="text-xs sm:text-sm font-bold text-[var(--text)] flex items-center gap-2">
                    <span>Daily Application Usage Breakdown</span>
                    <span className="text-[10px] font-semibold text-[var(--accent)] bg-[var(--soft-accent)] px-2 py-0.5 rounded-md border border-[var(--border)]">
                      {selectedTopApps.length} of {filteredTopAppsWithFriendly.length} selected
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--muted)] mt-0.5">
                    {selectedTopApps.length === filteredTopAppsWithFriendly.length
                      ? `Showing all ${filteredTopAppsWithFriendly.length} ${filter === 'All activity' ? 'applications' : `${filter.toLowerCase()} items`} (${appSlicesData.totalFormatted})`
                      : `Filtered to ${selectedTopApps.length} items (${appSlicesData.totalFormatted}) · Total ${filter}: ${formatMinutes(categoryTotalMinutes)}`}
                  </div>
                </div>

                {/* Compact searchable selector button */}
                <div className="relative shrink-0" ref={selectorRef}>
                  <button
                    type="button"
                    onClick={() => setSelectorOpen((prev) => !prev)}
                    disabled={filteredTopAppsWithFriendly.length === 0}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      filteredTopAppsWithFriendly.length === 0
                        ? 'opacity-50 cursor-not-allowed border-[var(--border)] bg-[var(--card)] text-[var(--muted)]'
                        : selectorOpen
                        ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)] shadow-xs'
                        : 'border-[var(--border)] bg-[var(--card)] text-[var(--text)] hover:bg-[var(--hover)] hover:border-[var(--muted)]'
                    }`}
                    aria-expanded={selectorOpen}
                    aria-haspopup="true"
                    aria-label="Filter applications by category"
                  >
                    <SlidersHorizontal className="size-3.5 text-[var(--accent)]" />
                    <span>
                      {filteredTopAppsWithFriendly.length === 0
                        ? `No ${filter} items`
                        : `Filter items (${selectedTopApps.length}/${filteredTopAppsWithFriendly.length})`}
                    </span>
                    <ChevronDown className={`size-3.5 text-[var(--muted)] transition-transform duration-200 ${selectorOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {/* Dropdown panel */}
                  {selectorOpen && (
                    <div className="absolute right-0 z-30 mt-2 w-72 sm:w-80 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
                      {/* Fixed controls area inside dropdown */}
                      <div className="space-y-2 border-b border-[var(--border)] pb-2.5">
                        {/* Search bar */}
                        <div className="relative">
                          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--muted)]" />
                          <input
                            value={selectorSearch}
                            onChange={(e) => setSelectorSearch(e.target.value)}
                            placeholder="Search applications…"
                            className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--hover)] pl-8 pr-7 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                            autoFocus
                          />
                          {selectorSearch && (
                            <button
                              type="button"
                              onClick={() => setSelectorSearch('')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                            >
                              <X className="size-3" />
                            </button>
                          )}
                        </div>

                        {/* Action buttons: Select all / Clear */}
                        <div className="flex items-center justify-between text-xs pt-1">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleSelectAll}
                              className="text-[11px] font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                            >
                              Select all
                            </button>
                            <span className="text-[var(--muted)] text-[10px]">·</span>
                            <button
                              type="button"
                              onClick={handleClearSelection}
                              className="text-[11px] font-semibold text-[var(--muted)] hover:text-rose-400 cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                          <span className="text-[10px] font-medium text-[var(--muted)]">
                            {selectedTopApps.length} of {filteredTopAppsWithFriendly.length} active
                          </span>
                        </div>
                      </div>

                      {/* Scrollable Area 1: Independent dropdown list of checkboxes */}
                      <div className="mt-2 space-y-1 max-h-56 overflow-y-auto no-scrollbar pr-0.5">
                        {filteredDropdownApps.length === 0 ? (
                          <div className="py-4 text-center text-xs text-[var(--muted)]">
                            {filteredTopAppsWithFriendly.length === 0
                              ? `No eligible items recorded for ${filter}`
                              : `No items match "${selectorSearch}"`}
                          </div>
                        ) : (
                          filteredDropdownApps.map((app) => {
                            const isChecked = selectedAppNames.has(app.name)
                            const iconUrl = app.iconDataUrl
                            return (
                              <div
                                key={app.name}
                                onClick={() => handleToggleApp(app.name)}
                                className={`flex items-center justify-between gap-2.5 rounded-lg p-2 text-xs transition cursor-pointer ${
                                  isChecked
                                    ? 'bg-[var(--soft-accent)]/80 text-[var(--text)]'
                                    : 'hover:bg-[var(--hover)] text-[var(--muted)]'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className={`grid size-4 place-items-center rounded border transition shrink-0 ${
                                    isChecked
                                      ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                                      : 'border-[var(--border)] bg-[var(--card)]'
                                  }`}>
                                    {isChecked && <Check className="size-3 stroke-[3]" />}
                                  </span>
                                  {iconUrl ? (
                                    <img src={iconUrl} alt="" className="size-4 object-contain shrink-0" />
                                  ) : (
                                    <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: app.color || 'var(--accent)' }} />
                                  )}
                                  <span className="font-medium truncate">{app.name}</span>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                                  <span className="font-semibold text-[var(--muted)]">{app.time}</span>
                                </div>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* 3. App Usage Breakdown pie chart, centred horizontally */}
              <AppUsagePieChart
                apps={selectedTopApps}
                activeApp={activeApp}
                onHoverApp={setActiveApp}
                onSelectApp={(name) => setActiveApp((prev) => (prev === name ? null : name))}
                className="mx-auto"
              />

              {/* Scrollable Area 2: Application cards below the pie chart in a bounded responsive grid */}
              <div className="mt-4 sm:mt-5 max-w-2xl mx-auto w-full max-h-[380px] sm:max-h-[440px] overflow-y-auto no-scrollbar pr-0.5 pb-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {appSlicesData.slices.length > 0 ? (
                    appSlicesData.slices.map((app) => {
                      const isHighlighted = activeApp === app.name
                      const iconUrl = (app as any).iconDataUrl
                      return (
                        <div
                          key={app.name}
                          data-testid="app-usage-card"
                          onMouseEnter={() => setActiveApp(app.name)}
                          onMouseLeave={() => setActiveApp(null)}
                          onClick={() => setActiveApp((prev) => (prev === app.name ? null : app.name))}
                          className={`rounded-xl border p-3.5 text-left transition cursor-pointer ${
                            isHighlighted
                              ? 'border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[var(--card)] shadow-xs'
                              : 'border-[var(--border)] bg-[var(--card)] hover:border-[var(--muted)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-xs sm:text-sm font-semibold text-[var(--text)] truncate flex items-center gap-2">
                              {iconUrl ? (
                                <img
                                  src={iconUrl}
                                  alt=""
                                  className="size-4 object-contain shrink-0"
                                />
                              ) : (
                                <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: app.color }} />
                              )}
                              <span className="truncate">{app.name}</span>
                            </div>
                            <span className="text-xs font-bold text-[var(--muted)] shrink-0">
                              {app.percent}%
                            </span>
                          </div>
                          <div className="mt-1.5 text-sm sm:text-base font-bold text-[var(--accent)]">{app.time}</div>
                          <div className="text-[11px] text-[var(--muted)] truncate mt-0.5">{app.status || app.category}</div>
                        </div>
                      )
                    })
                  ) : (
                    <div className="col-span-2 p-6 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
                      {selectedTopApps.length === 0 && filteredTopAppsWithFriendly.length > 0
                        ? 'No applications selected. Use the filter dropdown above to select applications.'
                        : `No application usage recorded for ${filter.toLowerCase()}`}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {hourlyGroups.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
                  No activity sessions match filter "{filter}"
                </div>
              ) : (
                hourlyGroups.map((group) => {
                  const expanded = isHourExpanded(group.hour)
                  const limit = getVisibleCountForHour(group.hour)
                  const visibleHourSessions = group.sessions.slice(0, limit)
                  return (
                    <div
                      key={group.hour}
                      className={`rounded-2xl border transition ${
                        expanded
                          ? 'border-[var(--border)] bg-[var(--card)] p-3 sm:p-4 shadow-xs'
                          : 'border-[var(--border)] bg-[var(--soft-accent)]/30 p-2 sm:p-2.5'
                      }`}
                    >
                      {/* Hourly Header Button */}
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => toggleHour(group.hour)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            toggleHour(group.hour)
                          }
                        }}
                        aria-expanded={expanded}
                        className={`w-full flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3 sm:px-4 py-2 sm:py-2.5 text-left transition select-none cursor-pointer ${
                          expanded
                            ? 'border-[var(--accent)]/40 bg-[var(--soft-accent)]/50 text-[var(--text)]'
                            : 'border-[var(--border)] bg-[var(--card)] hover:bg-[var(--hover)] hover:border-[var(--muted)]/50 text-[var(--muted)]'
                        }`}
                      >
                        {/* Left: Chevron + Hour Label + Badge */}
                        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                          <span
                            className={`grid size-5 sm:size-6 place-items-center rounded-md border transition shrink-0 ${
                              expanded
                                ? 'border-[var(--accent)]/50 bg-[var(--accent)]/15 text-[var(--accent)]'
                                : 'border-[var(--border)] bg-[var(--hover)] text-[var(--muted)]'
                            }`}
                          >
                            <ChevronDown
                              className={`size-3.5 transition-transform duration-200 ${
                                expanded ? 'rotate-0' : '-rotate-90'
                              }`}
                            />
                          </span>
                          <span className={`text-xs sm:text-sm font-bold ${expanded ? 'text-[var(--text)]' : 'text-[var(--text)]/85'}`}>
                            {group.label}
                          </span>
                          {group.isCurrentHour && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent)]/15 px-2 py-0.5 text-[10px] font-bold text-[var(--accent)] shrink-0">
                              <span className="size-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
                              Current Hour
                            </span>
                          )}
                        </div>

                        {/* Right: Summary metrics */}
                        <div className="flex items-center gap-1.5 sm:gap-2.5 text-xs shrink-0">
                          {group.sessionCount > 0 ? (
                            <>
                              <span className="font-bold text-[var(--text)]">{formatHourDuration(group.totalSeconds)}</span>
                              {group.isExceedingCapacity && (
                                <span
                                  title={`Recorded non-child overlapping sessions (${formatHourDuration(group.rawTotalSeconds)}) exceed elapsed hour capacity; displayed duration reflects unique elapsed time.`}
                                  className="text-[10px] text-amber-400 font-medium cursor-help"
                                >
                                  (concurrent)
                                </span>
                              )}
                              <span className="text-[var(--muted)] text-[10px]">·</span>
                              <span className="text-[var(--muted)]">
                                {group.sessionCount} {group.sessionCount === 1 ? 'session' : 'sessions'}
                              </span>
                              {group.topAppName && (
                                <>
                                  <span className="text-[var(--muted)] text-[10px]">·</span>
                                  <span className="font-medium text-[var(--muted)] truncate max-w-[110px] sm:max-w-[160px]">
                                    {group.topAppName}
                                  </span>
                                </>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] text-[var(--muted)] italic">No activity yet</span>
                          )}
                        </div>
                      </div>

                      {/* Sessions inside expanded hour - unmounted when collapsed */}
                      {expanded && (
                        <div className="mt-3 space-y-1 pt-1">
                          {group.sessions.length === 0 ? (
                            <div className="py-4 text-center text-xs text-[var(--muted)] italic">
                              No recorded activity in this hour yet
                            </div>
                          ) : (
                            <>
                              {visibleHourSessions.map((session, index) => (
                                <div key={session.id} className="grid grid-cols-[44px_16px_1fr] sm:grid-cols-[50px_20px_1fr] gap-2 sm:gap-3">
                                  <div className="pt-3 text-right text-[10px] sm:text-[11px] font-semibold text-[var(--muted)]">
                                    {session.time}
                                  </div>
                                  <div className="relative flex justify-center">
                                    <span
                                      className="relative z-10 mt-4 size-2.5 rounded-full ring-4 ring-[var(--card)]"
                                      style={{ backgroundColor: session.color }}
                                    />
                                    {index < visibleHourSessions.length - 1 && (
                                      <span className="absolute inset-y-4 w-px bg-[var(--border)]" />
                                    )}
                                  </div>
                                  <div className="group relative mb-2 min-w-0 rounded-xl border border-transparent bg-[var(--hover)] p-2.5 sm:p-3 text-left transition hover:border-[var(--border)] flex items-center justify-between gap-2">
                                    <div className="flex-1 min-w-0">
                                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-3">
                                        <div className="min-w-0 flex-1">
                                          <div className="truncate text-xs sm:text-sm font-semibold text-[var(--text)] flex items-center gap-1.5">
                                            {session.iconDataUrl && (
                                              <img
                                                src={session.iconDataUrl}
                                                alt=""
                                                className="size-4 object-contain shrink-0"
                                                aria-hidden="true"
                                              />
                                            )}
                                            <span className="truncate">{session.title}</span>
                                            {session.isStudy && (
                                              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-[#38BDF8] bg-[var(--soft-accent)] px-1.5 py-0.5 rounded-full shrink-0">
                                                <GraduationCap className="size-2.5" /> Study
                                              </span>
                                            )}
                                          </div>
                                          <div className="truncate text-[11px] sm:text-xs text-[var(--muted)]">{session.detail}</div>
                                        </div>
                                        <b className="shrink-0 text-xs text-[var(--text)]">{session.duration}</b>
                                      </div>
                                      <div title="Duration scale: full width = 60 minutes. Short sessions use a 1px visibility marker." className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--track)]">
                                        <div className="h-full rounded-full" style={{ width: session.width, minWidth: (session.durationSeconds || 0) > 0 ? 1 : 0, backgroundColor: session.color }} />
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={(e) => handleDeleteSession(session, e)}
                                      title="Delete activity session"
                                      className="opacity-0 group-hover:opacity-100 p-1 text-[var(--muted)] hover:text-rose-400 transition shrink-0"
                                    >
                                      <Trash2 className="size-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}

                              {/* Bounded progressive rendering controls for dense hours */}
                              {group.sessions.length > INITIAL_HOUR_PAGE_SIZE && (
                                <div className="mt-3 flex flex-col sm:flex-row items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--soft-accent)] px-3 py-2 text-xs">
                                  <span className="text-[var(--muted)]">
                                    Showing <span className="font-semibold text-[var(--text)]">{visibleHourSessions.length}</span> of{' '}
                                    <span className="font-semibold text-[var(--text)]">{group.sessions.length}</span> sessions in this hour
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {limit < group.sessions.length && (
                                      <button
                                        type="button"
                                        onClick={() => handleLoadMoreForHour(group.hour, group.sessions.length)}
                                        className="rounded-lg bg-[var(--card)] border border-[var(--border)] px-2.5 py-1 font-semibold text-[var(--accent)] hover:bg-[var(--hover)] transition cursor-pointer"
                                      >
                                        Load 50 more
                                      </button>
                                    )}
                                    {limit > INITIAL_HOUR_PAGE_SIZE && (
                                      <button
                                        type="button"
                                        onClick={() => handleShowFewerForHour(group.hour)}
                                        className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-1 font-semibold text-[var(--muted)] hover:text-[var(--text)] transition cursor-pointer"
                                      >
                                        Show fewer
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      </section>

      {/* Full-width Time Blocks Section */}
      <section className="mt-4">
        <div className="card p-4 sm:p-6">
          <div className="section-title">Time blocks</div>
          <p className="mt-1 text-xs text-[var(--muted)]">Summary of tracked focus distribution</p>
          <div className="mt-4 space-y-3">
            {timeBlocks.map((b) => (
              <div key={b.name}>
                <div className="flex justify-between text-xs">
                  <span className="text-[var(--muted)]">{b.name}</span>
                  <b className="text-[var(--text)]">{b.time}</b>
                </div>
                <div className="mt-1.5 h-1.5 rounded-full bg-[var(--track)]">
                  <div className="gradient-bg h-full rounded-full" style={{ width: b.value }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  )
}

export default ActivityTimelinePage


