/**
 * Daybit Cycle Graph Utility Engine
 *
 * Generates full-day activity trend points dynamically aligned with
 * Daybit's authoritative Daily Tracking Cycle (circadian window).
 *
 * Guarantees:
 * - Covers the complete cycle from actual start to end timestamps.
 * - Dynamic 2-hour X-axis tick generation for any custom reset time.
 * - Accurate session duration aggregation without interpolation.
 * - Handles empty periods cleanly (0 minutes).
 * - Adapts to Daylight Saving Time (23h, 24h, 25h cycles).
 */

import type { HourlyTrendPoint } from '../models/summary.model'
import type { ActivitySession } from '../models/activity.model'
import {
  getCycleBounds,
  getCycleDateForTimestamp,
  parseResetTime,
  resolveEffectiveTimezone,
  isSyntheticAggregate,
  type CycleBounds,
  type CycleConfig,
} from './cycle'

export interface ExtendedHourlyTrendPoint extends HourlyTrendPoint {
  hourIndex: number
  startEpochMs: number
  endEpochMs: number
  isMajorTick: boolean
  displayLabel: string
}

export interface FormatSlotTimestampOptions {
  timeZone?: string
  hour12?: boolean
}

/**
 * Formats a timestamp into a cycle graph hour label using the authoritative timezone.
 * Uses Intl.DateTimeFormat to accurately resolve local wall-clock hours,
 * naturally handling Daylight Saving Time jumps (spring-forward skipped hours,
 * fall-back repeated hours) and non-hour timezone offsets.
 *
 * Conventions:
 * - If hour12 is true (default):
 *   - If minute is 0, displays without minutes (e.g. "12 AM", "2 PM").
 *   - If minute > 0, displays with zero-padded minutes (e.g. "12:34 AM", "2:33 PM").
 * - If hour12 is false:
 *   - Displays in 24-hour "HH:mm" format (e.g. "00:00", "14:33").
 */
export function formatTimestampToCycleHourLabel(
  epochMs: number,
  options: FormatSlotTimestampOptions | string = {}
): string {
  const timeZone = typeof options === 'string' ? options : options.timeZone
  const hour12 = typeof options === 'object' && options.hour12 !== undefined ? options.hour12 : true
  const tz = resolveEffectiveTimezone(timeZone)

  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: hour12 ? 'h12' : 'h23',
  })

  const parts = dtf.formatToParts(new Date(epochMs))
  const hourStr = parts.find((p) => p.type === 'hour')?.value || '0'
  const minStr = parts.find((p) => p.type === 'minute')?.value || '00'
  const minute = parseInt(minStr, 10)
  const dayPeriodRaw = parts.find((p) => p.type === 'dayPeriod')?.value || 'AM'
  const dayPeriod = dayPeriodRaw.toUpperCase().includes('P') ? 'PM' : 'AM'

  if (!hour12) {
    const h24 = String(parseInt(hourStr, 10)).padStart(2, '0')
    const m = String(minute).padStart(2, '0')
    return `${h24}:${m}`
  }

  if (minute > 0) {
    return `${hourStr}:${String(minute).padStart(2, '0')} ${dayPeriod}`
  }
  return `${hourStr} ${dayPeriod}`
}

/**
 * Formats a 24-hour integer hour and optional minute into a readable 12-hour AM/PM label.
 * e.g., 0 -> "12 AM", 2 -> "2 AM", 12 -> "12 PM", 14 -> "2 PM", 24 -> "12 AM"
 * e.g., with minute 30: 4 -> "4:30 AM", 14 -> "2:30 PM"
 */
export function formatCycleHourLabel(hour24: number, minute = 0): string {
  const normH = ((hour24 % 24) + 24) % 24
  const period = normH >= 12 ? 'PM' : 'AM'
  const h12 = normH % 12 === 0 ? 12 : normH % 12
  if (minute > 0) {
    const minStr = String(minute).padStart(2, '0')
    return `${h12}:${minStr} ${period}`
  }
  return `${h12} ${period}`
}

export interface GenerateCycleTrendOptions {
  selectedDate: Date
  cycleConfig: CycleConfig
  sessions?: ActivitySession[]
  hour12?: boolean
}

/**
 * Generates the complete array of hourly trend points across the entire configured
 * Daily Tracking Cycle.
 */
export function generateFullCycleDailyPoints({
  selectedDate,
  cycleConfig,
  sessions = [],
  hour12 = true,
}: GenerateCycleTrendOptions): ExtendedHourlyTrendPoint[] {
  const targetCycleDate = getCycleDateForTimestamp(selectedDate.getTime(), cycleConfig)
  const bounds = getCycleBounds(targetCycleDate, cycleConfig)
  const tz = resolveEffectiveTimezone(cycleConfig.timezone)

  const cycleDurationMs = bounds.endEpochMs - bounds.startEpochMs
  const totalHours = Math.max(1, Math.round(cycleDurationMs / (3600 * 1000)))

  // Filter sessions that intersect this cycle window
  const cycleSessions = sessions.filter((s) => {
    if (isSyntheticAggregate(s)) return false
    const sStart = new Date(s.startTime).getTime()
    const sEnd = new Date(s.endTime).getTime()
    return Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart &&
      Math.abs(s.durationSeconds * 1000 - (sEnd - sStart)) < 1000 &&
      sStart < bounds.endEpochMs && sEnd > bounds.startEpochMs
  })

  const points: ExtendedHourlyTrendPoint[] = []
  let totalSessionMinutes = 0

  for (let h = 0; h < totalHours; h++) {
    const slotStart = bounds.startEpochMs + h * 3600 * 1000
    const slotEnd = Math.min(bounds.endEpochMs, slotStart + 3600 * 1000)

    const displayLabel = formatTimestampToCycleHourLabel(slotStart, { timeZone: tz, hour12 })

    // Calculate actual active session overlap in this hour
    let slotMinutes = 0
    cycleSessions.forEach((s) => {
      const sStart = new Date(s.startTime).getTime()
      const sEnd = new Date(s.endTime).getTime()
      if (sStart < slotEnd && sEnd > slotStart) {
        const overlapMs = Math.min(slotEnd, sEnd) - Math.max(slotStart, sStart)
        slotMinutes += overlapMs / 60000
      }
    })

    const roundedSlotMinutes = Math.min(60, Math.round(slotMinutes))
    totalSessionMinutes += roundedSlotMinutes

    points.push({
      time: displayLabel,
      value: roundedSlotMinutes,
      hourIndex: h,
      startEpochMs: slotStart,
      endEpochMs: slotEnd,
      isMajorTick: h % 2 === 0,
      displayLabel,
    })
  }

  // Add the closing boundary point (e.g. 12 AM or 4 AM) so the line and area
  // gracefully connect to the exact cycle end timestamp
  const closingLabel = formatTimestampToCycleHourLabel(bounds.endEpochMs, { timeZone: tz, hour12 })
  points.push({
    time: closingLabel,
    value: points[points.length - 1]?.value ?? 0,
    hourIndex: totalHours,
    startEpochMs: bounds.endEpochMs,
    endEpochMs: bounds.endEpochMs,
    isMajorTick: true,
    displayLabel: closingLabel,
  })

  return points
}
