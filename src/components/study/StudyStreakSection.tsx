import React from 'react'
import { EvolvingFlame } from './EvolvingFlame'
import { resolveCumulativeStreakDisplayState } from '../../core/utils/studyStreak'

export interface StudyStreakSectionProps {
  streakDays?: number
  bestStreakDays?: number
  streakStage?: number
  nextMilestoneDays?: number
  progressPercent?: number
  compact?: boolean
  className?: string
  currentContinuousStreakDays?: number
  currentStage?: number
  nextStageTarget?: number
}

/**
 * StudyStreakSection Component
 *
 * Renders the Study Streak & Evolving Flame module with strictly cumulative streak counts
 * and cumulative milestone progress toward the next absolute stage target.
 */
export const StudyStreakSection: React.FC<StudyStreakSectionProps> = ({
  streakDays = 0,
  bestStreakDays = 0,
  streakStage,
  nextMilestoneDays,
  progressPercent,
  compact = false,
  className = '',
  currentContinuousStreakDays,
  currentStage,
  nextStageTarget,
}) => {
  const continuousStreak = currentContinuousStreakDays !== undefined ? currentContinuousStreakDays : streakDays
  const state = resolveCumulativeStreakDisplayState({
    streakDays: continuousStreak,
    bestStreakDays,
    streakStage: currentStage !== undefined ? currentStage : streakStage,
    nextMilestoneDays: nextStageTarget !== undefined ? nextStageTarget : nextMilestoneDays,
    progressPercent,
  })

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {/* Top row: Flame, streak count, and stage pill */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <EvolvingFlame
            stage={state.currentStage}
            streak={state.cumulativeDays}
            size="sm"
          />
          <span className="text-xs font-bold text-[var(--text)] truncate tabular-nums">
            {state.cumulativeDays} {state.cumulativeDays === 1 ? 'day' : 'days'} streak
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="rounded-full bg-[var(--soft-accent)] px-2 py-0.5 text-[9px] font-extrabold tracking-wide text-[var(--accent)]">
            {`Stage ${state.currentStage}`}
          </span>
        </div>
      </div>

      {/* Cumulative progress details row */}
      <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--muted)] tabular-nums">
        <span className="truncate">{state.progressLabel}</span>
        <span className="font-semibold text-[var(--text)] shrink-0">
          {state.remainingLabel}
        </span>
      </div>

      {/* Progress track (cumulative streak / next milestone) */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--track)]">
        <div
          className="gradient-bg h-full rounded-full transition-all duration-500"
          style={{ width: `${state.progressPercent}%` }}
        />
      </div>

      {/* Sub-label: Best-ever streak momentum */}
      {!compact && state.bestStreakDays > 0 && (
        <div className="mt-0.5 flex items-center justify-between text-[9px] text-[var(--muted)] opacity-85">
          <span>{state.stageName}</span>
          <span className="font-medium">Best: {state.bestStreakDays}d</span>
        </div>
      )}
    </div>
  )
}

