import { useState } from 'react'
import {
  Download,
  ArrowRight,
  ShieldCheck,
  EyeOff,
  Flame,
  Cpu,
  Sparkles,
  BarChart3,
  Clock,
  BookOpen,
  PieChart,
  Monitor,
  Laptop,
} from 'lucide-react'
import { DaybitIcon } from '../ui/DaybitIcon'

interface LandingHeroProps {
  onScrollToDownload: () => void
  onScrollToFeatures: () => void
  onNavigateToApp: () => void
}

type PreviewTab = 'overview' | 'apps' | 'timeline' | 'study'
type PreviewPlatform = 'windows' | 'macos'

function detectVisitorPlatform(): PreviewPlatform {
  if (typeof window === 'undefined') return 'windows'
  try {
    const userAgent = (navigator.userAgent || '').toLowerCase()
    const platform = (
      (navigator as any).userAgentData?.platform ||
      navigator.platform ||
      ''
    ).toLowerCase()
    if (userAgent.includes('mac') || platform.includes('mac')) {
      return 'macos'
    }
  } catch {}
  return 'windows'
}

export function LandingHero({
  onScrollToDownload,
  onScrollToFeatures,
  onNavigateToApp,
}: LandingHeroProps) {
  const [activeTab, setActiveTab] = useState<PreviewTab>('overview')
  const [previewPlatform, setPreviewPlatform] = useState<PreviewPlatform>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = sessionStorage.getItem('daybit_preview_platform')
        if (saved === 'windows' || saved === 'macos') return saved
      } catch {}
      return detectVisitorPlatform()
    }
    return 'windows'
  })

  const handlePlatformChange = (platform: PreviewPlatform) => {
    setPreviewPlatform(platform)
    try {
      sessionStorage.setItem('daybit_preview_platform', platform)
    } catch {}
  }

  return (
    <section className="relative overflow-hidden pt-28 pb-16 sm:pt-36 sm:pb-24 lg:pt-40 lg:pb-28">
      {/* Background Gradient Mesh */}
      <div
        className="pointer-events-none absolute inset-x-0 -top-40 -z-10 transform-gpu overflow-hidden blur-3xl sm:-top-80"
        aria-hidden="true"
      >
        <div
          className="relative left-[calc(50%-11rem)] aspect-[1155/678] w-[36.125rem] -translate-x-1/2 rotate-[30deg] bg-gradient-to-tr from-[var(--accent)] to-[#91bcff] opacity-20 sm:left-[calc(50%-30rem)] sm:w-[72.1875rem]"
          style={{
            clipPath:
              'polygon(74.1% 44.1%, 100% 61.6%, 97.5% 26.9%, 85.5% 0.1%, 80.7% 2%, 72.5% 32.5%, 60.2% 62.4%, 52.4% 68.1%, 47.5% 58.3%, 45.2% 34.5%, 27.5% 76.7%, 0.1% 64.9%, 17.9% 100%, 27.6% 76.8%, 76.1% 97.7%, 74.1% 44.1%)',
          }}
        />
      </div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Hero Copy */}
        <div className="mx-auto max-w-3xl text-center">
          {/* Eyebrow Badge */}
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--card)]/90 px-3.5 py-1.5 text-xs font-semibold text-[var(--accent)] shadow-sm backdrop-blur-sm">
            <span className="flex size-2 rounded-full bg-[var(--accent)] animate-pulse" />
            <span>Public Beta Release Candidate v1.0.0-beta.1</span>
            <span className="text-[var(--muted)]">·</span>
            <span className="text-[var(--text)] font-medium">100% Local-First Architecture</span>
          </div>

          {/* Main Headline */}
          <h1 className="mt-6 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-5xl lg:text-6xl leading-[1.12]">
            Your Computer Activity & Study Habits.{' '}
            <span className="bg-gradient-to-r from-[var(--accent)] to-[#60a5fa] bg-clip-text text-transparent">
              Private. Uncompromised.
            </span>
          </h1>

          {/* Subtitle */}
          <p className="mt-6 text-base sm:text-lg leading-relaxed text-[var(--muted)]">
            Daybit is an offline-first Windows tracking system engineered for deep focus, structured
            study, and absolute privacy. 100% embedded SQLite storage — zero surveillance, zero
            keystroke logging, and zero external telemetry upload.
          </p>

          {/* Call to Actions */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={onScrollToDownload}
              className="flex items-center gap-2.5 rounded-xl bg-[var(--accent)] px-6 py-3.5 text-sm font-semibold text-white shadow-md transition-all hover:opacity-95 hover:shadow-lg cursor-pointer active:scale-[0.99]"
            >
              <Download className="size-4" />
              <span>Download for Windows</span>
            </button>

            <button
              type="button"
              onClick={onScrollToFeatures}
              className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)]/80 px-5 py-3.5 text-sm font-semibold text-[var(--text)] transition-colors hover:bg-[var(--hover)] cursor-pointer"
            >
              <span>Explore Features</span>
              <ArrowRight className="size-4 text-[var(--muted)]" />
            </button>

            <button
              type="button"
              onClick={onNavigateToApp}
              className="flex items-center gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--soft-accent)] px-5 py-3.5 text-sm font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--soft-accent)]/80 cursor-pointer"
            >
              <Sparkles className="size-4" />
              <span>Interactive Web Demo</span>
            </button>
          </div>

          {/* 4 Trust Invariants */}
          <div className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4 text-left">
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/50 p-3">
              <ShieldCheck className="size-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-[var(--text)]">Local SQLite</div>
                <div className="text-[11px] text-[var(--muted)]">Zero cloud database</div>
              </div>
            </div>
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/50 p-3">
              <EyeOff className="size-4 text-emerald-500 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-[var(--text)]">No Keystrokes</div>
                <div className="text-[11px] text-[var(--muted)]">No screenshots taken</div>
              </div>
            </div>
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/50 p-3">
              <Cpu className="size-4 text-cyan-500 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-[var(--text)]">Sub-ms IPC</div>
                <div className="text-[11px] text-[var(--muted)]">Rust + Tauri engine</div>
              </div>
            </div>
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/50 p-3">
              <Flame className="size-4 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-[var(--text)]">Study Streaks</div>
                <div className="text-[11px] text-[var(--muted)]">Evolving flame goals</div>
              </div>
            </div>
          </div>
        </div>

        {/* Product Mockup Container */}
        <div className="mt-14 sm:mt-18">
          {/* Platform Preview Header & OS Selector */}
          <div className="mx-auto max-w-5xl mb-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 px-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                Desktop Interface Preview
              </span>
              <span className="text-[var(--muted)]">·</span>
              <span className="text-xs text-[var(--muted)]">
                {previewPlatform === 'windows'
                  ? 'Native Windows 11 title bar & right-aligned controls'
                  : 'macOS native window chrome & traffic lights (Planned Release)'}
              </span>
            </div>

            {/* Platform Selector Switcher */}
            <div
              className="inline-flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-sm"
              role="radiogroup"
              aria-label="Desktop preview operating system"
            >
              <button
                type="button"
                role="radio"
                aria-checked={previewPlatform === 'windows'}
                onClick={() => handlePlatformChange('windows')}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                  previewPlatform === 'windows'
                    ? 'bg-[var(--accent)] text-white shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                }`}
              >
                <Monitor className="size-3.5" />
                <span>Windows</span>
                <span className="text-[10px] font-normal opacity-90">(Beta)</span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={previewPlatform === 'macos'}
                onClick={() => handlePlatformChange('macos')}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                  previewPlatform === 'macos'
                    ? 'bg-[var(--accent)] text-white shadow-sm'
                    : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                }`}
              >
                <Laptop className="size-3.5" />
                <span>macOS</span>
                <span className="rounded bg-amber-500/20 text-amber-500 px-1.5 py-0.5 text-[9px] font-bold">
                  Coming Soon
                </span>
              </button>
            </div>
          </div>

          <div className="relative mx-auto max-w-5xl rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden transition-all">
            {/* Window Chrome Title Bar: Platform-Specific */}
            {previewPlatform === 'windows' ? (
              /* Windows Title Bar: Controls on RIGHT, Title on LEFT */
              <div
                className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--sidebar)]/90 px-3 py-1.5 select-none text-xs"
                data-testid="windows-title-bar"
              >
                {/* Left: Daybit Icon + Title + Status Badge */}
                <div className="flex items-center gap-2.5 overflow-hidden">
                  <div className="daybit-logo-tile grid size-5 shrink-0 place-items-center rounded-md">
                    <DaybitIcon className="size-3 text-white" />
                  </div>
                  <span className="font-medium text-[var(--text)] truncate">
                    Daybit v1.0.0-beta.1 — Windows 64-bit Desktop Runtime
                  </span>
                  <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-500 border border-emerald-500/20">
                    <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Basic Mode · Tracking Active
                  </span>
                </div>

                {/* Right: Authentic Windows 11 Title Bar Controls */}
                <div className="flex items-center shrink-0 -mr-3 -my-1.5" aria-label="Windows window controls">
                  {/* Minimize */}
                  <div
                    className="flex h-9 w-11 items-center justify-center text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors cursor-default"
                    title="Minimize"
                    aria-label="Minimize"
                  >
                    <svg width="10" height="1" viewBox="0 0 10 1" fill="currentColor">
                      <rect width="10" height="1" />
                    </svg>
                  </div>

                  {/* Maximize / Restore */}
                  <div
                    className="flex h-9 w-11 items-center justify-center text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors cursor-default"
                    title="Maximize"
                    aria-label="Maximize"
                  >
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1">
                      <rect x="0.5" y="0.5" width="9" height="9" />
                    </svg>
                  </div>

                  {/* Close */}
                  <div
                    className="flex h-9 w-11 items-center justify-center text-[var(--muted)] hover:bg-[#e81123] hover:text-white transition-colors cursor-default"
                    title="Close"
                    aria-label="Close"
                  >
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2">
                      <path d="M1 1L9 9M9 1L1 9" />
                    </svg>
                  </div>
                </div>
              </div>
            ) : (
              /* macOS Title Bar: Traffic Lights on LEFT, Centered Title */
              <div
                className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--sidebar)]/90 px-4 py-3 select-none text-xs"
                data-testid="macos-title-bar"
              >
                {/* Left: Authentic macOS Traffic Lights */}
                <div className="flex items-center gap-2 shrink-0" aria-label="macOS traffic light window controls">
                  <span
                    className="size-3 rounded-full bg-[#ff5f56] border border-black/10 transition-transform hover:scale-110 cursor-default"
                    title="Close"
                  />
                  <span
                    className="size-3 rounded-full bg-[#ffbd2e] border border-black/10 transition-transform hover:scale-110 cursor-default"
                    title="Minimize"
                  />
                  <span
                    className="size-3 rounded-full bg-[#27c93f] border border-black/10 transition-transform hover:scale-110 cursor-default"
                    title="Zoom"
                  />
                </div>

                {/* Center: Title + Coming Soon Badge */}
                <div className="flex items-center gap-2 mx-auto">
                  <span className="font-semibold text-[var(--text)]">Daybit</span>
                  <span className="text-[var(--muted)] hidden sm:inline">— macOS Desktop Preview</span>
                  <span className="rounded-full bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-500">
                    Coming Soon
                  </span>
                </div>

                {/* Right: Active Status Badge */}
                <div className="flex items-center shrink-0">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-500 border border-emerald-500/20">
                    <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Preview Mode
                  </span>
                </div>
              </div>
            )}

            {/* Window Content Toolbar with Preview Switcher */}
            <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--bg)]/60 px-4 py-2 sm:px-6">
              <div className="flex items-center gap-1 sm:gap-2 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    activeTab === 'overview'
                      ? 'bg-[var(--card)] text-[var(--text)] shadow-sm'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <BarChart3 className="size-3.5 text-[var(--accent)]" />
                  <span>Overview</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('apps')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    activeTab === 'apps'
                      ? 'bg-[var(--card)] text-[var(--text)] shadow-sm'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <PieChart className="size-3.5 text-indigo-400" />
                  <span>App Breakdown</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('timeline')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    activeTab === 'timeline'
                      ? 'bg-[var(--card)] text-[var(--text)] shadow-sm'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <Clock className="size-3.5 text-amber-400" />
                  <span>Activity Timeline</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('study')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    activeTab === 'study'
                      ? 'bg-[var(--card)] text-[var(--text)] shadow-sm'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <BookOpen className="size-3.5 text-emerald-400" />
                  <span>Study Tracking</span>
                </button>
              </div>

              <div className="hidden md:flex items-center text-[11px] text-[var(--muted)]">
                Local SQLite:{' '}
                <span className="font-mono text-[var(--text)] ml-1">
                  {previewPlatform === 'windows'
                    ? '%APPDATA%\\Daybit\\daybit.db'
                    : '~/Library/Application Support/Daybit/daybit.db'}
                </span>
              </div>
            </div>

            {/* Window Content Display */}
            <div className="p-4 sm:p-6 lg:p-8 bg-[var(--bg)] min-h-[340px]">
              {/* Tab 1: Overview */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  {/* Metric Cards Grid */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-sm">
                      <div className="text-xs font-medium text-[var(--muted)]">Total Screen Time</div>
                      <div className="mt-1 text-xl sm:text-2xl font-bold text-[var(--text)]">
                        5 hr 42 min
                      </div>
                      <div className="mt-2 flex items-center text-[11px] text-emerald-500 font-medium">
                        +18m vs yesterday
                      </div>
                    </div>
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-sm">
                      <div className="text-xs font-medium text-[var(--muted)]">Productive Focus</div>
                      <div className="mt-1 text-xl sm:text-2xl font-bold text-[var(--text)]">
                        4 hr 58 min
                      </div>
                      <div className="mt-2 text-[11px] text-[var(--accent)] font-semibold">
                        87% of total time
                      </div>
                    </div>
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-sm">
                      <div className="text-xs font-medium text-[var(--muted)]">Study Streak</div>
                      <div className="mt-1 flex items-center gap-2 text-xl sm:text-2xl font-bold text-[var(--text)]">
                        <span>14 Days</span>
                        <Flame className="size-5 text-amber-500" />
                      </div>
                      <div className="mt-2 text-[11px] text-amber-500 font-medium">
                        Blazing Flame Tier
                      </div>
                    </div>
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-sm">
                      <div className="text-xs font-medium text-[var(--muted)]">Daily Cycle</div>
                      <div className="mt-1 text-xl sm:text-2xl font-bold text-[var(--text)]">
                        4:00 AM Reset
                      </div>
                      <div className="mt-2 text-[11px] text-[var(--muted)]">
                        14h 22m elapsed
                      </div>
                    </div>
                  </div>

                  {/* Hourly Activity Bar Preview */}
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 sm:p-5">
                    <div className="flex items-center justify-between pb-3 border-b border-[var(--border)]/60">
                      <div>
                        <div className="text-sm font-semibold text-[var(--text)]">
                          Today's Activity Rhythm
                        </div>
                        <div className="text-xs text-[var(--muted)]">
                          Mathematical Universal Axis Scale (Interval: 1 hr)
                        </div>
                      </div>
                      <span className="text-xs font-medium text-[var(--accent)] bg-[var(--soft-accent)] px-2.5 py-1 rounded-md">
                        100% Conserved
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-12 gap-1.5 sm:gap-2 items-end h-28 pt-4">
                      {[15, 30, 45, 60, 50, 20, 55, 60, 48, 58, 35, 10].map((mins, i) => (
                        <div key={i} className="flex flex-col items-center gap-1 h-full justify-end">
                          <div
                            className="w-full rounded-t-md transition-all duration-300"
                            style={{
                              height: `${(mins / 60) * 100}%`,
                              background:
                                mins > 40
                                  ? 'var(--accent)'
                                  : mins > 20
                                  ? 'color-mix(in srgb, var(--accent) 70%, transparent)'
                                  : 'color-mix(in srgb, var(--muted) 40%, transparent)',
                            }}
                          />
                          <span className="text-[10px] text-[var(--muted)]">
                            {`${i + 8}h`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 2: App Breakdown */}
              {activeTab === 'apps' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold text-[var(--text)]">
                        Application Usage Breakdown
                      </div>
                      <div className="text-xs text-[var(--muted)]">
                        Categorized active foreground time
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-[var(--text)]">Total: 5 hr 42 min</span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {[
                      { name: 'Visual Studio Code', duration: '2 hr 35 min', pct: 45, color: '#5792f0', cat: 'Development' },
                      { name: 'Google Chrome', duration: '1 hr 42 min', pct: 30, color: '#62c99a', cat: 'Research / Browsing' },
                      { name: 'Figma', duration: '56 min', pct: 16, color: '#a78bfa', cat: 'Design' },
                      { name: 'Slack', duration: '29 min', pct: 9, color: '#f59e0b', cat: 'Communication' },
                    ].map((app) => (
                      <div
                        key={app.name}
                        className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3.5 flex items-center justify-between"
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className="size-3 rounded-full shrink-0"
                            style={{ backgroundColor: app.color }}
                          />
                          <div>
                            <div className="text-xs font-semibold text-[var(--text)]">{app.name}</div>
                            <div className="text-[10px] text-[var(--muted)]">{app.cat}</div>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-bold text-[var(--text)]">{app.duration}</div>
                          <div className="text-[10px] text-[var(--muted)]">{app.pct}%</div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Segmented bar */}
                  <div className="h-3 w-full rounded-full overflow-hidden flex bg-[var(--track)] mt-2">
                    <div style={{ width: '45%' }} className="bg-[#5792f0] h-full" />
                    <div style={{ width: '30%' }} className="bg-[#62c99a] h-full" />
                    <div style={{ width: '16%' }} className="bg-[#a78bfa] h-full" />
                    <div style={{ width: '9%' }} className="bg-[#f59e0b] h-full" />
                  </div>
                </div>
              )}

              {/* Tab 3: Timeline */}
              {activeTab === 'timeline' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold text-[var(--text)]">
                        Intraday Chronological Intervals
                      </div>
                      <div className="text-xs text-[var(--muted)]">
                        Detailed Mode active · 1-second Windows focus polling
                      </div>
                    </div>
                    <span className="text-xs font-medium text-emerald-500 bg-emerald-500/10 px-2.5 py-1 rounded-md">
                      Zero Time Drift
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {[
                      { time: '09:00 - 11:35', title: 'VS Code — Daybit Desktop Engine', tag: 'Productive', dur: '2 hr 35 min', color: 'border-l-[var(--accent)]' },
                      { time: '11:35 - 11:50', title: 'Idle Auto-Pause (Keyboard / Mouse inactive)', tag: 'Idle Paused', dur: '15 min', color: 'border-l-zinc-500' },
                      { time: '11:50 - 13:30', title: 'Chrome — SQLite WAL Documentation & Specifications', tag: 'Productive', dur: '1 hr 40 min', color: 'border-l-emerald-500' },
                      { time: '14:00 - 15:12', title: 'Study Mode — Advanced Distributed Algorithms', tag: 'Study', dur: '1 hr 12 min', color: 'border-l-indigo-500' },
                    ].map((item, idx) => (
                      <div
                        key={idx}
                        className={`rounded-lg border border-[var(--border)] bg-[var(--card)] p-3 border-l-4 ${item.color} flex items-center justify-between`}
                      >
                        <div>
                          <div className="text-xs font-semibold text-[var(--text)]">{item.title}</div>
                          <div className="text-[10px] text-[var(--muted)]">{item.time}</div>
                        </div>
                        <div className="text-right">
                          <span className="text-xs font-bold text-[var(--text)]">{item.dur}</span>
                          <span className="block text-[10px] text-[var(--muted)]">{item.tag}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Tab 4: Study */}
              {activeTab === 'study' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-bold text-[var(--text)]">
                        Active Study Session
                      </div>
                      <div className="text-xs text-[var(--muted)]">
                        Academic and deep-work tracking module
                      </div>
                    </div>
                    <span className="flex items-center gap-1.5 text-xs font-bold text-amber-500 bg-amber-500/10 px-2.5 py-1 rounded-md">
                      <Flame className="size-3.5" /> 14-Day Streak
                    </span>
                  </div>

                  <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 text-center sm:text-left sm:flex sm:items-center sm:justify-between">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                        Subject: Computer Architecture
                      </span>
                      <h4 className="mt-1 text-base font-bold text-[var(--text)]">
                        Memory Consistency Models & Cache Coherence
                      </h4>
                      <p className="mt-1 text-xs text-[var(--muted)]">
                        Target Goal: 3 hr 00 min · Progress: 2 hr 15 min (75%)
                      </p>
                    </div>

                    <div className="mt-4 sm:mt-0 font-mono text-3xl font-extrabold text-[var(--text)] bg-[var(--bg)] px-4 py-2.5 rounded-xl border border-[var(--border)]">
                      02:15:40
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 sm:gap-3">
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-3 text-center">
                      <div className="text-[10px] text-[var(--muted)] uppercase font-semibold">Streak Tier</div>
                      <div className="text-xs font-bold text-amber-500 mt-1">Blazing Flame</div>
                    </div>
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-3 text-center">
                      <div className="text-[10px] text-[var(--muted)] uppercase font-semibold">Weekly Target</div>
                      <div className="text-xs font-bold text-emerald-500 mt-1">18 hr / 20 hr</div>
                    </div>
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-3 text-center">
                      <div className="text-[10px] text-[var(--muted)] uppercase font-semibold">Focus Factor</div>
                      <div className="text-xs font-bold text-[var(--accent)] mt-1">94% Active</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

