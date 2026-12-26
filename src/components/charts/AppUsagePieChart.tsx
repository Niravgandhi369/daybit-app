import { useMemo, memo } from 'react'
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import { formatMinutes } from '../../core/utils/formatters'
import type { TopAppItem } from '../../core/models'
import { useChartPalette, getAppSlicePalette } from '../../core/theme/chartPalette'

export interface AppUsageSlice {
  name: string
  minutes: number
  time: string
  percent: number
  color: string
  status?: string
  category?: string
  isOther?: boolean
}

/**
 * Authoritative Daybit theme palette for application usage slices.
 * Adapts to active theme while preserving legacy exports for existing tests.
 */
export const APP_PALETTE = getAppSlicePalette('blue', 'dark')

/**
 * Responsive font size class helper to guarantee the total duration stays
 * on one single line and never touches or overlaps the donut slices,
 * even with stress-test values up to 10000 hr 30 min.
 */
export function getCenterDurationClass(duration: string): string {
  const len = duration.length
  if (len <= 8) return 'text-xl sm:text-2xl' // e.g. "45 min", "5 hr"
  if (len <= 12) return 'text-lg sm:text-xl' // e.g. "5 hr 42 min", "33 hr 4 min"
  if (len <= 13) return 'text-sm sm:text-base' // e.g. "100 hr 45 min"
  if (len <= 14) return 'text-xs sm:text-sm' // e.g. "1000 hr 25 min"
  return 'text-[11px] sm:text-xs' // e.g. "10000 hr 30 min" (15+ chars)
}

/**
 * Processes application items into proportional pie slices.
 * Invariants:
 * - Computes total minutes directly from aggregated app durations without session tracking.
 * - If app count exceeds maxPrimarySlices + 1, groups smaller entries into an "Other" slice.
 * - Sum of slice minutes equals exact total minutes (no data drift).
 * - Sum of slice percentages equals exactly 100% (tie-break adjusted).
 * - Empty / zero minutes handled gracefully.
 */
export function processAppUsageSlices(
  apps: TopAppItem[],
  maxPrimarySlices = 4,
  palette: string[] = APP_PALETTE
): {
  slices: AppUsageSlice[]
  totalMinutes: number
  totalFormatted: string
} {
  const validApps = (apps || []).filter((a) => (a.minutes ?? 0) > 0)
  const totalMinutes = validApps.reduce((acc, a) => acc + (a.minutes || 0), 0)

  if (validApps.length === 0 || totalMinutes === 0) {
    return {
      slices: [],
      totalMinutes: 0,
      totalFormatted: formatMinutes(0),
    }
  }

  let rawSlices: AppUsageSlice[] = []

  const isGreyColor = (col?: string) => {
    if (!col) return true
    const lower = col.toLowerCase()
    return lower === '#94a3b8' || lower === '#64748b' || lower === '#789083' || lower === '#475569' || lower === '#334155'
  }

  const resolveSliceColor = (a: TopAppItem, idx: number) => {
    const isAmb = a.status === 'Ambiguous' || a.name.toLowerCase() === 'ambiguous'
    if (isAmb) return '#8B5CF6'
    if (a.color && !isGreyColor(a.color)) return a.color
    return palette[idx % palette.length]
  }

  if (validApps.length <= maxPrimarySlices + 1) {
    rawSlices = validApps.map((a, idx) => ({
      name: a.name,
      minutes: a.minutes || 0,
      time: a.time || formatMinutes(a.minutes || 0),
      percent: Math.round(((a.minutes || 0) / totalMinutes) * 100),
      color: resolveSliceColor(a, idx),
      status: a.status,
      category: a.category,
      isOther: false,
    }))
  } else {
    const sorted = [...validApps].sort((a, b) => (b.minutes || 0) - (a.minutes || 0))
    const primary = sorted.slice(0, maxPrimarySlices)
    const remainder = sorted.slice(maxPrimarySlices)

    const remainderMinutes = remainder.reduce((sum, a) => sum + (a.minutes || 0), 0)

    rawSlices = primary.map((a, idx) => ({
      name: a.name,
      minutes: a.minutes || 0,
      time: a.time || formatMinutes(a.minutes || 0),
      percent: Math.round(((a.minutes || 0) / totalMinutes) * 100),
      color: resolveSliceColor(a, idx),
      status: a.status,
      category: a.category,
      isOther: false,
    }))

    if (remainderMinutes > 0) {
      // Use the designated secondary/lighter segment from the approved theme palette instead of neutral grey
      const otherColor = palette[maxPrimarySlices % palette.length] || palette[palette.length - 1]
      rawSlices.push({
        name: 'Other',
        minutes: remainderMinutes,
        time: formatMinutes(remainderMinutes),
        percent: Math.round((remainderMinutes / totalMinutes) * 100),
        color: otherColor,
        status: 'Neutral',
        category: 'Other',
        isOther: true,
      })
    }
  }

  // Adjust percentage sum to exactly 100%
  const sumPercent = rawSlices.reduce((acc, s) => acc + s.percent, 0)
  if (sumPercent !== 100 && rawSlices.length > 0) {
    const delta = 100 - sumPercent
    let maxIdx = 0
    let maxVal = rawSlices[0].percent
    for (let i = 1; i < rawSlices.length; i++) {
      if (rawSlices[i].percent > maxVal) {
        maxVal = rawSlices[i].percent
        maxIdx = i
      }
    }
    rawSlices[maxIdx].percent += delta
  }

  return {
    slices: rawSlices,
    totalMinutes,
    totalFormatted: formatMinutes(totalMinutes),
  }
}

