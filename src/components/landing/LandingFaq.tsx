import { useState } from 'react'
import { ChevronDown, ChevronUp, HelpCircle } from 'lucide-react'

export function LandingFaq() {
  const [openIndex, setOpenIndex] = useState<number | null>(0)

  const faqs = [
    {
      q: 'What is Daybit and how does it differ from other time trackers?',
      a: 'Daybit is an offline-first computer activity and study tracking application. Unlike conventional employee-monitoring software that uploads keystrokes, screenshots, and browsing history to corporate cloud servers, Daybit stores 100% of your data locally in an embedded SQLite database on your device. Zero remote telemetry, zero surveillance, and complete user ownership.',
    },
    {
      q: 'Which operating systems are currently supported?',
      a: 'Daybit is built natively for 64-bit Windows 10 (version 1809 or higher) and Windows 11. To be completely transparent, the initial Public Beta targets Windows only. macOS and Linux support are planned on our future roadmap but are not currently available.',
    },
    {
      q: 'Which web browsers are supported?',
      a: 'Daybit supports Google Chrome, Microsoft Edge, Brave, Opera, Vivaldi, and Mozilla Firefox through dedicated companion browser extensions. All browser companions adhere to strict URL parameter sanitization before queuing local domain telemetry.',
    },
    {
      q: 'How does Basic Mode differ from Detailed Mode?',
      a: 'Basic Mode (the privacy default) records only daily aggregate durations per application—no chronological timeline intervals, no intraday session timestamps, and no window titles are saved. Detailed Mode records timestamped intervals, allowing visual zoom and intraday timeline audits while still shielding private window titles for non-developer applications.',
    },
    {
      q: 'Where is my activity and study data stored?',
      a: 'All data is stored strictly on your local machine in an embedded SQLite database file located in your user profile directory (%APPDATA%\\Daybit\\daybit.db). It is never synchronized to cloud servers.',
    },
    {
      q: 'Does Daybit require an active internet connection to work?',
      a: 'No. Daybit is entirely offline-first. Application tracking, website classification, study sessions, streak counting, and report generation execute completely offline without requiring any network connection.',
    },
    {
      q: 'How do I install the browser extensions?',
      a: 'Browser extensions are installed separately from the desktop application. You can load the official ZIP package directly into Chrome/Edge via "Developer mode → Load unpacked" or Firefox via "about:debugging". They will also be published to the official Chrome Web Store and Mozilla Add-ons directory upon public launch.',
    },
    {
      q: 'How do software updates work safely without data loss?',
      a: 'Daybit features a Safe In-App Update System (HIGH-01). Before any update installs, Daybit halts the tracking loop, performs a SQLite WAL checkpoint, verifies the Ed25519 signature and SHA-256 hash, and creates an automated pre-update backup snapshot. If anything goes wrong during update or migration, Daybit automatically rolls back to the safety snapshot.',
    },
    {
      q: 'How can I manage, export, or permanently delete my data?',
      a: 'You have full data sovereignty. In the Settings & Privacy section of Daybit, you can export your entire SQLite database as a standalone .db file, export report summaries as JSON/CSV, or permanently wipe your local database with a single click.',
    },
  ]

  const toggle = (idx: number) => {
    setOpenIndex(openIndex === idx ? null : idx)
  }

  return (
    <section id="faq" className="py-20 sm:py-28 bg-[var(--card)]/40 border-t border-[var(--border)]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="mx-auto max-w-3xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--card)] px-3 py-1 text-xs font-semibold text-[var(--accent)]">
            <HelpCircle className="size-3.5" />
            <span>Common Inquiries & Answers</span>
          </div>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
            Frequently Asked Questions
          </h2>
          <p className="mt-4 text-base text-[var(--muted)] leading-relaxed">
            Honest, straightforward answers about Daybit's architecture, privacy guarantees, and
            supported platforms.
          </p>
        </div>

        {/* FAQ Accordion List */}
        <div className="mt-14 mx-auto max-w-3xl space-y-3.5">
          {faqs.map((faq, idx) => {
            const isOpen = openIndex === idx
            return (
              <div
                key={idx}
                className="rounded-2xl border border-[var(--border)] bg-[var(--card)] transition-colors overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggle(idx)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between p-5 text-left text-sm font-bold text-[var(--text)] transition-colors hover:text-[var(--accent)] cursor-pointer"
                >
                  <span className="pr-4">{faq.q}</span>
                  <div className="grid size-7 place-items-center rounded-lg bg-[var(--hover)] text-[var(--muted)] shrink-0">
                    {isOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                  </div>
                </button>

                {isOpen && (
                  <div className="border-t border-[var(--border)]/60 bg-[var(--bg)]/40 px-5 py-4 text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
                    {faq.a}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}

