import type { ReactNode } from 'react'
import { GraduationCap, TrendingDown, TrendingUp } from 'lucide-react'
import type { Period } from '../../core/models'
import { formatMinutes } from '../../core/utils/formatters'

export interface StudyTimeComparisonResult {
  detail: string
  direction: 'up' | 'down' | 'neutral'
  previousText: string
  todayText: string
  isObserved: boolean
}

/**
 * Calculates accurate comparison between today's and previous day's study duration:
 * - Previous day > 0: ((today - previous day) / previous day) * 100
 * - Equal durations: 0%
 * - Previous day = 0 and today > 0: "New"
 * - Missing or unobserved previous-day data: "New" (if today > 0) or "—" without fabricating zero
 */
export function calculateStudyTimeComparison(
  todayMinutes: number,
  previousMinutes: number | null | undefined
): StudyTimeComparisonResult {
  const safeToday = Math.max(0, Math.round(Number.isFinite(todayMinutes) ? todayMinutes : 0))
  const todayText = formatMinutes(safeToday)

  if (previousMinutes === null || previousMinutes === undefined) {
    return {
      detail: safeToday > 0 ? 'New' : '—',
      direction: safeToday > 0 ? 'up' : 'neutral',
      previousText: 'No prior data',
      todayText,
      isObserved: false,
    }
  }

  const safePrev = Math.max(0, Math.round(Number.isFinite(previousMinutes) ? previousMinutes : 0))
  const previousText = formatMinutes(safePrev)

  if (safePrev === 0) {
    if (safeToday > 0) {
      return {
        detail: 'New',
        direction: 'up',
        previousText,
        todayText,
        isObserved: true,
      }
    }
    return {
      detail: '0%',
      direction: 'neutral',
      previousText,
      todayText,
      isObserved: true,
    }
  }

  if (safeToday === safePrev) {
    return {
      detail: '0%',
      direction: 'neutral',
      previousText,
      todayText,
      isObserved: true,
    }
  }

  const diff = Math.round(((safeToday - safePrev) / safePrev) * 100)
  if (diff > 0) {
    return {
      detail: `+${diff}%`,
      direction: 'up',
      previousText,
      todayText,
      isObserved: true,
    }
  }

  return {
    detail: `${diff}%`,
    direction: 'down',
    previousText,
    todayText,
    isObserved: true,
  }
}

export interface StudyTimeSummaryCardProps {
  todayMinutes: number
  previousMinutes: number | null | undefined
  period?: Period
  className?: string
  extra?: ReactNode
  highlight?: boolean
}

/**
 * Overview Study Time Summary Card harmonized with neighboring summary cards:
 * - Upper left: 40px icon container (GraduationCap) matching StatCard & StudyStreakCard
 * - Upper right: Percentage comparison badge
 * - Upper section: Uppercase label ("STUDY TIME TODAY") and primary study duration
 * - Lower section: Subtle divider with "Previous day:" label and matching prominent duration
 */
export function StudyTimeSummaryCard({
  todayMinutes,
  previousMinutes,
  period = 'Daily',
  className = '',
  extra,
  highlight = false,
}: StudyTimeSummaryCardProps) {
  const comparison = calculateStudyTimeComparison(todayMinutes, previousMinutes)
  const isWeekly = period === 'Weekly'

  const titleText = isWeekly ? 'STUDY TIME this week' : 'STUDY TIME today'
  const prevLabelText = isWeekly ? 'Previous week:' : 'Previous day:'

  const badgeStyle =
    comparison.direction === 'down'
      ? 'bg-rose-500/12 text-rose-400'
      : comparison.direction === 'up'
        ? 'bg-[var(--soft-accent)] text-[var(--accent)]'
        : 'bg-[var(--hover)] text-[var(--muted)]'

  // Ensure both today's and previous day's durations share the exact same prominent size and weight
  const maxLen = Math.max(comparison.todayText.length, comparison.previousText.length)
  const durationSizeClass =
    maxLen <= 12
      ? 'text-[25px]'
      : maxLen <= 14
        ? 'text-[21px] sm:text-[23px]'
        : 'text-[18px] sm:text-[20px]'

  return (
    <div
      className={`card summary-card group relative flex flex-col justify-between overflow-hidden p-4 sm:p-[18px] h-full ${className}`}
    >
      <span className="gradient-bg absolute inset-x-0 top-0 h-[3px] opacity-80" />

      <div>
        {/* Header: Icon container on Upper Left, Percentage/New Badge on Upper Right */}
        <div className="mb-3.5 flex items-center justify-between">
          <div
            className={`grid size-10 place-items-center rounded-xl transition-transform duration-200 group-hover:scale-105 ${
              highlight
                ? 'gradient-bg text-white shadow-lg shadow-blue-500/10'
                : 'bg-[var(--soft-accent)] text-[var(--accent)]'
            }`}
          >
            <GraduationCap className="size-[19px]" strokeWidth={2.25} />
          </div>
          <div className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold shrink-0 ${badgeStyle}`}>
            {comparison.direction === 'down' && <TrendingDown className="size-3" />}
            {comparison.direction === 'up' && <TrendingUp className="size-3" />}
            <span>{comparison.detail}</span>
          </div>
        </div>

        {/* Primary Label */}
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
          {titleText}
        </div>

        {/* Current Period Study Time in Large Bold Text */}
        <div className={`mt-1 font-bold tracking-[-0.03em] text-[var(--text)] whitespace-nowrap tabular-nums leading-tight ${durationSizeClass}`}>
          {comparison.todayText}
        </div>
      </div>

      {/* Previous Period Section with Subtle Divider */}
      <div className="mt-3.5 border-t border-[var(--border)] pt-2.5">
        <div className="text-[10px] sm:text-[11px] font-medium text-[var(--muted)]">
          {prevLabelText}
        </div>
        <div className={`mt-0.5 font-bold tracking-[-0.03em] text-[var(--text)] whitespace-nowrap tabular-nums leading-tight ${durationSizeClass}`}>
          {comparison.previousText}
        </div>
      </div>

      {extra && <div className="mt-3.5 border-t border-[var(--border)] pt-2.5">{extra}</div>}
    </div>
  )
}
