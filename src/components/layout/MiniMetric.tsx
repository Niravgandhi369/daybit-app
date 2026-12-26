import type { ElementType } from 'react'

export function getMiniMetricValueClass(value: string): string {
  const len = value.length
  if (len <= 12) return 'text-xl sm:text-2xl' // e.g. "5 hr 42 min", "20 hr 45 min"
  if (len <= 14) return 'text-lg sm:text-xl' // e.g. "100 hr 45 min", "1000 hr 25 min"
  return 'text-base sm:text-lg' // e.g. "10000 hr 30 min"
}

export function MiniMetric({
  label,
  value,
  note,
  icon: Icon,
  className = '',
}: {
  label: string
  value: string
  note: string
  icon: ElementType
  className?: string
}) {
  const valueClass = getMiniMetricValueClass(value)

  return (
    <div className={`card p-4 sm:p-5 flex flex-col justify-between h-full min-w-0 ${className}`}>
      <div className="flex items-start justify-between min-w-0 gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)] truncate">{label}</div>
          <div className={`mt-1.5 sm:mt-2 font-bold tracking-tight text-[var(--text)] whitespace-nowrap tabular-nums leading-tight ${valueClass}`}>{value}</div>
        </div>
        <div className="grid size-8 sm:size-9 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)] shrink-0">
          <Icon className="size-4 sm:size-[18px]" />
        </div>
      </div>
      <div className="mt-3 text-[10px] sm:text-[11px] text-[var(--muted)] leading-relaxed">{note}</div>
    </div>
  )
}

