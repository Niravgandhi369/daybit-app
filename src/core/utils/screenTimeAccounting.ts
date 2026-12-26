import type { Period } from '../models'
import {
  type CycleConfig,
  calculateDetailedIdleAccounting,
  calculateIntervalUnionSeconds,
  subtractIntervals,
  isSyntheticAggregate,
} from './cycle'
import {
  getSessionsForDatePeriod,
  getIdleSessionsForDatePeriod,
  normalizeBrowserAppName,
} from '../services/mock/mockTrackingService'

const DEFAULT_CYCLE_CONFIG: CycleConfig = {
  resetTime: '00:00',
  timezone: 'auto',
  weekStartDay: 'monday',
}

export interface ScreenTimeAccountingResult {
  // Primary metrics (in minutes)
  totalScreenTimeMinutes: number
  activeAppMinutes: number
  awakeIdleMinutes: number
  otherAwakeMinutes: number
  sleepLockedMinutes: number // Separately excluded (Win + L & system suspension)

  // Percentages of Total Screen Time (summing to 100% when total > 0)
  activeAppPercent: number
  awakeIdlePercent: number
  otherAwakePercent: number

  // Formatted duration strings (e.g. "2h 30m" or "45m" or "0m")
  totalScreenTimeFormatted: string
  activeAppFormatted: string
  awakeIdleFormatted: string
  otherAwakeFormatted: string
  sleepLockedFormatted: string

  // Diagnostic metadata
  sessionCount: number
  idleSessionCount: number
}

export interface ScreenTimeAccountingInput {
  sessions: Array<{
    id?: string
    startTime?: string
    endTime?: string
    durationSeconds?: number
    durationMinutes?: number
    appName?: string
    category?: string
    classification?: string
    sourceType?: string
    domain?: string | null
    status?: string
    isSynthetic?: boolean
  }>
  idleSessions: Array<{
    id?: string
    startTime?: string
    endTime?: string
    durationSeconds?: number
    durationMinutes?: number
    status?: string
    context?: string
    notes?: string
    isSynthetic?: boolean
  }>
  selectedDate?: Date
  period?: Period
  cycleConfig?: CycleConfig
}

/**
 * Checks whether an activity session represents the Windows desktop, taskbar,
 * or shell background rather than a genuine user application.
 */
export function isDesktopSession(session: { appName?: string; category?: string }): boolean {
  const name = (session.appName || '').trim().toLowerCase()
  return (
    name === 'windows desktop' ||
    name === 'desktop' ||
    name === 'windows shell' ||
    (name === 'explorer.exe' && (session.category === 'System' || session.category === 'Other'))
  )
}

/**
 * Formats duration in minutes into Daybit's compact duration format (e.g. "2h 30m", "45m", "0m").
 */
export function formatAccountingDuration(minutes: number): string {
  const safeMins = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0))
  const hours = Math.floor(safeMins / 60)
  const remainder = safeMins % 60
  if (hours === 0) return `${remainder}m`
  if (remainder === 0) return `${hours}h`
  return `${hours}h ${remainder}m`
}

/**
 * Calculates authoritative, non-overlapping Total Screen Time accounting adhering strictly
 * to the owner's approved classification rules:
 *
 * 1. Active App Time: Windows awake & unlocked, genuine app actively focused (browser included, websites are subset).
 * 2. Awake Idle Time: Windows awake & unlocked, no input beyond threshold (inactivity while app open).
 * 3. Other Awake Time: Windows awake & unlocked, desktop/system shell interaction without an app (measured only, never invented).
 * 4. Sleep Time: Windows locked (Win + L) + actual sleep/suspension (strictly excluded from Total Screen Time).
 *
 * Precedence for conflicting signals:
 * Actual suspension -> Windows locked -> Awake idle -> Active app -> Other awake.
 *
 * Reconciliation Invariant:
 * Total Screen Time = Active App Time + Awake Idle Time + Other Awake Time
 * Every minute is mutually exclusive: double counting is strictly forbidden.
 */
