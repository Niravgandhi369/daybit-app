import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { storageAdapter } from './core/services/storage/storageRegistry'
import { updaterService } from './core/services/updaterService'
import { UpdateNotificationToast } from './components/updater'
import { dataModeService } from './core/services/dataModeService'
import { desktopBridge } from './core/desktop/desktopBridge'
import { markNavStart, markNavEnd } from './core/utils/navigationPerf'

import {
  ThemeProvider,
  useTheme,
  AuthProvider,
  useAuth,
  NavigationProvider,
  useNavigation,
  SettingsProvider,
  TrackingProvider,
  StudyProvider,
  useStudy,
  type PageName,
} from './state'
import { Sidebar, Header } from './components/layout'
import { OverviewPage } from './pages/dashboard/OverviewPage'
import { StudySessionReviewModal } from './components/study/StudySessionReviewModal'

const AppUsagePage = lazy(() => import('./pages/dashboard/AppUsagePage').then((m) => ({ default: m.AppUsagePage })))
const WebsiteUsagePage = lazy(() => import('./pages/dashboard/WebsiteUsagePage').then((m) => ({ default: m.WebsiteUsagePage })))
const ActivityTimelinePage = lazy(() => import('./pages/dashboard/ActivityTimelinePage').then((m) => ({ default: m.ActivityTimelinePage })))
const IdleDetectionPage = lazy(() => import('./pages/dashboard/IdleDetectionPage').then((m) => ({ default: m.IdleDetectionPage })))
const ClassificationPage = lazy(() => import('./pages/dashboard/ClassificationPage').then((m) => ({ default: m.ClassificationPage })))
const StudyPage = lazy(() => import('./pages/dashboard/StudyPage').then((m) => ({ default: m.StudyPage })))
const ReportsPage = lazy(() => import('./pages/dashboard/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const SettingsPage = lazy(() => import('./pages/dashboard/SettingsPage').then((m) => ({ default: m.SettingsPage })))

const AuthShell = lazy(() => import('./pages/auth/AuthShell').then((m) => ({ default: m.AuthShell })))
const LoginPage = lazy(() => import('./pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })))
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage })))
const ForgotPasswordPage = lazy(() => import('./pages/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })))
const DaybitLandingPage = lazy(() => import('./pages/landing/DaybitLandingPage').then((m) => ({ default: m.DaybitLandingPage })))

function PageLoadFallback() {
  return (
    <div className="flex min-h-[240px] items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--card)]/50 p-8 text-xs text-[var(--muted)]">
      Loading view…
    </div>
  )
}

function DashboardLayout() {
  const { accent, mode, setAccent, setMode } = useTheme()
  const {
    activePage,
    setActivePage,
    sidebarCollapsed,
    toggleSidebarCollapsed,
    mobileMenuOpen,
    setMobileMenuOpen,
  } = useNavigation()

  const {
    pendingReviews,
    confirmSessionReview,
    confirmBatchReview,
    discardSessionReview,
    discardBatchReview,
    refreshPendingSessionReview,
    calculateSessionReview,
  } = useStudy()

  const [headerHidden, setHeaderHidden] = useState(false)
  const lastScrollY = useRef(typeof window !== 'undefined' ? window.scrollY : 0)

  const handleNavigate = (page: PageName) => {
    if (page === activePage) return
    if (pendingReviews.length > 0 && page !== 'Study') return
    markNavStart(activePage, page)
    setActivePage(page)
  }

  useEffect(() => {
    markNavEnd(activePage)
  }, [activePage])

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

  useEffect(() => {
    const threshold = 10
    let ticking = false
    let animationFrame = 0

    const handleScroll = () => {
      if (ticking) return
      ticking = true
      animationFrame = window.requestAnimationFrame(() => {
        const currentScrollY = Math.max(window.scrollY, 0)

        if (currentScrollY <= 12) {
          setHeaderHidden(false)
          lastScrollY.current = currentScrollY
        } else {
          const difference = currentScrollY - lastScrollY.current
          if (Math.abs(difference) >= threshold) {
            setHeaderHidden(difference > 0)
            lastScrollY.current = currentScrollY
          }
        }

        ticking = false
      })
    }

    window.addEventListener('scroll', handleScroll, { passive: true })
    handleScroll()

    return () => {
      window.removeEventListener('scroll', handleScroll)
      window.cancelAnimationFrame(animationFrame)
    }
  }, [])

  return (
    <div className="daybit-app tempo-app min-h-screen" data-accent={accent} data-mode={mode}>
      <Sidebar
        active={activePage}
        onSelect={(page) => handleNavigate(page)}
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={toggleSidebarCollapsed}
      />
      <div
        className={`min-h-screen main-content ${
          sidebarCollapsed ? 'sidebar-collapsed' : ''
        }`}
      >
        <Header
          page={activePage}
          accent={accent}
          mode={mode}
          setAccent={setAccent}
          setMode={setMode}
          onMenu={() => setMobileMenuOpen(true)}
          onNavigate={(page) => handleNavigate(page as PageName)}
          hidden={headerHidden}
        />
        <main className="mx-auto max-w-[1600px] px-3.5 py-6 sm:px-6 lg:px-8 lg:py-8">
          {activePage === 'Overview' && <OverviewPage onSelectPage={(page) => handleNavigate(page as PageName)} />}
          {activePage !== 'Overview' && (
            <Suspense fallback={<PageLoadFallback />}>
              {activePage === 'App Usage' && <AppUsagePage />}
              {activePage === 'Website Usage' && <WebsiteUsagePage />}
              {activePage === 'Activity Timeline' && <ActivityTimelinePage />}
              {activePage === 'Idle Detection' && <IdleDetectionPage />}
              {activePage === 'Classification' && <ClassificationPage />}
              {activePage === 'Study' && <StudyPage />}
              {activePage === 'Reports' && <ReportsPage />}
              {activePage === 'Settings & Privacy' && <SettingsPage />}
            </Suspense>
          )}
        </main>
        <UpdateNotificationToast />
        {activePage !== 'Study' && pendingReviews.length > 0 && (
          <StudySessionReviewModal
            sessions={
              pendingReviews[0].parentBatchId
                ? pendingReviews.filter((p) => p.parentBatchId === pendingReviews[0].parentBatchId)
                : [pendingReviews[0]]
            }
            readOnly={false}
            onConfirm={async (review, sessionId) => {
              const targetId = sessionId || pendingReviews[0]?.id
              if (targetId) await confirmSessionReview(targetId, review)
            }}
            onConfirmBatch={async (items) => {
              await confirmBatchReview(items)
            }}
            onDiscard={async (sessionId) => {
              const targetId = sessionId || pendingReviews[0]?.id
              if (targetId) await discardSessionReview(targetId)
            }}
            onDiscardBatch={async (ids) => {
              await discardBatchReview(ids)
            }}
            onClose={() => {}}
            onRefreshPending={refreshPendingSessionReview}
            onCalculateReview={calculateSessionReview}
          />
        )}
      </div>
    </div>
  )
}

function AppShell() {
  const { route, navigate, login, register, signInWithGoogle } = useAuth()

  if (route === 'landing') {
    return (
      <Suspense fallback={<PageLoadFallback />}>
        <DaybitLandingPage
          onNavigateToApp={() => {
            if (!desktopBridge.isRunningInDesktop() && dataModeService.getMode() !== 'real') {
              dataModeService.setMode('demo')
            }
            navigate('dashboard')
          }}
        />
      </Suspense>
    )
  }

  if (route === 'dashboard') {
    return <DashboardLayout />
  }

  return (
    <Suspense fallback={<PageLoadFallback />}>
      <AuthShell>
        {route === 'login' && (
          <LoginPage
            onNavigate={(r) => navigate(r)}
            onAuthenticate={(email) => login(email)}
            onGoogleSignIn={signInWithGoogle}
          />
        )}
        {route === 'register' && (
          <RegisterPage
            onNavigate={(r) => navigate(r)}
            onAuthenticate={(name, email) => register(name, email)}
            onGoogleSignIn={signInWithGoogle}
          />
        )}
        {route === 'forgot' && (
          <ForgotPasswordPage onNavigate={(r) => navigate(r)} />
        )}
      </AuthShell>
    </Suspense>
  )
}

export default function App() {
  useEffect(() => {
    storageAdapter.initialize().catch((err) => {
      console.warn('Storage initialization fallback:', err)
    })

    // Step 7: Post-Update Verification on Startup
    updaterService.verifyPostUpdateStartup().catch((err) => {
      console.warn('Post-update verification error:', err)
    })

    // Auto update check with 4-hour rate-limiting
    updaterService.checkForUpdates().catch(() => {})
  }, [])

  return (
    <ThemeProvider>
      <AuthProvider>
        <NavigationProvider>
          <SettingsProvider>
            <TrackingProvider>
              <StudyProvider>
                <AppShell />
              </StudyProvider>
            </TrackingProvider>
          </SettingsProvider>
        </NavigationProvider>
      </AuthProvider>
    </ThemeProvider>
  )
}
