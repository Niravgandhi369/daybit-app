import React, { memo, useMemo, useState } from 'react'
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import { formatMinutes } from '../../core/utils/formatters'
import type { CategoryShare } from '../../core/models'
import {
  processCategoryBreakdown,
  getCategoryCenterDurationClass,
  type AppCategoryItem,
} from './AppCategoriesDonutChart'

export interface ProductivityChartProps {
  data?: { name: string; value: number; minutes: number; color: string; isStudy?: boolean }[]
  score?: number
  studyMinutes?: number
  distribution?: CategoryShare[]
  totalMinutes?: number
  className?: string
  title?: string
  description?: string
}

export const ProductivityChart = memo(function ProductivityChart({
  data,
  distribution,
  totalMinutes,
  className = '',
  title,
  description,
}: ProductivityChartProps) {
  const [activeCategory, setActiveCategory] = useState<string | null>(null)

  const { categories, calculatedTotal, totalFormatted } = useMemo(() => {
    if (distribution && distribution.length > 0) {
      const breakdown = processCategoryBreakdown(distribution, totalMinutes)
      return {
        categories: breakdown.categories,
        calculatedTotal: breakdown.totalMinutes,
        totalFormatted: breakdown.totalFormatted,
      }
    }

    if (data && data.length > 0) {
      const effectiveTotal =
        typeof totalMinutes === 'number'
          ? totalMinutes
          : data.reduce((sum, item) => sum + (item.minutes || 0), 0)
      const mapped: AppCategoryItem[] = data.map((d) => ({
        name: d.name,
        minutes: d.minutes || 0,
        value: d.value,
        color: d.color,
      }))
      return {
        categories: mapped,
        calculatedTotal: effectiveTotal,
        totalFormatted: formatMinutes(effectiveTotal),
      }
    }

    const effectiveTotal = Math.max(0, totalMinutes || 0)
    return {
      categories: [] as AppCategoryItem[],
      calculatedTotal: effectiveTotal,
      totalFormatted: formatMinutes(effectiveTotal),
    }
  }, [distribution, data, totalMinutes])

  const hasData = categories.length > 0 && calculatedTotal > 0
  const durationClass = getCategoryCenterDurationClass(totalFormatted)

  return (
    <div className={`card min-h-[370px] p-5 sm:p-6 flex flex-col justify-between ${className}`}>
      <div className="mb-2">
        <div className="section-title">{title || 'Productivity distribution'}</div>
        <p className="mt-1 text-xs text-[var(--muted)]">
          {description || 'Active software focus across study and productivity classifications'}
        </p>
      </div>

      <div className="relative mx-auto h-[195px] w-full max-w-[260px] shrink-0 my-1">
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
                innerRadius={58}
                outerRadius={82}
                paddingAngle={categories.length > 1 ? 4 : 0}
                cornerRadius={8}
                stroke="none"
                isAnimationActive={false}
                onMouseEnter={(_, index) => setActiveCategory(categories[index]?.name ?? null)}
                onMouseLeave={() => setActiveCategory(null)}
                onClick={(_, index) => {
                  const catName = categories[index]?.name
                  if (catName) {
                    setActiveCategory((prev) => (prev === catName ? null : catName))
                  }
                }}
              >
                {categories.map((entry) => {
                  const isHighlighted = activeCategory === entry.name
                  return (
                    <Cell
                      key={entry.name}
                      fill={entry.color}
                      opacity={activeCategory ? (isHighlighted ? 1 : 0.45) : 1}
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
                innerRadius={58}
                outerRadius={82}
                stroke="none"
                isAnimationActive={false}
              >
                <Cell fill="var(--track)" />
              </Pie>
            )}
          </PieChart>
        </ResponsiveContainer>

        {/* Center duration & label */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center p-2">
          <span
            data-testid="productivity-chart-total"
            className={`${durationClass} font-bold text-[var(--text)] leading-none tracking-tight whitespace-nowrap tabular-nums`}
          >
            {totalFormatted}
          </span>
          <span className="text-[10px] uppercase tracking-wider text-[var(--muted)] font-semibold mt-1.5">
            TOTAL APP TIME
          </span>
        </div>
      </div>

      {/* Surrounding 2-column legend */}
      {hasData ? (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-x-3 sm:gap-y-2">
          {categories.map((category) => {
            const isHighlighted = activeCategory === category.name
            return (
              <div
                key={category.name}
                onMouseEnter={() => setActiveCategory(category.name)}
                onMouseLeave={() => setActiveCategory(null)}
                onClick={() => setActiveCategory((prev) => (prev === category.name ? null : category.name))}
                className={`flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 transition cursor-pointer min-w-0 ${
                  isHighlighted
                    ? 'border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[var(--card)] shadow-xs'
                    : 'border-[var(--border)] bg-[var(--hover)]/60 hover:border-[var(--muted)] hover:bg-[var(--hover)]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="size-2 rounded-full shrink-0"
                    style={{ backgroundColor: category.color }}
                  />
                  <span
                    className="truncate text-xs font-medium text-[var(--text)]"
                    title={category.name}
                  >
                    {category.name}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-right">
                  <span className="text-[10px] sm:text-[11px] text-[var(--muted)] tabular-nums">
                    {formatMinutes(category.minutes)}
                  </span>
                  <span className="text-xs font-bold text-[var(--text)] tabular-nums">
                    {category.value}%
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="mt-3 p-3.5 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
          No classified activity recorded for this period
        </div>
      )}
    </div>
  )
})
