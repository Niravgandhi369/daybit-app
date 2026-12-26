/**
 * Daybit Universal Cycle Resolution Engine
 * Authoritative implementation compliant with Phase 5.1 specification (D-01 through D-14).
 */

import type { CycleIntervalSlice } from '../models/cycle.model'
import type { ActivitySession, ClassificationType } from '../models'
import { classificationHistoryService } from '../services/classificationHistoryService.ts'
import { getOverrideForTarget } from './targetAliases.ts'
import { formatDurationPrecise } from './formatters.ts'

export type WeekStartDay = 'monday' | 'sunday'

export interface CycleConfig {
  resetTime: string          // "HH:MM" (e.g. "03:00", "12:39", "22:00")
  timezone: string           // IANA timezone string or "auto"
  weekStartDay: WeekStartDay // 'monday' (ISO 8601 default) or 'sunday'
}

export interface CycleBounds {
  cycleDate: string          // Canonical "YYYY-MM-DD"
  startUtc: string           // ISO-8601 UTC
  endUtc: string             // ISO-8601 UTC
  startEpochMs: number
  endEpochMs: number
}

export interface WeekBounds {
  weekStartDate: string      // "YYYY-MM-DD" of the cycle week start
  cycleDates: string[]       // Exactly 7 contiguous canonical Cycle Dates
  startUtc: string           // ISO-8601 UTC of week start
  endUtc: string             // ISO-8601 UTC of week end
  startEpochMs: number
  endEpochMs: number
}

export interface MultiDayCycleBounds {
  startDate: string          // "YYYY-MM-DD" of the cycle start
  endDate: string            // "YYYY-MM-DD" of the cycle end
  cycleDates: string[]       // Contiguous canonical Cycle Dates
  startUtc: string           // ISO-8601 UTC of range start
  endUtc: string             // ISO-8601 UTC of range end
  startEpochMs: number
  endEpochMs: number
}

/**
 * Resolves effective IANA timezone string.
 * Safeguard 1: Manual override takes precedence over OS detection.
 * If manual timezone is provided and valid, it is returned directly without querying OS.
 */
export function resolveEffectiveTimezone(configuredTimezone?: string | null): string {
  // 1. Check for manual override first
  if (configuredTimezone && configuredTimezone !== 'auto' && configuredTimezone.trim() !== '') {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: configuredTimezone.trim() })
      return configuredTimezone.trim()
    } catch (err) {
      console.warn(`[CycleService] Invalid manual IANA timezone "${configuredTimezone}". Falling back to OS timezone.`, err)
    }
  }

  // 2. Fall back to host OS timezone detection
  try {
    const osTz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (osTz && osTz.trim() !== '') {
      return osTz
    }
  } catch (e) {
    console.error('[CycleService] Failed to detect OS timezone:', e)
  }

  return 'UTC'
}

/**
 * Parses "HH:MM" into integer components.
 */
export function parseResetTime(resetTime: string): { hour: number; minute: number; totalMinutes: number } {
  if (!resetTime || typeof resetTime !== 'string') {
    return { hour: 0, minute: 0, totalMinutes: 0 }
  }
  const parts = resetTime.split(':').map(Number)
  const hour = isNaN(parts[0]) ? 0 : Math.min(23, Math.max(0, parts[0]))
  const minute = isNaN(parts[1]) ? 0 : Math.min(59, Math.max(0, parts[1]))
  return { hour, minute, totalMinutes: hour * 60 + minute }
}

/**
 * Converts a 24-hour "HH:mm" time string into 12-hour components (hour12: 1-12, minute: 0-59, period: 'AM' | 'PM').
 */
export function parse24To12(hhMm: string): { hour12: number; minute: number; period: 'AM' | 'PM' } {
  if (!hhMm || typeof hhMm !== 'string') {
    return { hour12: 12, minute: 0, period: 'AM' }
  }
  const [hStr, mStr] = hhMm.split(':')
  const h24 = Math.min(23, Math.max(0, parseInt(hStr, 10) || 0))
  const minute = Math.min(59, Math.max(0, parseInt(mStr, 10) || 0))
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM'
  const h12Raw = h24 % 12
  const hour12 = h12Raw === 0 ? 12 : h12Raw
  return { hour12, minute, period }
}

/**
 * Converts 12-hour components (hour12: 1-12, minute: 0-59, period: 'AM' | 'PM') into a canonical 24-hour "HH:mm" string.
 */
export function format12To24(
  hour12: number | '',
  minute: number | '',
  period: 'AM' | 'PM'
): string {
  let h = typeof hour12 === 'number' ? hour12 : parseInt(String(hour12), 10)
  if (isNaN(h) || h < 1) h = 12
  if (h > 12) h = 12

  let m = typeof minute === 'number' ? minute : parseInt(String(minute), 10)
  if (isNaN(m) || m < 0) m = 0
  if (m > 59) m = 59

  let h24: number
  if (period === 'AM') {
    h24 = h === 12 ? 0 : h
  } else {
    h24 = h === 12 ? 12 : h + 12
  }

  return `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/**
 * Formats 12-hour components into a clean human-readable string (e.g. "12:34 AM", "2:33 PM").
 */
export function format12Display(hour12: number, minute: number, period: 'AM' | 'PM'): string {
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`
}

/**
 * Resolves the canonical Cycle Date for any instant in time using D-01 Circadian Midpoint Rule with Noon Tiebreak.
 */
export function getCycleDateForTimestamp(epochMs: number, config: CycleConfig): string {
  return createCycleDateResolver(config)(epochMs)
}

