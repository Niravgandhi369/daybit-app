import type { ElementType, ReactNode } from 'react'
import { TrendingDown, TrendingUp } from 'lucide-react'

export interface StatCardProps {
  label: string
  value: string
  detail: string
  comparison: string
  direction?: 'up' | 'down'
  icon: ElementType
  highlight?: boolean
  extra?: ReactNode
  className?: string
}

export function getStatCardValueClass(value: string): string {
  const len = value.length
  if (len <= 12) return 'text-[25px]' // e.g. "5 hr 42 min", "20 hr 45 min", "85%"
  if (len <= 13) return 'text-[20px] sm:text-[23px]' // e.g. "100 hr 45 min"
  if (len <= 14) return 'text-[17px] sm:text-[19px]' // e.g. "1000 hr 25 min"
  return 'text-[15px] sm:text-[17px]' // e.g. "10000 hr 30 min"
}

export function StatCard({
  label,
  value,
  detail,
  comparison,
  direction = 'up',
  icon: Icon,
  highlight = false,
  extra,
  className = '',
}: StatCardProps) {
  const valueClass = getStatCardValueClass(value)

  return (
    <div className={`card summary-card group relative flex flex-col justify-between overflow-hidden p-4 sm:p-[18px] h-full ${className}`}>
      <div>
        <span className="gradient-bg absolute inset-x-0 top-0 h-[3px] opacity-80" />
        <div className="mb-3.5 flex items-center justify-between">
          <div
            className={`grid size-10 place-items-center rounded-xl transition-transform duration-200 group-hover:scale-105 ${
              highlight
                ? 'gradient-bg text-white shadow-lg shadow-blue-500/10'
                : 'bg-[var(--soft-accent)] text-[var(--accent)]'
            }`}
          >
            <Icon className="size-[19px]" strokeWidth={2.25} />
          </div>
          <div
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold ${
              direction === 'down'
                ? 'bg-[color-mix(in_srgb,var(--positive)_12%,transparent)] text-[var(--positive)]'
                : 'bg-[var(--soft-accent)] text-[var(--accent)]'
            }`}
          >
            {direction === 'down' ? <TrendingDown className="size-3" /> : <TrendingUp className="size-3" />}
            {detail}
          </div>
        </div>
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">{label}</div>
        <div className={`mt-1 font-bold tracking-[-0.03em] text-[var(--text)] whitespace-nowrap tabular-nums leading-tight ${valueClass}`}>{value}</div>
        <div className="mt-1 text-[10px] text-[var(--muted)]">{comparison}</div>
      </div>
      {extra && <div className="mt-3.5 border-t border-[var(--border)] pt-2.5">{extra}</div>}
    </div>
  )
}

