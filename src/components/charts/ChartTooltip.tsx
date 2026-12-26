import type { Period } from '../../core/models'
import { formatMinutes, formatDurationPrecise } from '../../core/utils/formatters'

export function ChartTooltip({ active, payload, label, period = 'Daily' }: any) {
  if (!active || !payload?.length) return null
  const value = payload[0].value
  const isSeconds = payload[0].unit === 'sec' || payload[0].unit === 'seconds'
  return (
    <div className="min-w-32 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-3 shadow-2xl whitespace-nowrap">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">{label}</div>
      <div className="mt-1 flex items-center gap-2">
        <span className="gradient-bg size-2 rounded-full shrink-0" />
        <span className="text-sm font-bold text-[var(--text)] whitespace-nowrap tabular-nums">
          {isSeconds ? formatDurationPrecise(value) : formatMinutes(value)}
        </span>
      </div>
      <div className="mt-1 text-[10px] text-[var(--muted)]">
        {period === 'Daily' ? 'Active screen time' : 'Total for this day'}
      </div>
    </div>
  )
}

export function ChartTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 shadow-xl whitespace-nowrap">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">{label}</div>
      {payload.map((item: any) => {
        const isSeconds = item.unit === 'sec' || item.unit === 'seconds'
        return (
          <div key={item.dataKey || item.name} className="mt-1 flex items-center justify-between gap-5 text-xs">
            <span style={{ color: item.color }} className="truncate max-w-[140px]">{item.name}</span>
            <span className="font-bold text-[var(--text)] whitespace-nowrap tabular-nums">
              {isSeconds ? formatDurationPrecise(item.value) : formatMinutes(item.value)}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export function TrendChartTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  const isSeconds = payload[0]?.unit === 'sec' || payload[0]?.unit === 'seconds'
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-2.5 shadow-xl text-xs whitespace-nowrap">
      <div className="font-semibold text-[var(--text)]">{label}</div>
      <div className="mt-1 text-[var(--muted)]">
        {payload[0].name}:{' '}
        <b className="text-[var(--text)] whitespace-nowrap tabular-nums">
          {isSeconds ? formatDurationPrecise(payload[0].value) : formatMinutes(payload[0].value)}
        </b>
      </div>
    </div>
  )
}

export function ProductivityChartTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  const item = payload[0]
  const monthNames: Record<string, string> = {
    Oct: 'October',
    Nov: 'November',
    Dec: 'December',
    Jan: 'January',
    Feb: 'February',
    Mar: 'March',
  }
  const monthName = monthNames[label] || label

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-2.5 shadow-xl">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
        {monthName}
      </div>
      <div className="mt-1 flex items-center justify-between gap-5 text-xs">
        <span className="flex items-center gap-1.5 font-medium text-[var(--muted)]">
          <span className="size-2 rounded-full bg-[var(--accent)]" />
          Productivity
        </span>
        <span className="text-sm font-bold text-[var(--text)] whitespace-nowrap tabular-nums">
          {item?.value}%
        </span>
      </div>
    </div>
  )
}
