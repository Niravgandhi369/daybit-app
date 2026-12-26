import { Shield, FileText, Award, Terminal, Heart, MessageSquarePlus, Laptop } from 'lucide-react'
import { DaybitIcon } from '../ui/DaybitIcon'

interface LandingFooterProps {
  onOpenPrivacyModal: () => void
  onOpenEulaModal: () => void
  onOpenLicensesModal: () => void
  onNavigateToApp: () => void
}

export function LandingFooter({
  onOpenPrivacyModal,
  onOpenEulaModal,
  onOpenLicensesModal,
  onNavigateToApp,
}: LandingFooterProps) {
  const scrollTo = (id: string) => {
    const el = document.getElementById(id)
    if (el) el.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <footer className="border-t border-[var(--border)] bg-[var(--bg)] pt-16 pb-12 transition-colors">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Main Footer Columns */}
        <div className="grid grid-cols-1 gap-10 md:grid-cols-4 lg:grid-cols-5">
          {/* Brand Column */}
          <div className="md:col-span-2 space-y-4">
            <div className="flex items-center gap-3">
              <div className="daybit-logo-tile grid size-10 shrink-0 place-items-center rounded-xl shadow-sm">
                <DaybitIcon className="size-[22px] text-white" />
              </div>
              <div className="flex flex-col select-none">
                <span className="text-xl font-bold tracking-tight text-[var(--text)]">Daybit</span>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                  Activity & Study Insights
                </span>
              </div>
            </div>

            <p className="max-w-sm text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
              An offline-first Windows computer activity and study tracking application engineered for
              deep focus, verifiable data integrity, and strict local-first privacy.
            </p>

            <div className="pt-2 text-xs text-[var(--muted)] flex items-center gap-1.5">
              <span>Crafted with</span>
              <Heart className="size-3.5 text-rose-500 fill-rose-500" />
              <span>for self-directed learners and focused engineers.</span>
            </div>
          </div>

          {/* Product Column */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">Product</h4>
            <ul className="mt-4 space-y-2.5 text-xs sm:text-sm text-[var(--muted)]">
              <li>
                <button
                  type="button"
                  onClick={() => scrollTo('features')}
                  className="hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  Features Overview
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => scrollTo('how-it-works')}
                  className="hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  How It Works
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => scrollTo('download')}
                  className="hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  Download Centre
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => scrollTo('release-notes')}
                  className="hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  Release Notes
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => scrollTo('feedback')}
                  className="flex items-center gap-1.5 text-[var(--text)] hover:text-[var(--accent)] font-medium transition-colors cursor-pointer"
                >
                  <MessageSquarePlus className="size-3 text-[var(--accent)]" />
                  <span>Help Shape Daybit</span>
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onNavigateToApp}
                  className="text-[var(--accent)] hover:underline font-medium cursor-pointer"
                >
                  Interactive Web Demo →
                </button>
              </li>
            </ul>
          </div>

          {/* Privacy & Governance Column */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
              Legal & Privacy
            </h4>
            <ul className="mt-4 space-y-2.5 text-xs sm:text-sm text-[var(--muted)]">
              <li>
                <button
                  type="button"
                  onClick={onOpenPrivacyModal}
                  className="flex items-center gap-1.5 hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  <Shield className="size-3 text-emerald-500" />
                  <span>Privacy Policy (Draft)</span>
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenEulaModal}
                  className="flex items-center gap-1.5 hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  <FileText className="size-3 text-[var(--accent)]" />
                  <span>Proposed EULA</span>
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={onOpenLicensesModal}
                  className="flex items-center gap-1.5 hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  <Award className="size-3 text-amber-500" />
                  <span>Third-Party Licenses</span>
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => scrollTo('privacy')}
                  className="hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  Privacy Invariants
                </button>
              </li>
            </ul>
          </div>

          {/* Architecture Specs */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
              Platform Specs
            </h4>
            <ul className="mt-4 space-y-2 text-xs text-[var(--muted)] font-mono">
              <li className="flex items-center gap-1.5">
                <Terminal className="size-3 text-[var(--accent)]" />
                <span>Windows 10/11 x64</span>
              </li>
              <li className="flex items-center gap-1.5 text-[var(--muted)]/80">
                <Laptop className="size-3 text-amber-500/80" />
                <span>macOS (Coming Soon)</span>
              </li>
              <li>Tauri v2 + Rust Core</li>
              <li>React 19 + Tailwind CSS</li>
              <li>Embedded SQLite (WAL)</li>
              <li>Ed25519 Cryptographic Updates</li>
            </ul>
          </div>
        </div>

        {/* Refined Bottom Bar: Frameworks Wording & Copyright */}
        <div className="mt-12 pt-8 border-t border-[var(--border)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4 text-xs text-[var(--muted)]">
          <div className="space-y-1 text-left">
            <p className="font-normal text-[var(--muted)]">
              © 2026 Daybit · Nirav Joshi. All rights reserved.
            </p>
            <p className="text-[11px] text-[var(--muted)]/85">
              <span className="font-semibold text-[var(--text)]/90">
                Engineering, Privacy & Quality Frameworks:
              </span>{' '}
              Aligned with NIRAV-LEGAL-001 v2.0 and NUPSF v0.1.
            </p>
          </div>

          <div className="text-left md:text-right text-[11px] text-[var(--muted)]/75">
            Pre-release draft legal policies prepared for public beta review.
          </div>
        </div>
      </div>
    </footer>
  )
}
