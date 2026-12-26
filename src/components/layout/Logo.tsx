import { DaybitIcon } from '../ui/DaybitIcon'

export function Logo({
  compact = false,
  onClick,
  collapsed = false,
}: {
  compact?: boolean
  onClick?: () => void
  collapsed?: boolean
}) {
  const content = (
    <div className="flex items-center h-10 select-none">
      {/* Daybit Digital Pulse Logo Icon: 40x40 rounded-xl tile with dynamic gradient */}
      <div className="daybit-logo-tile grid size-10 shrink-0 place-items-center rounded-xl transition-transform duration-200 group-hover:scale-105 active:scale-95">
        <DaybitIcon className="size-[22px] text-white" />
      </div>

      {/* Brand Text: collapses smoothly */}
      <div className="logo-text text-left select-none flex flex-col justify-center">
        <div className="text-[19px] font-bold tracking-[-0.03em] leading-none text-[var(--text)] transition-colors duration-200 group-hover:text-[var(--accent)] whitespace-nowrap">
          Daybit
        </div>
        <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] leading-none text-[var(--muted)] whitespace-nowrap">
          Activity insights
        </div>
      </div>
    </div>
  )

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!collapsed}
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className="group flex items-center rounded-xl p-1 text-left transition-colors duration-200 hover:bg-[var(--hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer -m-1"
      >
        {content}
      </button>
    )
  }

  return <div className="flex items-center">{content}</div>
}

export default Logo
