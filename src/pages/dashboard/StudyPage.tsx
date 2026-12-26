import { useState, useMemo, useEffect } from 'react'
import {
  AlertCircle,
  Bell,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Edit2,
  Flame,
  Globe2,
  GraduationCap,
  Laptop,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  Square,
  Target,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react'
import { PageIntro, MiniMetric } from '../../components/layout'
import { Toggle } from '../../components/ui'
import { EvolvingFlame } from '../../components/study/EvolvingFlame'
import { StudySessionReviewModal } from '../../components/study/StudySessionReviewModal'
import { sortStudySessionsNewestFirst } from '../../core/utils/studySessions'
import {
  canDiscardTimerSession,
  canMutateManualSession,
  isTimerOrigin,
  resolveEffectiveOriginType,
} from '../../core/utils/studyLifecycle'
import { settingsService, studyService, trackingService } from '../../core/services'
import {
  buildExplicitManualInterval,
  previewManualStudyNetCredit,
  toLocalDateInputValue,
  toLocalTimeInputValue,
} from '../../core/utils/manualStudyInterval'
import { useStudy, useStudyLiveTimerSeconds } from '../../state'
import type {
  ActiveStudyTimer,
  StudyGoal,
  StudyResource,
  StudySession,
  StudySessionReview,
  StudySummary,
} from '../../core/models'
import {
  soundService,
  ALARM_SOUND_OPTIONS,
  type AlarmSoundType,
  useGoalFeedback,
  formatStudyDuration,
} from '../../core/feedback'
import { GoalCompletionToast } from '../../components/feedback'
import { formatMinutes, formatDurationSeconds } from '../../core/utils/formatters'
import { resolveCumulativeStreakDisplayState } from '../../core/utils/studyStreak'

const formatDurationLabel = formatMinutes

function formatGoalDuration(hours: number | '', mins: number | ''): string {
  const h = Number(hours) || 0
  const m = Number(mins) || 0
  if (h === 0 && m === 0) return '0 min'
  if (hours !== '' && Number(hours) === 0 && m > 0) return `0 hr ${m} min`
  if (h > 0 && m > 0) return `${h} hr ${m} min`
  if (h > 0) return `${h} hr`
  return `${m} min`
}

function formatStopwatch(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600)
  const mins = Math.floor((totalSeconds % 3600) / 60)
  const secs = totalSeconds % 60
  const pM = String(mins).padStart(2, '0')
  const pS = String(secs).padStart(2, '0')
  return hrs > 0 ? `${hrs}:${pM}:${pS}` : `${pM}:${pS}`
}

function StudyLiveTimerClock() {
  const liveTimerSeconds = useStudyLiveTimerSeconds()
  return (
    <div className="font-mono text-3xl sm:text-4xl font-bold tracking-tight text-[var(--accent)] tabular-nums">
      {formatStopwatch(liveTimerSeconds)}
    </div>
  )
}

function StudyLiveTimerProgress({ targetDurationSeconds }: { targetDurationSeconds: number }) {
  const liveTimerSeconds = useStudyLiveTimerSeconds()
  const pct = Math.min(100, Math.round((liveTimerSeconds / targetDurationSeconds) * 100))
  return (
    <div className="mb-4">
      <div className="flex justify-between items-center text-[11px] text-[var(--muted)] mb-1">
        <span>Session progress</span>
        <span>{pct}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--hover)]">
        <div
          className="h-full bg-[var(--accent)] rounded-full transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

function StudyGoalFeedbackBridge({
  summary,
  goals,
  activeTimer,
}: {
  summary: StudySummary
  goals: StudyGoal
  activeTimer: ActiveStudyTimer
}) {
  const liveTimerSeconds = useStudyLiveTimerSeconds()
  const { achievement, dismiss } = useGoalFeedback(summary, goals, activeTimer, liveTimerSeconds)
  return <GoalCompletionToast achievement={achievement} onDismiss={dismiss} />
}