const fullDtfCache = new Map<string, Intl.DateTimeFormat>()
const hmDtfCache = new Map<string, Intl.DateTimeFormat>()

function getCachedFullDtf(timeZone: string): Intl.DateTimeFormat {
  let dtf = fullDtfCache.get(timeZone)
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    if (fullDtfCache.size > 64) fullDtfCache.clear()
    fullDtfCache.set(timeZone, dtf)
  }
  return dtf
}

function getCachedHmDtf(timeZone: string): Intl.DateTimeFormat {
  let dtf = hmDtfCache.get(timeZone)
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    if (hmDtfCache.size > 64) hmDtfCache.clear()
    hmDtfCache.set(timeZone, dtf)
  }
  return dtf
}

/** Reuse timezone formatting and reset settings when resolving a batch of timestamps. */
export function createCycleDateResolver(config: CycleConfig): (epochMs: number) => string {
  const tz = resolveEffectiveTimezone(config.timezone)
  const { totalMinutes: resetMinutes } = parseResetTime(config.resetTime)

  const formatter = getCachedFullDtf(tz)

  return (epochMs) => {
    const parts = formatter.formatToParts(epochMs)
    const getPart = (type: string) => Number(parts.find(p => p.type === type)?.value || 0)

    const year = getPart('year')
    const month = getPart('month')
    const day = getPart('day')
    const hour = getPart('hour')
    const minute = getPart('minute')

    const localMinutes = hour * 60 + minute
    const delta = localMinutes - resetMinutes

    const anchorDate = new Date(Date.UTC(year, month - 1, day))

    // D-01 Formalized Rule with 12:00 PM Noon Tiebreak (resetMinutes <= 720)
    if (resetMinutes <= 720) {
      if (delta < 0) {
        anchorDate.setUTCDate(anchorDate.getUTCDate() - 1)
      }
    } else {
      // Evening reset (12:01 to 23:59): anchors to following calendar day
      if (delta >= 0) {
        anchorDate.setUTCDate(anchorDate.getUTCDate() + 1)
      }
    }

    return anchorDate.toISOString().slice(0, 10)
  }
}

/**
 * Helper to compute timezone offset in integer milliseconds, truncated to integer seconds.
 */
export function getTzOffsetMs(utcMs: number, timeZone: string): number {
  const secMs = Math.floor(utcMs / 1000) * 1000
  const dtf = getCachedFullDtf(timeZone)
  const parts = dtf.formatToParts(new Date(secMs))
  const getPart = (type: string) => Number(parts.find(p => p.type === type)?.value || 0)
  const localWallUtc = Date.UTC(
    getPart('year'),
    getPart('month') - 1,
    getPart('day'),
    getPart('hour'),
    getPart('minute'),
    getPart('second')
  )
  return localWallUtc - secMs
}

/**
 * Deterministic Transition-Aware Local Wall Time to UTC Resolution (D-06 Approved).
 * Handles nonexistent gaps (spring forward) and ambiguous overlaps (fall back) exactly.
 * Operates without assuming monotonicity across non-monotonic fall-back intervals.
 */
export function resolveLocalWallTimeToUtc(
  localIsoOrYear: string | number,
  timeZoneOrMonth: string | number,
  day?: number,
  hour?: number,
  minute?: number,
  second?: number,
  timeZoneParam?: string
): number {
  let localIso: string
  let timeZone: string

  if (typeof localIsoOrYear === 'number') {
    const y = localIsoOrYear
    const m = String(timeZoneOrMonth).padStart(2, '0')
    const d = String(day ?? 1).padStart(2, '0')
    const h = String(hour ?? 0).padStart(2, '0')
    const min = String(minute ?? 0).padStart(2, '0')
    const s = String(second ?? 0).padStart(2, '0')
    localIso = `${y}-${m}-${d}T${h}:${min}:${s}`
    timeZone = timeZoneParam || 'UTC'
  } else {
    localIso = localIsoOrYear
    timeZone = typeof timeZoneOrMonth === 'string' ? timeZoneOrMonth : 'UTC'
  }

  const [datePart, timePart] = localIso.split('T')
  const [targetY, targetM, targetD] = datePart.split('-').map(Number)
  const [targetH, targetMin, targetS] = (timePart || '00:00:00').split(':').map(Number)
  const targetWallMs = Date.UTC(targetY, targetM - 1, targetD, targetH, targetMin, targetS || 0)

  const dayStartUtc = Date.UTC(targetY, targetM - 1, targetD, 0, 0, 0)
  const offsetEarly = getTzOffsetMs(dayStartUtc - 12 * 3600 * 1000, timeZone)
  const offsetLate = getTzOffsetMs(dayStartUtc + 36 * 3600 * 1000, timeZone)

  const uniqueOffsets = Array.from(new Set([offsetEarly, offsetLate]))

  // 1. Check if target matches with either offset
  const matchingCandidates: number[] = []
  for (const offset of uniqueOffsets) {
    const candidateUtc = targetWallMs - offset
    const actualOffset = getTzOffsetMs(candidateUtc, timeZone)
    if (actualOffset === offset) {
      matchingCandidates.push(candidateUtc)
    }
  }

  if (matchingCandidates.length > 0) {
    // D-06: First occurrence / earliest UTC instant for ambiguous overlap
    return Math.min(...matchingCandidates)
  }

  // 2. Gap (Nonexistent time in spring-forward):
  // Bisect the monotonic step function of offsets in integer seconds
  let low = Math.floor((dayStartUtc - 12 * 3600 * 1000) / 1000) * 1000
  let high = Math.floor((dayStartUtc + 36 * 3600 * 1000) / 1000) * 1000
  const initialOffset = getTzOffsetMs(low, timeZone)

  while (high - low > 1000) {
    const midSec = Math.floor((low + high) / 2000) * 1000
    if (getTzOffsetMs(midSec, timeZone) === initialOffset) {
      low = midSec
    } else {
      high = midSec
    }
  }

  // high is the exact transition second where offset stepped and clock leapt forward
  return high
}

