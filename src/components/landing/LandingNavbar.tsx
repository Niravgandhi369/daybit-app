import { useState, useEffect } from 'react'
import {
  Menu,
  X,
  Download,
  Sun,
  Moon,
  Sparkles,
  ExternalLink,
} from 'lucide-react'
import { DaybitIcon } from '../ui/DaybitIcon'
import type { AccentColor, ColorMode } from '../../core/models'

interface LandingNavbarProps {
  accent: AccentColor
  mode: ColorMode
  onToggleAccent: () => void
  onToggleMode: () => void
  onNavigateToApp: () => void
}

export function LandingNavbar({
  accent,
  mode,
  onToggleAccent,
  onToggleMode,
  onNavigateToApp,
}: LandingNavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20)
    }
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  useEffect(() => {
    if (mobileMenuOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [mobileMenuOpen])

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false)
    const element = document.getElementById(id)
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' })
    }
  }

  const navLinks = [
    { label: 'Features', targetId: 'features' },
    { label: 'How It Works', targetId: 'how-it-works' },
    { label: 'Privacy', targetId: 'privacy' },
    { label: 'Download', targetId: 'download' },
    { label: 'Release Notes', targetId: 'release-notes' },
    { label: 'FAQ', targetId: 'faq' },
  ]

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-40 transition-all duration-300 ${
        scrolled
          ? 'bg-[var(--bg)]/90 backdrop-blur-md border-b border-[var(--border)] shadow-sm'
          : 'bg-transparent border-b border-transparent'
      }`}
    >
      <div className="mx-auto flex h-16 sm:h-20 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* Brand Logo */}
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault()
            window.scrollTo({ top: 0, behavior: 'smooth' })
          }}
          className="group flex items-center gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-xl"
        >
          <div className="daybit-logo-tile grid size-10 shrink-0 place-items-center rounded-xl transition-transform duration-200 group-hover:scale-105 active:scale-95 shadow-sm">
            <DaybitIcon className="size-[22px] text-white" />
          </div>
          <div className="flex flex-col select-none">
            <div className="text-[19px] font-bold tracking-tight leading-none text-[var(--text)] transition-colors group-hover:text-[var(--accent)]">
              Daybit
            </div>
            <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] leading-none text-[var(--muted)]">
              Activity insights
            </div>
          </div>
        </a>

        {/* Desktop Navigation Links */}
        <nav className="hidden lg:flex items-center gap-1 xl:gap-2">
          {navLinks.map((link) => (
            <button
              key={link.targetId}
              type="button"
              onClick={() => scrollToSection(link.targetId)}
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--muted)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--text)] cursor-pointer"
            >
              {link.label}
            </button>
          ))}
        </nav>

        {/* Right Actions: Theme Selector, App Demo, Download CTA */}
        <div className="hidden sm:flex items-center gap-2.5">
          {/* Theme Selector Controls */}
          <div className="flex items-center rounded-xl border border-[var(--border)] bg-[var(--card)]/80 p-1 backdrop-blur-sm">
            {/* Accent Switcher (Blue / Green) */}
            <button
              type="button"
              onClick={onToggleAccent}
              title={`Switch accent color (Current: ${accent === 'green' ? 'Forest Green' : 'Royal Blue'})`}
              aria-label={`Switch accent color to ${accent === 'green' ? 'blue' : 'green'}`}
              className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[var(--muted)] transition-colors hover:text-[var(--text)] hover:bg-[var(--hover)]"
            >
              <span
                className={`size-2.5 rounded-full transition-colors ${
                  accent === 'green' ? 'bg-[#50bf8b]' : 'bg-[#5792f0]'
                }`}
              />
              <span className="capitalize">{accent}</span>
            </button>

            <div className="h-4 w-px bg-[var(--border)]" />

            {/* Mode Switcher (Dark / Light) */}
            <button
              type="button"
              onClick={onToggleMode}
              title={`Switch color mode (Current: ${mode === 'dark' ? 'Dark' : 'Light'})`}
              aria-label={`Switch color mode to ${mode === 'dark' ? 'light' : 'dark'}`}
              className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[var(--muted)] transition-colors hover:text-[var(--text)] hover:bg-[var(--hover)]"
            >
              {mode === 'dark' ? (
                <>
                  <Moon className="size-3 text-[var(--accent)]" />
                  <span>Dark</span>
                </>
              ) : (
                <>
                  <Sun className="size-3 text-amber-500" />
                  <span>Light</span>
                </>
              )}
            </button>
          </div>

          {/* Interactive Web Demo Button */}
          <button
            type="button"
            onClick={onNavigateToApp}
            className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3.5 py-2 text-xs font-semibold text-[var(--text)] transition-colors hover:bg-[var(--hover)] cursor-pointer"
          >
            <span>Live Demo</span>
            <ExternalLink className="size-3 text-[var(--muted)]" />
          </button>

          {/* Download for Windows CTA */}
          <button
            type="button"
            onClick={() => scrollToSection('download')}
            className="flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:opacity-95 hover:shadow cursor-pointer"
          >
            <Download className="size-3.5" />
            <span>Download</span>
          </button>
        </div>

        {/* Mobile Hamburger Button */}
        <div className="flex sm:hidden items-center gap-2">
          {/* Quick theme toggle for mobile */}
          <button
            type="button"
            onClick={onToggleMode}
            aria-label="Toggle dark and light mode"
            className="grid size-9 place-items-center rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--muted)]"
          >
            {mode === 'dark' ? <Moon className="size-4" /> : <Sun className="size-4" />}
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
            className="grid size-9 place-items-center rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--text)]"
          >
            {mobileMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Menu Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-x-0 top-16 bottom-0 z-50 flex flex-col bg-[var(--bg)] p-6 overflow-y-auto sm:hidden border-t border-[var(--border)]">
          <div className="flex flex-col gap-2">
            {navLinks.map((link) => (
              <button
                key={link.targetId}
                type="button"
                onClick={() => scrollToSection(link.targetId)}
                className="flex items-center justify-between rounded-xl p-3 text-base font-medium text-[var(--text)] transition-colors hover:bg-[var(--hover)] text-left"
              >
                <span>{link.label}</span>
                <span className="text-xs text-[var(--muted)]">→</span>
              </button>
            ))}
          </div>

          <div className="mt-6 pt-6 border-t border-[var(--border)] space-y-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
              Appearance & Theme
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onToggleAccent}
                className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] p-2.5 text-xs font-semibold text-[var(--text)]"
              >
                <span
                  className={`size-3 rounded-full ${
                    accent === 'green' ? 'bg-[#50bf8b]' : 'bg-[#5792f0]'
                  }`}
                />
                <span className="capitalize">{accent} Palette</span>
              </button>
              <button
                type="button"
                onClick={onToggleMode}
                className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] p-2.5 text-xs font-semibold text-[var(--text)]"
              >
                {mode === 'dark' ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
                <span className="capitalize">{mode} Mode</span>
              </button>
            </div>

            <div className="pt-2 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false)
                  onNavigateToApp()
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] py-3 text-sm font-semibold text-[var(--text)]"
              >
                <Sparkles className="size-4 text-[var(--accent)]" />
                <span>Launch Interactive Web Demo</span>
              </button>

              <button
                type="button"
                onClick={() => scrollToSection('download')}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-3 text-sm font-semibold text-white shadow-sm"
              >
                <Download className="size-4" />
                <span>Go to Download Centre</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  )
}

