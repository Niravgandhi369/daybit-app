import React from 'react'
import { Award, Target, Timer, X, Sparkles } from 'lucide-react'
import type { GoalAchievement } from '../../core/feedback/useGoalFeedback'
import { EvolvingFlame } from '../study/EvolvingFlame'

interface GoalCompletionToastProps {
  onDismiss: () => void
  achievement: GoalAchievement | null
}

export const GoalCompletionToast: React.FC<GoalCompletionToastProps> = ({ achievement, onDismiss }) => {
  if (!achievement) return null

  const isReducedMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const renderIcon = () => {
    switch (achievement.type) {
      case 'session_completed':
        return <Timer className="size-5" />
      case 'daily_goal_achieved':
        return <Target className="size-5" />
      case 'streak_milestone_achieved':
        return <EvolvingFlame stage={achievement.stage ?? 1} size="md" />
      case 'weekly_goal_achieved':
      default:
        return <Award className="size-5" />
    }
  }

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={`fixed bottom-6 right-6 z-50 max-w-sm w-full p-4 rounded-2xl border border-[var(--accent)] bg-[var(--card)] shadow-2xl backdrop-blur-md transition-all duration-300 ${
        isReducedMotion ? 'opacity-100' : 'animate-in fade-in slide-in-from-bottom-4'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="relative shrink-0">
          <div className="grid size-10 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)]">
            {renderIcon()}
          </div>
          {!isReducedMotion && (
            <span className="absolute -top-1 -right-1 flex size-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--accent)] opacity-75" />
              <span className="relative inline-flex rounded-full size-3 bg-[var(--accent)]" />
            </span>
          )}
        </div>

        <div className="flex-1 min-w-0 pr-1">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text)]">
            <span className="truncate">{achievement.title}</span>
            <span className="shrink-0 text-[10px] font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-1.5 py-0.5 rounded border border-[var(--border)]">
              {achievement.durationLabel}
            </span>
            <Sparkles className="size-3 text-amber-400 shrink-0 ml-auto" />
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted)]">
            {achievement.description}
          </p>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition"
          aria-label="Dismiss completion notification"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-[var(--hover)]">
        <div
          className={`h-full bg-[var(--accent)] rounded-full ${
            isReducedMotion ? 'w-full' : 'w-full transition-all duration-500'
          }`}
        />
      </div>
    </aside>
  )
}