/**
 * Computes exact UTC bounds for a Cycle Date with deterministic D-06 POSIX DST handling.
 */
export function getCycleBounds(cycleDate: string, config: CycleConfig): CycleBounds {
  const tz = resolveEffectiveTimezone(config.timezone)
  const { hour: resetH, minute: resetM, totalMinutes: resetMinutes } = parseResetTime(config.resetTime)

  const [year, month, day] = cycleDate.split('-').map(Number)
  const startCalDate = new Date(Date.UTC(year, month - 1, day))
  if (resetMinutes > 720) {
    startCalDate.setUTCDate(startCalDate.getUTCDate() - 1)
  }

  const endCalDate = new Date(startCalDate)
  endCalDate.setUTCDate(endCalDate.getUTCDate() + 1)

  const startIso = `${startCalDate.toISOString().slice(0, 10)}T${String(resetH).padStart(2, '0')}:${String(resetM).padStart(2, '0')}:00`
  const endIso = `${endCalDate.toISOString().slice(0, 10)}T${String(resetH).padStart(2, '0')}:${String(resetM).padStart(2, '0')}:00`

  const startEpochMs = resolveLocalWallTimeToUtc(startIso, tz)
  const endEpochMs = resolveLocalWallTimeToUtc(endIso, tz)

  return {
    cycleDate,
    startUtc: new Date(startEpochMs).toISOString(),
    endUtc: new Date(endEpochMs).toISOString(),
    startEpochMs,
    endEpochMs,
  }
}

/**
 * Computes aligned weekly cycle bounds for a given cycle date (D-05, D-07 Approved).
 */
export function getAlignedWeekBounds(cycleDate: string, config: CycleConfig): WeekBounds {
  const [year, month, day] = cycleDate.split('-').map(Number)
  const current = new Date(Date.UTC(year, month - 1, day))
  const dayOfWeek = current.getUTCDay() // 0 = Sunday, 1 = Monday, ...

  const targetDay = config.weekStartDay === 'sunday' ? 0 : 1
  let diff = dayOfWeek - targetDay
  if (diff < 0) diff += 7

  const weekStartDateObj = new Date(current)
  weekStartDateObj.setUTCDate(weekStartDateObj.getUTCDate() - diff)

  const cycleDates: string[] = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(weekStartDateObj)
    d.setUTCDate(d.getUTCDate() + i)
    cycleDates.push(d.toISOString().slice(0, 10))
  }

  const startBounds = getCycleBounds(cycleDates[0], config)
  const endBounds = getCycleBounds(cycleDates[6], config)

  return {
    weekStartDate: cycleDates[0],
    cycleDates,
    startUtc: startBounds.startUtc,
    endUtc: endBounds.endUtc,
    startEpochMs: startBounds.startEpochMs,
    endEpochMs: endBounds.endEpochMs,
  }
}

/**
 * Computes cycle bounds for a trailing count of consecutive cycle dates ending on targetCycleDate.
 * For dayCount = 30, yields exactly 30 contiguous cycle dates ending on targetCycleDate.
 */
export function getTrailingCycleBounds(
  targetCycleDate: string,
  dayCount: number,
  config: CycleConfig
): MultiDayCycleBounds {
  if (dayCount < 1) {
    throw new Error(`dayCount must be at least 1, received ${dayCount}`)
  }
  const [year, month, day] = targetCycleDate.split('-').map(Number)
  const targetDateObj = new Date(Date.UTC(year, month - 1, day))
  const cycleDates: string[] = []

  for (let i = dayCount - 1; i >= 0; i--) {
    const d = new Date(targetDateObj)
    d.setUTCDate(d.getUTCDate() - i)
    cycleDates.push(d.toISOString().slice(0, 10))
  }

  const startBounds = getCycleBounds(cycleDates[0], config)
  const endBounds = getCycleBounds(cycleDates[cycleDates.length - 1], config)

  return {
    startDate: cycleDates[0],
    endDate: cycleDates[cycleDates.length - 1],
    cycleDates,
    startUtc: startBounds.startUtc,
    endUtc: endBounds.endUtc,
    startEpochMs: startBounds.startEpochMs,
    endEpochMs: endBounds.endEpochMs,
  }
}

/**
 * Universal period-to-cycle-bounds resolver.
 * Reconciles 'Daily'/'Today', 'Weekly'/'Last 7 days', and 'Last 30 days'
 * to exact canonical startEpochMs, endEpochMs, and cycleDates.
 */
export function getPeriodCycleBounds(
  period: 'Daily' | 'Weekly' | 'Last 30 days' | 'Today' | 'Last 7 days' | string,
  date: Date,
  config: CycleConfig
): { startEpochMs: number; endEpochMs: number; cycleDates: string[] } {
  const targetCycleDate = getCycleDateForTimestamp(date.getTime(), config)
  if (period === 'Weekly' || period === 'Last 7 days') {
    const wb = getAlignedWeekBounds(targetCycleDate, config)
    return { startEpochMs: wb.startEpochMs, endEpochMs: wb.endEpochMs, cycleDates: wb.cycleDates }
  }
  if (period === 'Last 30 days') {
    const mb = getTrailingCycleBounds(targetCycleDate, 30, config)
    return { startEpochMs: mb.startEpochMs, endEpochMs: mb.endEpochMs, cycleDates: mb.cycleDates }
  }
  const cb = getCycleBounds(targetCycleDate, config)
  return { startEpochMs: cb.startEpochMs, endEpochMs: cb.endEpochMs, cycleDates: [cb.cycleDate] }
}

