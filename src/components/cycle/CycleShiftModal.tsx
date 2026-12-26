import React from 'react'
import { AlertTriangle, Clock, Calendar, Check, X } from 'lucide-react'
import type { CycleShiftPreview, WeekStartDay } from '../../core/models'
import { parse24To12, format12Display } from '../../core/utils/cycle'

interface CycleShiftModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => Promise<void>
  preview: CycleShiftPreview | null
  pendingResetTime: string
  pendingTimezone: string
  pendingWeekStart: WeekStartDay
  isLoading: boolean
}

export function CycleShiftModal({
  isOpen,
  onClose,
  onConfirm,
  preview,
  pendingResetTime,
  pendingTimezone,
  pendingWeekStart,
  isLoading,
}: CycleShiftModalProps) {
  if (!isOpen || !preview) return null

  const formatHoursMinutes = (totalSeconds: number) => {
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    if (hours === 0 && minutes === 0) return '0m'
    if (hours === 0) return `${minutes}m`
    return `${hours}h ${minutes}m`
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="card w-full max-w-lg p-6 space-y-5 border border-[var(--border)] shadow-2xl bg-[var(--card)] text-[var(--text)] rounded-2xl">
        {/* Header */}
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)]">
              <Clock className="size-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--text)]">Confirm Tracking Cycle Shift</h3>
              <p className="text-xs text-[var(--muted)]">Review the immediate recalculation for your active cycle</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isLoading}
            className="text-[var(--muted)] hover:text-[var(--text)] transition p-1"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Shift Details Comparison */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)] p-4 space-y-3">
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-[var(--muted)]">
                New Reset Time
              </span>
              <div className="mt-0.5 text-sm font-bold text-[var(--text)] flex items-center gap-1.5">
                <span>{pendingResetTime}</span>
                <span className="text-xs font-semibold text-[var(--accent)] bg-[var(--soft-accent)] px-1.5 py-0.5 rounded-md border border-[var(--border)]">
                  {format12Display(
                    parse24To12(pendingResetTime).hour12,
                    parse24To12(pendingResetTime).minute,
                    parse24To12(pendingResetTime).period
                  )}
                </span>
              </div>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-[var(--muted)]">
                Timezone
              </span>
              <div className="mt-0.5 text-sm font-bold text-[var(--text)] truncate">
                {pendingTimezone === 'auto' ? 'Auto-detected (Host OS)' : pendingTimezone}
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--border)] grid grid-cols-2 gap-4 text-xs">
            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-[var(--muted)]">
                Active Cycle Date
              </span>
              <div className="mt-0.5 font-semibold text-[var(--text)]">
                {preview.currentCycleDate} ➔ <span className="text-[var(--accent)]">{preview.newCycleDate}</span>
              </div>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-[var(--muted)]">
                Rebalanced Screen Time
              </span>
              <div className="mt-0.5 font-semibold text-[var(--text)]">
                {formatHoursMinutes(preview.rebalancedSeconds)}
              </div>
            </div>
          </div>
        </div>

        {/* Study Goal Impact */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--soft-accent)]/50 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text)]">
            <Calendar className="size-4 text-[var(--accent)]" />
            <span>Study Time Impact</span>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs pt-1">
            <div>
              <span className="text-[11px] text-[var(--muted)]">Today's Study:</span>
              <div className="font-semibold text-[var(--text)]">
                {formatHoursMinutes(preview.previousDailyStudySeconds)} ➔{' '}
                <span className={preview.newDailyStudySeconds < preview.previousDailyStudySeconds ? 'text-amber-500' : 'text-emerald-500'}>
                  {formatHoursMinutes(preview.newDailyStudySeconds)}
                </span>
              </div>
            </div>
            <div>
              <span className="text-[11px] text-[var(--muted)]">Weekly Study:</span>
              <div className="font-semibold text-[var(--text)]">
                {formatHoursMinutes(preview.previousWeeklyStudySeconds)} ➔{' '}
                <span className="text-[var(--accent)]">
                  {formatHoursMinutes(preview.newWeeklyStudySeconds)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Dynamic Goal Revocation Warning (D-13 Option B Approved) */}
        {preview.willRevokeDailyGoal && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-600 dark:text-amber-400">
            <AlertTriangle className="size-5 shrink-0 mt-0.5 text-amber-500" />
            <div className="space-y-1">
              <span className="font-bold">Goal Revocation Notice (D-13 Approved)</span>
              <p className="text-[11px] leading-relaxed">
                Rebalancing your active cycle moves some earlier study activity to yesterday's cycle. Because your remaining active study time falls below your daily target, your daily goal achievement for today will be dynamically revoked.
              </p>
            </div>
          </div>
        )}

        {/* Informational Policy Notice */}
        <p className="text-[11px] leading-relaxed text-[var(--muted)]">
          Past completed cycles remain strictly sealed. In Detailed Mode, all raw session records remain 100% continuous and immutable.
        </p>

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-xs font-semibold text-[var(--text)] hover:bg-[var(--hover)] transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isLoading}
            className="flex items-center gap-2 rounded-xl gradient-bg px-5 py-2.5 text-xs font-bold text-white shadow-md hover:brightness-110 transition disabled:opacity-50"
          >
            {isLoading ? (
              <span>Rebalancing...</span>
            ) : (
              <>
                <Check className="size-4" />
                <span>Confirm & Shift</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}

