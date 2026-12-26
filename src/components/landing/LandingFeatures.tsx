import {
  AppWindow,
  Globe,
  Clock,
  PauseCircle,
  Tag,
  BookOpen,
  Flame,
  FileSpreadsheet,
  RotateCw,
  Database,
  CheckCircle2,
} from 'lucide-react'

export function LandingFeatures() {
  const features = [
    {
      id: 'app-tracking',
      title: 'Application Usage Tracking',
      icon: AppWindow,
      badge: 'Desktop Native',
      color: 'text-blue-500 bg-blue-500/10',
      description:
        'Captures active foreground application focus with per-second precision. Distinguishes active work from background windows without recording keystrokes.',
      points: ['Window focus polling', 'Background vs foreground segregation', 'Configurable application exclusions'],
    },
    {
      id: 'web-tracking',
      title: 'Website Usage Tracking',
      icon: Globe,
      badge: 'Browser Companion',
      color: 'text-emerald-500 bg-emerald-500/10',
      description:
        'Companion extensions for Chromium and Firefox track web activity by domain. Sensitive URL parameters, tokens, and paths are stripped immediately before storage.',
      points: ['Immediate parameter sanitization', 'Domain whitelisting & blacklisting', 'Multi-tab focus reconciliation'],
    },
    {
      id: 'timeline',
      title: 'Activity Timeline',
      icon: Clock,
      badge: 'Visual Analytics',
      color: 'text-indigo-500 bg-indigo-500/10',
      description:
        'High-resolution chronological interval visualization. Inspect intraday focus blocks, track transitions, and audit your work cadence with zoomable viewports.',
      points: ['Zoom levels from 1x to 6x', 'Intraday session blocks', 'Detailed mode chronological audit'],
    },
    {
      id: 'idle-detection',
      title: 'Smart Idle Detection',
      icon: PauseCircle,
      badge: 'Zero Phantom Time',
      color: 'text-amber-500 bg-amber-500/10',
      description:
        'Intelligently detects when you step away from your keyboard and mouse. Freezes active sessions at the last verified active timestamp to prevent artificial time bloat.',
      points: ['Configurable thresholds (1–15m)', 'Verified timestamp finalization', 'Zero fabricated activity during absence'],
    },
    {
      id: 'classification',
      title: 'Productivity Classification',
      icon: Tag,
      badge: 'Customizable Rules',
      color: 'text-purple-500 bg-purple-500/10',
      description:
        'Categorize applications and websites into Productive, Unproductive, Neutral, or Ambiguous. Ambiguous classification strictly shields sensitive window names across UI.',
      points: ['Productive, Unproductive, Neutral, Ambiguous', 'Ambiguous name shielding', 'Rule precedence & priority order'],
    },
    {
      id: 'study-tracking',
      title: 'Study Tracking Suite',
      icon: BookOpen,
      badge: 'Academic & Deep Work',
      color: 'text-teal-500 bg-teal-500/10',
      description:
        'Dedicated study sessions with subject tagging, session timers, and target milestones tailored for students, researchers, and professional certification learners.',
      points: ['Subject & topic categorization', 'Live study session timer', 'Dedicated deep work analytics'],
    },
    {
      id: 'goals-streaks',
      title: 'Study Goals & Evolving Streaks',
      icon: Flame,
      badge: 'Habit Formation',
      color: 'text-orange-500 bg-orange-500/10',
      description:
        'Set daily study targets and maintain multi-day streaks with visual flame indicators that evolve through Sprout, Ember, Flame, and Inferno milestones.',
      points: ['Daily and weekly study targets', 'Evolving flame icon tiers', 'Zero streak calculation drift'],
    },
    {
      id: 'reports',
      title: 'Activity & Study Reports',
      icon: FileSpreadsheet,
      badge: 'Immutable Snapshots',
      color: 'text-cyan-500 bg-cyan-500/10',
      description:
        'Generate exportable analytics and trend summaries across custom date ranges. Saved reports preserve historical snapshot integrity without retroactive recalculation.',
      points: ['Custom date range summaries', 'Exportable local reports', 'Non-destructive snapshot retention'],
    },
    {
      id: 'daily-cycle',
      title: 'Custom Daily Tracking Cycles',
      icon: RotateCw,
      badge: 'Shift & Night Owl Friendly',
      color: 'text-rose-500 bg-rose-500/10',
      description:
        'Configure custom day-start reset times (e.g., 4:00 AM) that align with your natural sleep schedule, with seamless midnight-crossing resilience and DST adaptation.',
      points: ['Configurable cycle start time', 'Midnight-crossing resilience', 'Full Daylight Saving Time handling'],
    },
    {
      id: 'local-privacy',
      title: 'Privacy & Local-First Storage',
      icon: Database,
      badge: 'Data Sovereignty',
      color: 'text-emerald-400 bg-emerald-400/10',
      description:
        'Every record resides strictly in an embedded SQLite database on your Windows filesystem. No accounts required, no telemetry, and complete user ownership.',
      points: ['Embedded SQLite with WAL mode', 'Zero remote server transmission', 'One-click full database export or wipe'],
    },
  ]

  return (
    <section id="features" className="py-20 sm:py-28 bg-[var(--bg)] border-t border-[var(--border)]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="mx-auto max-w-3xl text-center">
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
            Comprehensive Capability Suite
          </span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
            Engineered for Deep Focus. Designed for Absolute Sovereignty.
          </h2>
          <p className="mt-4 text-base text-[var(--muted)] leading-relaxed">
            Every feature in Daybit is designed around one non-negotiable principle: you deserve
            deep, actionable clarity over your time and study habits without sacrificing your
            privacy to corporate cloud surveillance.
          </p>
        </div>

        {/* Feature Grid */}
        <div className="mt-14 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => {
            const Icon = f.icon
            return (
              <div
                key={f.id}
                className="group relative flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 transition-all duration-200 hover:border-[var(--accent)]/40 hover:shadow-lg"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className={`grid size-11 place-items-center rounded-xl ${f.color}`}>
                      <Icon className="size-5" />
                    </div>
                    <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--muted)]">
                      {f.badge}
                    </span>
                  </div>

                  <h3 className="mt-5 text-lg font-bold text-[var(--text)] group-hover:text-[var(--accent)] transition-colors">
                    {f.title}
                  </h3>

                  <p className="mt-2.5 text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
                    {f.description}
                  </p>
                </div>

                <div className="mt-5 pt-4 border-t border-[var(--border)]/60 space-y-1.5">
                  {f.points.map((pt, idx) => (
                    <div key={idx} className="flex items-center gap-2 text-xs text-[var(--text)]/80">
                      <CheckCircle2 className="size-3.5 text-[var(--accent)] shrink-0" />
                      <span>{pt}</span>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}

