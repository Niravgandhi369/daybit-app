import React, { useEffect, useState } from 'react'
import {
  Globe,
  BookOpen,
  Pause,
  Play,
  Shield,
  Sun,
  Moon,
  RefreshCw,
  Clock,
  Layers,
} from 'lucide-react'
import { browserRuntime } from '../common/browserApi.ts'
import type { ExtensionStatus, DomainUsageSummary } from '../common/types.ts'

export type AccentColor = 'blue' | 'green'
export type ColorMode = 'dark' | 'light'

function formatHoursMinutes(totalSeconds: number): string {
  if (!totalSeconds || totalSeconds < 0) return '0m'
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`
  if (hours > 0) return `${hours}h`
  return `${minutes}m`
}

export function Popup() {
  const [accent, setAccent] = useState<AccentColor>('blue')
  const [mode, setMode] = useState<ColorMode>('dark')
  const [status, setStatus] = useState<ExtensionStatus | null>(null)
  const [recentDomains, setRecentDomains] = useState<DomainUsageSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [actionInProgress, setActionInProgress] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)

  // Load theme preference from localStorage or extension storage
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem('daybit_ext_theme')
      if (savedTheme) {
        const parsed = JSON.parse(savedTheme)
        if (parsed.accent) setAccent(parsed.accent)
        if (parsed.mode) setMode(parsed.mode)
      }
    } catch {
      // Fallback to default
    }
  }, [])

  const saveTheme = (newAccent: AccentColor, newMode: ColorMode) => {
    setAccent(newAccent)
    setMode(newMode)
    try {
      localStorage.setItem('daybit_ext_theme', JSON.stringify({ accent: newAccent, mode: newMode }))
    } catch {
      // Ignore
    }
  }

  const toggleAccent = () => {
    const next = accent === 'blue' ? 'green' : 'blue'
    saveTheme(next, mode)
  }

  const toggleMode = () => {
    const next = mode === 'dark' ? 'light' : 'dark'
    saveTheme(accent, next)
  }

  // Fetch status from background service worker
  const refreshStatus = async () => {
    try {
      const resp = await browserRuntime.sendMessage<any, ExtensionStatus>({ type: 'GET_STATUS' })
      if (resp && typeof resp === 'object') {
        setStatus(resp)
      }
      const summary = await browserRuntime.sendMessage<any, { domains: DomainUsageSummary[] }>({
        type: 'GET_DAILY_SUMMARY',
      })
      if (summary?.domains) {
        setRecentDomains(summary.domains.slice(0, 4))
      }
    } catch (err) {
      console.warn('Failed to fetch extension status:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    refreshStatus()
    const interval = setInterval(refreshStatus, 3000)
    return () => clearInterval(interval)
  }, [])

  const handleTogglePause = async () => {
    if (actionInProgress) return
    setActionInProgress(true)
    try {
      await browserRuntime.sendMessage({ type: 'TOGGLE_PAUSE' })
      await refreshStatus()
    } finally {
      setActionInProgress(false)
    }
  }

  const handleToggleWebsiteTracking = async () => {
    if (actionInProgress) return
    setActionInProgress(true)
    try {
      await browserRuntime.sendMessage({ type: 'TOGGLE_WEBSITE_TRACKING' })
      await refreshStatus()
    } finally {
      setActionInProgress(false)
    }
  }

  const handleRevokeWebsiteTracking = async () => {
    if (actionInProgress) return
    setActionInProgress(true)
    try {
      await browserRuntime.sendMessage({ type: 'REVOKE_WEBSITE_TRACKING' })
      await refreshStatus()
    } finally {
      setActionInProgress(false)
    }
  }

  const handleStartSessionTracking = async () => {
    if (actionInProgress) return
    setActionInProgress(true)
    try {
      await browserRuntime.sendMessage({ type: 'START_SESSION_TRACKING' })
      await refreshStatus()
    } finally {
      setActionInProgress(false)
    }
  }

  const handleSyncConsent = async () => {
    if (actionInProgress) return
    setActionInProgress(true)
    setSyncError(null)
    try {
      const res = await browserRuntime.sendMessage<any, { success: boolean; consent?: string; error?: string }>({
        type: 'SYNC_CONSENT',
      })
      if (res && !res.success && res.error) {
        setSyncError(res.error)
      }
      await refreshStatus()
    } catch (err: any) {
      setSyncError(err?.message || 'Failed to sync consent with desktop')
    } finally {
      setActionInProgress(false)
    }
  }

  return (
    <div
      className="daybit-app w-[360px] min-h-[500px] flex flex-col p-4 select-none font-sans transition-colors duration-200"
      data-accent={accent}
      data-mode={mode}
    >
      {/* HEADER */}
      <header className="flex items-center justify-between pb-3 border-b border-[var(--border)]">
        <div className="flex items-center gap-2.5">
          <div className="daybit-logo-tile size-8 rounded-lg flex items-center justify-center shadow-sm">
            {/* Digital Pulse Icon */}
            <svg width="20" height="20" viewBox="0 0 32 32" fill="none">
              <g transform="translate(3.2, 3.2) scale(1.6)">
                <path
                  d="M9.50049 8.00043C9.77637 8.00071 10.0012 8.22457 9.99463 8.50043C9.96213 9.8546 9.7985 11.0857 9.54346 12.0209C9.40139 12.5418 9.22308 13.0001 9.00439 13.3393C8.80014 13.656 8.47201 14.0002 8.00049 14.0004C7.52881 14.0004 7.20092 13.6561 6.99658 13.3393C6.77785 13.0001 6.59961 12.5419 6.45752 12.0209C6.41638 11.8701 6.37825 11.7109 6.34229 11.5453C6.27454 11.2324 6.52935 10.9512 6.84912 10.9682C7.07892 10.9808 7.27644 11.1479 7.32666 11.3725C7.35676 11.5072 7.38904 11.6361 7.42236 11.7582C7.55165 12.2322 7.69634 12.58 7.83643 12.7973C7.91904 12.9251 8.08204 12.9253 8.16455 12.7973C8.3046 12.58 8.44937 12.2321 8.57861 11.7582C8.80619 10.9237 8.96224 9.78447 8.99463 8.50043C9.00164 8.22442 9.22438 8.00043 9.50049 8.00043ZM4.45361 6.34222C4.76614 6.27474 5.04808 6.52962 5.03174 6.84906C5.01983 7.07908 4.85213 7.27706 4.62744 7.32758C4.49318 7.35763 4.36448 7.39007 4.24268 7.42328C3.76898 7.5525 3.42095 7.69733 3.20361 7.83734C3.07577 7.91994 3.07564 8.08295 3.20361 8.16547C3.42098 8.30545 3.76908 8.45035 4.24268 8.57953C5.06635 8.8041 6.1872 8.95849 7.45068 8.99359H7.50732C7.78036 8.99773 8.00026 9.22052 8.00049 9.49359C8.00049 9.77226 7.77223 9.99805 7.49365 9.99457L7.42529 9.99359C6.10096 9.95695 4.89787 9.79462 3.97998 9.54437C3.45924 9.40235 3.00083 9.2239 2.66162 9.00531C2.3449 8.80105 1.99975 8.47295 1.99951 8.0014C1.99951 7.5297 2.34485 7.20184 2.66162 6.9975C3.00082 6.77886 3.45918 6.60048 3.97998 6.45844C4.13019 6.41748 4.28885 6.37812 4.45361 6.34222ZM8.50439 6.00726C9.85692 6.04001 11.0867 6.20364 12.021 6.45844C12.5418 6.60051 13.0002 6.77882 13.3394 6.9975C13.656 7.20186 14.0005 7.52988 14.0005 8.0014C14.0003 8.47278 13.656 8.80103 13.3394 9.00531C13.0002 9.22394 12.5417 9.40232 12.021 9.54437C11.8706 9.58539 11.7114 9.62294 11.5464 9.65863C11.2335 9.72604 10.9518 9.47149 10.9683 9.15179C10.9802 8.92168 11.1476 8.72417 11.3726 8.67426C11.5071 8.64445 11.6363 8.61279 11.7583 8.57953C12.2319 8.45031 12.5801 8.30547 12.7974 8.16547C12.9254 8.08263 12.9253 7.92026 12.7974 7.83734C12.5801 7.6973 12.232 7.55253 11.7583 7.42328C10.9347 7.19865 9.81387 7.04436 8.55029 7.00922L8.49658 7.00824C8.22144 7.00417 8.00049 6.77955 8.00049 6.50433C8.00059 6.22632 8.22643 6.00054 8.50439 6.00726ZM8.00049 2.00043C8.47201 2.00068 8.80014 2.34484 9.00439 2.66156C9.22308 3.0008 9.40139 3.45901 9.54346 3.97992C9.58443 4.13018 9.623 4.28869 9.65869 4.45355C9.72599 4.76622 9.47034 5.04793 9.15088 5.03168C8.92087 5.01966 8.72334 4.85222 8.67334 4.62738C8.64352 4.49302 8.61184 4.36445 8.57861 4.24261C8.44937 3.76878 8.3046 3.4209 8.16455 3.20355C8.08171 3.07508 7.91936 3.07524 7.83643 3.20355C7.69634 3.42086 7.55165 3.76869 7.42236 4.24261C7.19477 5.07713 7.03874 6.21632 7.00635 7.50043C6.99935 7.77627 6.77636 8.00015 6.50049 8.00043C6.22437 8.00043 5.99976 7.77646 6.00635 7.50043C6.03885 6.1462 6.20246 4.91521 6.45752 3.97992C6.59961 3.45895 6.77785 3.0008 6.99658 2.66156C7.20092 2.3448 7.52881 2.00044 8.00049 2.00043Z"
                  fill="white"
                />
              </g>
            </svg>
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-[var(--text)]">Daybit</h1>
            <p className="text-[10px] text-[var(--muted)]">Browser Activity & Study</p>
          </div>
        </div>

        {/* Theme toggles */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleAccent}
            title={`Switch to ${accent === 'blue' ? 'green' : 'blue'} accent`}
            className="size-7 grid place-items-center rounded-lg border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--hover)] transition"
          >
            <span
              className="size-3 rounded-full"
              style={{
                background:
                  accent === 'blue'
                    ? 'linear-gradient(135deg, #5792F0, #3264C8)'
                    : 'linear-gradient(135deg, #50BF8B, #21865D)',
              }}
            />
          </button>
          <button
            type="button"
            onClick={toggleMode}
            title={`Switch to ${mode === 'dark' ? 'light' : 'dark'} mode`}
            className="size-7 grid place-items-center rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--text)] hover:bg-[var(--hover)] transition"
          >
            {mode === 'dark' ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
          </button>
        </div>
      </header>

      {/* STATUS BANNER */}
      <div className="mt-3 space-y-2">
        {loading ? (
          <div className="flex items-center justify-center p-3 rounded-xl bg-[var(--card)] border border-[var(--border)]">
            <RefreshCw className="size-4 animate-spin text-[var(--muted)]" />
          </div>
        ) : !status?.websiteTrackingEnabled || status?.websiteConsent !== 'granted' ? (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-amber-400 shrink-0" />
              <span className="text-xs font-semibold">Website Consent Required</span>
            </div>
            <button
              type="button"
              onClick={handleStartSessionTracking}
              disabled={actionInProgress}
              className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
            >
              Authorize
            </button>
          </div>
        ) : status.desktopConsentStatus && status.desktopConsentStatus.websiteConsent !== 'granted' ? (
          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="size-2 rounded-full bg-amber-400 shrink-0" />
                <span className="text-xs font-semibold">Desktop Consent Needed</span>
              </div>
              <button
                onClick={handleSyncConsent}
                disabled={actionInProgress}
                className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
              >
                Sync
              </button>
            </div>
            {syncError && (
              <p className="text-[10px] text-red-400 leading-tight">{syncError}</p>
            )}
          </div>
        ) : status.isPaused ? (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
              <span className="text-xs font-semibold">Tracking Paused</span>
            </div>
            <button
              onClick={handleTogglePause}
              disabled={actionInProgress}
              className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
            >
              Resume
            </button>
          </div>
        ) : status.desktopConsentStatus && !status.desktopConsentStatus.isConnected && !status.isTracking ? (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-amber-400 shrink-0" />
              <span className="text-xs font-semibold">Desktop Host Offline</span>
            </div>
            <span className="text-[10px] text-amber-400 font-mono">Standby</span>
          </div>
        ) : status.isIncognito || status.trackingReason === 'private_window_excluded' ? (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/20 text-purple-300">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-purple-400 shrink-0" />
              <span className="text-xs font-semibold">Private Window Excluded</span>
            </div>
            <span className="text-[10px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300">
              Excluded
            </span>
          </div>
        ) : status.trackingReason === 'domain_excluded' ? (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-500/10 border border-zinc-500/20 text-zinc-400">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-zinc-400 shrink-0" />
              <span className="text-xs font-semibold">Domain Excluded</span>
            </div>
            <span className="text-[10px] text-[var(--muted)]">Filtered</span>
          </div>
        ) : status.isTracking ? (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
            <div className="flex items-center gap-2 overflow-hidden">
              <span className="size-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <span className="text-xs font-semibold truncate">
                {status.currentDomain ? status.currentDomain : 'Active Tab'}
              </span>
            </div>
            <span className="text-[10px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
              Active
            </span>
          </div>
        ) : status.desktopConsentStatus && !status.desktopConsentStatus.isConnected ? (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-amber-400 shrink-0" />
              <span className="text-xs font-semibold">Desktop Host Offline</span>
            </div>
            <span className="text-[10px] text-amber-400 font-mono">Standby</span>
          </div>
        ) : status.desktopConsentStatus && status.desktopConsentStatus.websiteConsent !== 'granted' ? (
          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="size-2 rounded-full bg-amber-400 shrink-0" />
                <span className="text-xs font-semibold">Desktop Consent Needed</span>
              </div>
              <button
                onClick={handleSyncConsent}
                disabled={actionInProgress}
                className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
              >
                Sync
              </button>
            </div>
            {syncError && (
              <p className="text-[10px] text-red-400 leading-tight">{syncError}</p>
            )}
          </div>
        ) : status.trackingReason === 'internal_page' ? (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--card)] border border-[var(--border)] text-[var(--muted)]">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-[var(--muted)]" />
              <span className="text-xs font-medium">Browser Ready / Internal Page</span>
            </div>
            <span className="text-[10px] text-[var(--muted)]">Standby</span>
          </div>
        ) : (
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--card)] border border-[var(--border)] text-[var(--muted)]">
            <div className="flex items-center gap-2 overflow-hidden">
              <span className="size-2 rounded-full bg-emerald-400/80 shrink-0" />
              <span className="text-xs font-medium text-[var(--text)] truncate">
                {status.currentDomain ? `Monitoring: ${status.currentDomain}` : 'Browser Ready / Monitoring'}
              </span>
            </div>
            <span className="text-[10px] text-emerald-400 font-mono font-medium">Ready</span>
          </div>
        )}
      </div>

      {/* SUMMARY CARDS */}
      <div className="grid grid-cols-2 gap-2.5 mt-3">
        {/* Observed Domains Card */}
        <div className="p-3 rounded-xl bg-[var(--card)] border border-[var(--border)] flex flex-col justify-between">
          <div className="flex items-center gap-1.5 text-[var(--muted)] mb-1">
            <Globe className="size-3.5 text-[var(--accent)]" />
            <span className="text-[11px] font-semibold text-[var(--text)]">Observed Domains</span>
          </div>
          <div className="my-1">
            <span className="text-xl font-bold tracking-tight text-[var(--text)]">
              {recentDomains.length}
            </span>
          </div>
          <span className="text-[9px] text-[var(--muted)] leading-tight">
            Active cycle directory
          </span>
        </div>

        {/* Desktop Process Authority */}
        <div className="p-3 rounded-xl bg-[var(--card)] border border-[var(--border)] flex flex-col justify-between">
          <div className="flex items-center gap-1.5 text-[var(--muted)] mb-1">
            <Layers className="size-3.5 text-blue-400" />
            <span className="text-[11px] font-semibold text-[var(--text)]">Browser Time</span>
          </div>
          <div className="my-1">
            <span className="text-xs font-semibold tracking-tight text-blue-400">
              Desktop Process
            </span>
          </div>
          <span className="text-[9px] text-[var(--muted)] leading-tight">
            Authoritative foreground app
          </span>
        </div>
      </div>

      {/* OBSERVED DOMAINS TODAY */}
      <div className="mt-3 flex-1 flex flex-col">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-semibold text-[var(--text)]">Observed Domains Today</span>
          <span className="text-[10px] text-[var(--muted)]">eTLD+1 Only</span>
        </div>

        {recentDomains.length === 0 ? (
          <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--border)] text-center text-xs text-[var(--muted)] flex-1 flex flex-col items-center justify-center">
            <Clock className="size-6 text-[var(--muted)] mb-1 opacity-40" />
            <span>No domain activity recorded yet today</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {recentDomains.map((item) => (
              <div
                key={item.domain}
                className="flex items-center justify-between p-2 rounded-lg bg-[var(--card)] border border-[var(--border)] text-xs"
              >
                <div className="flex items-center gap-2 truncate pr-2">
                  <span className="size-5 rounded-md bg-[var(--soft-accent)] text-[var(--accent)] flex items-center justify-center font-bold text-[10px] shrink-0">
                    {item.domain.charAt(0).toUpperCase()}
                  </span>
                  <span className="font-medium text-[var(--text)] truncate">{item.domain}</span>
                  {item.isStudy && (
                    <span className="text-[9px] px-1 py-0.2 rounded bg-blue-500/20 text-blue-300 font-semibold shrink-0">
                      Study
                    </span>
                  )}
                </div>
                <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-medium shrink-0">
                  Observed
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* CONTROLS & PRIVACY METADATA */}
      <div className="mt-3 pt-3 border-t border-[var(--border)] space-y-2">
        {/* Tracking detail level badge & Sync status */}
        <div className="flex items-center justify-between text-[10px] text-[var(--muted)]">
          <div className="flex items-center gap-1">
            <Layers className="size-3 text-[var(--muted)]" />
            <span>
              Mode:{' '}
              <strong className="text-[var(--text)]">
                {status?.detailLevel === 'detailed' ? 'Detailed Intervals' : 'Basic (Aggregates Only)'}
              </strong>
            </span>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--border)]">
            {status?.isStandalone ? 'Local Standalone' : 'Sync Ready'}
          </span>
        </div>

        {/* Action buttons */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleTogglePause}
            disabled={actionInProgress || status?.websiteConsent !== 'granted' || !status?.websiteTrackingEnabled}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
              status?.isPaused
                ? 'bg-emerald-500 text-white border-emerald-600 hover:bg-emerald-600'
                : 'bg-[var(--card)] border-[var(--border)] text-[var(--text)] hover:bg-[var(--hover)]'
            }`}
          >
            {status?.isPaused ? <Play className="size-3.5 fill-current" /> : <Pause className="size-3.5" />}
            <span>{status?.isPaused ? 'Resume' : 'Pause'}</span>
          </button>

          <button
            type="button"
            onClick={
              status?.websiteConsent === 'granted' && status?.websiteTrackingEnabled
                ? handleRevokeWebsiteTracking
                : handleStartSessionTracking
            }
            disabled={actionInProgress}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
              status?.websiteConsent === 'granted' && status?.websiteTrackingEnabled
                ? 'bg-[var(--card)] border-[var(--border)] text-[var(--text)] hover:bg-[var(--hover)]'
                : 'bg-[var(--accent)] text-white border-[var(--accent)] hover:opacity-90'
            }`}
          >
            <Shield className="size-3.5" />
            <span>
              {status?.websiteConsent === 'granted' && status?.websiteTrackingEnabled
                ? 'Revoke Websites'
                : 'Authorize Websites'}
            </span>
          </button>
        </div>

        {/* Privacy Note */}
        <div className="text-[9px] text-[var(--muted)] text-center leading-relaxed">
          Daybit measures overall browser screen time authoritatively via desktop tracking. Individual website duration, page titles, and browsing history are never tracked.
        </div>
      </div>
    </div>
  )
}

