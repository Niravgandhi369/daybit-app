import type {
  StudyCycleConfigSnapshot,
  StudySession,
  StudySessionOriginType,
} from '../models/study.model.ts'
import {
  getCycleBounds,
  getCycleDateForTimestamp,
  resolveEffectiveTimezone,
  type CycleBounds,
  type CycleConfig,
} from './cycle.ts'

export interface CycleSliceInterval {
  cycleDate: string
  startTime: string
  endTime: string
  durationSeconds: number
  bounds: CycleBounds
  configSnapshot: StudyCycleConfigSnapshot
}

export function isTimerOrigin(originType?: StudySessionOriginType | string | null): boolean {
  return originType === 'timer_timed' || originType === 'timer_stopwatch'
}

export function resolveEffectiveOriginType(session: Pick<StudySession, 'source' | 'originType' | 'status'>): StudySessionOriginType {
  if (session.originType) return session.originType
  if (session.status === 'legacy_paused') return 'legacy_paused'
  if (session.source === 'automatic') return 'automatic'
  return 'manual_entry'
}

export function addDaysToCycleDate(cycleDate: string, days: number): string {
  const [y, m, d] = cycleDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1))
  dt.setUTCDate(dt.getUTCDate() + days)
  return dt.toISOString().slice(0, 10)
}

export function buildCycleConfigSnapshot(
  bounds: CycleBounds,
  config: CycleConfig,
  configurationVersion?: number,
): StudyCycleConfigSnapshot {
  return {
    cycleDate: bounds.cycleDate,
    resetTime: config.resetTime,
    timezone: resolveEffectiveTimezone(config.timezone),
    weekStartDay: config.weekStartDay,
    configurationVersion,
    startUtc: bounds.startUtc,
    endUtc: bounds.endUtc,
  }
}

export function getCycleBoundsFromSnapshotOrConfig(
  timestampIso: string,
  config: CycleConfig,
  snapshot?: StudyCycleConfigSnapshot | null,
): CycleBounds {
  if (snapshot && snapshot.cycleDate && snapshot.startUtc && snapshot.endUtc) {
    return {
      cycleDate: snapshot.cycleDate,
      startUtc: snapshot.startUtc,
      endUtc: snapshot.endUtc,
      startEpochMs: Date.parse(snapshot.startUtc),
      endEpochMs: Date.parse(snapshot.endUtc),
    }
  }
  const ms = Date.parse(timestampIso)
  const cycleDate = getCycleDateForTimestamp(Number.isFinite(ms) ? ms : Date.now(), config)
  return getCycleBounds(cycleDate, config)
}

export function getFollowingCycleEndMs(
  cycleDate: string,
  config: CycleConfig,
  snapshot?: StudyCycleConfigSnapshot | null,
): number {
  const effectiveConfig: CycleConfig = snapshot
    ? {
        resetTime: snapshot.resetTime,
        timezone: snapshot.timezone,
        weekStartDay: snapshot.weekStartDay,
      }
    : config
  const nextCycleDate = addDaysToCycleDate(cycleDate, 1)
  return getCycleBounds(nextCycleDate, effectiveConfig).endEpochMs
}

/**
 * Splits an interval [startIso, endIso] across authoritative tracking-cycle boundaries.
 * Uses getCycleConfigForTs when provided so historical cycle config shifts are respected.
 */
export function splitIntervalAcrossCycles(
  startIso: string,
  endIso: string,
  fallbackConfig: CycleConfig,
  getCycleConfigForTs?: (tsMs: number) => { config: CycleConfig; version?: number },
): CycleSliceInterval[] {
  const startMs = Date.parse(startIso)
  const endMs = Date.parse(endIso)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return []
  }

  const rawSlices: Array<CycleSliceInterval & { rawMs: number }> = []
  let cursorMs = startMs
  let safetyCounter = 0

  while (cursorMs < endMs && safetyCounter < 400) {
    safetyCounter += 1
    const resolved = getCycleConfigForTs ? getCycleConfigForTs(cursorMs) : { config: fallbackConfig }
    const cfg = resolved.config
    const cycleDate = getCycleDateForTimestamp(cursorMs, cfg)
    const bounds = getCycleBounds(cycleDate, cfg)

    const sliceStartMs = Math.max(cursorMs, bounds.startEpochMs)
    const sliceEndMs = Math.min(endMs, bounds.endEpochMs)
    const safeEndMs = sliceEndMs > sliceStartMs ? sliceEndMs : Math.min(endMs, sliceStartMs + 1000)
    const rawMs = Math.max(0, safeEndMs - sliceStartMs)

    rawSlices.push({
      cycleDate: bounds.cycleDate,
      startTime: new Date(sliceStartMs).toISOString(),
      endTime: new Date(safeEndMs).toISOString(),
      durationSeconds: 0,
      bounds,
      configSnapshot: buildCycleConfigSnapshot(bounds, cfg, resolved.version),
      rawMs,
    })

    if (safeEndMs >= endMs) break
    cursorMs = safeEndMs
  }

  if (rawSlices.length === 0) return []

  // Conserve authoritative whole-session rounded duration across multi-cycle splits
  const wholeGrossSeconds = Math.max(1, Math.round((endMs - startMs) / 1000))
  if (rawSlices.length === 1) {
    const { rawMs: _, ...only } = rawSlices[0]
    return [{ ...only, durationSeconds: wholeGrossSeconds }]
  }

  const floors = rawSlices.map((s) => Math.floor(s.rawMs / 1000))
  let remainder = wholeGrossSeconds - floors.reduce((a, b) => a + b, 0)
  const order = rawSlices
    .map((s, idx) => ({ idx, frac: (s.rawMs / 1000) - floors[idx] }))
    .sort((a, b) => b.frac - a.frac)
  for (const item of order) {
    if (remainder <= 0) break
    floors[item.idx] += 1
    remainder -= 1
  }

  return rawSlices
    .map((s, idx) => {
      const { rawMs: _, ...rest } = s
      return { ...rest, durationSeconds: floors[idx] }
    })
    .filter((s) => s.durationSeconds > 0)
}