export function StudyPage() {
  const {
    resources,
    sessions,
    pendingReviews,
    summary,
    goals,
    activeTimer,
    isAlarmActive,
    dismissAlarm,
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
    updateGoals,
  } = useStudy()

  const sortedSessions = useMemo(() => sortStudySessionsNewestFirst(sessions), [sessions])
  const [visibleSessionCount, setVisibleSessionCount] = useState(25)
  const cycleConfig = useMemo(() => {
    const s = settingsService.getSettings()
    return {
      resetTime: s.cycleResetTime || '00:00',
      timezone: s.cycleTimezone || 'auto',
      weekStartDay: s.weekStartDay || 'monday',
    }
  }, [])

  // Review / details modal state
  const [reviewModalSessions, setReviewModalSessions] = useState<StudySession[] | null>(null)
  const [reviewModalReadOnly, setReviewModalReadOnly] = useState(false)

  // Active timer local state & options
  const [sessionTitleInput, setSessionTitleInput] = useState('')
  const [timerMode, setTimerMode] = useState<'stopwatch' | 'timed'>('stopwatch')
  const [timedHours, setTimedHours] = useState<number | ''>(0)
  const [timedMins, setTimedMins] = useState<number | ''>(45)
  const [alarmEnabled, setAlarmEnabled] = useState(true)
  const [alarmSound, setAlarmSound] = useState<AlarmSoundType>(() => soundService.getPreferredAlarmSound())

  // Add past session modal
  const [pastModalOpen, setPastModalOpen] = useState(false)
  const [pastTitle, setPastTitle] = useState('')
  const [pastHours, setPastHours] = useState<number | ''>(0)
  const [pastMins, setPastMins] = useState<number | ''>(45)
  const [pastNotes, setPastNotes] = useState('')
  const [pastError, setPastError] = useState('')
  const [pastDate, setPastDate] = useState(() => toLocalDateInputValue(new Date()))
  const [pastStartTime, setPastStartTime] = useState(() => toLocalTimeInputValue(new Date(Date.now() - 45 * 60000)))
  const [pastEndTime, setPastEndTime] = useState(() => toLocalTimeInputValue(new Date()))
  const [pastTimeAnchor, setPastTimeAnchor] = useState<'start' | 'end'>('end')
  const [confirmZeroNetCredit, setConfirmZeroNetCredit] = useState(false)

  const pastDurationMinutes = (Number(pastHours) || 0) * 60 + (Number(pastMins) || 0)

  // Edit session modal
  const [editingSession, setEditingSession] = useState<StudySession | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editHours, setEditHours] = useState<number | ''>(0)
  const [editMins, setEditMins] = useState<number | ''>(0)
  const [editError, setEditError] = useState('')

  const editDurationMinutes = (Number(editHours) || 0) * 60 + (Number(editMins) || 0)

  // Add resource modal
  const [resourceModalOpen, setResourceModalOpen] = useState(false)
  const [newResName, setNewResName] = useState('')
  const [newResType, setNewResType] = useState<'Application' | 'Website'>('Application')
  const [newResCategory, setNewResCategory] = useState('Online Course')
  const [resError, setResError] = useState('')
  const [resourceSearch, setResourceSearch] = useState('')

  const handleDeleteResource = (id: string, name: string) => {
    deleteResource(id)
    showNotice(`Removed study resource: ${name}`)
  }

  const filteredResources = useMemo(() => {
    if (!resourceSearch.trim()) return resources
    const q = resourceSearch.toLowerCase().trim()
    return resources.filter(
      (r) => r.name.toLowerCase().includes(q) || (r.category && r.category.toLowerCase().includes(q))
    )
  }, [resources, resourceSearch])

  // Goal config modal/panel
  const [goalSettingsOpen, setGoalSettingsOpen] = useState(false)
  const [dailyHours, setDailyHours] = useState<number | ''>(Math.floor((goals.dailyGoalSeconds ?? 7200) / 3600))
  const [dailyMins, setDailyMins] = useState<number | ''>(Math.floor(((goals.dailyGoalSeconds ?? 7200) % 3600) / 60))
  const [weeklyHours, setWeeklyHours] = useState<number | ''>(Math.floor((goals.weeklyGoalSeconds ?? 43200) / 3600))
  const [weeklyMins, setWeeklyMins] = useState<number | ''>(Math.floor(((goals.weeklyGoalSeconds ?? 43200) % 3600) / 60))
  const [goalError, setGoalError] = useState('')

  const currentDailyTotalMinutes = (Number(dailyHours) || 0) * 60 + (Number(dailyMins) || 0)
  const currentWeeklyTotalMinutes = (Number(weeklyHours) || 0) * 60 + (Number(weeklyMins) || 0)

  // Sliders scale to the full permitted maximums (24 hr daily, 168 hr weekly)
  const dailySliderMax = 1440 // 24 hr max
  const weeklySliderMax = 10080 // 168 hr max (full week)

  useEffect(() => {
    if (!goalSettingsOpen) {
      const dSec = goals.dailyGoalSeconds ?? 7200
      const wSec = goals.weeklyGoalSeconds ?? 43200
      const dMin = Math.round(dSec / 60)
      const wMin = Math.round(wSec / 60)
      setDailyHours(Math.floor(dMin / 60))
      setDailyMins(dMin % 60)
      setWeeklyHours(Math.floor(wMin / 60))
      setWeeklyMins(wMin % 60)
    }
  }, [goals.dailyGoalSeconds, goals.weeklyGoalSeconds, goalSettingsOpen])

  const openGoalModal = () => {
    const dSec = goals.dailyGoalSeconds ?? 7200
    const wSec = goals.weeklyGoalSeconds ?? 43200
    const dMin = Math.round(dSec / 60)
    const wMin = Math.round(wSec / 60)
    setDailyHours(Math.floor(dMin / 60))
    setDailyMins(dMin % 60)
    setWeeklyHours(Math.floor(wMin / 60))
    setWeeklyMins(wMin % 60)
    setGoalError('')
    setGoalSettingsOpen(true)
  }

  const closeGoalModal = () => {
    setGoalSettingsOpen(false)
    setGoalError('')
  }

  const handleDailyHoursChange = (val: string) => {
    if (val === '') {
      setDailyHours('')
      setGoalError('')
      return
    }
    const num = parseInt(val, 10)
    if (isNaN(num)) return
    const h = Math.max(0, Math.min(24, num))
    setDailyHours(h)
    if (h === 24 && Number(dailyMins) > 0) {
      setDailyMins(0)
    }
    setGoalError('')
  }

  const handleDailyMinsChange = (val: string) => {
    if (val === '') {
      setDailyMins('')
      setGoalError('')
      return
    }
    const num = parseInt(val, 10)
    if (isNaN(num)) return
    const m = Math.max(0, Math.min(59, num))
    if (Number(dailyHours) === 24 && m > 0) {
      setDailyHours(23)
    }
    setDailyMins(m)
    setGoalError('')
  }

  const handleWeeklyHoursChange = (val: string) => {
    if (val === '') {
      setWeeklyHours('')
      setGoalError('')
      return
    }
    const num = parseInt(val, 10)
    if (isNaN(num)) return
    const h = Math.max(0, Math.min(168, num))
    setWeeklyHours(h)
    if (h === 168 && Number(weeklyMins) > 0) {
      setWeeklyMins(0)
    }
    setGoalError('')
  }

  const handleWeeklyMinsChange = (val: string) => {
    if (val === '') {
      setWeeklyMins('')
      setGoalError('')
      return
    }
    const num = parseInt(val, 10)
    if (isNaN(num)) return
    const m = Math.max(0, Math.min(59, num))
    if (Number(weeklyHours) === 168 && m > 0) {
      setWeeklyHours(167)
    }
    setWeeklyMins(m)
    setGoalError('')
  }

  const handleDailySliderChange = (totalMinutes: number) => {
    const safe = Math.max(0, Math.min(1440, totalMinutes))
    setDailyHours(Math.floor(safe / 60))
    setDailyMins(safe % 60)
    setGoalError('')
  }

  const handleWeeklySliderChange = (totalMinutes: number) => {
    const safe = Math.max(0, Math.min(10080, totalMinutes))
    setWeeklyHours(Math.floor(safe / 60))
    setWeeklyMins(safe % 60)
    setGoalError('')
  }

  const applyDailyPreset = (presetMinutes: number) => {
    setDailyHours(Math.floor(presetMinutes / 60))
    setDailyMins(presetMinutes % 60)
    setGoalError('')
  }

  const applyWeeklyPreset = (presetMinutes: number) => {
    setWeeklyHours(Math.floor(presetMinutes / 60))
    setWeeklyMins(presetMinutes % 60)
    setGoalError('')
  }

  const syncPastStartFromEndAndDuration = (endHm: string, totalMinutes: number) => {
    const [eh, em] = (endHm || '18:00').split(':').map(Number)
    if (!Number.isFinite(eh) || !Number.isFinite(em)) return
    const totalEndMins = eh * 60 + em
    const startMins = ((totalEndMins - totalMinutes) % 1440 + 1440) % 1440
    setPastStartTime(`${String(Math.floor(startMins / 60)).padStart(2, '0')}:${String(startMins % 60).padStart(2, '0')}`)
  }

  const syncPastEndFromStartAndDuration = (startHm: string, totalMinutes: number) => {
    const [sh, sm] = (startHm || '09:00').split(':').map(Number)
    if (!Number.isFinite(sh) || !Number.isFinite(sm)) return
    const endMins = (sh * 60 + sm + totalMinutes) % 1440
    setPastEndTime(`${String(Math.floor(endMins / 60)).padStart(2, '0')}:${String(endMins % 60).padStart(2, '0')}`)
  }

  const openPastSessionModal = () => {
    const now = new Date()
    const defaultMins = 45
    setPastDate(toLocalDateInputValue(now))
    setPastHours(0)
    setPastMins(defaultMins)
    setPastEndTime(toLocalTimeInputValue(now))
    setPastStartTime(toLocalTimeInputValue(new Date(now.getTime() - defaultMins * 60000)))
    setPastError('')
    setConfirmZeroNetCredit(false)
    setPastModalOpen(true)
  }

  const applyPastPreset = (presetMinutes: number) => {
    setPastHours(Math.floor(presetMinutes / 60))
    setPastMins(presetMinutes % 60)
    if (pastTimeAnchor === 'start') {
      syncPastEndFromStartAndDuration(pastStartTime, presetMinutes)
    } else {
      syncPastStartFromEndAndDuration(pastEndTime, presetMinutes)
    }
    setConfirmZeroNetCredit(false)
    setPastError('')
  }

  const applyEditPreset = (presetMinutes: number) => {
    setEditHours(Math.floor(presetMinutes / 60))
    setEditMins(presetMinutes % 60)
    setEditError('')
  }

  const openEditModal = (sess: StudySession) => {
    setEditingSession(sess)
    setEditTitle(sess.title)
    setEditNotes(sess.notes || '')
    const totalMinutes = Math.round(sess.durationSeconds / 60)
    setEditHours(Math.floor(totalMinutes / 60))
    setEditMins(totalMinutes % 60)
    setEditError('')
  }

  // Lookup map to resolve resource names through resourceId
  const resourceMap = useMemo(() => {
    const map = new Map<string, string>()
    resources.forEach((r) => map.set(r.id, r.name))
    return map
  }, [resources])

  // Notification pill
  const [notice, setNotice] = useState('')

  const showNotice = (msg: string) => {
    setNotice(msg)
    setTimeout(() => setNotice(''), 3500)
  }

  const handleDismissAlarm = () => {
    dismissAlarm()
  }

  const handleStartTimer = () => {
    if (pendingReviews.length > 0) {
      openReviewForSession(pendingReviews[0], false)
      showNotice('Please log or discard unresolved Study session review before starting a new timer')
      return
    }
    const targetSeconds =
      timerMode === 'timed'
        ? ((Number(timedHours) || 0) * 60 + (Number(timedMins) || 0)) * 60
        : null

    if (timerMode === 'timed' && (!targetSeconds || targetSeconds <= 0)) {
      showNotice('Please set a valid focus duration (at least 1 minute)')
      return
    }

    startTimer(sessionTitleInput.trim() || (timerMode === 'timed' ? 'Timed Focus Session' : 'Focused Study Session'), {
      targetDurationSeconds: targetSeconds,
      alarmEnabled,
      alarmSound,
    })
    setSessionTitleInput('')
    dismissAlarm()
    showNotice(
      timerMode === 'timed'
        ? `Timed session started (${formatDurationSeconds(targetSeconds!)})`
        : 'Active study session started'
    )
  }

  // Automatically surface unresolved pending_review sessions (no indirect Review Later)
  useEffect(() => {
    if (pendingReviews.length > 0 && (!reviewModalSessions || reviewModalReadOnly)) {
      const firstBatchId = pendingReviews[0].parentBatchId
      const batch = firstBatchId
        ? pendingReviews.filter((p) => p.parentBatchId === firstBatchId)
        : [pendingReviews[0]]
      setReviewModalReadOnly(false)
      setReviewModalSessions(batch)
    }
  }, [pendingReviews, reviewModalSessions, reviewModalReadOnly])

  const openReviewForSession = (sess: StudySession, readOnly = false) => {
    setReviewModalReadOnly(readOnly)
    if (!readOnly && sess.parentBatchId) {
      const batch = pendingReviews.filter((p) => p.parentBatchId === sess.parentBatchId)
      if (batch.length > 0) {
        setReviewModalSessions(batch)
        return
      }
    }
    setReviewModalSessions([sess])
  }

  const handleEndTimer = async () => {
    handleDismissAlarm()
    const logged = await endTimer()
    if (logged && logged.length > 0) {
      setReviewModalReadOnly(false)
      setReviewModalSessions(logged)
    }
  }

  const handleConfirmReview = async (review: StudySessionReview, sessionId?: string) => {
    const targetId = sessionId || reviewModalSessions?.[0]?.id
    if (!targetId) return
    await confirmSessionReview(targetId, review)
    setReviewModalSessions((prev) => {
      if (!prev) return null
      const remaining = prev.filter((s) => s.id !== targetId)
      return remaining.length > 0 ? remaining : null
    })
    showNotice(
      `Study session confirmed (+${formatDurationSeconds(review.totalStudyIncrementSeconds)} to Total Study Time)`
    )
  }

  const handleConfirmBatchReview = async (items: Array<{ id: string; review: StudySessionReview }>) => {
    await confirmBatchReview(items)
    const doneIds = new Set(items.map((i) => i.id))
    setReviewModalSessions((prev) => {
      if (!prev) return null
      const remaining = prev.filter((s) => !doneIds.has(s.id))
      return remaining.length > 0 ? remaining : null
    })
    showNotice(`Confirmed ${items.length} Study session portion${items.length === 1 ? '' : 's'}`)
  }

  const handleDiscardPendingReview = async (sessionId?: string) => {
    const targetId = sessionId || reviewModalSessions?.[0]?.id
    if (!targetId) return
    await discardSessionReview(targetId)
    setReviewModalSessions((prev) => {
      if (!prev) return null
      const remaining = prev.filter((s) => s.id !== targetId)
      return remaining.length > 0 ? remaining : null
    })
    showNotice('Study session discarded')
  }

  const handleDiscardBatchReview = async (ids: string[]) => {
    await discardBatchReview(ids)
    const doneIds = new Set(ids)
    setReviewModalSessions((prev) => {
      if (!prev) return null
      const remaining = prev.filter((s) => !doneIds.has(s.id))
      return remaining.length > 0 ? remaining : null
    })
    showNotice(`Discarded ${ids.length} Study session portion${ids.length === 1 ? '' : 's'}`)
  }

  const pastIntervalPreview = useMemo(() => {
    if (!pastModalOpen) return null
    const built = buildExplicitManualInterval({
      dateStr: pastDate,
      startTimeStr: pastStartTime,
      endTimeStr: pastEndTime,
      durationMinutes: pastDurationMinutes,
    })
    if ('error' in built) return null
    return {
      built,
      preview: previewManualStudyNetCredit({
        startTime: built.startTime,
        endTime: built.endTime,
        existingStudySessions: sessions,
        trackingSessions: trackingService.getSessions(),
        idleSessions: trackingService.getIdleSessions(),
        studyResources: resources,
        overrides: trackingService.getClassificationOverrides(),
        cycleConfig,
      }),
    }
  }, [pastModalOpen, pastDate, pastStartTime, pastEndTime, pastDurationMinutes, sessions, resources, cycleConfig])

  const handleAddPastSession = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pastTitle.trim()) {
      setPastError('Please enter a session title or topic.')
      return
    }
    if (pastDurationMinutes <= 0 || pastDurationMinutes > 1440) {
      setPastError('Duration must be between 1 minute and 24 hours.')
      return
    }

    const built = buildExplicitManualInterval({
      dateStr: pastDate,
      startTimeStr: pastStartTime,
      endTimeStr: pastEndTime,
      durationMinutes: pastDurationMinutes,
    })
    if ('error' in built) {
      setPastError(built.error)
      return
    }

    const preview = previewManualStudyNetCredit({
      startTime: built.startTime,
      endTime: built.endTime,
      existingStudySessions: sessions,
      trackingSessions: trackingService.getSessions(),
      idleSessions: trackingService.getIdleSessions(),
      studyResources: resources,
      overrides: trackingService.getClassificationOverrides(),
      cycleConfig,
    })

    if (preview.netAddedSeconds === 0 && !confirmZeroNetCredit) {
      setPastError('This interval completely overlaps existing Study time (+0m net credit). Adjust Start/End Time or confirm below to log anyway.')
      return
    }

    try {
      const affectedCycleDates = Array.from(
        new Set(
          [
            toLocalDateInputValue(new Date(built.startTime)),
            toLocalDateInputValue(new Date(built.endTime)),
          ]
        )
      )
      const beforeCommitted = studyService.getTotalStudySecondsForCycleDates(affectedCycleDates, cycleConfig)
      await addManualSession({
        title: pastTitle.trim(),
        startTime: built.startTime,
        endTime: built.endTime,
        durationSeconds: built.durationSeconds,
        notes: pastNotes.trim() || undefined,
      })
      const afterCommitted = studyService.getTotalStudySecondsForCycleDates(affectedCycleDates, cycleConfig)
      const actualNetSeconds = Math.max(0, afterCommitted - beforeCommitted)
      setPastModalOpen(false)
      setPastTitle('')
      setPastNotes('')
      setPastError('')
      setConfirmZeroNetCredit(false)
      const netMins = Math.round(actualNetSeconds / 60)
      const reqMins = Math.round(built.durationSeconds / 60)
      if (actualNetSeconds === 0) {
        showNotice(`Logged ${formatDurationLabel(reqMins)} (+0m net credit — fully overlapped existing Study time)`)
      } else if (netMins < reqMins) {
        showNotice(`Logged ${formatDurationLabel(reqMins)} (+${formatDurationLabel(netMins)} net Study credit; ${formatDurationLabel(reqMins - netMins)} overlapped/excluded)`)
      } else {
        showNotice(`Added study session: ${formatDurationLabel(reqMins)} (+${formatDurationLabel(netMins)} net credit)`)
      }
    } catch (err: any) {
      setPastError(err.message || 'Failed to save past study session.')
    }
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingSession) return
    const totalMinutes = (Number(editHours) || 0) * 60 + (Number(editMins) || 0)
    if (totalMinutes <= 0 || totalMinutes > 1440) {
      setEditError('Session duration must be between 1 minute and 24 hours.')
      return
    }

    try {
      await updateManualSession(editingSession.id, {
        title: editTitle.trim() || editingSession.title,
        notes: editNotes.trim() || undefined,
        durationSeconds: totalMinutes * 60,
      })
      setEditingSession(null)
      setEditError('')
      showNotice(`Study session updated (${formatDurationLabel(totalMinutes)})`)
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'Failed to update Study session.')
    }
  }

  const handleDeleteSession = async (id: string) => {
    try {
      await deleteManualSession(id)
      showNotice('Study session deleted')
    } catch (err: unknown) {
      showNotice(err instanceof Error ? err.message : 'Cannot delete this Study session.')
    }
  }

  const handleAddResource = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newResName.trim()
    if (!clean) {
      setResError('Enter an application or website name.')
      return
    }
    const isDomain = clean.includes('.') && !clean.endsWith('.exe') && !clean.endsWith('.bat') && !clean.endsWith('.cmd')
    const finalType = isDomain ? 'Website' : newResType
    addResource(clean, finalType, newResCategory)
    setNewResName('')
    setResourceModalOpen(false)
    setResError('')
    showNotice(`Added study resource: ${clean}`)
  }

  const handleSaveGoals = (e: React.FormEvent) => {
    e.preventDefault()
    if (currentDailyTotalMinutes <= 0 || currentDailyTotalMinutes > 1440) {
      setGoalError('Daily study goal must be between 1 minute and 24 hours.')
      return
    }
    if (currentWeeklyTotalMinutes <= 0 || currentWeeklyTotalMinutes > 10080) {
      setGoalError('Weekly study goal must be between 1 minute and 168 hours.')
      return
    }

    updateGoals({
      dailyGoalSeconds: currentDailyTotalMinutes * 60,
      weeklyGoalSeconds: currentWeeklyTotalMinutes * 60,
    })
    setGoalSettingsOpen(false)
    setGoalError('')
    showNotice(
      `Study goals updated (${formatGoalDuration(dailyHours, dailyMins)} daily / ${formatGoalDuration(weeklyHours, weeklyMins)} weekly)`
    )
  }

  return (
    <>
      <PageIntro
        eyebrow="Dedicated learning"
        title="Master your craft through focused study"
        description="Track automatic learning resources, run manual study timers, and monitor goals without double-counting your time."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {notice && (
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] bg-[var(--soft-accent)] px-3 py-1.5 rounded-xl border border-[var(--border)]">
                <Check className="size-3.5" /> {notice}
              </span>
            )}
            <button
              onClick={openGoalModal}
              className="secondary-button text-xs font-semibold h-10 px-3.5 flex items-center gap-1.5 border border-[var(--border)] rounded-xl bg-[var(--card)] hover:bg-[var(--hover)] text-[var(--text)] transition"
              type="button"
            >
              <Sliders className="size-3.5 text-[var(--accent)]" /> Configure goals
            </button>
            <button
              onClick={openPastSessionModal}
              className="primary-button w-full sm:w-auto"
              type="button"
            >
              <Plus className="size-4" /> Add past session
            </button>
          </div>
        }
      />

      {/* Goal Configuration Modal */}
      {goalSettingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeGoalModal()
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="configure-goals-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div id="configure-goals-title" className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
                <Sliders className="size-4 text-[var(--accent)]" /> Configure Study Goals
              </div>
              <button
                type="button"
                onClick={closeGoalModal}
                className="text-[var(--muted)] hover:text-[var(--text)] p-1 rounded-lg hover:bg-[var(--hover)] transition"
                aria-label="Close dialog"
              >
                <X className="size-4" />
              </button>
            </div>

            {goalError && (
              <div className="mt-3 rounded-lg bg-rose-500/10 p-2.5 text-xs text-rose-400 border border-rose-500/20" role="alert">
                {goalError}
              </div>
            )}

            <form onSubmit={handleSaveGoals} className="mt-4 space-y-4">
              {/* Daily Study Goal Section */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
                    <Target className="size-3.5 text-[var(--accent)]" /> Daily Study Goal
                  </span>
                  <span className="text-xs font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-2.5 py-0.5 rounded-md border border-[var(--border)]">
                    {formatGoalDuration(dailyHours, dailyMins)}
                  </span>
                </div>

                {/* Daily Presets */}
                <div>
                  <div className="text-[11px] font-medium text-[var(--muted)] mb-1.5">Quick Presets</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { label: '1 hr', mins: 60 },
                      { label: '2 hr', mins: 120 },
                      { label: '3 hr', mins: 180 },
                      { label: '4 hr', mins: 240 },
                    ].map((p) => {
                      const isActive = currentDailyTotalMinutes === p.mins
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => applyDailyPreset(p.mins)}
                          className={`rounded-lg border py-1.5 text-xs font-semibold transition ${isActive
                            ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)] shadow-sm'
                            : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                            }`}
                          aria-label={`Set daily study goal to ${p.label}`}
                        >
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Exact Numeric Hours and Minutes */}
                <div>
                  <div className="text-[11px] font-medium text-[var(--muted)] mb-1.5">Exact Custom Duration</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="daily-goal-hours" className="text-[10px] text-[var(--muted)] block mb-1">
                        Hours (0 - 24)
                      </label>
                      <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)] transition">
                        <input
                          id="daily-goal-hours"
                          type="number"
                          min="0"
                          max="24"
                          value={dailyHours}
                          onChange={(e) => handleDailyHoursChange(e.target.value)}
                          onBlur={() => {
                            if (dailyHours === '') setDailyHours(0)
                          }}
                          className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                          aria-label="Daily study goal hours"
                        />
                        <span className="text-[11px] font-medium text-[var(--muted)] ml-1">hr</span>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="daily-goal-minutes" className="text-[10px] text-[var(--muted)] block mb-1">
                        Minutes (0 - 59)
                      </label>
                      <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)] transition">
                        <input
                          id="daily-goal-minutes"
                          type="number"
                          min="0"
                          max="59"
                          value={dailyMins}
                          onChange={(e) => handleDailyMinsChange(e.target.value)}
                          onBlur={() => {
                            if (dailyMins === '') setDailyMins(0)
                          }}
                          className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                          aria-label="Daily study goal minutes"
                        />
                        <span className="text-[11px] font-medium text-[var(--muted)] ml-1">min</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Synchronized Slider */}
                <div>
                  <div className="flex justify-between items-center text-[10px] text-[var(--muted)] mb-1">
                    <span>Slider adjust</span>
                    <span>Max {formatDurationLabel(dailySliderMax)}</span>
                  </div>
                  <input
                    id="daily-goal-slider"
                    type="range"
                    min="0"
                    max={dailySliderMax}
                    step="1"
                    value={Math.min(dailySliderMax, currentDailyTotalMinutes)}
                    onChange={(e) => handleDailySliderChange(Number(e.target.value))}
                    className="w-full accent-[var(--accent)] cursor-pointer"
                    aria-label="Daily study goal slider"
                  />
                  <div className="flex justify-between text-[10px] text-[var(--muted)] mt-0.5">
                    <span>0 min</span>
                    <span>{formatDurationLabel(Math.round(dailySliderMax / 4))}</span>
                    <span>{formatDurationLabel(Math.round(dailySliderMax / 2))}</span>
                    <span>{formatDurationLabel(Math.round((dailySliderMax * 3) / 4))}</span>
                    <span>{formatDurationLabel(dailySliderMax)}</span>
                  </div>
                </div>
              </div>

              {/* Weekly Study Goal Section */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
                    <BookOpen className="size-3.5 text-[var(--accent)]" /> Weekly Study Goal
                  </span>
                  <span className="text-xs font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-2.5 py-0.5 rounded-md border border-[var(--border)]">
                    {formatGoalDuration(weeklyHours, weeklyMins)}
                  </span>
                </div>

                {/* Weekly Presets */}
                <div>
                  <div className="text-[11px] font-medium text-[var(--muted)] mb-1.5">Quick Presets</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { label: '5 hr', mins: 300 },
                      { label: '10 hr', mins: 600 },
                      { label: '15 hr', mins: 900 },
                      { label: '20 hr', mins: 1200 },
                    ].map((p) => {
                      const isActive = currentWeeklyTotalMinutes === p.mins
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => applyWeeklyPreset(p.mins)}
                          className={`rounded-lg border py-1.5 text-xs font-semibold transition ${isActive
                            ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)] shadow-sm'
                            : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                            }`}
                          aria-label={`Set weekly study goal to ${p.label}`}
                        >
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Exact Numeric Hours and Minutes */}
                <div>
                  <div className="text-[11px] font-medium text-[var(--muted)] mb-1.5">Exact Custom Duration</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="weekly-goal-hours" className="text-[10px] text-[var(--muted)] block mb-1">
                        Hours (0 - 168)
                      </label>
                      <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)] transition">
                        <input
                          id="weekly-goal-hours"
                          type="number"
                          min="0"
                          max="168"
                          value={weeklyHours}
                          onChange={(e) => handleWeeklyHoursChange(e.target.value)}
                          onBlur={() => {
                            if (weeklyHours === '') setWeeklyHours(0)
                          }}
                          className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                          aria-label="Weekly study goal hours"
                        />
                        <span className="text-[11px] font-medium text-[var(--muted)] ml-1">hr</span>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="weekly-goal-minutes" className="text-[10px] text-[var(--muted)] block mb-1">
                        Minutes (0 - 59)
                      </label>
                      <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)] transition">
                        <input
                          id="weekly-goal-minutes"
                          type="number"
                          min="0"
                          max="59"
                          value={weeklyMins}
                          onChange={(e) => handleWeeklyMinsChange(e.target.value)}
                          onBlur={() => {
                            if (weeklyMins === '') setWeeklyMins(0)
                          }}
                          className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                          aria-label="Weekly study goal minutes"
                        />
                        <span className="text-[11px] font-medium text-[var(--muted)] ml-1">min</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Synchronized Slider */}
                <div>
                  <div className="flex justify-between items-center text-[10px] text-[var(--muted)] mb-1">
                    <span>Slider adjust</span>
                    <span>Max {formatDurationLabel(weeklySliderMax)}</span>
                  </div>
                  <input
                    id="weekly-goal-slider"
                    type="range"
                    min="0"
                    max={weeklySliderMax}
                    step="1"
                    value={Math.min(weeklySliderMax, currentWeeklyTotalMinutes)}
                    onChange={(e) => handleWeeklySliderChange(Number(e.target.value))}
                    className="w-full accent-[var(--accent)] cursor-pointer"
                    aria-label="Weekly study goal slider"
                  />
                  <div className="flex justify-between text-[10px] text-[var(--muted)] mt-0.5">
                    <span>0 hr</span>
                    <span>{formatDurationLabel(Math.round(weeklySliderMax / 4))}</span>
                    <span>{formatDurationLabel(Math.round(weeklySliderMax / 2))}</span>
                    <span>{formatDurationLabel(Math.round((weeklySliderMax * 3) / 4))}</span>
                    <span>{formatDurationLabel(weeklySliderMax)}</span>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex justify-end gap-2 pt-3 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={closeGoalModal}
                  className="rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition"
                >
                  Cancel
                </button>
                <button type="submit" className="primary-button h-9 px-4 text-xs font-semibold">
                  Save goals
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Past Session Modal */}
      {pastModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div className="text-sm font-bold text-[var(--text)]">Log Past Study Session</div>
              <button onClick={() => setPastModalOpen(false)} className="text-[var(--muted)] hover:text-[var(--text)]">
                <X className="size-4" />
              </button>
            </div>
            {pastError && (
              <div className="mt-3 rounded-lg bg-rose-500/10 p-2.5 text-xs text-rose-400">
                {pastError}
              </div>
            )}
            <form onSubmit={handleAddPastSession} className="mt-4 space-y-4">
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Topic / Material</label>
                <input
                  value={pastTitle}
                  onChange={(e) => setPastTitle(e.target.value)}
                  placeholder="e.g. Algorithms Chapter 3, Linear Algebra, AWS SAA"
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="text-xs font-semibold text-[var(--text)] block mb-1">Session Date</label>
                  <input
                    type="date"
                    max={toLocalDateInputValue(new Date())}
                    value={pastDate}
                    onChange={(e) => { setPastDate(e.target.value); setConfirmZeroNetCredit(false); setPastError('') }}
                    className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[var(--text)] block mb-1">Start Time</label>
                  <input
                    type="time"
                    value={pastStartTime}
                    onChange={(e) => {
                      const val = e.target.value
                      setPastStartTime(val)
                      setPastTimeAnchor('start')
                      syncPastEndFromStartAndDuration(val, Math.max(1, pastDurationMinutes || 45))
                      setConfirmZeroNetCredit(false)
                      setPastError('')
                    }}
                    className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                    aria-label="Past session start time"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[var(--text)] block mb-1">End Time</label>
                  <input
                    type="time"
                    value={pastEndTime}
                    onChange={(e) => {
                      const val = e.target.value
                      setPastEndTime(val)
                      setPastTimeAnchor('end')
                      const [sh, sm] = pastStartTime.split(':').map(Number)
                      const [eh, em] = val.split(':').map(Number)
                      if (Number.isFinite(sh) && Number.isFinite(sm) && Number.isFinite(eh) && Number.isFinite(em)) {
                        let diff = (eh * 60 + em) - (sh * 60 + sm)
                        if (diff <= 0) diff += 1440
                        setPastHours(Math.floor(diff / 60))
                        setPastMins(diff % 60)
                      }
                      setConfirmZeroNetCredit(false)
                      setPastError('')
                    }}
                    className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                    aria-label="Past session end time"
                  />
                </div>
              </div>

              {/* Custom Duration Section */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
                    <Clock className="size-3.5 text-[var(--accent)]" /> Duration
                  </label>
                  <span className="text-xs font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-2.5 py-0.5 rounded-md border border-[var(--border)]">
                    {formatDurationLabel(pastDurationMinutes)}
                  </span>
                </div>

                {/* Duration Presets */}
                <div>
                  <div className="text-[11px] font-medium text-[var(--muted)] mb-1.5">Quick Presets</div>
                  <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                    {[
                      { label: '25m', mins: 25 },
                      { label: '45m', mins: 45 },
                      { label: '1 hr', mins: 60 },
                      { label: '1.5 hr', mins: 90 },
                      { label: '2 hr', mins: 120 },
                      { label: '3 hr', mins: 180 },
                      { label: '4 hr', mins: 240 },
                    ].map((p) => {
                      const isActive = pastDurationMinutes === p.mins
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => applyPastPreset(p.mins)}
                          className={`rounded-lg border py-1.5 text-xs font-semibold transition ${isActive
                            ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)] shadow-xs'
                            : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                            }`}
                        >
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Exact Numeric Hours & Minutes */}
                <div>
                  <div className="text-[11px] font-medium text-[var(--muted)] mb-1.5">Exact Custom Duration</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] text-[var(--muted)] block mb-1">Hours (0 - 24)</label>
                      <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)]">
                        <input
                          type="number"
                          min="0"
                          max="24"
                          value={pastHours}
                          onChange={(e) => {
                            const val = e.target.value
                            if (val === '') {
                              setPastHours('')
                            } else {
                              const n = parseInt(val, 10)
                              if (!isNaN(n)) {
                                const clamped = Math.max(0, Math.min(24, n))
                                setPastHours(clamped)
                                syncPastStartFromEndAndDuration(pastEndTime, clamped * 60 + (Number(pastMins) || 0))
                              }
                            }
                            setConfirmZeroNetCredit(false)
                            setPastError('')
                          }}
                          onBlur={() => {
                            if (pastHours === '') setPastHours(0)
                          }}
                          className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                          aria-label="Past session duration hours"
                        />
                        <span className="text-[11px] font-medium text-[var(--muted)] ml-1">hr</span>
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] text-[var(--muted)] block mb-1">Minutes (0 - 59)</label>
                      <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)]">
                        <input
                          type="number"
                          min="0"
                          max="59"
                          value={pastMins}
                          onChange={(e) => {
                            const val = e.target.value
                            if (val === '') {
                              setPastMins('')
                            } else {
                              const n = parseInt(val, 10)
                              if (!isNaN(n)) {
                                const clamped = Math.max(0, Math.min(59, n))
                                setPastMins(clamped)
                                syncPastStartFromEndAndDuration(pastEndTime, (Number(pastHours) || 0) * 60 + clamped)
                              }
                            }
                            setConfirmZeroNetCredit(false)
                            setPastError('')
                          }}
                          onBlur={() => {
                            if (pastMins === '') setPastMins(0)
                          }}
                          className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                          aria-label="Past session duration minutes"
                        />
                        <span className="text-[11px] font-medium text-[var(--muted)] ml-1">min</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {pastIntervalPreview && pastIntervalPreview.preview.overlappedOrExcludedSeconds > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1.5">
                  <div className="font-semibold">
                    Overlap / Exclusion Notice: +{formatDurationLabel(Math.round(pastIntervalPreview.preview.netAddedSeconds / 60))} net Study credit out of {formatDurationLabel(Math.round(pastIntervalPreview.preview.requestedSeconds / 60))} requested
                  </div>
                  {pastIntervalPreview.preview.overlappingSessions.length > 0 && (
                    <div className="text-[11px] opacity-90">
                      Overlaps: {pastIntervalPreview.preview.overlappingSessions.slice(0, 3).map((s) => `${s.title} (${toLocalTimeInputValue(new Date(s.startTime))}–${toLocalTimeInputValue(new Date(s.endTime))})`).join(', ')}
                    </div>
                  )}
                  {pastIntervalPreview.preview.netAddedSeconds === 0 && (
                    <label className="flex items-center gap-2 pt-1 text-[11px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmZeroNetCredit}
                        onChange={(e) => { setConfirmZeroNetCredit(e.target.checked); setPastError('') }}
                      />
                      <span>I understand +0m net Study time will be added and want to log this record anyway.</span>
                    </label>
                  )}
                </div>
              )}

              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Key Takeaways / Notes (Optional)</label>
                <textarea
                  value={pastNotes}
                  onChange={(e) => setPastNotes(e.target.value)}
                  placeholder="Summarize what you learned or topics to revisit..."
                  rows={3}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] p-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] resize-none"
                />
              </div>

              <div className="mt-5 flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setPastModalOpen(false)}
                  className="rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)]"
                >
                  Cancel
                </button>
                <button type="submit" className="primary-button h-9 px-4 text-xs font-semibold">
                  Record session
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Session Modal */}
      {editingSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div className="text-sm font-bold text-[var(--text)]">Edit Study Session</div>
              <button onClick={() => setEditingSession(null)} className="text-[var(--muted)] hover:text-[var(--text)]">
                <X className="size-4" />
              </button>
            </div>
            {editError && (
              <div className="mt-3 rounded-lg bg-rose-500/10 p-2.5 text-xs text-rose-400">
                {editError}
              </div>
            )}
            <form onSubmit={handleSaveEdit} className="mt-4 space-y-4">
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Session Title</label>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  autoFocus
                />
              </div>

              {/* Edit Duration Section */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
                    <Clock className="size-3.5 text-[var(--accent)]" /> Duration
                  </label>
                  <span className="text-xs font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-2.5 py-0.5 rounded-md border border-[var(--border)]">
                    {formatDurationLabel(editDurationMinutes)}
                  </span>
                </div>

                {/* Edit Presets */}
                <div>
                  <div className="text-[11px] font-medium text-[var(--muted)] mb-1.5">Quick Presets</div>
                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                    {[
                      { label: '25m', mins: 25 },
                      { label: '45m', mins: 45 },
                      { label: '1 hr', mins: 60 },
                      { label: '1.5 hr', mins: 90 },
                      { label: '2 hr', mins: 120 },
                      { label: '3 hr', mins: 180 },
                    ].map((p) => {
                      const isActive = editDurationMinutes === p.mins
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => applyEditPreset(p.mins)}
                          className={`rounded-lg border py-1.5 text-xs font-semibold transition ${isActive
                            ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)] shadow-xs'
                            : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                            }`}
                        >
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Direct Custom Numeric Hours & Minutes */}
                <div>
                  <div className="text-[11px] font-medium text-[var(--muted)] mb-1.5">Exact Custom Duration</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] text-[var(--muted)] block mb-1">Hours (0 - 24)</label>
                      <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)]">
                        <input
                          type="number"
                          min="0"
                          max="24"
                          value={editHours}
                          onChange={(e) => {
                            const val = e.target.value
                            if (val === '') {
                              setEditHours('')
                            } else {
                              const n = parseInt(val, 10)
                              if (!isNaN(n)) setEditHours(Math.max(0, Math.min(24, n)))
                            }
                            setEditError('')
                          }}
                          onBlur={() => {
                            if (editHours === '') setEditHours(0)
                          }}
                          className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                          aria-label="Edit session duration hours"
                        />
                        <span className="text-[11px] font-medium text-[var(--muted)] ml-1">hr</span>
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] text-[var(--muted)] block mb-1">Minutes (0 - 59)</label>
                      <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)]">
                        <input
                          type="number"
                          min="0"
                          max="59"
                          value={editMins}
                          onChange={(e) => {
                            const val = e.target.value
                            if (val === '') {
                              setEditMins('')
                            } else {
                              const n = parseInt(val, 10)
                              if (!isNaN(n)) setEditMins(Math.max(0, Math.min(59, n)))
                            }
                            setEditError('')
                          }}
                          onBlur={() => {
                            if (editMins === '') setEditMins(0)
                          }}
                          className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                          aria-label="Edit session duration minutes"
                        />
                        <span className="text-[11px] font-medium text-[var(--muted)] ml-1">min</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Notes</label>
                <textarea
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  rows={3}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] p-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] resize-none"
                />
              </div>

              <div className="mt-5 flex justify-between items-center gap-2 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => {
                    handleDeleteSession(editingSession.id)
                    setEditingSession(null)
                  }}
                  className="flex items-center gap-1.5 text-xs text-rose-400 hover:bg-rose-500/10 px-2.5 py-1.5 rounded-lg transition"
                >
                  <Trash2 className="size-3.5" /> Discard
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingSession(null)}
                    className="rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)]"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="primary-button h-9 px-4 text-xs font-semibold">
                    Save changes
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Resource Modal */}
      {resourceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div className="text-sm font-bold text-[var(--text)]">Designate Study Resource</div>
              <button onClick={() => setResourceModalOpen(false)} className="text-[var(--muted)] hover:text-[var(--text)]">
                <X className="size-4" />
              </button>
            </div>
            {resError && (
              <div className="mt-3 rounded-lg bg-rose-500/10 p-2.5 text-xs text-rose-400">
                {resError}
              </div>
            )}
            <form onSubmit={handleAddResource} className="mt-4 space-y-4">
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Target Type</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setNewResType('Application')}
                    className={`flex items-center justify-center gap-2 rounded-xl border p-2.5 text-xs font-semibold transition cursor-pointer ${
                      newResType === 'Application'
                        ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)]'
                        : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Laptop className="size-4" /> Application
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewResType('Website')}
                    className={`flex items-center justify-center gap-2 rounded-xl border p-2.5 text-xs font-semibold transition cursor-pointer ${
                      newResType === 'Website'
                        ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)]'
                        : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Globe2 className="size-4" /> Website domain
                  </button>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Resource Name / Domain</label>
                <input
                  value={newResName}
                  onChange={(e) => {
                    setNewResName(e.target.value)
                    if (resError) setResError('')
                  }}
                  placeholder={newResType === 'Application' ? 'e.g. Anki, Obsidian, VS Code, Xcode' : 'e.g. leetcode.com, coursera.org, edx.org'}
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  autoFocus
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Subject Area / Category</label>
                <input
                  value={newResCategory}
                  onChange={(e) => setNewResCategory(e.target.value)}
                  placeholder="e.g. Online Course, Flashcards, Coding, Research"
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </div>

              <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                Study resources automatically contribute verified learning time to your study metrics and your unified productivity breakdown.
              </p>

              <div className="mt-5 flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setResourceModalOpen(false)}
                  className="rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] cursor-pointer"
                >
                  Cancel
                </button>
                <button type="submit" className="primary-button h-9 px-4 text-xs font-semibold cursor-pointer">
                  Enable resource
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pending Reviews Alert Banner */}
      {legacyPausedTimer && (
        <section className="panel border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="grid size-8 place-items-center rounded-lg bg-amber-500/20 text-amber-400 shrink-0">
              <AlertCircle className="size-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-[var(--text)]">
                Legacy paused timer detected: &quot;{legacyPausedTimer.title}&quot; ({formatDurationSeconds(legacyPausedTimer.accumulatedSeconds)})
              </div>
              <div className="text-[11px] text-[var(--muted)]">
                Pausing is no longer supported. End &amp; review the recorded interval or discard it explicitly.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                await resolveLegacyPausedTimer('discard')
                showNotice('Legacy paused timer discarded')
              }}
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-400 hover:bg-rose-500/20 transition cursor-pointer"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={async () => {
                const res = await resolveLegacyPausedTimer('end_and_review')
                if (res && res.length > 0) {
                  setReviewModalReadOnly(false)
                  setReviewModalSessions(res)
                }
              }}
              className="primary-button h-8 px-3.5 text-xs font-semibold cursor-pointer"
            >
              End &amp; Review
            </button>
          </div>
        </section>
      )}

      {pendingReviews.length > 0 && (
        <section className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="grid size-8 place-items-center rounded-lg bg-amber-500/20 text-amber-400 shrink-0">
              <AlertCircle className="size-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-[var(--text)]">
                {pendingReviews.length} study {pendingReviews.length === 1 ? 'session requires' : 'sessions require'} review
              </div>
              <div className="text-[11px] text-[var(--muted)]">
                Unreviewed sessions are excluded from official study time until you review deductions and confirm.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openReviewForSession(pendingReviews[0], false)}
            className="primary-button h-8 px-3.5 text-xs font-semibold shrink-0 cursor-pointer"
          >
            Review {pendingReviews.length === 1 ? 'session' : 'sessions'}
          </button>
        </section>
      )}

      {/* 5 Top Metric Cards */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <MiniMetric
          label="Today's study time"
          value={formatDurationSeconds(summary.totalTodaySeconds)}
          note="Authoritative union · Metric C"
          icon={GraduationCap}
        />
        <MiniMetric
          label="Study resources screen"
          value={formatDurationSeconds(summary.studyResourcesScreenSeconds ?? 0)}
          note="Verified apps/sites · Metric A"
          icon={Laptop}
        />
        <MiniMetric
          label="Reviewed manual study"
          value={formatDurationSeconds(summary.reviewedManualStudySeconds ?? 0)}
          note="Confirmed timer/offline · Metric B"
          icon={BookOpen}
        />
        <MiniMetric
          label="Daily goal progress"
          value={`${summary.dailyGoalProgressPercent}%`}
          note={summary.remainingDailySeconds > 0 ? `${formatDurationSeconds(summary.remainingDailySeconds)} remaining` : 'Daily goal achieved!'}
          icon={Target}
        />
        <MiniMetric
          label="Study streak"
          value={`${summary.streakDays} ${summary.streakDays === 1 ? 'day' : 'days'}`}
          note={(() => {
            const st = resolveCumulativeStreakDisplayState({
              streakDays: summary.currentContinuousStreakDays ?? summary.streakDays,
              bestStreakDays: summary.bestStreakDays ?? 0,
              streakStage: summary.currentStage ?? summary.streakStage,
              nextMilestoneDays: summary.nextStageTarget ?? summary.nextStreakMilestone,
              progressPercent: summary.streakProgressPercent,
            })
            return st.isMaxStage
              ? `Stage ${st.currentStage} · ${st.progressLabel}`
              : `Stage ${st.currentStage} · ${st.progressLabel} (${st.remainingLabel})`
          })()}
          icon={Flame}
        />
      </section>

      {/* Middle Section: Goal Overview Card & Study Resources Management */}
      <section className="mt-4 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        {/* Goal Overview Card */}
        <div className="gradient-bg min-w-0 rounded-2xl p-5 sm:p-6 text-white flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs text-white/75 font-semibold">
                <Target className="size-4" /> DAILY TARGET
              </div>
              <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-bold">
                {formatDurationSeconds(goals.dailyGoalSeconds)}
              </span>
            </div>

            <div className="mt-4">
              <div className="text-3xl sm:text-4xl font-bold tracking-tight">
                {summary.dailyGoalProgressPercent}%
              </div>
              <div className="mt-1 text-xs text-white/75">
                {summary.remainingDailySeconds > 0
                  ? `${formatDurationSeconds(summary.remainingDailySeconds)} left to complete your daily baseline.`
                  : 'Congratulations! You have reached your study goal today.'}
              </div>
              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/20">
                <div
                  className="h-full bg-white rounded-full transition-all duration-500"
                  style={{ width: `${Math.min(100, summary.dailyGoalProgressPercent)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-white/15 pt-4 text-xs">
            <div>
              <div className="text-white/70">Weekly progress</div>
              <div className="text-base font-bold mt-0.5">{summary.weeklyGoalProgressPercent}%</div>
              <div className="text-[10px] text-white/70">{formatDurationSeconds(summary.weeklyDurationSeconds)} logged</div>
            </div>
            {(() => {
              const st = resolveCumulativeStreakDisplayState({
                streakDays: summary.currentContinuousStreakDays ?? summary.streakDays,
                bestStreakDays: summary.bestStreakDays ?? 0,
                streakStage: summary.currentStage ?? summary.streakStage,
                nextMilestoneDays: summary.nextStageTarget ?? summary.nextStreakMilestone,
                progressPercent: summary.streakProgressPercent,
              })
              return (
                <div>
                  <div className="flex items-center justify-between text-white/75">
                    <span>Streak</span>
                    <span className="font-semibold text-white">Stage {st.currentStage}</span>
                  </div>
                  <div className="text-base font-bold mt-0.5 flex items-center gap-1.5 tabular-nums">
                    <EvolvingFlame stage={st.currentStage} streak={st.cumulativeDays} size="sm" />
                    <span>{st.cumulativeDays} {st.cumulativeDays === 1 ? 'day' : 'days'}</span>
                  </div>
                  <div className="text-[10px] text-white/85 mt-0.5 tabular-nums">
                    {st.progressLabel}
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-white/75 tabular-nums">
                    <span>{st.remainingLabel}</span>
                    {st.bestStreakDays > 0 && <span>Best: {st.bestStreakDays}d</span>}
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                    <div
                      className="h-full bg-white rounded-full transition-all duration-500"
                      style={{ width: `${st.progressPercent}%` }}
                    />
                  </div>
                </div>
              )
            })()}
          </div>
        </div>

        {/* Study Resources Management */}
        <div className="card min-w-0 p-4 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
              <div>
                <div className="section-title">Designated study resources</div>
                <div className="text-xs text-[var(--muted)] mt-1">
                  Toggle apps & sites that automatically count as study time
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    value={resourceSearch}
                    onChange={(e) => setResourceSearch(e.target.value)}
                    placeholder="Search resources…"
                    className="h-8.5 w-full sm:w-36 rounded-xl border border-[var(--border)] bg-[var(--hover)] pl-8 pr-2.5 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <button
                  onClick={() => setResourceModalOpen(true)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] text-xs font-semibold text-[var(--text)] hover:bg-[var(--hover)] hover:border-[var(--accent)] transition shrink-0 cursor-pointer"
                  type="button"
                >
                  <Plus className="size-3.5 text-[var(--accent)]" /> Add resource
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-2 max-h-[380px] overflow-y-auto no-scrollbar pr-0.5">
              {filteredResources.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl space-y-2">
                  <div>No study resources match your search.</div>
                  <button
                    type="button"
                    onClick={() => setResourceModalOpen(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    <Plus className="size-3.5" /> Designate a new study resource
                  </button>
                </div>
              ) : (
                filteredResources.map((res) => {
                  const Icon = res.type === 'Application' ? Laptop : Globe2
                  return (
                    <div
                      key={res.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-3 text-xs transition hover:bg-[var(--hover)]/70"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="grid size-8 place-items-center rounded-lg bg-[var(--soft-accent)] text-[var(--accent)] shrink-0">
                          <Icon className="size-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-[var(--text)] truncate">{res.name}</div>
                          <div className="text-[10px] text-[var(--muted)]">{res.category} · {res.type}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          res.isStudyEnabled
                            ? 'bg-emerald-500/10 text-emerald-400'
                            : 'bg-zinc-500/10 text-[var(--muted)]'
                        }`}>
                          {res.isStudyEnabled ? 'Counts as Study' : 'Not Study'}
                        </span>
                        <Toggle
                          checked={res.isStudyEnabled}
                          onChange={() => toggleResource(res.id, !res.isStudyEnabled)}
                          label={`Toggle ${res.name} as study`}
                        />
                        <button
                          type="button"
                          onClick={() => handleDeleteResource(res.id, res.name)}
                          title={`Remove ${res.name} from study resources`}
                          aria-label={`Remove ${res.name}`}
                          className="p-1.5 text-[var(--muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--soft-accent)] p-3 text-xs text-[var(--muted)]">
            <div className="font-semibold text-[var(--text)] mb-0.5 flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-[var(--accent)]" /> Authoritative Study Classification
            </div>
            Marking an application or domain as Study sets its authoritative classification across Daybit. Study time is tracked in your Study Dashboard and seamlessly reflected in your Overview Productivity Breakdown without double-counting.
          </div>
        </div>
      </section>

      {/* Bottom Section: Active Stopwatch Card & Study Session History */}
      <section className="mt-4 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        {/* Live Study Stopwatch & Timed Focus Session */}
        <div className="card min-w-0 p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="section-title">
                  {activeTimer.isRunning
                    ? (activeTimer.targetDurationSeconds ? 'Timed focus session' : 'Manual study stopwatch')
                    : 'Study timer & stopwatch'}
                </div>
                {activeTimer.isRunning && (
                  <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${activeTimer.isPaused ? 'bg-amber-400/15 text-amber-400' : 'bg-emerald-400/15 text-emerald-400 animate-pulse'
                    }`}>
                    <span className="size-1.5 rounded-full bg-current" />
                    {activeTimer.isPaused ? 'Paused' : 'Recording'}
                  </span>
                )}
                {activeTimer.isRunning && activeTimer.alarmEnabled && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--soft-accent)] text-[var(--accent)] border border-[var(--border)]">
                    <Bell className="size-3" /> Alarm on
                  </span>
                )}
              </div>

              {/* Mode switch when not running */}
              {!activeTimer.isRunning && (
                <div className="flex rounded-lg border border-[var(--border)] bg-[var(--hover)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setTimerMode('stopwatch')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${timerMode === 'stopwatch'
                      ? 'bg-[var(--card)] text-[var(--text)] shadow-xs'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                  >
                    <Clock className="size-3.5" /> Stopwatch
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimerMode('timed')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${timerMode === 'timed'
                      ? 'bg-[var(--card)] text-[var(--text)] shadow-xs'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                  >
                    <Timer className="size-3.5" /> Timed focus
                  </button>
                </div>
              )}
            </div>

            <p className="mt-1 text-xs text-[var(--muted)]">
              {activeTimer.isRunning
                ? (activeTimer.targetDurationSeconds ? 'Focused learning interval with target completion tracking.' : 'Recording open-ended self-guided study time.')
                : timerMode === 'timed'
                  ? 'Set a custom target duration with an optional completion alarm.'
                  : 'Start an open-ended stopwatch for reading textbooks, offline problems, or deep revision.'}
            </p>

            {/* Alarm Triggered Banner */}
            {isAlarmActive && (
              <div className="mt-4 p-4 rounded-xl border border-[var(--accent)] bg-[var(--soft-accent)] flex flex-col sm:flex-row items-center justify-between gap-3 animate-pulse">
                <div className="flex items-center gap-2.5">
                  <div className="grid size-9 place-items-center rounded-lg bg-[var(--accent)] text-white shrink-0">
                    <Bell className="size-5" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[var(--text)]">Target session duration reached!</div>
                    <div className="text-[11px] text-[var(--muted)]">
                      {formatStudyDuration(activeTimer.targetDurationSeconds || 0)} focus session completed.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDismissAlarm}
                    className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs font-semibold text-[var(--text)] hover:bg-[var(--hover)] transition cursor-pointer"
                  >
                    Stop alarm
                  </button>
                  <button
                    type="button"
                    onClick={handleEndTimer}
                    className="primary-button h-8 px-3 text-xs font-semibold cursor-pointer"
                  >
                    End & log
                  </button>
                </div>
              </div>
            )}

            {/* Focus Topic and Timer Display */}
            <div className="my-5 flex flex-col sm:flex-row items-center justify-between gap-4 rounded-2xl bg-[var(--hover)] p-4 sm:p-5 border border-[var(--border)]">
              <div>
                <div className="text-xs font-semibold text-[var(--muted)]">CURRENT FOCUS TOPIC</div>
                <div className="text-lg font-bold text-[var(--text)] mt-0.5">
                  {activeTimer.isRunning ? activeTimer.title : 'Ready to begin study'}
                </div>
                {!activeTimer.isRunning && (
                  <input
                    value={sessionTitleInput}
                    onChange={(e) => setSessionTitleInput(e.target.value)}
                    placeholder="e.g. Distributed consensus revision"
                    className="mt-2 h-8 w-full sm:w-64 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                )}
              </div>
              <div className="text-center sm:text-right shrink-0">
                <StudyLiveTimerClock />
                <div className="text-[10px] text-[var(--muted)] mt-0.5 uppercase tracking-wider font-semibold">
                  {activeTimer.isRunning && activeTimer.targetDurationSeconds
                    ? `Target: ${formatDurationSeconds(activeTimer.targetDurationSeconds)}`
                    : 'Stopwatch Time'}
                </div>
              </div>
            </div>

            {/* Target Progress Bar when in Timed Session */}
            {activeTimer.isRunning && activeTimer.targetDurationSeconds && (
              <StudyLiveTimerProgress targetDurationSeconds={activeTimer.targetDurationSeconds} />
            )}

            {/* Timed Focus Session Configuration when not running */}
            {!activeTimer.isRunning && timerMode === 'timed' && (
              <div className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
                    <Timer className="size-3.5 text-[var(--accent)]" /> Target Duration
                  </span>
                  <span className="text-xs font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-2.5 py-0.5 rounded-md border border-[var(--border)]">
                    {formatDurationLabel((Number(timedHours) || 0) * 60 + (Number(timedMins) || 0))}
                  </span>
                </div>

                {/* Presets */}
                <div className="grid grid-cols-5 gap-1.5">
                  {[
                    { label: '25m', mins: 25 },
                    { label: '45m', mins: 45 },
                    { label: '1 hr', mins: 60 },
                    { label: '1.5 hr', mins: 90 },
                    { label: '2 hr', mins: 120 },
                  ].map((p) => {
                    const currentTotal = (Number(timedHours) || 0) * 60 + (Number(timedMins) || 0)
                    const isActive = currentTotal === p.mins
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setTimedHours(Math.floor(p.mins / 60))
                          setTimedMins(p.mins % 60)
                        }}
                        className={`rounded-lg border py-1.5 text-xs font-semibold transition cursor-pointer ${isActive
                          ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)] shadow-xs'
                          : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                          }`}
                      >
                        {p.label}
                      </button>
                    )
                  })}
                </div>

                {/* Exact Numeric Inputs */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] text-[var(--muted)] block mb-1">Hours (0 - 24)</label>
                    <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)]">
                      <input
                        type="number"
                        min="0"
                        max="24"
                        value={timedHours}
                        onChange={(e) => {
                          const val = e.target.value
                          if (val === '') setTimedHours('')
                          else {
                            const n = parseInt(val, 10)
                            if (!isNaN(n)) setTimedHours(Math.max(0, Math.min(24, n)))
                          }
                        }}
                        onBlur={() => {
                          if (timedHours === '') setTimedHours(0)
                        }}
                        className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                        aria-label="Timed session hours"
                      />
                      <span className="text-[11px] font-medium text-[var(--muted)] ml-1">hr</span>
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] text-[var(--muted)] block mb-1">Minutes (0 - 59)</label>
                    <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 focus-within:border-[var(--accent)]">
                      <input
                        type="number"
                        min="0"
                        max="59"
                        value={timedMins}
                        onChange={(e) => {
                          const val = e.target.value
                          if (val === '') setTimedMins('')
                          else {
                            const n = parseInt(val, 10)
                            if (!isNaN(n)) setTimedMins(Math.max(0, Math.min(59, n)))
                          }
                        }}
                        onBlur={() => {
                          if (timedMins === '') setTimedMins(0)
                        }}
                        className="w-full bg-transparent text-xs font-semibold text-[var(--text)] outline-none"
                        aria-label="Timed session minutes"
                      />
                      <span className="text-[11px] font-medium text-[var(--muted)] ml-1">min</span>
                    </div>
                  </div>
                </div>

                {/* Alarm Options */}
                <div className="border-t border-[var(--border)] pt-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Bell className="size-3.5 text-[var(--accent)]" />
                      <div>
                        <div className="text-xs font-semibold text-[var(--text)]">Completion alarm</div>
                        <div className="text-[10px] text-[var(--muted)]">Play sound when duration is reached</div>
                      </div>
                    </div>
                    <Toggle
                      checked={alarmEnabled}
                      onChange={() => setAlarmEnabled(!alarmEnabled)}
                      label="Enable completion alarm"
                    />
                  </div>

                  {alarmEnabled && (
                    <div className="flex items-center gap-2 pt-1">
                      <select
                        value={alarmSound}
                        onChange={(e) => setAlarmSound(e.target.value as AlarmSoundType)}
                        className="h-8 flex-1 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 text-xs font-medium text-[var(--text)] outline-none"
                      >
                        {ALARM_SOUND_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label} ({opt.description})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => soundService.playAlarm(alarmSound)}
                        className="h-8 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover)] text-xs font-semibold transition flex items-center gap-1 cursor-pointer"
                        title="Preview alarm sound"
                      >
                        <Volume2 className="size-3.5" /> Test
                      </button>
                    </div>
                  )}

                  {/* Honest Background Disclaimer */}
                  <div className="text-[10px] text-[var(--muted)] flex items-start gap-1.5 pt-1">
                    <AlertCircle className="size-3 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      Web Audio tones play when Daybit is active or foregrounded in this window. Operating system background notifications require native platform notification permissions.
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            {!activeTimer.isRunning ? (
              <button
                type="button"
                onClick={handleStartTimer}
                className="primary-button h-10 px-5 flex items-center gap-2 text-xs font-bold cursor-pointer"
              >
                <Play className="size-4" /> {timerMode === 'timed' ? 'Start Timed Session' : 'Start Study'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleEndTimer}
                className="h-10 px-5 flex items-center gap-2 text-xs font-semibold rounded-xl bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/20 transition cursor-pointer"
              >
                <Square className="size-3.5 fill-current" /> End &amp; Log Session
              </button>
            )}
          </div>
        </div>

        {/* Study Activity History */}
        <div className="card min-w-0 p-4 sm:p-6">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
            <div>
              <div className="section-title">Study session history</div>
              <div className="text-xs text-[var(--muted)] mt-1">
                Recent verified learning intervals
              </div>
            </div>
            <span className="text-xs font-semibold text-[var(--muted)] bg-[var(--hover)] px-2.5 py-1 rounded-lg border border-[var(--border)]">
              {sortedSessions.length} {sortedSessions.length === 1 ? 'session' : 'sessions'}
            </span>
          </div>

          <div className="mt-4 space-y-2.5 max-h-[380px] overflow-y-auto no-scrollbar pr-0.5">
            {sortedSessions.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
                No study sessions recorded yet. Start the stopwatch or log a past session.
              </div>
            ) : (
              sortedSessions.slice(0, visibleSessionCount).map((sess) => {
                const resourceName = sess.resourceId ? resourceMap.get(sess.resourceId) : undefined
                const isPending = sess.status === 'pending_review'
                const origin = resolveEffectiveOriginType(sess)
                const isTimer = isTimerOrigin(origin)
                const canDiscard = isPending
                  ? true
                  : isTimer
                    ? canDiscardTimerSession(sess, cycleConfig).allowed
                    : sess.source === 'manual'
                      ? canMutateManualSession(sess, cycleConfig).allowed
                      : false
                const canEdit = !isPending && !isTimer && sess.source === 'manual' && canMutateManualSession(sess, cycleConfig).allowed
                return (
                  <div
                    key={sess.id}
                    className={`group rounded-xl border p-3.5 text-xs transition ${
                      isPending
                        ? 'border-amber-500/40 bg-amber-500/10'
                        : 'border-[var(--border)] bg-[var(--hover)]/30 hover:border-[var(--accent)]/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-[var(--text)] truncate">{sess.title}</span>
                          {isPending && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-400">
                              <Clock className="size-3" /> Pending Review
                            </span>
                          )}
                          {!isPending && (sess.isHistoricallyLocked || (!canEdit && !canDiscard)) && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[var(--hover)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--muted)]">
                              Locked
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--muted)] mt-0.5 flex items-center gap-2">
                          <span>
                            {new Date(sess.startTime).toLocaleDateString([], { month: 'short', day: 'numeric' })}, {new Date(sess.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <span>·</span>
                          <span className="rounded-md bg-[var(--soft-accent)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                            {isTimer ? 'Timer Session' : sess.source === 'manual' ? 'Manual Session' : 'Auto Resource'}
                          </span>
                          {resourceName && (
                            <>
                              <span>·</span>
                              <span>{resourceName}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {isPending ? (
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-amber-400 tabular-nums">
                              {formatDurationSeconds(sess.grossDurationSeconds || sess.durationSeconds)} gross
                            </span>
                            <button
                              type="button"
                              onClick={() => openReviewForSession(sess, false)}
                              className="primary-button h-7 px-2.5 text-[11px] font-semibold cursor-pointer"
                            >
                              Review
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openReviewForSession(sess, true)}
                            className="text-right hover:opacity-80 transition cursor-pointer"
                            title="View Study breakdown details"
                          >
                            <b className="font-bold text-sm text-[var(--text)]">
                              {formatDurationSeconds(sess.durationSeconds)}
                            </b>
                            {sess.grossDurationSeconds && sess.grossDurationSeconds > sess.durationSeconds && (
                              <div className="text-[10px] text-[var(--muted)]">
                                Gross: {formatDurationSeconds(sess.grossDurationSeconds)}
                              </div>
                            )}
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditModal(sess)}
                            className="opacity-0 group-hover:opacity-100 p-1 text-[var(--muted)] hover:text-[var(--accent)] transition cursor-pointer"
                            title="Edit session"
                          >
                            <Edit2 className="size-3.5" />
                          </button>
                        )}
                        {canDiscard && (
                          <button
                            type="button"
                            onClick={() => handleDeleteSession(sess.id)}
                            className="opacity-0 group-hover:opacity-100 p-1 text-[var(--muted)] hover:text-rose-400 transition cursor-pointer"
                            title="Discard session"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {sess.notes && (
                      <p className="mt-2 text-[11px] text-[var(--muted)] leading-relaxed italic border-t border-[var(--border)] pt-2">
                        &quot;{sess.notes}&quot;
                      </p>
                    )}
                  </div>
                )
              })
            )}
            {sortedSessions.length > visibleSessionCount && (
              <div className="pt-2 flex items-center justify-between text-[11px] text-[var(--muted)]">
                <span>Showing {visibleSessionCount} of {sortedSessions.length} sessions</span>
                <button
                  type="button"
                  onClick={() => setVisibleSessionCount((c) => c + 25)}
                  className="rounded-lg border border-[var(--border)] px-2.5 py-1 font-semibold text-[var(--text)] hover:bg-[var(--hover)] transition cursor-pointer"
                >
                  Show more ({Math.min(25, sortedSessions.length - visibleSessionCount)})
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Review & Details Modal */}
      {reviewModalSessions && reviewModalSessions.length > 0 && (
        <StudySessionReviewModal
          sessions={reviewModalSessions}
          readOnly={reviewModalReadOnly}
          canDiscardReadOnly={
            reviewModalReadOnly &&
            reviewModalSessions.length === 1 &&
            (isTimerOrigin(resolveEffectiveOriginType(reviewModalSessions[0]))
              ? canDiscardTimerSession(reviewModalSessions[0], cycleConfig).allowed
              : canMutateManualSession(reviewModalSessions[0], cycleConfig).allowed)
          }
          onConfirm={handleConfirmReview}
          onConfirmBatch={handleConfirmBatchReview}
          onDiscard={handleDiscardPendingReview}
          onDiscardBatch={handleDiscardBatchReview}
          onClose={() => setReviewModalSessions(null)}
          onRefreshPending={refreshPendingSessionReview}
          onCalculateReview={calculateSessionReview}
        />
      )}

      {/* Shared Goal Completion Feedback Toast */}
      <StudyGoalFeedbackBridge summary={summary} goals={goals} activeTimer={activeTimer} />
    </>
  )
}

export default StudyPage

