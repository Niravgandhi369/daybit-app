import { useState, useMemo } from 'react'
import {
  AlertTriangle,
  AppWindow,
  BookOpen,
  Check,
  Edit2,
  Globe2,
  GraduationCap,
  MonitorPlay,
  Plus,
  RotateCcw,
  StopCircle,
  TimerOff,
  Trash2,
  X,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { PageIntro } from '../../components/layout'
import { Toggle } from '../../components/ui'
import { ChartTip } from '../../components/charts'
import { useSettings, useTracking } from '../../state'
import { calculateAxisScale } from '../../core/utils'
import { formatMinutes, formatDurationPrecise } from '../../core/utils/formatters'
import {
  getCycleDateForTimestamp,
  getCycleBounds,
  clipSessionToPeriod,
  isSyntheticAggregate,
  calculateDetailedIdleAccounting,
  type CycleConfig,
  type VerifiableProcessedIdleSession,
} from '../../core/utils/cycle'
import type { PassiveActivityMode, CustomIdleMode, IdleModeResourceType } from '../../core/models'
import { customIdleModeService } from '../../core/services/customIdleModeService'
import {
  findIdleModeConflicts,
  isPresetMode,
  validateModeThreshold,
  validateResourceValue,
} from '../../core/utils/customIdleMode'

export type IdleSessionItem = VerifiableProcessedIdleSession

const idleTimeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
})

