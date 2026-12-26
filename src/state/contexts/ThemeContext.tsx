import React, { createContext, useContext, useEffect, useState, useMemo } from 'react'
import type { AccentColor, ColorMode } from '../../core/models'
import { getStoredItem, setStoredItem } from '../../core/utils/storage'

interface ThemeContextValue {
  accent: AccentColor
  mode: ColorMode
  setAccent: (accent: AccentColor) => void
  setMode: (mode: ColorMode) => void
  toggleAccent: () => void
  toggleMode: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const initial = useMemo(() => {
    const saved = getStoredItem<{ accent?: AccentColor; mode?: ColorMode }>('theme', {})
    return {
      accent: (saved.accent === 'green' ? 'green' : 'blue') as AccentColor,
      mode: (saved.mode === 'light' ? 'light' : 'dark') as ColorMode,
    }
  }, [])

  const [accent, setAccent] = useState<AccentColor>(initial.accent)
  const [mode, setMode] = useState<ColorMode>(initial.mode)

  useEffect(() => {
    setStoredItem('theme', { accent, mode })
    if (typeof document !== 'undefined') {
      const root = document.documentElement
      root.dataset.accent = accent
      root.dataset.mode = mode
      root.style.colorScheme = mode
      const favicon = document.querySelector<HTMLLinkElement>("link[rel~='icon']")
      if (favicon) {
        favicon.href = accent === 'green' ? '/favicon-green.svg' : '/favicon.svg'
      }
    }
  }, [accent, mode])

  const toggleAccent = () => setAccent((curr) => (curr === 'blue' ? 'green' : 'blue'))
  const toggleMode = () => setMode((curr) => (curr === 'dark' ? 'light' : 'dark'))

  const value = useMemo(
    () => ({ accent, mode, setAccent, setMode, toggleAccent, toggleMode }),
    [accent, mode],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within a ThemeProvider')
  return ctx
}

