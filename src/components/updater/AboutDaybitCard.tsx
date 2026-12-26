import { useState, useEffect } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Info,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from 'lucide-react'
import { updaterService } from '../../core/services/updaterService'
import type {
  UpdateError,
  UpdateInfo,
  UpdateProgress,
  UpdateStatus,
} from '../../core/services/contracts/IUpdateService'

export function AboutDaybitCard() {
  const [status, setStatus] = useState<UpdateStatus>(() => updaterService.getStatus())
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(() => updaterService.getUpdateInfo())
  const [progress, setProgress] = useState<UpdateProgress | null>(() => updaterService.getProgress())
  const [lastError, setLastError] = useState<UpdateError | null>(() => updaterService.getLastError())
  const [lastChecked, setLastChecked] = useState<string | null>(() => updaterService.getLastChecked())
  const [isChecking, setIsChecking] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)
  const [showNotes, setShowNotes] = useState(false)

  const currentVersion = updaterService.getCurrentVersion()

  useEffect(() => {
    return updaterService.subscribe((newStatus) => {
      setStatus(newStatus)
      setUpdateInfo(updaterService.getUpdateInfo())
      setProgress(updaterService.getProgress())
      setLastError(updaterService.getLastError())
      setLastChecked(updaterService.getLastChecked())
      if (newStatus === 'idle' || newStatus === 'up_to_date' || newStatus === 'unavailable' || newStatus === 'available' || newStatus === 'error' || newStatus === 'offline') {
        setIsChecking(false)
        setIsUpdating(false)
      }
    })
  }, [])

  const handleCheckForUpdates = async () => {
    setIsChecking(true)
    await updaterService.checkForUpdates(true)
    setIsChecking(false)
  }

  const handleStartUpdate = async () => {
    setIsUpdating(true)
    await updaterService.startSafeUpdate()
  }

  return (
    <div className="card p-4 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
        <div className="flex items-center gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[var(--soft-accent)] to-[var(--accent)]/20 text-[var(--accent)] shadow-sm">
            <Sparkles className="size-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[var(--text)]">About Daybit</h2>
              <span className="rounded-full bg-[var(--soft-accent)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent)]">
                v{currentVersion}
              </span>
            </div>
            <p className="text-xs text-[var(--muted)] mt-0.5">
              Personal screen time analytics & mindful study companion
            </p>
          </div>
        </div>

        {/* Status Badge */}
        <div>
          {status === 'up_to_date' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-400">
              <CheckCircle2 className="size-3.5" /> Up to date
            </span>
          )}
          {status === 'unavailable' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-400">
              <Info className="size-3.5" /> Updates unavailable
            </span>
          )}
          {status === 'available' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/30 bg-[var(--soft-accent)] px-2.5 py-1 text-xs font-bold text-[var(--accent)] animate-pulse">
              <Sparkles className="size-3.5" /> Update available
            </span>
          )}
          {status === 'checking' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card)] px-2.5 py-1 text-xs font-medium text-[var(--muted)]">
              <RefreshCw className="size-3.5 animate-spin" /> Checking...
            </span>
          )}
          {status === 'offline' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-400">
              <WifiOff className="size-3.5" /> Offline
            </span>
          )}
          {status === 'error' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/20 bg-red-500/10 px-2.5 py-1 text-xs font-semibold text-red-400">
              <AlertTriangle className="size-3.5" /> Update Issue
            </span>
          )}
          {(status === 'downloading' || status === 'backing_up' || status === 'installing' || status === 'verifying') && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/30 bg-[var(--soft-accent)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)]">
              <Download className="size-3.5 animate-bounce" /> {status === 'backing_up' ? 'Backing up...' : 'Updating...'}
            </span>
          )}
        </div>
      </div>

      {/* Update Available Banner */}
      {status === 'available' && updateInfo && (
        <div className="rounded-2xl border border-[var(--accent)]/30 bg-gradient-to-r from-[var(--soft-accent)]/50 to-[var(--card)] p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">New Version</span>
                <span className="rounded-md bg-[var(--accent)] px-2 py-0.5 font-mono text-xs font-bold text-white">
                  v{updateInfo.version}
                </span>
                <span className="text-xs text-[var(--muted)]">
                  Released {new Date(updateInfo.releaseDate).toLocaleDateString()}
                </span>
              </div>
              <h3 className="text-sm font-bold text-[var(--text)] mt-1">
                Daybit v{updateInfo.version} is ready to install
              </h3>
            </div>
            <button
              type="button"
              onClick={handleStartUpdate}
              disabled={isUpdating}
              className="flex items-center gap-2 rounded-xl bg-[var(--accent)] hover:brightness-110 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50 shrink-0"
            >
              {isUpdating ? (
                <>
                  <RefreshCw className="size-3.5 animate-spin" /> Preparing...
                </>
              ) : (
                <>
                  Install Update <ArrowRight className="size-3.5" />
                </>
              )}
            </button>
          </div>

          {updateInfo.releaseNotes && updateInfo.releaseNotes.length > 0 && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3 text-xs">
              <button
                type="button"
                onClick={() => setShowNotes(!showNotes)}
                className="w-full flex items-center justify-between font-semibold text-[var(--text)]"
              >
                <span>Release Highlights ({updateInfo.releaseNotes.length} improvements)</span>
                <span className="text-[11px] text-[var(--accent)]">{showNotes ? 'Hide' : 'Show details'}</span>
              </button>
              {showNotes && (
                <ul className="mt-2.5 space-y-1.5 border-t border-[var(--border)] pt-2.5 text-[11px] text-[var(--muted)]">
                  {updateInfo.releaseNotes.map((note, idx) => (
                    <li key={idx} className="flex items-start gap-1.5 leading-relaxed">
                      <span className="text-[var(--accent)] font-bold">•</span>
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
            <ShieldCheck className="size-3.5 text-emerald-500 shrink-0" />
            <span>Cryptographic signature & pre-update SQLite backup verified before installation.</span>
          </div>
        </div>
      )}

      {/* Progress View */}
      {(status === 'downloading' || status === 'verifying' || status === 'preparing' || status === 'backing_up' || status === 'installing' || status === 'relaunching') && progress && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--text)] flex items-center gap-2">
              <RefreshCw className="size-3.5 animate-spin text-[var(--accent)]" />
              {progress.stage}
            </span>
            <span className="font-mono text-xs font-bold text-[var(--accent)]">{progress.percent}%</span>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--border)]">
            <div
              className="h-full bg-gradient-to-r from-[var(--accent)] to-emerald-500 transition-all duration-300"
              style={{ width: `${progress.percent}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[11px] text-[var(--muted)] font-mono">
            <span>{(progress.downloadedBytes / (1024 * 1024)).toFixed(2)} MB</span>
            <span>{(progress.totalBytes / (1024 * 1024)).toFixed(2)} MB</span>
          </div>
        </div>
      )}

      {/* Error & Rollback Alert */}
      {status === 'error' && lastError && (
        <div className="rounded-2xl border border-red-500/20 bg-red-500/10 p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-red-400">
              <AlertTriangle className="size-4 shrink-0" />
              <span>Update Error: {lastError.code}</span>
            </div>
            <button
              type="button"
              onClick={handleCheckForUpdates}
              disabled={isChecking || isUpdating}
              className="rounded-lg border border-red-500/30 bg-red-500/20 px-2.5 py-1 text-[11px] font-semibold text-red-200 hover:bg-red-500/30 transition cursor-pointer disabled:opacity-50"
            >
              Retry Check
            </button>
          </div>
          <p className="text-red-300 leading-relaxed">{lastError.message}</p>
          <div className="rounded-xl border border-red-500/20 bg-black/20 p-2.5 text-[11px] text-[var(--text)]">
            <span className="font-semibold text-emerald-400">Recovery Status: </span>
            {lastError.recoveryAction}
            {lastError.rollbackBackupPath && (
              <div className="mt-1 font-mono text-[10px] text-[var(--muted)] truncate">
                Backup snapshot: {lastError.rollbackBackupPath}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Updates Unavailable Banner */}
      {status === 'unavailable' && (
        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/10 p-4 space-y-1.5 text-xs">
          <div className="flex items-center gap-2 font-bold text-amber-400">
            <Info className="size-4 shrink-0" />
            <span>In-App Updates Unavailable</span>
          </div>
          <p className="text-[var(--muted)] leading-relaxed">
            {lastError?.message ||
              'In-app automatic updates are not operational in this private beta build. Software updates for Daybit v1.0.0 are distributed manually as standalone installers.'}
          </p>
        </div>
      )}

      {/* Action Row */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2">
        <div className="text-xs text-[var(--muted)] flex items-center gap-1.5">
          <Clock className="size-3.5" />
          <span>
            {lastChecked
              ? `Last checked: ${new Date(lastChecked).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
              : 'Updates not checked yet today'}
          </span>
        </div>

        <button
          type="button"
          onClick={handleCheckForUpdates}
          disabled={isChecking || isUpdating}
          className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--hover)] hover:text-[var(--text)] px-4 py-2.5 text-xs font-semibold text-[var(--text)] transition disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${isChecking ? 'animate-spin' : ''}`} />
          <span>{isChecking ? 'Checking for updates...' : 'Check for Updates'}</span>
        </button>
      </div>

      {/* Safe Update Guarantee Note */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/40 p-3 text-[11px] text-[var(--muted)] flex items-start gap-2.5 leading-relaxed">
        <Info className="size-4 text-[var(--accent)] shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div>
            <span className="font-semibold text-[var(--text)]">Safe Update Architecture: </span>
            Cryptographically signed updates with pre-update WAL checkpointing and verified database snapshot recovery. If an update or database migration fails, user tracking data is automatically restored. Application binary rollback is managed separately.
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-[var(--muted)] pt-1">
            <span>• Distribution: <b>GitHub Releases</b></span>
            <span>• Cryptographic Verification: <b>Minisign / Ed25519</b></span>
            <span>• Installer Package: <b>Windows NSIS x64</b></span>
            <span>• Database Safety: <b>WAL Flush + Snapshot Recovery</b></span>
          </div>
        </div>
      </div>
    </div>
  )
}

