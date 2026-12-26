import { useState, useEffect, useTransition } from 'react'
import type { AccentColor, ColorMode } from '../../core/models'
import {
  LandingNavbar,
  LandingHero,
  LandingFeatures,
  LandingHowItWorks,
  LandingPrivacy,
  LandingDownload,
  LandingReleaseNotes,
  LandingFaq,
  LandingFeedback,
  LandingFooter,
  LandingLegalModal,
} from '../../components/landing'

interface DaybitLandingPageProps {
  onNavigateToApp: () => void
}

export function DaybitLandingPage({ onNavigateToApp }: DaybitLandingPageProps) {
  // Independent theme state for the public website
  const [, startTransition] = useTransition()

  const [accent, setAccent] = useState<AccentColor>(() => {
    if (typeof window === 'undefined') return 'blue'
    try {
      const saved = localStorage.getItem('daybit_website_theme')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed.accent === 'green' || parsed.accent === 'blue') return parsed.accent
      }
    } catch {}
    return 'blue'
  })

  const [mode, setMode] = useState<ColorMode>(() => {
    if (typeof window === 'undefined') return 'dark'
    try {
      const saved = localStorage.getItem('daybit_website_theme')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed.mode === 'light' || parsed.mode === 'dark') return parsed.mode
      }
      // Fallback: Respect system appearance on first visit if no preference exists
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
        return 'light'
      }
    } catch {}
    return 'dark'
  })

  // Persist website theme preference
  useEffect(() => {
    try {
      localStorage.setItem('daybit_website_theme', JSON.stringify({ accent, mode }))
    } catch {}
  }, [accent, mode])

  const toggleAccent = () => {
    startTransition(() => {
      setAccent((curr) => (curr === 'blue' ? 'green' : 'blue'))
    })
  }

  const toggleMode = () => {
    startTransition(() => {
      setMode((curr) => (curr === 'dark' ? 'light' : 'dark'))
    })
  }

  // Legal modal state
  const [activeLegalDoc, setActiveLegalDoc] = useState<'privacy' | 'eula' | 'licenses' | null>(null)

  const scrollTo = (id: string) => {
    const el = document.getElementById(id)
    if (el) el.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <div
      className="daybit-app min-h-screen overflow-x-hidden selection:bg-[var(--accent)] selection:text-white"
      data-accent={accent}
      data-mode={mode}
    >
      {/* Navigation Bar */}
      <LandingNavbar
        accent={accent}
        mode={mode}
        onToggleAccent={toggleAccent}
        onToggleMode={toggleMode}
        onNavigateToApp={onNavigateToApp}
      />

      {/* Main Content Sections */}
      <main>
        <LandingHero
          onScrollToDownload={() => scrollTo('download')}
          onScrollToFeatures={() => scrollTo('features')}
          onNavigateToApp={onNavigateToApp}
        />

        <LandingFeatures />

        <LandingHowItWorks />

        <LandingPrivacy onOpenPrivacyModal={() => setActiveLegalDoc('privacy')} />

        <LandingDownload />

        <LandingReleaseNotes />

        <LandingFaq />

        <LandingFeedback />
      </main>

      {/* Footer */}
      <LandingFooter
        onOpenPrivacyModal={() => setActiveLegalDoc('privacy')}
        onOpenEulaModal={() => setActiveLegalDoc('eula')}
        onOpenLicensesModal={() => setActiveLegalDoc('licenses')}
        onNavigateToApp={onNavigateToApp}
      />

      {/* Legal & Compliance Modal */}
      <LandingLegalModal
        documentId={activeLegalDoc}
        onClose={() => setActiveLegalDoc(null)}
        onSelectDoc={(docId) => setActiveLegalDoc(docId)}
      />
    </div>
  )
}

export default DaybitLandingPage

