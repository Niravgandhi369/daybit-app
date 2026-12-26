import { useState, useRef, useEffect } from 'react'
import { Bell, Check, Clock3, ExternalLink, Globe2, Laptop, Menu, Pause, Play, Search, Square, Timer, Volume2, X } from 'lucide-react'
import type { AccentColor, ColorMode } from '../../core/models'
import { IconButton } from '../ui/IconButton'
import { ThemeControls } from './ThemeControls'
import { useTracking, useStudy, useStudyLiveTimerSeconds } from '../../state'
import { dataModeService } from '../../core/services/dataModeService'
import { desktopBridge } from '../../core/desktop/desktopBridge'
import { formatDurationSeconds } from '../../core/utils/formatters'

interface NotificationItem {
  id: string
  title: string
  detail: string
  time: string
  read: boolean
}

export function Header({
  page,
  accent,
  mode,
  setAccent,
  setMode,
  onMenu,
  onNavigate,
  hidden,
}: {
  page: string
  accent: AccentColor
  mode: ColorMode
  setAccent: (accent: AccentColor) => void
  setMode: (mode: ColorMode) => void
  onMenu: () => void
  onNavigate?: (page: any) => void
  hidden: boolean
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [notifications, setNotifications] = useState<NotificationItem[]>([
    { id: '1', title: 'Focus goal reached', detail: 'You reached your 5 hour daily goal.', time: '20m ago', read: false },
    { id: '2', title: 'Idle time detected', detail: '42m away from desk recorded.', time: '1h ago', read: false },
    { id: '3', title: 'Weekly report ready', detail: 'Your March productivity overview is available.', time: '3h ago', read: true },
  ])

  const searchContainerRef = useRef<HTMLDivElement>(null)
  const notifContainerRef = useRef<HTMLDivElement>(null)
  const unreadCount = notifications.filter((n) => !n.read).length

  const [isDemoMode, setIsDemoMode] = useState(() => dataModeService.isDemoMode())
  const [storageWarning, setStorageWarning] = useState('')
  const [isTrackerPaused, setIsTrackerPaused] = useState<boolean>(false)
  const [isTrackerRunning, setIsTrackerRunning] = useState<boolean>(false)
  const [isPauseToggling, setIsPauseToggling] = useState<boolean>(false)
  const [pauseError, setPauseError] = useState<string | null>(null)

  useEffect(() => {
    return dataModeService.subscribe((m) => setIsDemoMode(m === 'demo'))
  }, [])

  useEffect(() => {
    let mounted = true
    const checkTracker = async () => {
      if (desktopBridge.isRunningInDesktop()) {
        const st = await desktopBridge.getTrackerStatus()
        if (mounted && st) {
          const waiting = st.bufferedRetryIntervals || 0
          const dropped = st.droppedRetryIntervals || 0
          setStorageWarning(waiting || dropped || st.lastPersistenceError
            ? `Tracker storage: ${waiting} intervals awaiting retry, ${dropped} dropped.${st.lastPersistenceError ? ' ' + st.lastPersistenceError : ''}`
            : '')
          setIsTrackerRunning((prev) => (prev !== st.isRunning ? st.isRunning : prev))
          setIsTrackerPaused((prev) => (prev !== st.isPaused ? st.isPaused : prev))
        }
      }
    }
    checkTracker()
    const timer = setInterval(checkTracker, 5000)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [])

  const handleToggleTrackerPause = async () => {
    setIsPauseToggling(true)
    setPauseError(null)
    const targetPaused = !isTrackerPaused
    try {
      if (isTrackerPaused) {
        const ok = await desktopBridge.resumeTracker()
        if (!ok) throw new Error('Native tracking engine failed to record resume state')
      } else {
        const ok = await desktopBridge.pauseTracker()
        if (!ok) throw new Error('Native tracking engine failed to record pause state')
      }
      const st = await desktopBridge.getTrackerStatus()
      if (st) {
        setIsTrackerRunning(st.isRunning)
        setIsTrackerPaused(st.isPaused)
      } else {
        setIsTrackerPaused(targetPaused)
      }
    } catch (err: any) {
      console.error('Failed to toggle tracker pause:', err)
      setPauseError(err?.message || 'Failed to update tracking pause state')
      // On failure, preserve last confirmed state; only update if authoritative status read succeeds
      const st = await desktopBridge.getTrackerStatus()
      if (st) {
        setIsTrackerRunning(st.isRunning)
        setIsTrackerPaused(st.isPaused)
      }
      // If st is null, isTrackerPaused remains completely untouched (its last confirmed state)
    } finally {
      setIsPauseToggling(false)
    }
  }

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchOpen(false)
      }
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const quickResults = [
    { name: 'VS Code', type: 'App', category: 'Development', page: 'App Usage' },
    { name: 'Google Chrome', type: 'App', category: 'Browsing', page: 'App Usage' },
    { name: 'Figma', type: 'App', category: 'Design', page: 'App Usage' },
    { name: 'github.com', type: 'Website', category: 'Development', page: 'Website Usage' },
    { name: 'notion.so', type: 'Website', category: 'Productivity', page: 'Website Usage' },
    { name: 'Activity Timeline', type: 'Page', category: 'Navigation', page: 'Activity Timeline' },
    { name: 'Idle Detection', type: 'Page', category: 'Navigation', page: 'Idle Detection' },
    { name: 'Classification', type: 'Page', category: 'Navigation', page: 'Classification' },
    { name: 'Study & Learning', type: 'Page', category: 'Navigation', page: 'Study' },
    { name: 'Reports', type: 'Page', category: 'Navigation', page: 'Reports' },
    { name: 'Settings & Privacy', type: 'Page', category: 'Navigation', page: 'Settings & Privacy' },
  ].filter((item) =>
    searchQuery.trim().length > 0 &&
    (item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
     item.category.toLowerCase().includes(searchQuery.toLowerCase()))
  )

  const markAllRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
  }

  const dismissNotif = (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id))
  }

  const { selectedDate } = useTracking()
  const liveTimerSeconds = useStudyLiveTimerSeconds()
  const {
    activeTimer,
    isAlarmActive,
    completedAlarmSession,
    dismissAlarm,
    endTimer,
  } = useStudy()

  const isTimedFocus = Boolean(activeTimer.targetDurationSeconds && activeTimer.targetDurationSeconds > 0)
  // Both Timed Focus and Stopwatch count upward from 00:00:00
  const displayTimerSeconds = liveTimerSeconds
  const formattedHeaderDate = selectedDate.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })

  return (
    <>
    {!isDemoMode && storageWarning && <div role="alert" className="px-4 py-2">{storageWarning}</div>}
    <header
      className={`sticky top-0 z-30 flex h-[76px] items-center justify-between border-b border-[var(--border)] bg-[var(--header)] px-4 backdrop-blur-xl transition-transform duration-300 ease-out will-change-transform sm:px-6 lg:px-8 ${
        hidden ? 'pointer-events-none -translate-y-full' : 'translate-y-0'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <IconButton label="Open menu" onClick={onMenu} className="mobile-nav-toggle shrink-0">
          <Menu className="size-5" />
        </IconButton>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[var(--text)] truncate max-w-[130px] sm:max-w-none">{page}</div>
          <div className="hidden text-xs text-[var(--muted)] sm:block">{formattedHeaderDate}</div>
        </div>
      </div>
      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
        {/* Global Study Timer Indicator */}
        {activeTimer.isRunning && (
          <div
            className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium shadow-xs ${
              isAlarmActive
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-500'
                : 'border-[var(--border)] bg-[var(--card)] text-[var(--text)]'
            }`}
          >
            <button
              type="button"
              onClick={() => onNavigate?.('Study')}
              className="flex items-center gap-1.5 hover:opacity-80 transition cursor-pointer"
              title={`${activeTimer.title} (${isTimedFocus ? 'Timed Focus' : 'Stopwatch'}) — Open Study`}
              aria-label={`Active study timer ${formatDurationSeconds(displayTimerSeconds)}`}
            >
              <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
              <Timer className="size-3.5 text-[var(--accent)]" />
              <span className="tabular-nums font-semibold">
                {formatDurationSeconds(displayTimerSeconds)}
              </span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await endTimer()
                onNavigate?.('Study')
              }}
              className="rounded-lg p-1 text-[var(--muted)] hover:bg-rose-500/15 hover:text-rose-500 transition cursor-pointer"
              title="Stop study session and review"
              aria-label="Stop study session"
            >
              <Square className="size-3.5" />
            </button>
          </div>
        )}
        {/* Quick Search */}
        <div className="relative hidden xl:block" ref={searchContainerRef}>
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
          <input
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setSearchOpen(true)
            }}
            onFocus={() => setSearchOpen(true)}
            className="h-10 w-56 rounded-xl border border-[var(--border)] bg-[var(--card)] pl-9 pr-8 text-sm text-[var(--text)] outline-none transition placeholder:text-[var(--muted)] focus:border-[var(--accent)]"
            placeholder="Search activity…"
            aria-label="Search activity"
          />
          {searchQuery && (
            <button
              onClick={() => {
                setSearchQuery('')
                setSearchOpen(false)
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
              aria-label="Clear search"
            >
              <X className="size-3.5" />
            </button>
          )}

          {searchOpen && searchQuery.trim() && (
            <div className="absolute left-0 top-12 z-50 w-72 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-2 shadow-2xl">
              <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
                Matching Activity ({quickResults.length})
              </div>
              {quickResults.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-[var(--muted)]">
                  No matching apps, sites or pages
                </div>
              ) : (
                <div className="space-y-1">
                  {quickResults.map((item) => (
                    <button
                      key={item.name}
                      onClick={() => {
                        const targetPage = item.page === 'WebsiteUsage' ? 'Website Usage' : item.page
                        onNavigate?.(targetPage)
                        setSearchOpen(false)
                        setSearchQuery('')
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition hover:bg-[var(--hover)]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {item.type === 'App' ? (
                          <Laptop className="size-3.5 text-[var(--accent)] shrink-0" />
                        ) : item.type === 'Website' ? (
                          <Globe2 className="size-3.5 text-blue-400 shrink-0" />
                        ) : (
                          <ExternalLink className="size-3.5 text-purple-400 shrink-0" />
                        )}
                        <span className="font-semibold text-[var(--text)] truncate">{item.name}</span>
                      </div>
                      <span className="text-[10px] text-[var(--muted)] shrink-0">{item.type}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {isDemoMode && (
          <button
            type="button"
            onClick={() => dataModeService.setMode('real')}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/25 text-amber-300 text-[10px] font-bold hover:bg-amber-500/25 transition cursor-pointer shrink-0"
            title="Click to exit Demo Mode and return to Real Mode"
          >
            <span className="size-1.5 rounded-full bg-amber-400 animate-pulse" />
            Demo Mode
          </button>
        )}

        {isTrackerRunning && !isDemoMode && (
          <button
            type="button"
            onClick={handleToggleTrackerPause}
            disabled={isPauseToggling}
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold transition cursor-pointer shrink-0 border ${
              isTrackerPaused
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/30 hover:bg-amber-500/30 animate-pulse'
                : 'bg-[var(--soft-accent)] text-[var(--accent)] border-[var(--accent)]/20 hover:bg-[var(--hover)]'
            }`}
            title={
              pauseError
                ? `Tracking update error: ${pauseError}`
                : isTrackerPaused
                  ? 'Activity tracking is PAUSED. Click to resume tracking.'
                  : 'Activity tracking is active. Click to pause tracking.'
            }
          >
            {isTrackerPaused ? (
              <>
                <Play className="size-3 fill-current" />
                <span>Tracking Paused</span>
              </>
            ) : (
              <>
                <Pause className="size-3" />
                <span>Tracking Active</span>
              </>
            )}
          </button>
        )}

        <ThemeControls accent={accent} mode={mode} setAccent={setAccent} setMode={setMode} />

        {/* Notifications Flyout */}
        <div className="relative hidden sm:block" ref={notifContainerRef}>
          <IconButton
            label="Notifications"
            onClick={() => setNotifOpen(!notifOpen)}
            className="relative grid"
          >
            <Bell className="size-[18px]" />
            {unreadCount > 0 && (
              <span className="absolute right-2 top-2 size-2 rounded-full bg-[#F17676] ring-2 ring-[var(--card)]" />
            )}
          </IconButton>

          {notifOpen && (
            <div className="absolute right-0 top-12 z-50 w-80 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-2xl">
              <div className="mb-3 flex items-center justify-between">
                <div className="text-xs font-bold text-[var(--text)]">Notifications</div>
                {unreadCount > 0 && (
                  <button
                    onClick={markAllRead}
                    className="flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:underline"
                  >
                    <Check className="size-3" /> Mark all read
                  </button>
                )}
              </div>
              {notifications.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--muted)]">No notifications</div>
              ) : (
                <div className="space-y-2">
                  {notifications.map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-start justify-between gap-2 rounded-xl p-2.5 transition ${
                        item.read ? 'bg-[var(--hover)]/50' : 'bg-[var(--soft-accent)] border border-[var(--border)]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[var(--text)]">{item.title}</div>
                        <div className="text-[11px] text-[var(--muted)] leading-4">{item.detail}</div>
                        <div className="mt-1 flex items-center gap-1 text-[10px] text-[var(--muted)]">
                          <Clock3 className="size-2.5" /> {item.time}
                        </div>
                      </div>
                      <button
                        onClick={() => dismissNotif(item.id)}
                        className="text-[var(--muted)] hover:text-[var(--text)] p-0.5"
                        aria-label="Dismiss notification"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
    {isAlarmActive && (
      <div
        role="alert"
        className="sticky top-[76px] z-20 flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/15 px-4 py-2.5 text-xs text-[var(--text)] backdrop-blur-md sm:px-6 lg:px-8"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Volume2 className="size-4 shrink-0 text-amber-500 animate-pulse" />
          <div className="min-w-0">
            <span className="font-semibold">
              Target Reached{completedAlarmSession?.title ? `: ${completedAlarmSession.title}` : ''}
            </span>
            <span className="ml-2 text-[var(--muted)]">
              Timer continues running — dismiss alarm or end session when finished.
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => dismissAlarm()}
            className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--text)] hover:bg-[var(--hover)] transition cursor-pointer"
          >
            Dismiss Alarm
          </button>
          <button
            type="button"
            onClick={async () => {
              await endTimer()
              onNavigate?.('Study')
            }}
            className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90 transition cursor-pointer"
          >
            Review Session
          </button>
        </div>
      </div>
    )}
    </>
  )
}