/**
 * Resolves dst_phase (0 for Phase 0 / First occurrence, 1 for Phase 1 / Repeated occurrence)
 * for an active tracking instant.
 * Safeguard 2: General chronological distance matching across unusual DST rules.
 */
export function getDstPhase(utcMs: number, timeZone: string): number {
  const secMs = Math.floor(utcMs / 1000) * 1000
  const dtf = getCachedFullDtf(timeZone)
  const parts = dtf.formatToParts(new Date(secMs))
  const getPart = (type: string) => Number(parts.find(p => p.type === type)?.value || 0)
  const targetWallMs = Date.UTC(
    getPart('year'),
    getPart('month') - 1,
    getPart('day'),
    getPart('hour'),
    getPart('minute'),
    getPart('second')
  )

  // Sample offsets around +/- 24h
  const sampleOffsets = new Set<number>()
  for (let h = -24; h <= 24; h += 2) {
    const t = secMs + h * 3600 * 1000
    sampleOffsets.add(getTzOffsetMs(t, timeZone))
  }

  const matchingCandidates: number[] = []
  for (const offset of sampleOffsets) {
    const candUtc = targetWallMs - offset
    if (getTzOffsetMs(candUtc, timeZone) === offset) {
      if (!matchingCandidates.includes(candUtc)) matchingCandidates.push(candUtc)
    }
  }

  matchingCandidates.sort((a, b) => a - b)

  if (matchingCandidates.length <= 1) {
    return 0 // Unambiguous
  }

  // Ambiguous: match against first vs second occurrence
  const tFirst = matchingCandidates[0]
  const tSecond = matchingCandidates[1]
  return Math.abs(secMs - tFirst) <= Math.abs(secMs - tSecond) ? 0 : 1
}

/**
 * Calculates the local wall-clock minute slot (0..1439) for an epoch timestamp.
 */
export function getMinuteSlot(epochMs: number, timeZone: string): number {
  const tz = resolveEffectiveTimezone(timeZone)
  const dtf = getCachedHmDtf(tz)
  const parts = dtf.formatToParts(new Date(epochMs))
  const hour = Number(parts.find(p => p.type === 'hour')?.value || 0)
  const minute = Number(parts.find(p => p.type === 'minute')?.value || 0)
  return hour * 60 + minute
}

/**
 * Partitions an interval [startTimeIso, endTimeIso] across daily cycle boundaries.
 * Preserves exact integer seconds and provides minute slots and dst phases.
 */
export function partitionIntervalAcrossCycles(
  startTimeIso: string,
  endTimeIso: string,
  config: CycleConfig
): CycleIntervalSlice[] {
  const startMs = new Date(startTimeIso).getTime()
  const endMs = new Date(endTimeIso).getTime()
  if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) {
    return []
  }

  const tz = resolveEffectiveTimezone(config.timezone)
  const slices: CycleIntervalSlice[] = []
  let cursorMs = startMs

  while (cursorMs < endMs) {
    const cycleDate = getCycleDateForTimestamp(cursorMs, config)
    const bounds = getCycleBounds(cycleDate, config)
    const sliceEndMs = Math.min(endMs, bounds.endEpochMs)
    const durationSeconds = Math.max(0, Math.floor((sliceEndMs - cursorMs) / 1000))

    if (durationSeconds > 0) {
      slices.push({
        cycleDate,
        startUtc: new Date(cursorMs).toISOString(),
        endUtc: new Date(sliceEndMs).toISOString(),
        durationSeconds,
        minuteSlot: getMinuteSlot(cursorMs, tz),
        dstPhase: getDstPhase(cursorMs, tz) as 0 | 1,
      })
    }

    cursorMs = sliceEndMs
  }

  return slices
}

export interface PeriodIntervalIntersection {
  intersects: boolean
  effectiveStartMs: number
  effectiveEndMs: number
  effectiveDurationSeconds: number
}

/**
 * Calculates the exact temporal intersection of an internally consistent time interval
 * [startTime, endTime] with period boundaries [startEpochMs, endEpochMs).
 *
 * Invariants (Owner-Approved Attribution Policy):
 * 1. Safe handling of invalid timestamps, missing end times, incomplete sessions,
 *    and zero-duration intervals (all rejected for temporal attribution).
 * 2. Boundary equality: period interval is [startEpochMs, endEpochMs). An event ending
 *    at startEpochMs or starting at endEpochMs has zero intersection.
 * 3. Rejects inconsistent timestamp-duration records for temporal attribution:
 *    stored duration must match elapsed timestamp interval within 1000ms precision/tolerance.
 * 4. Actual wall-clock overlap: for genuine consistent intervals, calculates actual observed
 *    wall-clock overlap. Returned duration never exceeds the elapsed wall-clock overlap.
 * 5. Zero proportional allocation: mismatched durations are NEVER allocated or scaled over
 *    intervals; inconsistent records are accessible strictly via source-cycle aggregate totals.
 */
