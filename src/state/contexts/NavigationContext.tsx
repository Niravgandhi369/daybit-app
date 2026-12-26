import React, { createContext, useContext, useEffect, useState, useMemo, useRef } from 'react'
import { getStoredItem, setStoredItem } from '../../core/utils/storage'

export type PageName =
  | 'Overview'
  | 'App Usage'
  | 'Website Usage'
  | 'Activity Timeline'
  | 'Idle Detection'
  | 'Classification'
  | 'Study'
  | 'Reports'
  | 'Settings & Privacy'

interface NavigationContextValue {
  activePage: PageName
  setActivePage: (page: PageName) => void
  sidebarCollapsed: boolean
  setSidebarCollapsed: (collapsed: boolean) => void
  toggleSidebarCollapsed: () => void
  mobileMenuOpen: boolean
  setMobileMenuOpen: (open: boolean) => void
}

const NavigationContext = createContext<NavigationContextValue | null>(null)

export const VALID_PAGES: PageName[] = [
  'Overview',
  'App Usage',
  'Website Usage',
  'Activity Timeline',
  'Idle Detection',
  'Classification',
  'Study',
  'Reports',
  'Settings & Privacy',
]

export function matchValidPage(raw: string): PageName | null {
  if (!raw) return null
  try {
    const clean = decodeURIComponent(raw.replace(/^#+/, '').replace(/^\/+/, '')).trim().toLowerCase()
    if (!clean || clean === 'dashboard' || clean.startsWith('dashboard/') || clean.startsWith('dashboard?')) {
      return 'Overview'
    }
    if (clean === 'settings' || clean === 'privacy' || clean === 'settings-privacy' || clean === 'settings_privacy') {
      return 'Settings & Privacy'
    }
    if (clean === 'apps' || clean === 'app-usage') {
      return 'App Usage'
    }
    if (clean === 'websites' || clean === 'website-usage') {
      return 'Website Usage'
    }
    if (clean === 'timeline' || clean === 'activity-timeline') {
      return 'Activity Timeline'
    }
    if (clean === 'idle' || clean === 'idle-detection') {
      return 'Idle Detection'
    }
    const found = VALID_PAGES.find(
      (p) =>
        p.toLowerCase() === clean ||
        p.toLowerCase().replace(/\s+/g, '-') === clean ||
        p.toLowerCase().replace(/[^a-z0-9]/g, '') === clean.replace(/[^a-z0-9]/g, '')
    )
    return found || null
  } catch {
    return null
  }
}

export function NavigationProvider({ children }: { children: React.ReactNode }) {
  const [activePage, setActivePage] = useState<PageName>(() => {
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search)
        const pageParam = params.get('page')
        if (pageParam) {
          const matched = matchValidPage(pageParam)
          if (matched) return matched
        }
        const hashMatched = matchValidPage(window.location.hash)
        if (hashMatched) return hashMatched
      } catch {
        // Fallback to Overview
      }
    }
    return 'Overview'
  })
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    return getStoredItem<boolean>('sidebar-collapsed', false)
  })
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const activePageRef = useRef(activePage)
  activePageRef.current = activePage

  useEffect(() => {
    const handleHash = () => {
      try {
        const matched = matchValidPage(window.location.hash)
        if (matched && matched !== activePageRef.current) {
          setActivePage(matched)
        }
      } catch {
        // ignore
      }
    }
    window.addEventListener('hashchange', handleHash)
    return () => window.removeEventListener('hashchange', handleHash)
  }, [])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = window.location.hash.replace(/^#+/, '').replace(/^\/+/, '').trim().toLowerCase()
        const nonDashboardRoutes = ['landing', 'login', 'register', 'forgot']
        if (nonDashboardRoutes.includes(raw) || !raw) {
          return // Do not overwrite landing/auth pages or empty initial cold-load hash
        }
        const matched = matchValidPage(window.location.hash)
        if (matched !== activePage) {
          window.location.hash = activePage
        }
      } catch {
        // ignore
      }
    }
  }, [activePage])

  useEffect(() => {
    setStoredItem('sidebar-collapsed', sidebarCollapsed)
  }, [sidebarCollapsed])

  const toggleSidebarCollapsed = () => setSidebarCollapsed((curr) => !curr)

  const value = useMemo(
    () => ({
      activePage,
      setActivePage,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebarCollapsed,
      mobileMenuOpen,
      setMobileMenuOpen,
    }),
    [activePage, sidebarCollapsed, mobileMenuOpen],
  )

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>
}

export function useNavigation(): NavigationContextValue {
  const ctx = useContext(NavigationContext)
  if (!ctx) throw new Error('useNavigation must be used within a NavigationProvider')
  return ctx
}

