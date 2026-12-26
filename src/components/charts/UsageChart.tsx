import React, { useState, useMemo, useRef, useEffect, useCallback, memo } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ZoomIn, ZoomOut } from 'lucide-react'
import type { Period } from '../../core/models'
import { formatMinutes } from '../../core/utils/formatters'
import { calculateAxisScale } from '../../core/utils/axisScale'
import { ChartTooltip } from './ChartTooltip'

export interface UsageChartProps {
  period: Period
  data: Array<{
    time: string
    value: number
    hourIndex?: number
    isMajorTick?: boolean
    displayLabel?: string
  }>
  total: number
}

/**
 * UsageChart Component
 *
 * Displays the complete Daybit Daily Tracking Cycle by default with
 * viewport-only zooming and horizontal navigation.
 *
 * Zoom & Layout Safeguards:
 * - Outer card dimensions are completely fixed (h-[370px]) and never scale or reposition.
 * - Header, title, zoom toolbar, Average stat, and total badge remain strictly fixed in size.
 * - Zooming affects ONLY the data window and X-axis viewport; never uses CSS transforms.
 * - Non-passive wheel and touch listeners prevent browser-level page scaling.
 * - Stable Y-axis scale ensures vertical consistency across all zoom levels.
 * - Clamps panning strictly within the active Daily Tracking Cycle boundaries.
 */