export function calculateIntervalIntersection(
  startTime: string | number | undefined | null,
  endTime: string | number | undefined | null,
  durationSeconds: number | undefined | null,
  bounds: { startEpochMs: number; endEpochMs: number }
): PeriodIntervalIntersection {
  const noIntersection: PeriodIntervalIntersection = {
    intersects: false,
    effectiveStartMs: 0,
    effectiveEndMs: 0,
    effectiveDurationSeconds: 0,
  }

  if (!startTime || !endTime || !bounds || bounds.endEpochMs <= bounds.startEpochMs) {
    return noIntersection
  }

  const startMs = typeof startTime === 'number' ? startTime : new Date(startTime).getTime()
  const endMs = typeof endTime === 'number' ? endTime : new Date(endTime).getTime()

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return noIntersection
  }

  // Reject inconsistent timestamp-duration records for temporal attribution.
  // Established precision/tolerance is 1000ms (1 second).
  if (
    typeof durationSeconds !== 'number' ||
    durationSeconds <= 0 ||
    Math.abs(durationSeconds * 1000 - (endMs - startMs)) >= 1000
  ) {
    return noIntersection
  }

  const effectiveStartMs = Math.max(startMs, bounds.startEpochMs)
  const effectiveEndMs = Math.min(endMs, bounds.endEpochMs)

  if (effectiveEndMs <= effectiveStartMs) {
    return noIntersection
  }

  // Calculate actual observed wall-clock overlap
  const overlapMs = effectiveEndMs - effectiveStartMs
  const overlapSec = Math.round(overlapMs / 1000)
  const effectiveDurationSeconds = Math.max(0, Math.min(durationSeconds, overlapSec))

  if (effectiveDurationSeconds <= 0) {
    return noIntersection
  }

  return {
    intersects: true,
    effectiveStartMs,
    effectiveEndMs,
    effectiveDurationSeconds,
  }
}

/**
 * Checks whether an activity session represents a synthetic aggregate
 * generated from daily totals (e.g. in Basic Mode).
 * Synthetic aggregates use full-day timestamps and represent cumulative daily totals,
 * NOT a continuous uninterrupted focus interval.
 */
export function isSyntheticAggregate(
  session: { id?: string; windowTitle?: string | null; isSynthetic?: boolean } | null | undefined
): boolean {
  if (!session) return false
  return Boolean(
    session.isSynthetic === true ||
    (typeof session.id === 'string' && (session.id.startsWith('agg_synth_') || session.id.startsWith('synth_'))) ||
    (typeof session.windowTitle === 'string' && session.windowTitle.includes('(Daily aggregate)'))
  )
}

/**
 * Clips a session or interval object to period bounds without mutating the original.
 * Returns null if the session does not intersect the period or yields 0 effective duration.
 */
export function clipSessionToPeriod<
  T extends { startTime?: string; endTime?: string; durationSeconds?: number }
>(
  session: T,
  bounds: { startEpochMs: number; endEpochMs: number }
): T | null {
  if (isSyntheticAggregate(session as any)) return null
  const intersection = calculateIntervalIntersection(
    session.startTime,
    session.endTime,
    session.durationSeconds,
    bounds
  )
  if (!intersection.intersects) {
    return null
  }
  return {
    ...session,
    startTime: new Date(intersection.effectiveStartMs).toISOString(),
    endTime: new Date(intersection.effectiveEndMs).toISOString(),
    durationSeconds: intersection.effectiveDurationSeconds,
  }
}

/**
 * Selects an activity session for uninterrupted-focus calculation if it is genuine,
 * consistent, and non-synthetic.
 */
export function getEligibleFocusSession<
  T extends {
    id?: string
    startTime?: string
    endTime?: string
    durationSeconds?: number
    isSynthetic?: boolean
    windowTitle?: string | null
    detailLevel?: string
  }
>(
  session: T,
  bounds: { startEpochMs: number; endEpochMs: number }
): T | null {
  if (!session || isSyntheticAggregate(session)) {
    return null
  }
  return clipSessionToPeriod(session, bounds)
}

/**
 * Production helper for calculating the longest uninterrupted productive focus interval
 * in minutes for a given period, strictly enforcing the owner-approved focus attribution policy.
 */
export function calculateLongestContinuousProductiveMinutes(
  sessions: ActivitySession[],
  bounds: { startEpochMs: number; endEpochMs: number },
  overrides: Record<string, ClassificationType> = {},
  idleSessions: Array<{ startTime?: string; endTime?: string; status?: string }> = []
): number {
  const blockers: Array<{ start: number; end: number }> = []
  for (const idle of idleSessions) {
    if (idle.status === 'Discarded') continue
    const s = idle.startTime ? Date.parse(idle.startTime) : NaN
    const e = idle.endTime ? Date.parse(idle.endTime) : NaN
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
      blockers.push({ start: s, end: e })
    }
  }

  let maxSec = 0
  for (const s of sessions) {
    const sTime = s.startTime ? new Date(s.startTime).getTime() : bounds.startEpochMs
    const effectiveClass =
      (s.domain ? classificationHistoryService.getEffectiveClassification(s.domain, sTime) : undefined) ||
      classificationHistoryService.getEffectiveClassification(s.appName, sTime) ||
      getOverrideForTarget(overrides, s.appName) ||
      (s.domain ? getOverrideForTarget(overrides, s.domain) : undefined) ||
      s.classification
    if (effectiveClass !== 'Productive') {
      continue
    }
    const eligible = getEligibleFocusSession(s, bounds)
    if (eligible && eligible.durationSeconds > 0) {
      const st = eligible.startTime ? Date.parse(eligible.startTime) : NaN
      const en = eligible.endTime ? Date.parse(eligible.endTime) : NaN
      if (Number.isFinite(st) && Number.isFinite(en) && en > st && blockers.length > 0) {
        const uninterrupted = subtractIntervals({ start: st, end: en }, blockers)
        for (const piece of uninterrupted) {
          const pieceSec = Math.round((piece.end - piece.start) / 1000)
          if (pieceSec > maxSec) maxSec = pieceSec
        }
      } else if (eligible.durationSeconds > maxSec) {
        maxSec = eligible.durationSeconds
      }
    }
  }
  return Math.round(maxSec / 60)
}

