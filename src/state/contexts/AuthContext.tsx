import React, { createContext, useContext, useState, useEffect, useMemo } from 'react'
import type { User } from '../../core/models'
import { authService } from '../../core/services'
import { DesktopBridge } from '../../core/desktop/desktopBridge'
import { VALID_PAGES, matchValidPage } from './NavigationContext'

export type AuthRoute = 'login' | 'register' | 'forgot'
export type AppRoute = AuthRoute | 'dashboard' | 'landing'

interface AuthContextValue {
  user: User | null
  route: AppRoute
  navigate: (route: AppRoute) => void
  login: (email: string) => Promise<void>
  register: (name: string, email: string) => Promise<void>
  signInWithGoogle: () => Promise<{ success: boolean; error?: string; needsConfiguration?: boolean }>
  logout: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function isDashboardHash(rawHash: string): boolean {
  if (!rawHash) return false
  try {
    const clean = decodeURIComponent(rawHash.replace(/^#+/, '').replace(/^\/+/, '')).trim().toLowerCase()
    if (!clean) return false
    if (clean === 'dashboard' || clean.startsWith('dashboard/') || clean.startsWith('dashboard?')) {
      return true
    }
    return matchValidPage(rawHash) !== null
  } catch {
    return false
  }
}

export function routeFromHash(currentRoute?: AppRoute): AppRoute {
  if (typeof window === 'undefined') return 'landing'
  try {
    const raw = window.location.hash.replace(/^#+/, '').replace(/^\/+/, '').trim()
    const hash = decodeURIComponent(raw).toLowerCase()

    if (hash === 'login') return 'login'
    if (hash === 'register') return 'register'
    if (hash === 'forgot') return 'forgot'
    if (hash === 'landing') return 'landing'

    if (isDashboardHash(raw)) {
      return 'dashboard'
    }

    // Active dashboard guard: if currently already within the dashboard, remain in dashboard!
    // Never accidentally eject an active user to the marketing landing page on empty or intermediate hashes.
    if (currentRoute === 'dashboard') {
      return 'dashboard'
    }

    // If in desktop Tauri environment without a specific hash:
    // Personal-First Windows Desktop application: default directly to dashboard
    if (DesktopBridge.getInstance().isRunningInDesktop()) {
      return 'dashboard'
    }

    // In standard web browser: default to the official landing page
    return 'landing'
  } catch {
    return currentRoute === 'dashboard' ? 'dashboard' : 'landing'
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(() => authService.getCurrentUser())
  const [route, setRoute] = useState<AppRoute>(() => routeFromHash())

  useEffect(() => {
    const onHashChange = () => {
      setRoute((prev) => routeFromHash(prev))
    }
    window.addEventListener('hashchange', onHashChange)
    if (!window.location.hash) {
      if (DesktopBridge.getInstance().isRunningInDesktop()) {
        window.history.replaceState(null, '', '#dashboard')
      } else {
        window.history.replaceState(null, '', '#landing')
      }
    }
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const navigate = (nextRoute: AppRoute) => {
    window.location.hash = nextRoute
    setRoute(nextRoute)
  }

  const login = async (email: string) => {
    const loggedIn = await authService.login(email)
    setUser(loggedIn)
    navigate('dashboard')
  }

  const register = async (name: string, email: string) => {
    const newUser = await authService.register(name, email)
    setUser(newUser)
    navigate('dashboard')
  }

  const signInWithGoogle = async () => {
    const res = await authService.signInWithGoogle()
    if (res.success && res.user) {
      setUser(res.user)
      navigate('dashboard')
    }
    return res
  }

  const logout = () => {
    authService.logout()
    setUser(null)
    navigate('login')
  }

  const value = useMemo(
    () => ({ user, route, navigate, login, register, signInWithGoogle, logout }),
    [user, route],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}

