import { useState, useMemo, memo } from 'react'
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import { formatMinutes } from '../../core/utils/formatters'
import type { CategoryShare } from '../../core/models'
import { useChartPalette, getCategoryThemeColor } from '../../core/theme/chartPalette'

export interface AppCategoryItem {
  name: string
  minutes: number
  value: number // percentage (0-100)
  color: string
}

/**
 * Returns responsive font size classes to ensure the total duration
 * stays strictly on a single line with ample breathing room inside the donut hole,
 * never touching or overlapping the slices, even with stress-test values up to 10000 hr 30 min.
 */
export function getCategoryCenterDurationClass(duration: string): string {
  const len = duration.length
  if (len <= 7) return 'text-lg sm:text-xl' // e.g. "45 min", "4 hr"
  if (len <= 11) return 'text-sm sm:text-base' // e.g. "33 hr 4 min"
  if (len <= 13) return 'text-xs sm:text-sm' // e.g. "100 hr 45 min"
  if (len <= 14) return 'text-[11px] sm:text-xs' // e.g. "1000 hr 25 min"
  return 'text-[10px] sm:text-[11px]' // e.g. "10000 hr 30 min" (15+ chars)
}

const GREY_FALLBACKS = new Set(['#94a3b8', '#64748b', '#789083', '#475569', '#334155', 'grey', 'gray'])

export function getCategoryColor(name: string, fallbackColor?: string): string {
  if (
    fallbackColor &&
    fallbackColor !== 'transparent' &&
    !GREY_FALLBACKS.has(fallbackColor.toLowerCase()) &&
    !fallbackColor.startsWith('#EF4444') &&
    !fallbackColor.startsWith('#A879F7') &&
    !fallbackColor.startsWith('#D259A8') &&
    !fallbackColor.startsWith('#F59E0B') &&
    !fallbackColor.startsWith('#EC4899')
  ) {
    return fallbackColor
  }
  return getCategoryThemeColor(name)
}

/**
 * Processes category distribution into proportional slices.
 * Invariants:
 * - Accurately represents category shares based on authoritative tracking data.
 * - Guarantees the sum of percentages equals exactly 100% when totalMinutes > 0.
 * - Handles empty and zero-duration states gracefully without NaN or division by zero.
 */
export function processCategoryBreakdown(
  distribution?: CategoryShare[],
  totalMinutes = 0
): {
  categories: AppCategoryItem[]
  totalMinutes: number
  totalFormatted: string
} {
  const total = Math.max(0, totalMinutes)
  const totalFormatted = formatMinutes(total)

  if (!distribution || distribution.length === 0 || total === 0) {
    return {
      categories: [],
      totalMinutes: 0,
      totalFormatted: formatMinutes(0),
    }
  }

  const validItems = distribution.filter((d) => (d.minutes ?? d.value ?? 0) > 0)
  if (validItems.length === 0) {
    return {
      categories: [],
      totalMinutes: total,
      totalFormatted,
    }
  }

  // Calculate percentages with tie-break adjustment to guarantee sum === 100%
  const rawCategories = validItems.map((cat) => {
    const mins = cat.minutes ?? 0
    const rawPct = total > 0 ? (mins / total) * 100 : 0
    const pct = Math.max(1, Math.round(rawPct))
    return {
      name: String(cat.name),
      minutes: mins,
      value: pct,
      color: getCategoryColor(String(cat.name), cat.color),
    }
  })

  // Adjust largest category so sum of rounded percentages equals exactly 100%
  const currentSum = rawCategories.reduce((acc, c) => acc + c.value, 0)
  if (currentSum !== 100 && rawCategories.length > 0) {
    let maxIdx = 0
    let maxMins = -1
    rawCategories.forEach((c, idx) => {
      if (c.minutes > maxMins) {
        maxMins = c.minutes
        maxIdx = idx
      }
    })
    const diff = 100 - currentSum
    rawCategories[maxIdx].value = Math.max(1, rawCategories[maxIdx].value + diff)
  }

  return {
    categories: rawCategories,
    totalMinutes: total,
    totalFormatted,
  }
}

export interface AppCategoriesDonutChartProps {
  categories: AppCategoryItem[]
  totalFormatted: string
  totalMinutes?: number
  activeCategory?: string | null
  onHoverCategory?: (name: string | null) => void
  onSelectCategory?: (name: string) => void
  className?: string
}

