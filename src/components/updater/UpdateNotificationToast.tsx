import { useState, useEffect } from 'react'
import { Sparkles, ArrowRight, X, Download, ShieldCheck } from 'lucide-react'
import { updaterService } from '../../core/services/updaterService'
import type { UpdateInfo, UpdateStatus } from '../../core/services/contracts/IUpdateService'

export function UpdateNotificationToast() {
  const [status, setStatus] = useState<UpdateStatus>(() => updaterService.getStatus())
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(() => updaterService.getUpdateInfo())
  const [isUpdating, setIsUpdating] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    return updaterService.subscribe((newStatus) => {
      setStatus(newStatus)
      setUpdateInfo(updaterService.getUpdateInfo())
      if (newStatus !== 'available') {
        setIsUpdating(false)
      }
    })
  }, [])

  if (dismissed || status !== 'available' || !updateInfo) {
    return null
  }

  const handleUpdateNow = async () => {
    setIsUpdating(true)
    await updaterService.startSafeUpdate()
  }

  const handleDismiss = () => {
    setDismissed(true)
    updaterService.dismissNotification()
  }

  return (
    <div
      role="alert"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 w-full max-w-sm sm:max-w-md animate-in fade-in slide-in-from-bottom-4 duration-300 pointer-events-auto"
    >
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)]/95 backdrop-blur-md p-4 sm:p-5 shadow-2xl shadow-black/20 ring-1 ring-[var(--accent)]/15">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)]">
              <Sparkles className="size-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                  Update Ready
                </span>
                <span className="rounded-full bg-[var(--soft-accent)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                  v{updateInfo.version}
                </span>
              </div>
              <h3 className="text-sm font-bold text-[var(--text)] mt-0.5">
                Daybit v{updateInfo.version} is available
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss update notification"
            className="rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition"
          >
            <X className="size-4" />
          </button>
        </div>

        {updateInfo.releaseNotes && updateInfo.releaseNotes.length > 0 && (
          <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg)]/50 p-2.5">
            <p className="text-[11px] font-medium text-[var(--text)] mb-1">What's new:</p>
            <ul className="space-y-1 text-[11px] text-[var(--muted)]">
              {updateInfo.releaseNotes.slice(0, 3).map((note, idx) => (
                <li key={idx} className="flex items-start gap-1.5 leading-relaxed">
                  <span className="text-[var(--accent)] mt-0.5">•</span>
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-2.5 flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
          <ShieldCheck className="size-3 text-emerald-500 shrink-0" />
          <span>Includes verified pre-update database snapshot & rollback safety.</span>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={handleUpdateNow}
            disabled={isUpdating}
            className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] hover:brightness-110 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50"
          >
            {isUpdating ? (
              <>
                <Download className="size-3.5 animate-bounce" />
                <span>Preparing safe update...</span>
              </>
            ) : (
              <>
                <span>Update Now</span>
                <ArrowRight className="size-3.5" />
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition"
          >
            Later
          </button>
        </div>
      </div>
    </div>
  )
}