export interface AppUsagePieChartProps {
  apps: TopAppItem[]
  activeApp?: string | null
  onHoverApp?: (name: string | null) => void
  onSelectApp?: (name: string | null) => void
  className?: string
  showLegend?: boolean
}

export const AppUsagePieChart = memo(function AppUsagePieChart({
  apps,
  activeApp,
  onHoverApp,
  onSelectApp,
  className = '',
  showLegend = false,
}: AppUsagePieChartProps) {
  const chartPalette = useChartPalette()

  const { slices, totalMinutes, totalFormatted } = useMemo(
    () => processAppUsageSlices(apps, 4, chartPalette.slices),
    [apps, chartPalette.slices]
  )

  const hasData = slices.length > 0 && totalMinutes > 0
  const durationClass = getCenterDurationClass(totalFormatted)

  return (
    <div className={`flex flex-col items-center justify-center p-1 select-none ${className}`}>
      {/* Donut Chart Canvas Container: Sized with ample diameter (220-240px) and large hole */}
      <div className="relative size-[220px] sm:size-[240px] shrink-0 mx-auto">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip
              formatter={(_val: any, _name: any, item: any) => [
                `${item.payload.time} (${item.payload.percent}%)`,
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
                data={slices}
                dataKey="minutes"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={72}
                outerRadius={98}
                paddingAngle={slices.length > 1 ? 3 : 0}
                cornerRadius={6}
                stroke="none"
                isAnimationActive={false}
                onMouseEnter={(_, index) => onHoverApp?.(slices[index]?.name ?? null)}
                onMouseLeave={() => onHoverApp?.(null)}
                onClick={(_, index) => onSelectApp?.(slices[index]?.name ?? null)}
              >
                {slices.map((entry) => {
                  const isHighlighted = activeApp === entry.name
                  return (
                    <Cell
                      key={entry.name}
                      fill={entry.color}
                      opacity={activeApp ? (isHighlighted ? 1 : 0.4) : 1}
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
                innerRadius={72}
                outerRadius={98}
                stroke="none"
                isAnimationActive={false}
              >
                <Cell fill="var(--track)" />
              </Pie>
            )}
          </PieChart>
        </ResponsiveContainer>

        {/* Clean Center Label: Generous breathing room, guaranteed single-line duration */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center p-3">
          <span className={`${durationClass} font-bold text-[var(--text)] leading-none tracking-tight whitespace-nowrap`}>
            {totalFormatted}
          </span>
          <span className="text-[10px] uppercase tracking-wider text-[var(--muted)] font-semibold mt-1">
            TOTAL APP TIME
          </span>
        </div>
      </div>

      {/* Optional Interactive Legend: Omitted by default per requirement to remove duplicate compact stats */}
      {showLegend && hasData && (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 max-w-[420px]">
          {slices.map((slice) => {
            const isHighlighted = activeApp === slice.name
            return (
              <button
                key={slice.name}
                type="button"
                onMouseEnter={() => onHoverApp?.(slice.name)}
                onMouseLeave={() => onHoverApp?.(null)}
                onClick={() => onSelectApp?.(slice.name)}
                className={`flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs transition cursor-pointer ${
                  isHighlighted
                    ? 'bg-[var(--hover)] text-[var(--text)] font-semibold ring-1 ring-[var(--accent)]'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: slice.color }} />
                <span className="truncate max-w-[90px]">{slice.name}</span>
                <span className="font-semibold text-[var(--text)] shrink-0">{slice.time}</span>
                <span className="text-[10px] text-[var(--muted)] shrink-0 font-normal">
                  ({slice.percent}%)
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
})

export default AppUsagePieChart
