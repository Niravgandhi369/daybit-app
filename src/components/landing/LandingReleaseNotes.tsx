import { useState } from 'react'
import {
  Sparkles,
  ShieldAlert,
  Wrench,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  Tag,
} from 'lucide-react'
import { releaseService } from '../../core/services/releaseService'

export function LandingReleaseNotes() {
  const manifest = releaseService.getManifest()
  const { releaseNotes } = manifest

  const [expandedSection, setExpandedSection] = useState<'all' | 'features' | 'improvements' | 'fixes' | 'security'>('all')

  return (
    <section id="release-notes" className="py-20 sm:py-28 bg-[var(--bg)] border-t border-[var(--border)]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="mx-auto max-w-3xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--card)] px-3 py-1 text-xs font-semibold text-[var(--text)]">
            <Tag className="size-3.5 text-[var(--accent)]" />
            <span>Version History & Changelog</span>
          </div>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
            Release Notes — {manifest.channelName}
          </h2>
          <p className="mt-4 text-base text-[var(--muted)] leading-relaxed">
            Detailed log of all verified capabilities, performance enhancements, and security
            remediations included in version <strong>{manifest.version}</strong>.
          </p>
        </div>

        {/* Release Container */}
        <div className="mt-14 mx-auto max-w-4xl rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 sm:p-8">
          {/* Release Version Banner */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-6">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-bold text-white">
                  v{manifest.version}
                </span>
                <span className="text-sm font-semibold text-[var(--text)]">
                  {manifest.channelName}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-[var(--muted)]">Released: {manifest.releaseDate}</p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setExpandedSection(expandedSection === 'all' ? 'features' : 'all')}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--text)] hover:bg-[var(--hover)]"
              >
                <span>{expandedSection === 'all' ? 'Collapse All' : 'Expand All'}</span>
                {expandedSection === 'all' ? (
                  <ChevronUp className="size-3.5" />
                ) : (
                  <ChevronDown className="size-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Highlights */}
          <div className="mt-6 rounded-xl bg-[var(--soft-accent)]/20 border border-[var(--accent)]/20 p-4 sm:p-5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)] flex items-center gap-2">
              <Sparkles className="size-4" />
              <span>Release Highlights</span>
            </h4>
            <ul className="mt-3 space-y-2 text-xs sm:text-sm text-[var(--text)]">
              {releaseNotes.highlights.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <CheckCircle className="size-3.5 text-[var(--accent)] shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Section: New Features */}
          <div className="mt-6 border-t border-[var(--border)]/60 pt-6">
            <div className="flex items-center gap-2 text-sm font-bold text-[var(--text)]">
              <Sparkles className="size-4 text-emerald-500" />
              <h3>New Features</h3>
            </div>
            <ul className="mt-3 space-y-2 text-xs sm:text-sm text-[var(--muted)]">
              {releaseNotes.newFeatures.map((f, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="size-1.5 rounded-full bg-emerald-500 shrink-0 mt-1.5" />
                  <span className="text-[var(--text)]/90">{f}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Section: Improvements & Enhancements */}
          <div className="mt-6 border-t border-[var(--border)]/60 pt-6">
            <div className="flex items-center gap-2 text-sm font-bold text-[var(--text)]">
              <Wrench className="size-4 text-[var(--accent)]" />
              <h3>System Improvements & UI/UX Resilience</h3>
            </div>
            <ul className="mt-3 space-y-2 text-xs sm:text-sm text-[var(--muted)]">
              {releaseNotes.improvements.map((imp, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="size-1.5 rounded-full bg-[var(--accent)] shrink-0 mt-1.5" />
                  <span className="text-[var(--text)]/90">{imp}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Section: Security Updates & Remediation */}
          <div className="mt-6 border-t border-[var(--border)]/60 pt-6">
            <div className="flex items-center gap-2 text-sm font-bold text-[var(--text)]">
              <ShieldAlert className="size-4 text-amber-500" />
              <h3>Security Remediations & Patches</h3>
            </div>
            <ul className="mt-3 space-y-2 text-xs sm:text-sm text-[var(--muted)]">
              {releaseNotes.security.map((sec, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="size-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
                  <span className="text-[var(--text)]/90">{sec}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  )
}