/**
 * Strict Gregorian calendar-date validator.
 * Validates that the input is a canonical 'YYYY-MM-DD' string representing
 * a real calendar date (1..12 month, valid leap year Feb 29, exact month lengths).
 * Rejects normalized or impossible dates (e.g. Feb 30, month 13, month 00, April 31).
 */
export function isValidGregorianCalendarDate(dateStr: unknown): boolean {
  if (typeof dateStr !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!match) return false

  const year = parseInt(match[1], 10)
  const month = parseInt(match[2], 10)
  const day = parseInt(match[3], 10)

  // Under the Gregorian calendar, there is no year zero (1 BC is followed by AD 1).
  if (year < 1) return false
  if (month < 1 || month > 12) return false
  if (day < 1) return false

  let maxDays: number
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      maxDays = 31
      break
    case 4:
    case 6:
    case 9:
    case 11:
      maxDays = 30
      break
    case 2: {
      const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
      maxDays = isLeap ? 29 : 28
      break
    }
    default:
      return false
  }

  return day <= maxDays
}

/**
 * Calculates non-overlapping union duration between time intervals in seconds.
 * Strictly prevents double-counting if intervals overlap.
 */
export function calculateIntervalUnionSeconds(
  intervals: Array<{ start: number; end: number }>
): number {
  if (intervals.length === 0) return 0
  const valid = intervals.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start)
  if (valid.length === 0) return 0

  const merged: Array<{ start: number; end: number }> = [
    { start: valid[0].start, end: valid[0].end },
  ]

  for (let i = 1; i < valid.length; i++) {
    const current = valid[i]
    const last = merged[merged.length - 1]

    if (current.start <= last.end) {
      last.end = Math.max(last.end, current.end)
    } else {
      merged.push({ start: current.start, end: current.end })
    }
  }

  const totalMs = merged.reduce((acc, curr) => acc + (curr.end - curr.start), 0)
  return Math.round(totalMs / 1000)
}

export interface VerifiableProcessedIdleSession {
  id: string
  start: string
  end: string
  duration: string
  durationSeconds: number
  context: string
  status: 'Confirmed' | 'Auto-detected' | 'Edited' | 'Discarded'
  isSynthetic?: boolean
  hasSleepGap?: boolean
  sleepSuspensionSeconds?: number
  sleepSuspensionText?: string
  uncertain?: boolean
  isLockScreen?: boolean
  isSleepTime?: boolean
  sleepTypeText?: string
}

export interface IdleAccountingSummary {
  awakeIdleMinutes: number
  sleepSuspensionMinutes: number
  lockWorkstationMinutes: number
  sleepLockedMinutes: number
  totalSleepMinutes: number
  uncertainMinutes: number
  totalRecordedMinutes: number
  sessionCount: number
  avgAwakeMinutes: number
  longestAwakeMinutes: number
  avgAwakeSeconds?: number
  longestAwakeSeconds?: number
  hasVerifiableSleepGap: boolean
  hasSleepOrLock: boolean
  processedSessions: VerifiableProcessedIdleSession[]
}

const defaultIdleTimeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
})

/**
 * Subtracts an array of blocker intervals from a target interval, returning the remaining disjoint subintervals.
 */
export function subtractIntervals(
  target: { start: number; end: number },
  blockers: Array<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  let remaining: Array<{ start: number; end: number }> = [target]

  for (const b of blockers) {
    if (b.end <= target.start || b.start >= target.end) continue
    const next: Array<{ start: number; end: number }> = []
    for (const r of remaining) {
      if (b.end <= r.start || b.start >= r.end) {
        next.push(r)
      } else {
        if (r.start < b.start) {
          next.push({ start: r.start, end: b.start })
        }
        if (r.end > b.end) {
          next.push({ start: b.end, end: r.end })
        }
      }
    }
    remaining = next
    if (remaining.length === 0) break
  }

  return remaining.filter((r) => r.end > r.start)
}

/**
 * Calculates detailed idle and sleep accounting adhering to the authoritative classification rules:
 * 1. Windows locked (including Win + L) -> Sleep Time.
 * 2. Actual Windows sleep / suspension -> Sleep Time.
 * 3. Awake, unlocked and inactive beyond threshold -> Idle Time.
 * 4. Awake and actively used -> Active Time.
 *
 * Invariants:
 * - Combine locked and suspended intervals in the displayed Sleep Time total.
 * - Preserve distinct lock and sleep events internally.
 * - Never count overlapping locked/sleep intervals twice (union interval).
 * - Exclude Sleep Time from Idle Time, Active Time and productivity totals.
 * - If Windows sleeps while locked, count the combined elapsed interval once.
 */