export const UsageChart = memo(function UsageChart({ period, data, total }: UsageChartProps) {
  // Zoom state: 1 (Full Day), 2 (Medium ~12h), 4 (Detailed ~6h), 6 (Focus ~4h)
  const [zoomLevel, setZoomLevel] = useState<number>(1)
  const [viewOffset, setViewOffset] = useState<number>(0)

  // Drag-to-pan state
  const [isDragging, setIsDragging] = useState<boolean>(false)
  const dragStartX = useRef<number>(0)
  const dragStartOffset = useRef<number>(0)
  const chartWrapperRef = useRef<HTMLDivElement>(null)
  const initialTouchDist = useRef<number | null>(null)

  // Reset zoom & pan when period or underlying data changes
  useEffect(() => {
    setZoomLevel(1)
    setViewOffset(0)
  }, [period, data.length])

  // Complete dataset length
  const totalPoints = data.length

  // Internal dataset with unique chartKey per point to prevent duplicate React keys
  // on cycle boundary ticks (e.g. 12 AM at index 0 and 12 AM at index 24)
  const chartData = useMemo(() => {
    return data.map((item, idx) => ({
      ...item,
      chartKey: `${item.time}#${idx}`,
    }))
  }, [data])

  // Number of points visible at the current zoom level
  const windowSize = useMemo(() => {
    if (zoomLevel <= 1 || period !== 'Daily') return totalPoints
    return Math.max(4, Math.round(totalPoints / zoomLevel))
  }, [zoomLevel, totalPoints, period])

  // Clamped horizontal offset to guarantee viewport stays within cycle boundaries
  const maxOffset = Math.max(0, totalPoints - windowSize)
  const clampedOffset = Math.max(0, Math.min(maxOffset, viewOffset))

  // Sliced data for current viewport (reveals smaller/larger time range without scaling container)
  const visibleData = useMemo(() => {
    if (zoomLevel <= 1 || period !== 'Daily') return chartData
    return chartData.slice(clampedOffset, clampedOffset + windowSize)
  }, [chartData, clampedOffset, windowSize, zoomLevel, period])

  // Average screen time calculated from complete day's data
  const average = useMemo(() => {
    if (!data.length) return 0
    return Math.round(data.reduce((sum, item) => sum + item.value, 0) / data.length)
  }, [data])

  // Dynamic X-Axis ticks tailored to zoom level
  const visibleTicks = useMemo(() => {
    if (period !== 'Daily') return undefined
    if (zoomLevel <= 1) {
      // 1x Full-Day: Display major ticks approximately every 2 hours
      const major = chartData.filter((item, idx) => item.isMajorTick ?? idx % 2 === 0)
      return major.map((item) => item.chartKey)
    } else if (zoomLevel === 2) {
      // 2x Medium (~12h): Display major ticks (every 2 hours) across the viewport
      // to guarantee sensible intervals without colliding on compact screens
      const major = visibleData.filter((item, idx) => item.isMajorTick ?? idx % 2 === 0)
      return major.length >= 4
        ? major.map((item) => item.chartKey)
        : visibleData.map((item) => item.chartKey)
    } else {
      // 4x, 6x (Detailed & Focus ~4-6h): Display all hour points in current viewport
      return visibleData.map((item) => item.chartKey)
    }
  }, [chartData, visibleData, zoomLevel, period])

  // Helper to format chartKey back to human-readable label
  const formatTickLabel = useCallback((val: any) => {
    if (typeof val === 'string' && val.includes('#')) {
      return val.split('#')[0]
    }
    return String(val ?? '')
  }, [])

  // Stable Y-axis scale computed from the complete dataset so vertical scale remains
  // fixed at all zoom levels, ensuring ONLY the X-axis plotting viewport zooms
  const yScale = useMemo(() => {
    return calculateAxisScale({
      values: data.map((d) => d.value),
      targetTickCount: 5,
      baselinePolicy: 'zero',
      integerOnly: true,
      unit: 'min',
      minRange: 30,
    })
  }, [data])

  // Zoom handler with focus anchor
  const handleZoom = useCallback(
    (targetZoom: number, focusRatio = 0.5) => {
      const nextZoom = Math.min(6, Math.max(1, targetZoom))
      if (nextZoom === 1) {
        setZoomLevel(1)
        setViewOffset(0)
        return
      }

      const currentWindow = windowSize
      const nextWindow = Math.max(4, Math.round(totalPoints / nextZoom))
      const focusIndex = clampedOffset + Math.round(currentWindow * focusRatio)
      const nextOffset = Math.max(
        0,
        Math.min(totalPoints - nextWindow, focusIndex - Math.round(nextWindow * focusRatio))
      )

      setZoomLevel(nextZoom)
      setViewOffset(nextOffset)
    },
    [windowSize, totalPoints, clampedOffset]
  )

  const handleZoomIn = useCallback(
    (focusRatio = 0.5) => {
      if (zoomLevel === 1) handleZoom(2, focusRatio)
      else if (zoomLevel === 2) handleZoom(4, focusRatio)
      else if (zoomLevel === 4) handleZoom(6, focusRatio)
    },
    [zoomLevel, handleZoom]
  )

  const handleZoomOut = useCallback(
    (focusRatio = 0.5) => {
      if (zoomLevel === 6) handleZoom(4, focusRatio)
      else if (zoomLevel === 4) handleZoom(2, focusRatio)
      else if (zoomLevel <= 2) handleZoom(1, focusRatio)
    },
    [zoomLevel, handleZoom]
  )

  // Attach non-passive wheel listener directly to DOM node
  // CRITICAL: Calling e.preventDefault() in a non-passive listener prevents the browser
  // from zooming the entire page/webview or scaling the card element.
  useEffect(() => {
    const el = chartWrapperRef.current
    if (!el) return

    const onWheel = (e: WheelEvent) => {
      if (period !== 'Daily') return
      e.preventDefault()
      e.stopPropagation()

      const rect = el.getBoundingClientRect()
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))

      if (e.deltaY < 0) {
        handleZoomIn(ratio)
      } else if (e.deltaY > 0) {
        handleZoomOut(ratio)
      }
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
    }
  }, [period, handleZoomIn, handleZoomOut])

  // Attach non-passive touchmove listener to prevent mobile browser pinch-to-zoom on page
  useEffect(() => {
    const el = chartWrapperRef.current
    if (!el) return

    const onTouchMove = (e: TouchEvent) => {
      if (period !== 'Daily') return
      if (e.touches.length === 2) {
        e.preventDefault()
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        )
        if (initialTouchDist.current !== null) {
          const ratio = dist / initialTouchDist.current
          if (ratio > 1.35) {
            handleZoomIn()
            initialTouchDist.current = dist
          } else if (ratio < 0.75) {
            handleZoomOut()
            initialTouchDist.current = dist
          }
        }
      }
    }

    el.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      el.removeEventListener('touchmove', onTouchMove)
    }
  }, [period, handleZoomIn, handleZoomOut])

  // Mouse drag handlers
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (zoomLevel <= 1 || period !== 'Daily') return
    setIsDragging(true)
    dragStartX.current = e.clientX
    dragStartOffset.current = clampedOffset
  }

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging || zoomLevel <= 1 || period !== 'Daily') return
    const deltaX = e.clientX - dragStartX.current
    const rect = e.currentTarget.getBoundingClientRect()
    const pointsDelta = Math.round((deltaX / rect.width) * windowSize)
    const newOffset = Math.max(0, Math.min(maxOffset, dragStartOffset.current - pointsDelta))
    setViewOffset(newOffset)
  }

  const handleMouseUp = () => {
    setIsDragging(false)
  }

  // Window mouseup listener so dragging ends cleanly even if released outside the chart
  useEffect(() => {
    if (!isDragging) return
    const onWindowMouseUp = () => setIsDragging(false)
    window.addEventListener('mouseup', onWindowMouseUp)
    return () => window.removeEventListener('mouseup', onWindowMouseUp)
  }, [isDragging])

  // Touch handlers for mobile pan & pinch initiation
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (period !== 'Daily') return
    if (e.touches.length === 1 && zoomLevel > 1) {
      setIsDragging(true)
      dragStartX.current = e.touches[0].clientX
      dragStartOffset.current = clampedOffset
    } else if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      )
      initialTouchDist.current = dist
    }
  }

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (period !== 'Daily') return
    if (e.touches.length === 1 && isDragging && zoomLevel > 1) {
      const deltaX = e.touches[0].clientX - dragStartX.current
      const rect = e.currentTarget.getBoundingClientRect()
      const pointsDelta = Math.round((deltaX / rect.width) * windowSize)
      const newOffset = Math.max(0, Math.min(maxOffset, dragStartOffset.current - pointsDelta))
      setViewOffset(newOffset)
    }
  }

  const handleTouchEnd = () => {
    setIsDragging(false)
    initialTouchDist.current = null
  }

  return (
    <div className="card h-[370px] min-h-[370px] max-h-[370px] p-5 sm:p-6 flex flex-col justify-between overflow-hidden">
      {/* Chart Header - Completely fixed height and structure, never moves or resizes */}
      <div className="mb-3 flex items-center justify-between gap-3 h-10 shrink-0">
        <div className="min-w-0 pr-2">
          <div className="flex items-center gap-2 h-5">
            <span className="section-title truncate">Screen time activity</span>
            {period === 'Daily' && zoomLevel > 1 && (
              <span className="rounded-full bg-[var(--soft-accent)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent)] shrink-0">
                {zoomLevel}x Zoom
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[var(--muted)] h-4 leading-4 truncate max-w-[280px] sm:max-w-[340px]">
            {period === 'Daily'
              ? zoomLevel > 1
                ? `Showing ${visibleData[0]?.time} – ${
                    visibleData[visibleData.length - 1]?.time
                  } (Drag horizontally to pan)`
                : 'Complete daily tracking cycle · Scroll or use controls to zoom'
              : 'Total active minutes across the week'}
          </p>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Interactive Zoom Controls for Daily View */}
          {period === 'Daily' && (
            <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--card)] p-0.5 shadow-sm">
              <button
                type="button"
                onClick={() => handleZoomOut()}
                disabled={zoomLevel <= 1}
                title="Zoom out"
                aria-label="Zoom out"
                className="grid size-7 place-items-center rounded-md text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <ZoomOut className="size-3.5" />
              </button>

              <button
                type="button"
                onClick={() => handleZoom(1)}
                title="Reset zoom to Full Day"
                aria-label="Reset zoom to Full Day"
                className={`w-[58px] py-1 text-[10px] font-bold rounded-md transition text-center ${
                  zoomLevel === 1
                    ? 'gradient-bg text-white shadow-xs'
                    : 'text-[var(--accent)] hover:bg-[var(--hover)]'
                }`}
              >
                {zoomLevel === 1 ? 'Full Day' : 'Reset'}
              </button>

              <button
                type="button"
                onClick={() => handleZoomIn()}
                disabled={zoomLevel >= 6}
                title="Zoom in"
                aria-label="Zoom in"
                className="grid size-7 place-items-center rounded-md text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <ZoomIn className="size-3.5" />
              </button>
            </div>
          )}

          {/* Average Stats */}
          <div className="hidden text-right sm:block min-w-[70px] max-w-[150px] shrink-0">
            <div className="text-[10px] uppercase tracking-wider text-[var(--muted)]">Average</div>
            <div className="text-sm font-bold text-[var(--text)] whitespace-nowrap tabular-nums">{formatMinutes(average)}</div>
          </div>

          {/* Total Screen Time Pill */}
          <span className="status-pill shrink-0 whitespace-nowrap tabular-nums">{formatMinutes(total)}</span>
        </div>
      </div>

      {/* Chart Canvas Area - Fixed height (274px), zoom changes ONLY data viewport */}
      <div
        ref={chartWrapperRef}
        className={`h-[274px] w-full shrink-0 select-none relative overflow-hidden ${
          zoomLevel > 1 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : ''
        }`}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={visibleData} margin={{ top: 8, right: 12, left: -26, bottom: 0 }}>
            <defs>
              <linearGradient id="activityFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.34} />
                <stop offset="95%" stopColor="var(--accent)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="4 6" />
            <XAxis
              dataKey="chartKey"
              ticks={visibleTicks}
              tickFormatter={formatTickLabel}
              interval={0}
              axisLine={false}
              tickLine={false}
              minTickGap={6}
              tick={{ fill: 'var(--muted)', fontSize: 11 }}
            />
            <YAxis
              domain={yScale.domain}
              ticks={yScale.ticks}
              tickFormatter={yScale.formatTick}
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'var(--muted)', fontSize: 11 }}
            />
            <Tooltip
              labelFormatter={formatTickLabel}
              content={<ChartTooltip period={period} />}
              cursor={{ stroke: 'var(--accent)', strokeDasharray: '4 4', strokeOpacity: 0.6 }}
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke="var(--accent)"
              strokeWidth={3}
              fill="url(#activityFill)"
              isAnimationActive={false}
              activeDot={{
                r: 5,
                fill: 'var(--accent)',
                stroke: 'var(--card)',
                strokeWidth: 3,
              }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
})
