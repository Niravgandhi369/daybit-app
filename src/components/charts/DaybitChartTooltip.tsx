import type { ReactNode } from 'react'
import { formatMinutes, formatDurationPrecise } from '../../core/utils/formatters'
import { getCategoryThemeColor } from '../../core/theme/chartPalette'

export interface DaybitChartTooltipPayloadItem {
  name?: string
  value?: number | string
  color?: string
  fill?: string
  dataKey?: string
  unit?: string
  payload?: any
  [key: string]: any
}

export interface DaybitChartTooltipProps {
  active?: boolean
  payload?: DaybitChartTooltipPayloadItem[]
  label?: string | number
  title?: string
  subtitle?: string
  valueType?: 'minutes' | 'percentage' | 'count' | 'raw' | 'seconds'
  formatter?: (value: number | string, name?: string, item?: DaybitChartTooltipPayloadItem) => string
  showDot?: boolean
  period?: string
  className?: string
  extra?: ReactNode
}

function defaultValueFormatter(
  value: number | string | undefined,
  valueType: 'minutes' | 'percentage' | 'count' | 'raw' | 'seconds' = 'minutes'
): string {
  if (value === undefined || value === null) return '0 min'

  switch (valueType) {
    case 'percentage':
      return `${value}%`
    case 'count':
      return typeof value === 'number' ? value.toLocaleString() : String(value)
    case 'raw':
      return String(value)
    case 'seconds': {
      const num = typeof value === 'number' ? value : Number(value)
      return isNaN(num) ? String(value) : formatDurationPrecise(num)
    }
    case 'minutes':
    default: {
      const num = typeof value === 'number' ? value : Number(value)
      return isNaN(num) ? String(value) : formatMinutes(num)
    }
  }
}

/**
 * Universal Daybit Chart Tooltip Component (Stage A)
 *
 * Theme-aware, elevation-overlay styled chart tooltip with
 * selective tabular-nums on quantitative values and robust category swatch indicators.
 */
export function DaybitChartTooltip({
  active,
  payload,
  label,
  title,
  subtitle,
  valueType = 'minutes',
  formatter,
  showDot = true,
  period,
  className = '',
  extra,
}: DaybitChartTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null
  }

  const displayTitle = title ?? (label !== undefined && label !== null ? String(label) : '')
  const displaySubtitle = subtitle ?? (period === 'Daily' ? 'Active screen time' : period ? `Total for this ${period.toLowerCase()}` : undefined)

  return (
    <div
      role="tooltip"
      className={`min-w-36 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3.5 py-2.5 elevation-overlay backdrop-blur-sm transition-all duration-150 ${className}`}
    >
      {displayTitle && (
        <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)] mb-1 truncate">
          {displayTitle}
        </div>
      )}

      <div className="space-y-1.5">
        {payload.map((item, idx) => {
          const rawValue = item.value
          const itemName = item.name ?? item.dataKey ?? `Item ${idx + 1}`
          const formattedValue = formatter
            ? formatter(rawValue ?? 0, itemName, item)
            : defaultValueFormatter(rawValue, valueType)

          // Resolve color: payload color, payload fill, category palette color, or accent
          const color =
            item.color ||
            item.fill ||
            (itemName ? getCategoryThemeColor(itemName) : undefined) ||
            'var(--accent)'

          return (
            <div
              key={item.dataKey || item.name || idx}
              className="flex items-center justify-between gap-4 text-xs"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {showDot && (
                  <span
                    className="size-2 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                    aria-hidden="true"
                  />
                )}
                <span className="truncate max-w-[150px] font-medium text-[var(--text)]">
                  {itemName}
                </span>
              </div>
              <span className="font-bold text-[var(--text)] whitespace-nowrap tabular-nums ml-auto pl-2">
                {formattedValue}
              </span>
            </div>
          )
        })}
      </div>

      {displaySubtitle && (
        <div className="mt-1.5 border-t border-[var(--border)] pt-1 text-[10px] text-[var(--muted)]">
          {displaySubtitle}
        </div>
      )}

      {extra && <div className="mt-2 pt-1 border-t border-[var(--border)]">{extra}</div>}
    </div>
  )
}

export default DaybitChartTooltip
