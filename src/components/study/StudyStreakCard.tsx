import React from 'react'
import { EvolvingFlame } from './EvolvingFlame'
import { resolveCumulativeStreakDisplayState } from '../../core/utils/studyStreak'

export interface StudyStreakCardProps {
  streakDays?: number
  bestStreakDays?: number
  streakStage?: number
  nextMilestoneDays?: number
  progressPercent?: number
  className?: string
  currentContinuousStreakDays?: number
  currentStage?: number
  nextStageTarget?: number
}

/**
 * StudyStreakCard Component
 *
 * Replaces the Idle Time card in the Activity Overview dashboard.
 * Preserves the card dimensions, typography, spacing, and theme variables
 * of Daybit's primary summary cards (StatCard).
 *
 * Displays:
 * 1. Evolving flame icon using the 6-stage evolution system.
 * 2. Current consecutive streak in days ("X days") - strictly cumulative and never resets on stage change.
 * 3. Current evolution stage badge ("Stage Y").
 * 4. Cumulative milestone progress ("Progress: X/M days toward Stage Y+1" and "Remaining: Z days").
 * 5. Best-ever streak pill ("Best: Nd").
 * 6. Sleek progress bar scaled by cumulative streak / next milestone.
 */
export const StudyStreakCard: React.FC<StudyStreakCardProps> = ({
  streakDays = 0,
  bestStreakDays = 0,
  streakStage,
  nextMilestoneDays,
  progressPercent,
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
    <div
      className={`card summary-card group relative flex flex-col justify-between overflow-hidden p-4 sm:p-[18px] h-full ${className}`}
      role="region"
      aria-label="Study streak overview"
    >
      <span className="gradient-bg absolute inset-x-0 top-0 h-[3px] opacity-80" />

      <div>
        {/* Top row: Flame icon in standard 40px container & Stage badge */}
        <div className="mb-3.5 flex items-center justify-between">
          <div className="grid size-10 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)] transition-transform duration-200 group-hover:scale-105">
            <EvolvingFlame stage={state.currentStage} streak={state.cumulativeDays} size="md" />
          </div>
          <div className="flex items-center gap-1 rounded-full bg-[var(--soft-accent)] px-2.5 py-1 text-[10px] font-bold text-[var(--accent)]">
            {`Stage ${state.currentStage}`}
          </div>
        </div>

        {/* Card Header Label */}
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
          Study Streak
        </div>

        {/* Primary Streak Days Count - Always Continuous & Cumulative */}
        <div className="mt-1 text-[25px] font-bold tracking-[-0.04em] text-[var(--text)] tabular-nums">
          {state.cumulativeDays} {state.cumulativeDays === 1 ? 'day' : 'days'}
        </div>

        {/* Cumulative milestone progress & remaining days */}
        <div className="mt-1 text-[10px] font-medium text-[var(--muted)] tabular-nums truncate">
          {state.progressLabel}
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-[var(--muted)] tabular-nums">
          <span className="truncate">{state.remainingLabel}</span>
          {state.bestStreakDays > 0 && (
            <span className="font-semibold text-[var(--text)] shrink-0">
              Best: {state.bestStreakDays}d
            </span>
          )}
        </div>
      </div>

      {/* Progress track (cumulative streak / next milestone) */}
      <div className="mt-3">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--track)]">
          <div
            className="gradient-bg h-full rounded-full transition-all duration-500"
            style={{ width: `${state.progressPercent}%` }}
          />
        </div>
      </div>
    </div>
  )
}