export function IdleDetectionPage() {
  const { settings, updateSettings } = useSettings()
  const {
    idleSessions: rawIdleSessions,
    selectedDate,
    period,
    updateIdleSession,
    deleteIdleSession,
    trendData,
    inactivityTrend,
    isLoadingRange,
    rangeError,
    passiveMode,
    clearPassiveMode,
    customIdleModes,
    effectiveIdleResolution,
    activeIdleMode,
  } = useTracking()
  const [editingSession, setEditingSession] = useState<IdleSessionItem | null>(null)
  const [editContextInput, setEditContextInput] = useState('')
  const [visibleIdleCount, setVisibleIdleCount] = useState(25)

  // Custom Idle Modes state
  const [showResetConfirm, setShowResetConfirm] = useState(false)
  const [showAddModeModal, setShowAddModeModal] = useState(false)
  const [newModeName, setNewModeName] = useState('')
  const [newModeThreshold, setNewModeThreshold] = useState('30')
  const [newModeDesc, setNewModeDesc] = useState('')
  const [newModeError, setNewModeError] = useState<string | null>(null)

  const [editingMode, setEditingMode] = useState<CustomIdleMode | null>(null)
  const [editModeName, setEditModeName] = useState('')
  const [editModeThreshold, setEditModeThreshold] = useState('')
  const [editModeDesc, setEditModeDesc] = useState('')
  const [editModeError, setEditModeError] = useState<string | null>(null)

  const [addingResourceModeId, setAddingResourceModeId] = useState<string | null>(null)
  const [newResourceType, setNewResourceType] = useState<IdleModeResourceType>('domain')
  const [newResourceValue, setNewResourceValue] = useState('')
  const [newResourceError, setNewResourceError] = useState<string | null>(null)

  const conflicts = useMemo(() => findIdleModeConflicts(customIdleModes), [customIdleModes])

  const [modeError, setModeError] = useState('')
  const save = async (edit: Promise<unknown>) => {
    setModeError('')
    try { await edit } catch (error) { setModeError(String(error)) }
  }

  const handleCreateMode = async (e: React.FormEvent) => {
    e.preventDefault()
    setNewModeError(null)
    const val = validateModeThreshold(newModeThreshold)
    if (!val.valid) {
      setNewModeError(val.error || 'Invalid threshold minutes.')
      return
    }
    if (!newModeName.trim()) {
      setNewModeError('Please enter a mode name.')
      return
    }

    try {
      await customIdleModeService.createModeAsync(newModeName, val.minutes, newModeDesc)
      setShowAddModeModal(false)
      setNewModeName('')
      setNewModeThreshold('30')
      setNewModeDesc('')
    } catch (err: any) {
      setNewModeError(err.message || 'Failed to create mode.')
    }
  }

  const handleOpenEditMode = (mode: CustomIdleMode) => {
    setEditingMode(mode)
    setEditModeName(mode.name)
    setEditModeThreshold(String(mode.thresholdMinutes))
    setEditModeDesc(mode.description || '')
    setEditModeError(null)
  }

  const handleSaveEditMode = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingMode) return
    setEditModeError(null)
    const val = validateModeThreshold(editModeThreshold)
    if (!val.valid) {
      setEditModeError(val.error || 'Invalid threshold minutes.')
      return
    }
    if (!editModeName.trim()) {
      setEditModeError('Mode name cannot be empty.')
      return
    }

    try {
      await customIdleModeService.updateModeAsync(editingMode.id, {
        name: editModeName.trim(),
        thresholdMinutes: val.minutes,
        description: editModeDesc.trim(),
      })
      setEditingMode(null)
    } catch (err: any) {
      setEditModeError(err.message || 'Failed to update mode.')
    }
  }

  const handleAddResource = async (modeId: string) => {
    setNewResourceError(null)
    try {
      await customIdleModeService.addResource(modeId, newResourceType, newResourceValue)
      setNewResourceValue('')
      setAddingResourceModeId(null)
    } catch (error) { setNewResourceError(String(error)) }
  }

  const cycleConfig = useMemo<CycleConfig>(() => ({
    resetTime: settings.cycleResetTime || '00:00',
    timezone: settings.cycleTimezone || 'auto',
    weekStartDay: settings.weekStartDay || 'monday',
  }), [settings.cycleResetTime, settings.cycleTimezone, settings.weekStartDay])

  const dateFilteredIdleSessions = useMemo(() => {
    const targetCycleDate = getCycleDateForTimestamp(selectedDate.getTime(), cycleConfig)
    const bounds = getCycleBounds(targetCycleDate, cycleConfig)

    // Detailed sessions passed through standard period clipping
    const detailedClipped = rawIdleSessions
      .filter((s) => !isSyntheticAggregate(s))
      .map((s) => clipSessionToPeriod(s, bounds))
      .filter((s): s is typeof s & { durationSeconds: number } => s !== null && (s.durationSeconds || 0) > 0)

    // Synthetic daily aggregates for Basic Mode: matched by targetCycleDate
    // Prevent double-counting: if detailed sessions already exist for this cycle date, do not add synthetic aggregate
    const hasDetailedForDate = detailedClipped.length > 0
    const syntheticMatching = hasDetailedForDate
      ? []
      : rawIdleSessions.filter((s) => {
        if (!isSyntheticAggregate(s)) return false
        const sDate = (s as any).aggregateCycleDate || (s.startTime ? s.startTime.slice(0, 10) : '')
        return sDate === targetCycleDate && (s.durationSeconds || 0) > 0
      })

    return [...detailedClipped, ...syntheticMatching]
  }, [rawIdleSessions, selectedDate, cycleConfig])

  const detailedAccounting = useMemo(() => {
    return calculateDetailedIdleAccounting(dateFilteredIdleSessions)
  }, [dateFilteredIdleSessions])

  const sessions = detailedAccounting.processedSessions
  const isAggregate = dateFilteredIdleSessions.some((s: any) => isSyntheticAggregate(s))

  const handleUpdateStatus = async (id: string, status: IdleSessionItem['status']) => {
    if (id.startsWith('agg_synth_')) return
    await updateIdleSession(id, { status: status as any })
  }

  const handleSaveContext = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingSession || editingSession.isSynthetic || !editContextInput.trim()) return
    await updateIdleSession(editingSession.id, {
      context: editContextInput.trim(),
      status: 'Edited',
    })
    setEditingSession(null)
    setEditContextInput('')
  }

  const handleDeleteSession = async (id: string) => {
    if (id.startsWith('agg_synth_')) return
    await deleteIdleSession(id)
    if (editingSession?.id === id) setEditingSession(null)
  }

  const isDetectionActive = settings.idleDetectionEnabled && !settings.isPaused

  const yScale = useMemo(() => {
    const vals =
      inactivityTrend.points.length > 0
        ? inactivityTrend.points.map((d) => d.totalMinutes)
        : trendData.map((d) => d.idle)
    return calculateAxisScale({
      values: vals,
      targetTickCount: 5,
      baselinePolicy: 'zero',
      integerOnly: true,
      unit: 'min',
      minRange: 30,
    })
  }, [inactivityTrend, trendData])

  return (
    <>
      <PageIntro
        eyebrow="Away & sleep time"
        title="Understand your inactive and sleep periods"
        description="Review awake idle periods, workstation locks (Win + L), and machine sleep intervals. Tune when Daybit considers you away."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {activeIdleMode ? (
              <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-400">
                <span className="size-2 rounded-full bg-emerald-400 animate-pulse" />
                Mode: {activeIdleMode.name} ({effectiveIdleResolution.effectiveThresholdMinutes}m)
              </div>
            ) : passiveMode?.isActive ? (
              <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-400">
                <span className="size-2 rounded-full bg-emerald-400 animate-pulse" />
                Passive Mode: {passiveMode.label}
              </div>
            ) : null}
            <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs font-semibold text-[var(--text)]">
              <TimerOff className={`size-4 ${isDetectionActive ? 'text-[var(--accent)]' : 'text-amber-400'}`} />
              {effectiveIdleResolution.matchType === 'pending' ? 'Awaiting tracker' : isDetectionActive ? `Detection active (${effectiveIdleResolution.effectiveThresholdMinutes}m)` : 'Detection paused'}
            </div>
          </div>
        }
      />

      {/* Reset Confirmation Dialog */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl animate-fade-in">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
                <RotateCcw className="size-4 text-amber-400" />
                Reset All Modes
              </div>
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="text-[var(--muted)] hover:text-[var(--text)] transition"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-4 text-xs font-semibold text-[var(--text)]">
              Reset all custom idle modes to their original defaults?
            </div>
            <p className="mt-2 text-[11px] text-[var(--muted)] leading-relaxed">
              This will restore original preset names, durations, and resource assignments, and remove user-created modes. The separate general Idle threshold slider is not modified.
            </p>
            <div className="mt-6 flex justify-end gap-2 pt-3 border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="rounded-lg border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)] transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  save(customIdleModeService.resetToFactoryDefaultsAsync())
                  setShowResetConfirm(false)
                }}
                className="rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/30 px-4 py-2 text-xs font-bold hover:bg-rose-500/30 transition"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Custom Idle Mode Modal */}
      {showAddModeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl animate-fade-in">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
                <Plus className="size-4 text-[var(--accent)]" />
                Create Custom Idle Mode
              </div>
              <button
                type="button"
                onClick={() => setShowAddModeModal(false)}
                className="text-[var(--muted)] hover:text-[var(--text)] transition"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={handleCreateMode} className="mt-4 space-y-3.5">
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Mode Name</label>
                <input
                  value={newModeName}
                  onChange={(e) => setNewModeName(e.target.value)}
                  placeholder="e.g. Deep Study, Coding Flow, Gaming Session"
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  autoFocus
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">
                  Inactivity Threshold (minutes)
                </label>
                <input
                  type="number"
                  min="1"
                  max="1440"
                  value={newModeThreshold}
                  onChange={(e) => setNewModeThreshold(e.target.value)}
                  placeholder="e.g. 21, 48, 60"
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
                <span className="text-[10px] text-[var(--muted)] mt-1 block">
                  Mark as away after this many minutes of keyboard/mouse inactivity.
                </span>
              </div>
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Description (optional)</label>
                <input
                  value={newModeDesc}
                  onChange={(e) => setNewModeDesc(e.target.value)}
                  placeholder="e.g. Video coursework or lecture streaming"
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </div>
              {newModeError && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/20 p-2 text-xs text-rose-400">
                  {newModeError}
                </div>
              )}
              <div className="mt-5 flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setShowAddModeModal(false)}
                  className="rounded-lg border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)] transition"
                >
                  Cancel
                </button>
                <button type="submit" className="primary-button h-9 px-4 text-xs font-semibold">
                  Create Mode
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Custom Idle Mode Modal */}
      {editingMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl animate-fade-in">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
                <Edit2 className="size-4 text-[var(--accent)]" />
                Edit Idle Mode: {editingMode.name}
              </div>
              <button
                type="button"
                onClick={() => setEditingMode(null)}
                className="text-[var(--muted)] hover:text-[var(--text)] transition"
              >
                <X className="size-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditMode} className="mt-4 space-y-3.5">
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Mode Name</label>
                <input
                  value={editModeName}
                  onChange={(e) => setEditModeName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  autoFocus
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">
                  Inactivity Threshold (minutes)
                </label>
                <input
                  type="number"
                  min="1"
                  max="1440"
                  value={editModeThreshold}
                  onChange={(e) => setEditModeThreshold(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Description</label>
                <input
                  value={editModeDesc}
                  onChange={(e) => setEditModeDesc(e.target.value)}
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
              </div>
              {editModeError && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/20 p-2 text-xs text-rose-400">
                  {editModeError}
                </div>
              )}
              <div className="mt-5 flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setEditingMode(null)}
                  className="rounded-lg border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)] transition"
                >
                  Cancel
                </button>
                <button type="submit" className="primary-button h-9 px-4 text-xs font-semibold">
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Session Modal */}
      {editingSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div className="text-sm font-bold text-[var(--text)]">Edit Idle Session</div>
              <button onClick={() => setEditingSession(null)} className="text-[var(--muted)] hover:text-[var(--text)]">
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-3 text-xs text-[var(--muted)]">
              {editingSession.start} – {editingSession.end} ({editingSession.duration})
            </div>
            <form onSubmit={handleSaveContext} className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-semibold text-[var(--text)] block mb-1">Reason / Context</label>
                <input
                  value={editContextInput}
                  onChange={(e) => setEditContextInput(e.target.value)}
                  placeholder="e.g. Lunch break, Team meeting, Phone call"
                  className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  autoFocus
                />
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {['Lunch break', 'Away from desk', 'Client phone sync', 'Quick coffee break', 'Team standup'].map((quick) => (
                  <button
                    key={quick}
                    type="button"
                    onClick={() => setEditContextInput(quick)}
                    className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]"
                  >
                    {quick}
                  </button>
                ))}
              </div>
              <div className="mt-5 flex justify-between gap-2 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => handleDeleteSession(editingSession.id)}
                  className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-[#E06D6D] hover:bg-[#E06D6D]/10"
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

      <section className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div className="gradient-bg relative min-w-0 overflow-hidden rounded-2xl p-5 sm:p-6 text-white">
          <div className="pointer-events-none absolute -right-12 -top-16 size-56 rounded-full bg-white/10" />
          <div className="relative">
            <div className="flex items-center gap-2 text-sm text-white/75">
              <TimerOff className="size-5" /> Total awake idle time today
            </div>
            <div className="mt-3 flex flex-wrap items-baseline gap-3">
              <div className="text-3xl sm:text-4xl font-bold tracking-tight whitespace-nowrap tabular-nums">
                {formatMinutes(detailedAccounting.awakeIdleMinutes)}
              </div>
              {detailedAccounting.sleepLockedMinutes > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-1 text-xs font-semibold text-white/95 backdrop-blur-sm shadow-xs" title="Includes Windows locked workstation (Win + L) & system sleep">
                  <span>💤</span> {formatMinutes(detailedAccounting.sleepLockedMinutes)} Sleep & Locked Time
                </span>
              )}
            </div>
            <div className="mt-2 text-xs text-white/70">
              {detailedAccounting.sessionCount > 0
                ? isAggregate
                  ? 'Daily aggregate summary'
                  : `${detailedAccounting.sessionCount} ${detailedAccounting.sessionCount === 1 ? 'interval' : 'intervals'} recorded`
                : 'No idle intervals recorded'}
              {detailedAccounting.sleepLockedMinutes > 0 && (
                <div className="mt-1 text-[11px] text-white/70">
                  Awake idle: {formatMinutes(detailedAccounting.awakeIdleMinutes)} · Sleep Time: {formatMinutes(detailedAccounting.sleepLockedMinutes)}
                  {detailedAccounting.lockWorkstationMinutes > 0 && detailedAccounting.sleepSuspensionMinutes > 0 ? (
                    <span> (Locked: {formatMinutes(detailedAccounting.lockWorkstationMinutes)}, Sleep: {formatMinutes(detailedAccounting.sleepSuspensionMinutes)})</span>
                  ) : detailedAccounting.lockWorkstationMinutes > 0 ? (
                    <span> (Windows locked workstation)</span>
                  ) : (
                    <span> (System sleep / suspension)</span>
                  )}
                </div>
              )}
              {detailedAccounting.uncertainMinutes > 0 && (
                <div className="mt-1 text-[11px] text-amber-200">
                  ⚠️ {formatMinutes(detailedAccounting.uncertainMinutes)} in extended session lacking verified sleep boundary
                </div>
              )}
            </div>
            <div className="mt-6 grid grid-cols-3 gap-2 sm:gap-3">
              <div className="rounded-xl bg-white/10 p-2.5 sm:p-3">
                <div className="text-base sm:text-lg font-bold tabular-nums">{detailedAccounting.sessionCount}</div>
                <div className="text-[10px] text-white/70">{isAggregate ? 'Summary' : 'Sessions'}</div>
              </div>
              <div className="rounded-xl bg-white/10 p-2.5 sm:p-3">
                <div className="text-base sm:text-lg font-bold whitespace-nowrap tabular-nums">{formatDurationPrecise(detailedAccounting.avgAwakeSeconds ?? detailedAccounting.avgAwakeMinutes * 60)}</div>
                <div className="text-[10px] text-white/70">Average</div>
              </div>
              <div className="rounded-xl bg-white/10 p-2.5 sm:p-3">
                <div className="text-base sm:text-lg font-bold whitespace-nowrap tabular-nums">{formatDurationPrecise(detailedAccounting.longestAwakeSeconds ?? detailedAccounting.longestAwakeMinutes * 60)}</div>
                <div className="text-[10px] text-white/70">{isAggregate ? 'Total' : 'Longest'}</div>
              </div>
            </div>
          </div>
        </div>
        <div className="card min-w-0 p-4 sm:p-5">
          <div className="section-title">Idle threshold</div>
          <p className="mt-1 text-xs leading-5 text-[var(--muted)]">
            Mark a session idle after no keyboard or mouse activity.
          </p>
          <div className="mt-6 flex items-center gap-3 sm:gap-4">
            <input
              type="range"
              min="2"
              max="20"
              value={settings.idleThresholdMinutes}
              onChange={(event) => updateSettings({ idleThresholdMinutes: Number(event.target.value) })}
              className="flex-1 accent-[var(--accent)] cursor-pointer"
            />
            <span className="grid size-11 sm:size-12 place-items-center rounded-xl bg-[var(--soft-accent)] text-sm font-bold text-[var(--accent)] shrink-0">
              {settings.idleThresholdMinutes}m
            </span>
          </div>
          <div className="mt-6 flex items-center justify-between border-t border-[var(--border)] pt-4 gap-3">
            <div>
              <div className="text-xs font-semibold text-[var(--text)]">Ask when returning</div>
              <div className="text-[10px] text-[var(--muted)]">Confirm how idle time was spent</div>
            </div>
            <Toggle
              checked={settings.askWhenReturning}
              onChange={() => updateSettings({ askWhenReturning: !settings.askWhenReturning })}
              label="Ask when returning"
            />
          </div>

          {/* Live Authoritative Threshold Resolution Banner */}
          <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--hover)]/60 p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--text)] flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-emerald-400 animate-pulse" />
                Effective Idle Threshold:
              </span>
              <span className="font-bold text-[var(--accent)] tabular-nums text-sm">
                {effectiveIdleResolution.matchType === 'pending' ? 'Awaiting tracker' : effectiveIdleResolution.effectiveThresholdMinutes + 'm'}
              </span>
            </div>

            <div className="mt-2 text-[11px] text-[var(--muted)] flex items-center gap-1.5 flex-wrap">
              <span>Active Rule:</span>
              {effectiveIdleResolution.matchType === 'domain' && (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-400">
                  <span>🌐 Website Mode:</span>
                  <strong className="text-emerald-300">{effectiveIdleResolution.matchedModeName || effectiveIdleResolution.matchedMode?.name}</strong>
                  {effectiveIdleResolution.matchedResourceValue && (
                    <span className="text-emerald-300/80 font-mono text-[10px]">({effectiveIdleResolution.matchedResourceValue})</span>
                  )}
                </span>
              )}
              {effectiveIdleResolution.matchType === 'app' && (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-400">
                  <span>💻 App Mode:</span>
                  <strong className="text-emerald-300">{effectiveIdleResolution.matchedModeName || effectiveIdleResolution.matchedMode?.name}</strong>
                  {effectiveIdleResolution.matchedResourceValue && (
                    <span className="text-emerald-300/80 font-mono text-[10px]">({effectiveIdleResolution.matchedResourceValue})</span>
                  )}
                </span>
              )}
              {effectiveIdleResolution.matchType === 'global' && (
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 font-medium text-indigo-400">
                  <span>⚡ Global Mode:</span>
                  <strong className="text-indigo-300">{effectiveIdleResolution.matchedModeName || effectiveIdleResolution.matchedMode?.name}</strong>
                  <span className="text-indigo-300/80 text-[10px]">(All apps override)</span>
                </span>
              )}
              {(effectiveIdleResolution.matchType === 'general' || effectiveIdleResolution.matchType === 'fallback') && (
                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--soft-accent)] px-2 py-0.5 font-medium text-[var(--accent)]">
                  <span>⚙️ General Slider Fallback</span>
                  <span className="text-[var(--muted)] text-[10px]">({effectiveIdleResolution.fallbackThresholdMinutes}m)</span>
                </span>
              )}
            </div>

            {!!effectiveIdleResolution.recentRules?.length && (
              <details className="mt-2 text-xs text-[var(--muted)]">
                <summary>Recent rule changes</summary>
                <ol>{effectiveIdleResolution.recentRules.map((entry, i) => (
                  <li key={i}>{new Date(entry.at).toLocaleTimeString()} · {entry.name} ({entry.minutes}m)</li>
                ))}</ol>
              </details>
            )}
            {effectiveIdleResolution.hasConflict && effectiveIdleResolution.conflictExplanation && (
              <div className="mt-2 rounded-lg bg-amber-500/10 border border-amber-500/20 p-2 text-[11px] text-amber-300 flex items-start gap-1.5">
                <span>⚠️</span>
                <span>{effectiveIdleResolution.conflictExplanation}</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Custom Idle Modes */}
      <section className="card mt-4 p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[var(--border)] pb-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-[var(--text)]">Custom Idle Modes</span>
              {activeIdleMode && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-400">
                  <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Active: {activeIdleMode.name} ({effectiveIdleResolution.effectiveThresholdMinutes}m)
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Automatically adjust inactivity thresholds for specific applications, websites, or global workflows without false idle pauses.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setShowResetConfirm(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 py-2 text-xs font-semibold text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--card)] transition"
              title="Reset all custom idle modes to factory defaults"
            >
              <RotateCcw className="size-3.5" />
              Reset All Modes
            </button>
            <button
              type="button"
              onClick={() => {
                setNewModeError(null)
                setShowAddModeModal(true)
              }}
              className="primary-button h-8 px-3.5 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="size-3.5" />
              Add Mode
            </button>
          </div>
        </div>

        {modeError && <p role="alert" className="mt-3 text-sm text-rose-400">{modeError}</p>}
        {customIdleModes.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              disabled={!customIdleModes.some(m => !m.isEnabled)}
              className="font-semibold text-[var(--accent)] hover:underline disabled:opacity-40 disabled:no-underline transition"
              onClick={() => save(customIdleModeService.turnAllOnAsync())}
            >
              Turn All On
            </button>
            <span className="text-[var(--border)]">•</span>
            <button
              type="button"
              disabled={!customIdleModes.some(m => m.isEnabled)}
              className="font-semibold text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-40 transition"
              onClick={() => save(customIdleModeService.turnAllOffAsync())}
            >
              Turn All Off
            </button>
          </div>
        )}
        {[
          ...conflicts.duplicateResources,
          ...(conflicts.competingGlobalModes.length ? [{
            key: 'global', resourceValue: 'Global',
            modeIds: conflicts.competingGlobalModes.map(m => m.modeId)
          }] : []),
        ].map(group => {
          const candidates = customIdleModes.filter(m => group.modeIds.includes(m.id))
          const choices = candidates.filter(m => m.preferredFor?.includes(group.key))
          const resolvedMode = choices.length === 1
            ? choices[0]
            : (candidates.filter(m => !isPresetMode(m)).length === 1 ? candidates.find(m => !isPresetMode(m)) : undefined)
          return <label key={group.key} className="mt-3 flex items-center gap-3 text-xs">
            Preferred mode for {group.resourceValue}
            <select className="rounded border border-[var(--border)] bg-[var(--card)] p-1"
              value={resolvedMode ? resolvedMode.id : ''}
              onChange={e => save(customIdleModeService.chooseWinner(group.key, e.target.value))}>
              <option disabled value="">Choose a mode</option>
              {candidates.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        })}

        {/* Modes Grid */}
        {customIdleModes.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-[var(--border)] p-8 text-center text-xs text-[var(--muted)]">
            <p className="font-semibold text-[var(--text)]">No custom idle modes configured</p>
            <p className="mt-1">All foreground activity will use the general Idle threshold ({settings.idleThresholdMinutes}m).</p>
            <button
              type="button"
              onClick={() => save(customIdleModeService.resetToFactoryDefaultsAsync())}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[var(--soft-accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent)] hover:brightness-110"
            >
              <RotateCcw className="size-3.5" />
              Restore Original Defaults
            </button>
          </div>
        ) : (
          <div className="mt-4 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {customIdleModes.map((mode) => {
              const isActive = activeIdleMode?.id === mode.id
              const isGlobal = mode.resources.length === 0
              const isAddingResource = addingResourceModeId === mode.id

              return (
                <div
                  key={mode.id}
                  className={`flex flex-col justify-between rounded-2xl border p-4 transition ${isActive
                      ? 'border-emerald-500/50 bg-emerald-500/5 shadow-sm ring-1 ring-emerald-500/20'
                      : 'border-[var(--border)] bg-[var(--hover)]/30 hover:border-[var(--border)]/90'
                    }`}
                >
                  <div>
                    {/* Mode Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-[var(--text)] truncate">{mode.name}</span>
                          <span className="status-pill text-[10px] font-bold tabular-nums">
                            {mode.thresholdMinutes}m
                          </span>
                        </div>
                        {mode.description && (
                          <p className="mt-1 text-[11px] text-[var(--muted)] line-clamp-2 leading-relaxed">
                            {mode.description}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[11px] font-semibold tabular-nums ${mode.isEnabled ? 'text-emerald-400' : 'text-[var(--muted)]'
                            }`}
                        >
                          {mode.isEnabled ? 'ON' : 'OFF'}
                        </span>
                        <Toggle
                          checked={mode.isEnabled}
                          onChange={() => save(customIdleModeService.toggleModeAsync(mode.id))}
                          label={`Toggle ${mode.name}`}
                        />
                      </div>
                    </div>
                    {/* Mode Status Badges */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {isActive && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                          <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          Active now
                        </span>
                      )}
                      {isGlobal && (
                        <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-400">
                          Global Mode
                        </span>
                      )}
                      {mode.isPreset && (
                        <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
                          Preset
                        </span>
                      )}
                    </div>

                    {/* Assigned Resources */}
                    <div className="mt-3.5 border-t border-[var(--border)] pt-3">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--muted)] mb-2">
                        <span>Assigned Resources ({mode.resources.length})</span>
                        <button
                          type="button"
                          onClick={() => {
                            setAddingResourceModeId(isAddingResource ? null : mode.id)
                            setNewResourceError(null)
                            setNewResourceValue('')
                          }}
                          className="text-[var(--accent)] hover:underline inline-flex items-center gap-1 font-semibold"
                        >
                          <Plus className="size-3" />
                          {isAddingResource ? 'Close' : 'Add'}
                        </button>
                      </div>

                      {/* Add Resource Inline Form */}
                      {isAddingResource && (
                        <div className="mb-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)] p-2.5 space-y-2">
                          <div className="flex items-center gap-1 text-[10px]">
                            <span className="text-[var(--muted)]">Type:</span>
                            <button
                              type="button"
                              onClick={() => setNewResourceType('domain')}
                              className={`rounded-md px-2 py-0.5 font-bold transition ${newResourceType === 'domain'
                                  ? 'bg-[var(--accent)] text-white'
                                  : 'bg-[var(--hover)] text-[var(--muted)]'
                                }`}
                            >
                              Website Domain
                            </button>
                            <button
                              type="button"
                              onClick={() => setNewResourceType('app')}
                              className={`rounded-md px-2 py-0.5 font-bold transition ${newResourceType === 'app'
                                  ? 'bg-[var(--accent)] text-white'
                                  : 'bg-[var(--hover)] text-[var(--muted)]'
                                }`}
                            >
                              Application
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              value={newResourceValue}
                              onChange={(e) => setNewResourceValue(e.target.value)}
                              placeholder={newResourceType === 'domain' ? 'e.g. youtube.com' : 'e.g. code.exe or Zoom'}
                              className="h-8 flex-1 rounded-lg border border-[var(--border)] bg-[var(--hover)] px-2.5 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  handleAddResource(mode.id)
                                }
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => handleAddResource(mode.id)}
                              className="primary-button h-8 px-3 text-xs font-semibold"
                            >
                              Add
                            </button>
                          </div>
                          {newResourceError && (
                            <p className="text-[10px] text-rose-400">{newResourceError}</p>
                          )}
                        </div>
                      )}

                      {/* Resource Chips */}
                      {mode.resources.length === 0 ? (
                        <p className="text-[11px] text-[var(--muted)] italic py-1">
                          No resources assigned. Operates as a Global Mode for unassigned activity.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto [scrollbar-width:thin]">
                          {mode.resources.map((res) => (
                            <span
                              key={res.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-[11px] text-[var(--text)] group/chip"
                            >
                              {res.type === 'domain' ? (
                                <Globe2 className="size-3 text-sky-400 shrink-0" />
                              ) : (
                                <AppWindow className="size-3 text-indigo-400 shrink-0" />
                              )}
                              <span className="font-mono truncate max-w-[140px]">{res.value}</span>
                              <button
                                type="button"
                                onClick={() => save(customIdleModeService.removeResource(mode.id, res.id))}
                                className="text-[var(--muted)] hover:text-rose-400 transition ml-0.5"
                                title={`Remove ${res.value}`}
                              >
                                <X className="size-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Mode Card Actions */}
                  <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-2.5">
                    <button
                      type="button"
                      onClick={() => handleOpenEditMode(mode)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--muted)] hover:text-[var(--text)] transition"
                    >
                      <Edit2 className="size-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => save(customIdleModeService.deleteModeAsync(mode.id))}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#E06D6D] hover:text-rose-400 transition"
                      title={`Delete ${mode.name}`}
                    >
                      <Trash2 className="size-3" />
                      Delete
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="card mt-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="section-title">Inactivity trend</div>
            <div className="mt-1 text-xs text-[var(--muted)]">
              {period === 'Daily'
                ? 'Hourly inactivity distribution (awake idle, lock, sleep) for selected day'
                : period === 'Weekly'
                  ? 'Daily inactivity minutes over the selected week'
                  : period === 'Last 30 days'
                    ? 'Daily inactivity minutes over the last 30 days'
                    : 'Inactivity minutes across selected period'}
            </div>
          </div>
          {inactivityTrend.status === 'ready' && (
            <div className="flex items-center gap-3 text-[11px] text-[var(--muted)]">
              <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-[var(--accent)]" /> Awake idle</span>
              <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-amber-500" /> System lock</span>
              <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-indigo-500" /> System sleep</span>
            </div>
          )}
        </div>
        <div className="mt-5 h-56">
          {rangeError ? (
            <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-rose-500/40 bg-rose-500/5 text-xs text-rose-400">
              Unable to load inactivity trend: {rangeError}
            </div>
          ) : isLoadingRange ? (
            <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-[var(--border)] text-xs text-[var(--muted)]">
              Loading inactivity trend…
            </div>
          ) : inactivityTrend.status === 'unavailable_basic_hourly' ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[var(--border)] px-4 text-center text-xs text-[var(--muted)]">
              <span>Hourly inactivity distribution is unavailable in Basic tracking mode.</span>
              <span className="font-semibold text-[var(--text)]">
                Recorded daily inactivity total: {Math.round((inactivityTrend.dailyAggregateSeconds || 0) / 60)} min
              </span>
            </div>
          ) : inactivityTrend.status === 'empty' || inactivityTrend.points.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-[var(--border)] text-xs text-[var(--muted)]">
              No recorded inactivity for this observed period.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={inactivityTrend.points} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="4 6" />
                <XAxis dataKey="day" axisLine={false} tickLine={false} minTickGap={10} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
                <YAxis
                  domain={yScale.domain}
                  ticks={yScale.ticks}
                  tickFormatter={yScale.formatTick}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                />
                <Tooltip content={<ChartTip />} cursor={false} />
                <Bar dataKey="awakeIdleMinutes" stackId="idle" name="Awake idle" fill="var(--accent)" radius={[0, 0, 0, 0]} maxBarSize={34} isAnimationActive={false} />
                <Bar dataKey="lockMinutes" stackId="idle" name="System lock" fill="#f59e0b" radius={[0, 0, 0, 0]} maxBarSize={34} isAnimationActive={false} />
                <Bar dataKey="sleepMinutes" stackId="idle" name="System sleep" fill="#6366f1" radius={[6, 6, 0, 0]} maxBarSize={34} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>
      <section className="card min-w-0 mt-4 overflow-hidden">
        <div className="p-4 sm:p-6 flex items-center justify-between">
          <div>
            <div className="section-title">Idle session history</div>
            <div className="mt-1 text-xs text-[var(--muted)]">Review, classify, or edit detected inactivity</div>
          </div>
          <span className="text-xs text-[var(--muted)]">
            {isAggregate
              ? 'Daily summary'
              : `${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'} logged`}
          </span>
        </div>
        {sessions.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-8 sm:p-12 text-center border-t border-[var(--border)]">
            <div className="grid size-12 place-items-center rounded-2xl bg-[var(--hover)] text-[var(--muted)] mb-3">
              <TimerOff className="size-6 text-[var(--accent)]" />
            </div>
            <div className="text-sm font-semibold text-[var(--text)]">No idle intervals recorded for this date</div>
            <p className="mt-1 text-xs text-[var(--muted)] max-w-md">
              Daybit automatically logs an away interval after {settings.idleThresholdMinutes} minutes of keyboard and mouse inactivity. Away periods will appear here for review and context classification.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto [scrollbar-width:thin]">
            <div className="min-w-[560px] sm:min-w-[650px] border-t border-[var(--border)]">
              {sessions.slice(0, visibleIdleCount).map((item) => (
                <div
                  key={item.id}
                  className="grid grid-cols-[1fr_1fr_70px_1fr_120px] sm:grid-cols-[1fr_1fr_80px_1fr_140px] items-center border-b border-[var(--border)] px-4 sm:px-6 py-3 sm:py-3.5 text-xs last:border-b-0 hover:bg-[var(--hover)]/40 transition"
                >
                  <span className="font-semibold text-[var(--text)] truncate">{item.start}</span>
                  <span className="text-[var(--muted)] truncate">{item.end}</span>
                  <b className="text-[var(--text)]">{item.durationSeconds !== undefined ? formatDurationPrecise(item.durationSeconds) : item.duration}</b>
                  <div className="text-[var(--muted)] flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="truncate">{item.context}</span>
                    {item.isLockScreen && (
                      <span className="inline-flex items-center rounded-md bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300 shrink-0">
                        💤 Sleep Time (Locked)
                      </span>
                    )}
                    {item.hasSleepGap && item.sleepSuspensionText && (
                      <span className="inline-flex items-center rounded-md bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-400 shrink-0">
                        💤 Excluded {item.sleepSuspensionText} sleep
                      </span>
                    )}
                    {item.uncertain && (
                      <span className="inline-flex items-center rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400 shrink-0">
                        ⚠️ Extended session
                      </span>
                    )}
                    {!item.isSynthetic && (
                      <button
                        onClick={() => {
                          setEditingSession(item)
                          setEditContextInput(item.context)
                        }}
                        className="text-[var(--muted)] hover:text-[var(--accent)] shrink-0"
                        aria-label={`Edit ${item.context}`}
                      >
                        <Edit2 className="size-3" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 justify-end">
                    {item.isSynthetic ? (
                      <span className="rounded-full bg-[var(--soft-accent)] px-2.5 py-1 text-[10px] font-bold text-[var(--accent)]">
                        Daily Summary
                      </span>
                    ) : item.status === 'Confirmed' ? (
                      <span className="status-pill text-center font-bold text-[10px]">Confirmed</span>
                    ) : item.status === 'Discarded' ? (
                      <span className="rounded-full bg-rose-500/10 px-2.5 py-1 text-[10px] font-bold text-rose-400">Discarded</span>
                    ) : (
                      <div className="flex gap-1">
                        <button
                          onClick={() => handleUpdateStatus(item.id, 'Confirmed')}
                          className="rounded-lg bg-[var(--soft-accent)] px-2 py-1 text-[10px] font-bold text-[var(--accent)] hover:brightness-110"
                        >
                          Confirm
                        </button>
                        <button
                          onClick={() => handleUpdateStatus(item.id, 'Discarded')}
                          className="rounded-lg bg-rose-500/10 px-2 py-1 text-[10px] font-bold text-rose-400 hover:bg-rose-500/20"
                        >
                          Discard
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {sessions.length > visibleIdleCount && (
              <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-4 sm:px-6 py-3 text-xs">
                <span className="text-[var(--muted)]">
                  Showing {Math.min(visibleIdleCount, sessions.length)} of {sessions.length} intervals
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setVisibleIdleCount((c) => c + 25)}
                    className="font-semibold text-[var(--accent)] hover:opacity-75 transition"
                  >
                    Show more ({Math.min(25, sessions.length - visibleIdleCount)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleIdleCount(sessions.length)}
                    className="font-semibold text-[var(--muted)] hover:text-[var(--text)] transition"
                  >
                    Show all
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </>
  )
}

export default IdleDetectionPage