export function getEffectiveManualCorrectionDeadlineMs(
  session: Pick<StudySession, 'startTime' | 'cycleDate' | 'cycleConfigSnapshot' | 'correctionDeadlineUtc'>,
  fallbackConfig: CycleConfig,
): number {
  const bounds = getCycleBoundsFromSnapshotOrConfig(
    session.startTime,
    fallbackConfig,
    session.cycleConfigSnapshot,
  )
  const cycleDate = session.cycleDate || bounds.cycleDate
  const followingEndMs = getFollowingCycleEndMs(cycleDate, fallbackConfig, session.cycleConfigSnapshot)
  if (session.correctionDeadlineUtc) {
    const storedMs = Date.parse(session.correctionDeadlineUtc)
    if (Number.isFinite(storedMs)) {
      return Math.min(storedMs, followingEndMs)
    }
  }
  return followingEndMs
}

export function canDiscardTimerSession(
  session: StudySession,
  fallbackConfig: CycleConfig,
  nowMs: number = Date.now(),
): { allowed: boolean; reason?: string } {
  if (session.status === 'pending_review') {
    return { allowed: true }
  }
  if (session.isHistoricallyLocked) {
    return {
      allowed: false,
      reason: 'Timer-generated Study sessions are historically locked after their original tracking cycle closes.',
    }
  }
  const bounds = getCycleBoundsFromSnapshotOrConfig(
    session.startTime,
    fallbackConfig,
    session.cycleConfigSnapshot,
  )
  if (nowMs >= bounds.endEpochMs) {
    return {
      allowed: false,
      reason: 'Cannot discard timer-generated Study session after its original tracking cycle has closed.',
    }
  }
  return { allowed: true }
}

export function canMutateManualSession(
  session: StudySession,
  fallbackConfig: CycleConfig,
  nowMs: number = Date.now(),
): { allowed: boolean; deadlineMs: number; reason?: string } {
  if (session.isHistoricallyLocked) {
    return {
      allowed: false,
      deadlineMs: 0,
      reason: 'This Study session is historically locked.',
    }
  }
  const deadlineMs = getEffectiveManualCorrectionDeadlineMs(session, fallbackConfig)
  if (nowMs >= deadlineMs) {
    return {
      allowed: false,
      deadlineMs,
      reason: 'Cannot modify or discard manual Study session after its correction window (end of following cycle) has closed.',
    }
  }
  return { allowed: true, deadlineMs }
}

export function validateManualSessionInsert(
  record: StudySession,
  fallbackConfig: CycleConfig,
  nowMs: number = Date.now(),
): { ok: true; cycleDate: string; correctionDeadlineUtc: string; cycleConfigSnapshot: StudyCycleConfigSnapshot } | { ok: false; error: string } {
  const startMs = Date.parse(record.startTime)
  const endMs = Date.parse(record.endTime)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
    return { ok: false, error: 'Study session start time must be strictly before end time.' }
  }
  if (endMs > nowMs + 5000) {
    return { ok: false, error: 'Cannot record future-dated Study sessions.' }
  }

  const bounds = getCycleBoundsFromSnapshotOrConfig(record.startTime, fallbackConfig, record.cycleConfigSnapshot)
  const followingEndMs = getFollowingCycleEndMs(bounds.cycleDate, fallbackConfig, record.cycleConfigSnapshot)
  if (nowMs >= followingEndMs) {
    return {
      ok: false,
      error: `Cannot add manual Study session for cycle '${bounds.cycleDate}' after its correction window (end of following cycle) has expired.`,
    }
  }

  const storedDl = record.correctionDeadlineUtc ? Date.parse(record.correctionDeadlineUtc) : NaN
  const effectiveDlMs = Number.isFinite(storedDl) ? Math.min(storedDl, followingEndMs) : followingEndMs
  return {
    ok: true,
    cycleDate: bounds.cycleDate,
    correctionDeadlineUtc: new Date(effectiveDlMs).toISOString(),
    cycleConfigSnapshot: record.cycleConfigSnapshot || buildCycleConfigSnapshot(bounds, fallbackConfig),
  }
}