export function calculateScreenTimeAccounting(input: ScreenTimeAccountingInput): ScreenTimeAccountingResult {
  const {
    sessions = [],
    idleSessions = [],
    selectedDate,
    period,
    cycleConfig = DEFAULT_CYCLE_CONFIG,
  } = input

  // Filter sessions by period and cycle boundaries if selectedDate and period are supplied
  const effectiveSessions = (selectedDate && period)
    ? getSessionsForDatePeriod(sessions as any, selectedDate, period, cycleConfig)
    : sessions

  const effectiveIdleSessions = (selectedDate && period)
    ? getIdleSessionsForDatePeriod(idleSessions as any, selectedDate, period, cycleConfig)
    : idleSessions

  // 1. Calculate Idle and Sleep accounting
  const idleSummary = calculateDetailedIdleAccounting(effectiveIdleSessions)
  const sleepLockedMinutes = idleSummary.sleepLockedMinutes

  // Collect raw millisecond intervals for Sleep (Workstation lock + sleep gaps)
  interface MillisecondSpan {
    start: number
    end: number
  }

  const sleepSpans: MillisecondSpan[] = []
  const rawAwakeIdleSpans: MillisecondSpan[] = []
  let syntheticAwakeIdleSeconds = 0

  for (const idle of effectiveIdleSessions) {
    if (idle.status === 'Discarded') continue
    if (isSyntheticAggregate(idle)) {
      const isLock = Boolean(
        (idle.context && /lock/i.test(idle.context)) ||
        (idle.notes && /lock/i.test(idle.notes))
      )
      if (!isLock) {
        syntheticAwakeIdleSeconds += Math.max(0, Math.round(idle.durationSeconds || 0))
      }
      continue
    }
    const startMs = idle.startTime ? Date.parse(idle.startTime) : NaN
    const endMs = idle.endTime ? Date.parse(idle.endTime) : NaN

    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const isLock = Boolean(
        (idle.context && /lock/i.test(idle.context)) ||
        (idle.notes && /lock/i.test(idle.notes))
      )
      if (isLock) {
        sleepSpans.push({ start: startMs, end: endMs })
      } else {
        rawAwakeIdleSpans.push({ start: startMs, end: endMs })
      }
    }
  }

  // Detect verified sleep suspension gaps across overlapping idle sessions
  for (let i = 0; i < effectiveIdleSessions.length; i++) {
    const s1 = effectiveIdleSessions[i]
    const s1Start = s1.startTime ? Date.parse(s1.startTime) : NaN
    const s1End = s1.endTime ? Date.parse(s1.endTime) : NaN
    if (!Number.isFinite(s1Start) || !Number.isFinite(s1End) || s1End <= s1Start) continue

    for (let j = 0; j < effectiveIdleSessions.length; j++) {
      if (i === j) continue
      const s2 = effectiveIdleSessions[j]
      const s2Start = s2.startTime ? Date.parse(s2.startTime) : NaN
      const s2End = s2.endTime ? Date.parse(s2.endTime) : NaN
      if (!Number.isFinite(s2Start) || !Number.isFinite(s2End) || s2End <= s2Start) continue

      if (Math.abs(s1Start - s2Start) <= 5000 && s1End < s2End && s2End - s1End >= 60000) {
        sleepSpans.push({ start: s1End, end: s2End })
      }
    }
  }

  // Awake idle spans: subtract sleepSpans from raw awake idle spans
  const awakeIdleSpans: MillisecondSpan[] = []
  for (const rawSpan of rawAwakeIdleSpans) {
    const subtracted = subtractIntervals(rawSpan, sleepSpans)
    awakeIdleSpans.push(...subtracted)
  }

  const awakeIdleUnionSec = calculateIntervalUnionSeconds(awakeIdleSpans)
  const awakeIdleMinutes = Math.max(idleSummary.awakeIdleMinutes, Math.round((awakeIdleUnionSec + syntheticAwakeIdleSeconds) / 60))

  // Blockers for active app sessions: Sleep + Awake Idle
  const appBlockers: MillisecondSpan[] = [...sleepSpans, ...awakeIdleSpans]

  // 2. Separate genuine applications from desktop / system shell sessions
  // Invariant (Section 4): Website usage is a subset of parent browser application focus, never additional screen time.
  // Genuine application sessions exclude website sessions so website records do not artificially inflate Active App Time.
  const appSessions = effectiveSessions.filter(
    (s) => !isDesktopSession(s) && (s as any).status !== 'Discarded' && (s as any).sourceType !== 'website' && !s.domain
  )
  const webSessions = effectiveSessions.filter(
    (s) => !isDesktopSession(s) && (s as any).status !== 'Discarded' && ((s as any).sourceType === 'website' || Boolean(s.domain))
  )
  const desktopSessions = effectiveSessions.filter(
    (s) => isDesktopSession(s) && (s as any).status !== 'Discarded'
  )

  // If a browser has extension tracking but no parent application session, include its intervals
  const browserNamesWithApps = new Set(appSessions.map((s) => normalizeBrowserAppName(s.appName || '')))
  const orphanWebSessions = webSessions.filter((ws) => !browserNamesWithApps.has(normalizeBrowserAppName(ws.appName || '')))
  const genuineAppSessions = [...appSessions, ...orphanWebSessions]

  // 3. Calculate Active App Time by subtracting sleep and awake idle
  const activeAppSpans: MillisecondSpan[] = []
  let fallbackAppSeconds = 0

  for (const appSess of genuineAppSessions) {
    const startMs = appSess.startTime ? Date.parse(appSess.startTime) : NaN
    const endMs = appSess.endTime ? Date.parse(appSess.endTime) : NaN

    if (!isSyntheticAggregate(appSess) && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const remainingPieces = subtractIntervals({ start: startMs, end: endMs }, appBlockers)
      activeAppSpans.push(...remainingPieces)
    } else {
      // Non-timestamped / synthetic session fallback
      const durSec = appSess.durationSeconds ?? ((appSess as any).durationMinutes ? (appSess as any).durationMinutes * 60 : 0)
      if (durSec > 0) {
        fallbackAppSeconds += durSec
      }
    }
  }

  const activeAppUnionSec = calculateIntervalUnionSeconds(activeAppSpans) + fallbackAppSeconds
  const activeAppMinutes = Math.round(activeAppUnionSec / 60)

  // 4. Calculate Other Awake Time (measured desktop/shell sessions minus sleep, idle, and apps)
  // Blockers for desktop: Sleep + Awake Idle + Active App spans
  const desktopBlockers: MillisecondSpan[] = [...appBlockers, ...activeAppSpans]
  const otherAwakeSpans: MillisecondSpan[] = []
  let fallbackDesktopSeconds = 0

  for (const dSess of desktopSessions) {
    const startMs = dSess.startTime ? Date.parse(dSess.startTime) : NaN
    const endMs = dSess.endTime ? Date.parse(dSess.endTime) : NaN

    if (!isSyntheticAggregate(dSess) && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const remainingPieces = subtractIntervals({ start: startMs, end: endMs }, desktopBlockers)
      otherAwakeSpans.push(...remainingPieces)
    } else {
      const durSec = dSess.durationSeconds ?? ((dSess as any).durationMinutes ? (dSess as any).durationMinutes * 60 : 0)
      if (durSec > 0) {
        fallbackDesktopSeconds += durSec
      }
    }
  }

  const otherAwakeUnionSec = calculateIntervalUnionSeconds(otherAwakeSpans) + fallbackDesktopSeconds
  const otherAwakeMinutes = Math.round(otherAwakeUnionSec / 60)

  // 5. Total Screen Time = Active App Time + Awake Idle Time + Other Awake Time
  const totalScreenTimeMinutes = activeAppMinutes + awakeIdleMinutes + otherAwakeMinutes

  // 6. Percentages of Total Screen Time (summing to 100% when total > 0)
  let activeAppPercent = 0
  let awakeIdlePercent = 0
  let otherAwakePercent = 0

  if (totalScreenTimeMinutes > 0) {
    activeAppPercent = Math.round((activeAppMinutes / totalScreenTimeMinutes) * 100)
    awakeIdlePercent = Math.round((awakeIdleMinutes / totalScreenTimeMinutes) * 100)
    otherAwakePercent = Math.max(0, 100 - activeAppPercent - awakeIdlePercent)
  }

  return {
    totalScreenTimeMinutes,
    activeAppMinutes,
    awakeIdleMinutes,
    otherAwakeMinutes,
    sleepLockedMinutes,
    activeAppPercent,
    awakeIdlePercent,
    otherAwakePercent,
    totalScreenTimeFormatted: formatAccountingDuration(totalScreenTimeMinutes),
    activeAppFormatted: formatAccountingDuration(activeAppMinutes),
    awakeIdleFormatted: formatAccountingDuration(awakeIdleMinutes),
    otherAwakeFormatted: formatAccountingDuration(otherAwakeMinutes),
    sleepLockedFormatted: formatAccountingDuration(sleepLockedMinutes),
    sessionCount: effectiveSessions.length,
    idleSessionCount: effectiveIdleSessions.length,
  }
}