export const AppCategoriesDonutChart = memo(function AppCategoriesDonutChart({
  categories,
  totalFormatted,
  totalMinutes = 0,
  activeCategory,
  onHoverCategory,
  onSelectCategory,
  className = '',
}: AppCategoriesDonutChartProps) {
  const [internalActive, setInternalActive] = useState<string | null>(null)
  const activeCat = activeCategory !== undefined ? activeCategory : internalActive

  const handleHover = (name: string | null) => {
    if (onHoverCategory) {
      onHoverCategory(name)
    } else {
      setInternalActive(name)
    }
  }

  const handleSelect = (name: string) => {
    if (onSelectCategory) {
      onSelectCategory(name)
    } else {
      setInternalActive((prev) => (prev === name ? null : name))
    }
  }

  const hasData = categories.length > 0 && totalMinutes > 0
  const durationClass = getCategoryCenterDurationClass(totalFormatted)

  return (
    <div className={`flex flex-col items-center justify-center p-1 sm:p-2 select-none ${className}`}>
      {/* Donut Chart Canvas Container: Sized with ample diameter (200px) and enlarged inner hole */}
      <div className="relative h-[200px] w-full max-w-[280px] shrink-0 mx-auto">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip
              formatter={(_val: any, _name: any, item: any) => [
                `${item.payload.value}%${item.payload.minutes ? ` · ${formatMinutes(item.payload.minutes)}` : ''}`,
                item.payload.name,
              ]}
              contentStyle={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                borderRadius: 12,
                color: 'var(--text)',
                fontSize: 12,
                padding: '6px 10px',
                boxShadow: '0 4px 14px rgba(0,0,0,0.2)',
              }}
              itemStyle={{ color: 'var(--text)' }}
            />
            {hasData ? (
              <Pie
                data={categories}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={66}
                outerRadius={88}
                paddingAngle={categories.length > 1 ? 3 : 0}
                cornerRadius={6}
                stroke="none"
                isAnimationActive={false}
                onMouseEnter={(_, index) => handleHover(categories[index]?.name ?? null)}
                onMouseLeave={() => handleHover(null)}
                onClick={(_, index) => categories[index]?.name && handleSelect(categories[index].name)}
              >
                {categories.map((entry) => {
                  const isHighlighted = activeCat === entry.name
                  return (
                    <Cell
                      key={entry.name}
                      fill={entry.color}
                      opacity={activeCat ? (isHighlighted ? 1 : 0.4) : 1}
                      stroke={isHighlighted ? 'var(--text)' : 'transparent'}
                      strokeWidth={isHighlighted ? 2 : 0}
                      className="transition-all duration-200 cursor-pointer"
                    />
                  )
                })}
              </Pie>
            ) : (
              <Pie
                data={[{ name: 'No data', value: 1 }]}
                dataKey="value"
                cx="50%"
                cy="50%"
                innerRadius={66}
                outerRadius={88}
                stroke="none"
                isAnimationActive={false}
              >
                <Cell fill="var(--track)" />
              </Pie>
            )}
          </PieChart>
        </ResponsiveContainer>

        {/* Clean Center Label: Generous breathing room, guaranteed single-line duration */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center p-2">
          <span
            data-testid="category-donut-duration"
            className={`${durationClass} font-bold text-[var(--text)] leading-none tracking-tight whitespace-nowrap`}
          >
            {totalFormatted}
          </span>
          <span className="text-[10px] uppercase tracking-wider text-[var(--muted)] font-semibold mt-1">
            TOTAL
          </span>
        </div>
      </div>

      {/* Improved Legend Layout: Compact, balanced 2-column grid with consistent spacing */}
      {hasData ? (
        <div className="mt-4 w-full grid grid-cols-2 gap-x-2.5 gap-y-2">
          {categories.map((item) => {
            const isHighlighted = activeCat === item.name
            return (
              <div
                key={item.name}
                data-testid="category-legend-item"
                onMouseEnter={() => handleHover(item.name)}
                onMouseLeave={() => handleHover(null)}
                onClick={() => handleSelect(item.name)}
                className={`flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 transition cursor-pointer min-w-0 ${
                  isHighlighted
                    ? 'border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[var(--card)] shadow-xs'
                    : 'border-[var(--border)] bg-[var(--soft-accent)] hover:border-[var(--muted)] hover:bg-[var(--hover)]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="size-2 rounded-full shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  <span
                    className="truncate text-xs font-medium text-[var(--text)]"
                    title={item.name}
                  >
                    {item.name}
                  </span>
                </div>
                <span className="text-xs font-bold text-[var(--muted)] shrink-0 tabular-nums">
                  {item.value}%
                </span>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="mt-4 w-full p-4 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
          No category data recorded for this period
        </div>
      )}
    </div>
  )
})

export default AppCategoriesDonutChart

