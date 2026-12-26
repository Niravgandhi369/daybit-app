import {
  ShieldCheck,
  XCircle,
  CheckCircle2,
  Lock,
  HardDrive,
  FileCode,
  UserCheck,
} from 'lucide-react'

interface LandingPrivacyProps {
  onOpenPrivacyModal: () => void
}

export function LandingPrivacy({ onOpenPrivacyModal }: LandingPrivacyProps) {
  return (
    <section id="privacy" className="py-20 sm:py-28 bg-[var(--bg)] border-t border-[var(--border)]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="mx-auto max-w-3xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-500">
            <ShieldCheck className="size-3.5" />
            <span>Strict Local-First Architecture</span>
          </div>
          <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
            Privacy as an Invariant, Not an Option
          </h2>
          <p className="mt-4 text-base text-[var(--muted)] leading-relaxed">
            Most productivity software operates on an invasive employee-monitoring model that sends
            your personal habits to third-party cloud servers. Daybit takes the complete opposite
            approach: your data is stored exclusively on your device, managed solely by you.
          </p>
        </div>

        {/* What Daybit Tracks vs What Daybit NEVER Tracks Matrix */}
        <div className="mt-14 grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Card 1: What Daybit Tracks (Legitimate Personal Telemetry) */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-xl bg-emerald-500/10 text-emerald-500">
                <CheckCircle2 className="size-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[var(--text)]">What Daybit Tracks Locally</h3>
                <p className="text-xs text-[var(--muted)]">Strictly stored in local SQLite (%APPDATA%\Daybit)</p>
              </div>
            </div>

            <ul className="mt-6 space-y-3.5 text-xs sm:text-sm text-[var(--text)]/90">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="size-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  <strong>Active Application Name:</strong> Foreground process name (e.g. <code>Code.exe</code>)
                  and verified duration of focus.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="size-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  <strong>Sanitized Website Domain:</strong> Strips query parameters, tokens, and paths
                  immediately upon capture (e.g. <code>github.com</code> only).
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="size-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  <strong>Idle State Timestamps:</strong> Detects user absence via Windows input ticks
                  and finalizes sessions at the last active moment.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="size-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  <strong>Study Session Tags:</strong> User-defined subject names, session goals, and streak
                  progress counters.
                </span>
              </li>
            </ul>
          </div>

          {/* Card 2: What Daybit NEVER Tracks (Strict Anti-Surveillance Invariants) */}
          <div className="rounded-2xl border border-rose-500/20 bg-[var(--card)] p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-xl bg-rose-500/10 text-rose-500">
                <XCircle className="size-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[var(--text)]">What Daybit NEVER Tracks</h3>
                <p className="text-xs text-[var(--muted)]">Zero surveillance code exists in the codebase</p>
              </div>
            </div>

            <ul className="mt-6 space-y-3.5 text-xs sm:text-sm text-[var(--text)]/90">
              <li className="flex items-start gap-2.5">
                <XCircle className="size-4 text-rose-500 shrink-0 mt-0.5" />
                <span>
                  <strong>NO Keystroke Logging:</strong> Daybit never inspects, captures, or records keyboard
                  input, passwords, or typed text.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <XCircle className="size-4 text-rose-500 shrink-0 mt-0.5" />
                <span>
                  <strong>NO Screen Recording or Screenshots:</strong> Daybit has zero screen capture APIs or
                  framebuffer reading functionality.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <XCircle className="size-4 text-rose-500 shrink-0 mt-0.5" />
                <span>
                  <strong>NO Clipboard Inspection:</strong> Daybit never accesses your clipboard contents or
                  copied data.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <XCircle className="size-4 text-rose-500 shrink-0 mt-0.5" />
                <span>
                  <strong>NO Production Cloud Telemetry:</strong> Daybit does not transmit activity records or
                  usage profiles to external cloud servers.
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* 4 Pillars of Daybit Security */}
        <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/60 p-5">
            <HardDrive className="size-5 text-[var(--accent)]" />
            <h4 className="mt-3 text-sm font-bold text-[var(--text)]">Embedded SQLite</h4>
            <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed">
              Full transactional ACID guarantees using Write-Ahead Logging (WAL) stored in your user profile.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/60 p-5">
            <Lock className="size-5 text-emerald-500" />
            <h4 className="mt-3 text-sm font-bold text-[var(--text)]">Basic vs Detailed</h4>
            <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed">
              Basic Mode stores daily aggregate seconds only. Zero chronological timeline intervals or window titles.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/60 p-5">
            <FileCode className="size-5 text-indigo-400" />
            <h4 className="mt-3 text-sm font-bold text-[var(--text)]">URL Parameter Scrubbing</h4>
            <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed">
              Browser companion strips URL queries, auth tokens, and session identifiers before queuing.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/60 p-5">
            <UserCheck className="size-5 text-amber-500" />
            <h4 className="mt-3 text-sm font-bold text-[var(--text)]">Data Sovereignty</h4>
            <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed">
              Export your SQLite database or permanently delete all records with a single click in Settings.
            </p>
          </div>
        </div>

        {/* Read Full Draft Privacy Policy Button */}
        <div className="mt-10 text-center">
          <button
            type="button"
            onClick={onOpenPrivacyModal}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-5 py-2.5 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--hover)] hover:border-[var(--accent)]/50 cursor-pointer"
          >
            <ShieldCheck className="size-4 text-[var(--accent)]" />
            <span>Read Pre-Public-Beta Privacy Policy Draft (NIRAV-LEGAL-001 v2.0)</span>
          </button>
        </div>
      </div>
    </section>
  )
}

