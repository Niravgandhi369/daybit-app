import {
  Download,
  ShieldAlert,
  SlidersHorizontal,
  Puzzle,
  TrendingUp,
  ArrowRight,
} from 'lucide-react'

export function LandingHowItWorks() {
  const steps = [
    {
      step: '01',
      title: 'Install Daybit for Windows',
      icon: Download,
      desc: 'Download the lightweight Windows installer. Daybit launches immediately with an embedded SQLite database and zero cloud accounts required.',
      details: 'Self-contained, fast, and ready out of the box with WebView2.',
    },
    {
      step: '02',
      title: 'Configure Tracking Permissions',
      icon: ShieldAlert,
      desc: 'Grant local activity monitoring permissions with full transparency. You have granular control to pause, resume, or revoke tracking at any time.',
      details: 'Blacklist private applications and customize idle detection timeout thresholds.',
    },
    {
      step: '03',
      title: 'Choose Basic or Detailed Mode',
      icon: SlidersHorizontal,
      desc: 'Select your preferred privacy granularity. Choose Basic Mode for daily aggregate summaries, or Detailed Mode for high-resolution interval timelines.',
      details: 'Basic Mode stores zero window titles and zero intraday interval timestamps.',
    },
    {
      step: '04',
      title: 'Install Desired Browser Extension',
      icon: Puzzle,
      desc: 'Add the companion extension for Google Chrome, Edge, Brave, or Firefox. Extensions install separately to capture sanitized web domains without query parameters.',
      details: 'Companion extensions operate locally and are installed independently from browser stores or ZIPs.',
    },
    {
      step: '05',
      title: 'Understand Activity & Study Habits',
      icon: TrendingUp,
      desc: 'Gain objective clarity over your focus cycles, maintain study streaks, and optimize your daily rhythm without the threat of third-party surveillance.',
      details: 'Export reports or database backups anytime with 100% data sovereignty.',
    },
  ]

  return (
    <section id="how-it-works" className="py-20 sm:py-28 bg-[var(--card)]/40 border-t border-[var(--border)]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
            Simple, Transparent Workflow
          </span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
            How Daybit Works
          </h2>
          <p className="mt-4 text-base text-[var(--muted)] leading-relaxed">
            From initial setup to daily study tracking, Daybit is built to be unobtrusive, reliable,
            and completely under your control.
          </p>
        </div>

        {/* 5-Step Process Cards */}
        <div className="mt-16 grid grid-cols-1 gap-6 md:grid-cols-5">
          {steps.map((s, idx) => {
            const Icon = s.icon
            return (
              <div
                key={s.step}
                className="relative flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 transition-all duration-200 hover:border-[var(--accent)]/50"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xl font-extrabold text-[var(--accent)]">
                      {s.step}
                    </span>
                    <div className="grid size-9 place-items-center rounded-lg bg-[var(--soft-accent)] text-[var(--accent)]">
                      <Icon className="size-4" />
                    </div>
                  </div>

                  <h3 className="mt-4 text-sm font-bold text-[var(--text)]">
                    {s.title}
                  </h3>

                  <p className="mt-2 text-xs text-[var(--muted)] leading-relaxed">
                    {s.desc}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-[var(--border)]/60 text-[11px] text-[var(--muted)]">
                  {s.details}
                </div>

                {idx < steps.length - 1 && (
                  <div className="hidden md:block absolute -right-3.5 top-1/2 -translate-y-1/2 z-10 text-[var(--muted)]/40">
                    <ArrowRight className="size-4" />
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Extension Notice Callout */}
        <div className="mt-10 rounded-2xl border border-[var(--accent)]/30 bg-[var(--soft-accent)]/30 p-4 sm:p-6 text-center sm:text-left sm:flex sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-[var(--accent)] text-white shrink-0">
              <Puzzle className="size-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-[var(--text)]">
                Note on Browser Extensions
              </h4>
              <p className="text-xs text-[var(--muted)]">
                Browser extensions are standalone companions that install directly into Chrome, Edge,
                Brave, or Firefox. They communicate with Daybit locally and are never bundled inside
                the Windows executable.
              </p>
            </div>
          </div>
          <a
            href="#download"
            className="mt-4 sm:mt-0 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline shrink-0"
          >
            <span>View Extension Downloads</span>
            <ArrowRight className="size-3.5" />
          </a>
        </div>
      </div>
    </section>
  )
}