export function calculateDetailedIdleAccounting(
  sessions: Array<{
    id?: string
    startTime?: string
    endTime?: string
    durationSeconds?: number
    durationMinutes?: number
    start?: string
    end?: string
    status?: string
    context?: string
    notes?: string
    appName?: string
    isSynthetic?: boolean
  }>
): IdleAccountingSummary {
  const active = sessions.filter((s) => s.status !== 'Discarded')
  if (active.length === 0) {
    return {
      awakeIdleMinutes: 0,
      sleepSuspensionMinutes: 0,
      lockWorkstationMinutes: 0,
      sleepLockedMinutes: 0,
      totalSleepMinutes: 0,
      uncertainMinutes: 0,
      totalRecordedMinutes: 0,
      sessionCount: 0,
      avgAwakeMinutes: 0,
      longestAwakeMinutes: 0,
      hasVerifiableSleepGap: false,
      hasSleepOrLock: false,
      processedSessions: [],
    }
  }

  // Parse valid millisecond intervals for detailed sessions
  interface ParsedSession {
    raw: typeof active[0]
    id: string
    startMs: number
    endMs: number
    durationSeconds: number
    isDetailed: boolean
    isLockScreen: boolean
    hasSleepGap?: boolean
    sleepSuspensionSeconds?: number
    uncertain?: boolean
  }

  const parsed: ParsedSession[] = active.map((s, index) => {
    const sId = s.id || `session_${index}`
    const startMs = s.startTime ? Date.parse(s.startTime) : NaN
    const endMs = s.endTime ? Date.parse(s.endTime) : NaN
    const isDetailed = !isSyntheticAggregate(s) && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
    const durSec = s.durationSeconds || (s.durationMinutes ? s.durationMinutes * 60 : (isDetailed ? Math.round((endMs - startMs) / 1000) : 0))

    // Check if session represents Windows Lock (Win + L / workstation lock)
    const isLockScreen = Boolean(
      (s.context && /lock/i.test(s.context)) ||
      (s.context && /logon/i.test(s.context)) ||
      (s.notes && /lock/i.test(s.notes)) ||
      (s.appName && /lockapp/i.test(s.appName))
    )

    return {
      raw: s,
      id: sId,
      startMs: isDetailed ? startMs : 0,
      endMs: isDetailed ? endMs : 0,
      durationSeconds: durSec,
      isDetailed,
      isLockScreen,
    }
  })

  // Detect verifiable sleep-spanning pairs:
  // If session A and session B share start time within 5s, but session B ends significantly later (>= 60s),
  // session A marks the authoritative pre-sleep finalization boundary, and (A.end -> B.end) is verified sleep suspension.
  const sleepExcludedSpans: Array<{ startMs: number; endMs: number }> = []
  let uncertainSecondsTotal = 0

  for (let i = 0; i < parsed.length; i++) {
    const s1 = parsed[i]
    if (!s1.isDetailed) continue

    for (let j = 0; j < parsed.length; j++) {
      if (i === j) continue
      const s2 = parsed[j]
      if (!s2.isDetailed) continue

      // Same input cessation event (start time within 5s)
      if (Math.abs(s1.startMs - s2.startMs) <= 5000) {
        if (s1.endMs < s2.endMs) {
          const gapMs = s2.endMs - s1.endMs
          if (gapMs >= 60000) {
            const gapSec = Math.round(gapMs / 1000)
            s2.hasSleepGap = true
            s2.sleepSuspensionSeconds = (s2.sleepSuspensionSeconds || 0) + gapSec
            sleepExcludedSpans.push({ startMs: s1.endMs, endMs: s2.endMs })
          }
        }
      }
    }
  }

  // Collect distinct Windows Lock intervals
  const lockSpans: Array<{ startMs: number; endMs: number }> = []
  let fallbackLockSeconds = 0
  for (const p of parsed) {
    if (p.isLockScreen) {
      if (p.isDetailed) {
        lockSpans.push({ startMs: p.startMs, endMs: p.endMs })
      } else {
        fallbackLockSeconds += p.durationSeconds
      }
    }
  }

  // Authoritative union of All Sleep Intervals:
  // Combines locked workstation and suspension intervals, ensuring that if Windows sleeps while locked,
  // the combined elapsed interval is counted once, and overlapping locked/sleep intervals are never counted twice.
  const allSleepSpans: Array<{ start: number; end: number }> = [
    ...lockSpans.map((l) => ({ start: l.startMs, end: l.endMs })),
    ...sleepExcludedSpans.map((sp) => ({ start: sp.startMs, end: sp.endMs })),
  ]
  const totalSleepUnionSeconds = calculateIntervalUnionSeconds(allSleepSpans) + fallbackLockSeconds
  const sleepSuspensionSecondsTotal = calculateIntervalUnionSeconds(
    sleepExcludedSpans.map((sp) => ({ start: sp.startMs, end: sp.endMs }))
  )
  const lockWorkstationSecondsTotal = calculateIntervalUnionSeconds(
    lockSpans.map((l) => ({ start: l.startMs, end: l.endMs }))
  ) + fallbackLockSeconds

  const sleepLockedMinutes = Math.round(totalSleepUnionSeconds / 60)
  const sleepSuspensionMinutes = Math.round(sleepSuspensionSecondsTotal / 60)
  const lockWorkstationMinutes = Math.round(lockWorkstationSecondsTotal / 60)

  // Construct verified awake idle intervals:
  // Strictly excludes workstation lock and system suspension intervals
  const awakeIntervals: Array<{ start: number; end: number }> = []
  let fallbackAwakeSeconds = 0

  for (const p of parsed) {
    if (p.isLockScreen) {
      // Workstation lock is Sleep Time -> strictly excluded from awake idle!
      continue
    }
    if (!p.isDetailed) {
      fallbackAwakeSeconds += p.durationSeconds
      continue
    }

    let validStart = p.startMs
    let validEnd = p.endMs
    if (p.hasSleepGap && p.sleepSuspensionSeconds && p.sleepSuspensionSeconds > 0) {
      // Clamped to pre-sleep awake boundary: exclude the sleep suspension span
      validEnd = p.endMs - p.sleepSuspensionSeconds * 1000
    } else if (p.durationSeconds >= 21600 && !p.hasSleepGap) {
      // Check for isolated long session without paired pre-sleep boundary
      p.uncertain = true
      uncertainSecondsTotal += p.durationSeconds
    }

    if (validEnd > validStart) {
      const nonSleepPieces = subtractIntervals({ start: validStart, end: validEnd }, allSleepSpans)
      awakeIntervals.push(...nonSleepPieces)
    }
  }

  const unionAwakeSeconds = calculateIntervalUnionSeconds(awakeIntervals) + fallbackAwakeSeconds
  const awakeIdleMinutes = Math.round(unionAwakeSeconds / 60)
  const uncertainMinutes = Math.round(uncertainSecondsTotal / 60)

  // Format processed sessions for UI presentation (preserves all historical records)
  const processedSessions: VerifiableProcessedIdleSession[] = parsed.map((p) => {
    const raw: any = p.raw
    const isSynthetic = isSyntheticAggregate(raw)
    const sleepMin = p.sleepSuspensionSeconds ? Math.round(p.sleepSuspensionSeconds / 60) : 0

    const formattedDuration = formatDurationPrecise(p.durationSeconds)

    let sleepText: string | undefined = undefined
    if (sleepMin > 0) {
      sleepText = formatDurationPrecise(p.sleepSuspensionSeconds || sleepMin * 60)
    }

    const defaultContext = isSynthetic
      ? 'Away from desk (Daily aggregate)'
      : p.isLockScreen
      ? 'Windows Lock (Win + L)'
      : 'Away from desk'
    const displayContext = raw.context || defaultContext

    let sleepTypeText: string | undefined = undefined
    if (p.isLockScreen && p.hasSleepGap) {
      sleepTypeText = 'Sleep & Locked'
    } else if (p.isLockScreen) {
      sleepTypeText = 'Windows Lock'
    } else if (p.hasSleepGap) {
      sleepTypeText = 'System Sleep'
    }

    return {
      id: p.id,
      start: isSynthetic ? 'All-day' : (raw.start || (raw.startTime ? defaultIdleTimeFormatter.format(new Date(raw.startTime)) : '11:32 AM')),
      end: isSynthetic ? 'Daily summary' : (raw.end || (raw.endTime ? defaultIdleTimeFormatter.format(new Date(raw.endTime)) : '12:14 PM')),
      duration: formattedDuration,
      durationSeconds: p.durationSeconds,
      context: displayContext,
      status: (raw.status || 'Auto-detected') as any,
      isSynthetic,
      hasSleepGap: p.hasSleepGap,
      sleepSuspensionSeconds: p.sleepSuspensionSeconds,
      sleepSuspensionText: sleepText,
      uncertain: p.uncertain,
      isLockScreen: p.isLockScreen,
      isSleepTime: p.isLockScreen || Boolean(p.hasSleepGap),
      sleepTypeText,
    }
  })

  // Calculate awake longest and average
  const awakeDurations = parsed.map((p) => {
    if (p.isLockScreen) return 0
    const awakeSec = p.hasSleepGap && p.sleepSuspensionSeconds ? Math.max(0, p.durationSeconds - p.sleepSuspensionSeconds) : p.durationSeconds
    return awakeSec
  }).filter((d) => d > 0)

  const longestAwakeSeconds = awakeDurations.length > 0 ? Math.max(...awakeDurations) : 0
  const longestAwakeMinutes = Math.round(longestAwakeSeconds / 60)
  const awakeSessionCount = parsed.filter((p) => !p.isLockScreen).length
  const avgAwakeSeconds = awakeSessionCount > 0 ? Math.round(unionAwakeSeconds / awakeSessionCount) : 0
  const avgAwakeMinutes = Math.round(avgAwakeSeconds / 60)
  const totalRecordedSeconds = parsed.reduce((sum, p) => sum + p.durationSeconds, 0)

  return {
    awakeIdleMinutes,
    sleepSuspensionMinutes,
    lockWorkstationMinutes,
    sleepLockedMinutes,
    totalSleepMinutes: sleepLockedMinutes,
    uncertainMinutes,
    totalRecordedMinutes: Math.round(totalRecordedSeconds / 60),
    sessionCount: active.length,
    avgAwakeMinutes,
    longestAwakeMinutes,
    avgAwakeSeconds,
    longestAwakeSeconds,
    hasVerifiableSleepGap: sleepSuspensionMinutes > 0,
    hasSleepOrLock: sleepLockedMinutes > 0,
    processedSessions,
  }
}

/**
 * Calculates total non-overlapping awake idle minutes across a set of idle sessions.
 * Strictly excludes machine sleep / suspension gaps and workstation locks when verifiable lifecycle evidence exists.
 */
export function calculateNonOverlappingIdleMinutes(
  sessions: Array<{ startTime?: string; endTime?: string; durationSeconds?: number; status?: string; context?: string }>
): number {
  return calculateDetailedIdleAccounting(sessions).awakeIdleMinutes
}

/**
 * Calculates combined displayed Sleep Time total (combining locked workstation and system sleep).
 */
export function calculateSleepAndLockedMinutes(
  sessions: Array<{ startTime?: string; endTime?: string; durationSeconds?: number; status?: string; context?: string }>
): number {
  return calculateDetailedIdleAccounting(sessions).sleepLockedMinutes
}


