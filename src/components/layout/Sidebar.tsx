import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  AppWindow,
  BrainCircuit,
  FileText,
  Globe2,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Settings2,
  TimerOff,
} from 'lucide-react'
import type { PageName } from '../../state/contexts/NavigationContext'
import { useAuth } from '../../state'
import { Logo } from './Logo'

export const navItems: { label: PageName; icon: any }[] = [
  { label: 'Overview', icon: LayoutDashboard },
  { label: 'App Usage', icon: AppWindow },
  { label: 'Website Usage', icon: Globe2 },
  { label: 'Activity Timeline', icon: Activity },
  { label: 'Idle Detection', icon: TimerOff },
  { label: 'Classification', icon: BrainCircuit },
  { label: 'Study', icon: GraduationCap },
  { label: 'Reports', icon: FileText },
  { label: 'Settings & Privacy', icon: Settings2 },
]

export function Sidebar({
  active,
  onSelect,
  open,
  onClose,
  collapsed,
  onToggleCollapsed,
}: {
  active: string
  onSelect: (page: PageName) => void
  open: boolean
  onClose: () => void
  collapsed: boolean
  onToggleCollapsed: () => void
}) {
  const [isDocked, setIsDocked] = useState(true)
  const [transitioning, setTransitioning] = useState(false)
  const isFirstRender = useRef(true)

  useEffect(() => {
    const handleResize = () => setIsDocked(window.innerWidth >= 768)
    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const effectiveCollapsed = isDocked && collapsed

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      return
    }
    setTransitioning(true)
    const timer = setTimeout(() => {
      setTransitioning(false)
    }, 500)
    return () => clearTimeout(timer)
  }, [effectiveCollapsed])

  const handleToggle = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      onClose()
    } else {
      onToggleCollapsed()
    }
  }

  const { user, logout } = useAuth()
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const userMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const displayName = user?.fullName || 'Alex Morgan'
  const displayInitials = user?.initials || 'AM'
  const displayEmail = user?.email || 'alex.morgan@example.com'

  return (
    <>
      {open && (
        <button
          aria-label="Close navigation"
          className="fixed inset-0 z-40 bg-slate-950/55 backdrop-blur-sm md:hidden"
          onClick={onClose}
        />
      )}
      <aside
        data-transitioning={transitioning ? 'true' : 'false'}
        className={`sidebar fixed inset-y-0 left-0 z-50 flex flex-col border-r border-[var(--border)] bg-[var(--sidebar)] py-6 md:translate-x-0 ${
          effectiveCollapsed ? 'sidebar-collapsed' : ''
        } ${
          open ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        <div className="sidebar-logo-header">
          <Logo compact={effectiveCollapsed} collapsed={effectiveCollapsed} onClick={handleToggle} />
        </div>
        <nav
          className="flex-1 overflow-y-auto overflow-x-hidden space-y-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden w-full"
          aria-label="Main navigation"
        >
          {navItems.map(({ label, icon: Icon }) => {
            const isActive = active === label
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  onSelect(label)
                  onClose()
                }}
                aria-label={label}
                title={label}
                className={`nav-item group relative flex h-11 select-none cursor-pointer overflow-hidden rounded-xl ${
                  isActive
                    ? 'nav-item-active gradient-bg text-white shadow-lg shadow-blue-500/10'
                    : 'text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                }`}
              >
                {/* Icon Container: centered in collapsed, natural fluid curved trajectory */}
                <div className="nav-icon-container">
                  <Icon
                    className={`size-[18px] shrink-0 transition-colors duration-200 ${
                      isActive ? 'text-white' : 'text-[var(--muted)] group-hover:text-[var(--text)]'
                    }`}
                    strokeWidth={isActive ? 2.4 : 2}
                  />
                </div>

                {/* Expanded Label */}
                <span
                  className={`nav-label text-sm font-medium ${
                    isActive ? 'text-white' : 'text-[var(--muted)] group-hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </span>

                {/* Active Indicator Dot (Expanded only) */}
                {isActive && (
                  <span className="nav-active-dot size-1.5 rounded-full bg-white/80" />
                )}
              </button>
            )
          })}
        </nav>
        <div className="sidebar-footer relative" ref={userMenuRef}>
          {userMenuOpen && (
            <div
              className={`absolute bottom-full mb-2 z-50 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-2 shadow-2xl transition-all ${
                effectiveCollapsed ? 'left-2 w-52' : 'left-4 right-4'
              }`}
            >
              <div className="px-3 py-2 border-b border-[var(--border)] mb-1">
                <div className="text-xs font-bold text-[var(--text)] truncate">{displayName}</div>
                <div className="text-[10px] text-[var(--muted)] truncate">{displayEmail}</div>
              </div>
              <button
                onClick={() => {
                  onSelect('Settings & Privacy')
                  setUserMenuOpen(false)
                  onClose()
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[var(--text)] transition hover:bg-[var(--hover)]"
              >
                <Settings2 className="size-3.5 text-[var(--muted)]" /> Settings & Privacy
              </button>
              <button
                onClick={() => {
                  setUserMenuOpen(false)
                  onClose()
                  window.location.hash = 'landing'
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[var(--text)] transition hover:bg-[var(--hover)]"
              >
                <Globe2 className="size-3.5 text-[var(--muted)]" /> Product Website & Downloads
              </button>
              <button
                onClick={() => {
                  setUserMenuOpen(false)
                  onClose()
                  logout()
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[#E06D6D] transition hover:bg-[#E06D6D]/10"
              >
                <LogOut className="size-3.5" /> Sign out
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setUserMenuOpen(!userMenuOpen)}
            aria-label="User profile and options"
            className="flex w-full items-center rounded-xl py-1.5 gap-3 text-left transition hover:bg-[var(--hover)]"
          >
            {/* Avatar: 36x36 rounded-full, completely unclipped */}
            <div className="gradient-bg grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold text-white shadow-sm">
              {displayInitials}
            </div>

            {/* User Text */}
            <div className="user-profile-text min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-[var(--text)] whitespace-nowrap">{displayName}</div>
              <div className="truncate text-xs text-[var(--muted)] whitespace-nowrap">Personal workspace</div>
            </div>

            <MoreHorizontal
              className={`size-4 text-[var(--muted)] shrink-0 transition-opacity ${
                effectiveCollapsed ? 'opacity-0 pointer-events-none hidden duration-100' : 'opacity-100 duration-200 delay-100'
              }`}
            />
          </button>
        </div>
      </aside>
    </>
  )
}