export function validateStudySessionUpdate(
  existing: StudySession,
  patch: Partial<StudySession>,
  fallbackConfig: CycleConfig,
  nowMs: number = Date.now(),
): { ok: true; normalizedPatch: Partial<StudySession> } | { ok: false; error: string } {
  if (existing.source === 'automatic') {
    return { ok: true, normalizedPatch: patch }
  }

  const origin = resolveEffectiveOriginType(existing)
  const status = existing.status || 'confirmed'
  const normalizedPatch: Partial<StudySession> = { ...patch }

  if (origin === 'legacy_paused' || status === 'legacy_paused') {
    if (patch.status === 'confirmed') {
      return {
        ok: false,
        error: 'Legacy paused Study sessions must be explicitly reviewed before confirmation.',
      }
    }
    return { ok: true, normalizedPatch }
  }

  if (isTimerOrigin(origin) || (status === 'pending_review' && !existing.originType)) {
    const bounds = getCycleBoundsFromSnapshotOrConfig(
      existing.startTime,
      fallbackConfig,
      existing.cycleConfigSnapshot,
    )
    if (status === 'confirmed') {
      const allowedMetaKeys = new Set([
        'syncStatus',
        'isHistoricallyLocked',
        'updatedAt',
        'version',
        'deletedAt',
        'status',
      ])
      for (const key of Object.keys(patch)) {
        if (!allowedMetaKeys.has(key)) {
          return {
            ok: false,
            error: 'Timer-generated Study sessions cannot be edited after logging.',
          }
        }
      }
      const wantsDiscard = Boolean(patch.deletedAt) || patch.status === 'discarded'
      if (wantsDiscard && (existing.isHistoricallyLocked || nowMs >= bounds.endEpochMs)) {
        return {
          ok: false,
          error: 'Cannot discard timer-generated Study session after its original tracking cycle has closed.',
        }
      }
      if (patch.status && patch.status !== 'discarded' && patch.status !== 'confirmed') {
        return {
          ok: false,
          error: 'Timer-generated Study sessions cannot be edited after logging.',
        }
      }
      return { ok: true, normalizedPatch }
    }

    if (status === 'pending_review' && patch.status === 'confirmed') {
      if (nowMs >= bounds.endEpochMs) {
        normalizedPatch.isHistoricallyLocked = true
      }
      normalizedPatch.cycleDate = existing.cycleDate || bounds.cycleDate
      normalizedPatch.cycleConfigSnapshot =
        existing.cycleConfigSnapshot || buildCycleConfigSnapshot(bounds, fallbackConfig)
    }
    return { ok: true, normalizedPatch }
  }

  // Manual Study entry
  const mutCheck = canMutateManualSession(existing, fallbackConfig, nowMs)
  if (!mutCheck.allowed) {
    return { ok: false, error: mutCheck.reason! }
  }

  const nextStart = patch.startTime ?? existing.startTime
  const nextEnd = patch.endTime ?? existing.endTime
  const nextStartMs = Date.parse(nextStart)
  const nextEndMs = Date.parse(nextEnd)
  if (!Number.isFinite(nextStartMs) || !Number.isFinite(nextEndMs) || nextStartMs >= nextEndMs) {
    return { ok: false, error: 'Study session start time must be strictly before end time.' }
  }
  if (nextEndMs > nowMs + 5000) {
    return { ok: false, error: 'Cannot move manual Study session into the future.' }
  }

  if (nextStart !== existing.startTime || nextEnd !== existing.endTime) {
    const destBounds = getCycleBoundsFromSnapshotOrConfig(nextStart, fallbackConfig, null)
    const destFollowingEndMs = getFollowingCycleEndMs(destBounds.cycleDate, fallbackConfig, null)
    if (nowMs >= destFollowingEndMs) {
      return {
        ok: false,
        error: `Cannot move manual Study session into expired tracking cycle '${destBounds.cycleDate}'.`,
      }
    }
    // Repeated interval moves must NEVER extend an earlier deadline
    const clampedMs = Math.min(mutCheck.deadlineMs, destFollowingEndMs)
    normalizedPatch.cycleDate = destBounds.cycleDate
    normalizedPatch.cycleConfigSnapshot = buildCycleConfigSnapshot(destBounds, fallbackConfig)
    normalizedPatch.correctionDeadlineUtc = new Date(clampedMs).toISOString()
  }

  if (patch.isHistoricallyLocked === false && existing.isHistoricallyLocked) {
    return { ok: false, error: 'Cannot unlock a historically locked Study session.' }
  }

  return { ok: true, normalizedPatch }
}
