import type {
  ActivitySession,
  ClassificationType,
  IdleSession,
  StudyResource,
  StudySession,
} from '../models'
import { calculateAuthoritativeStudyMetrics } from './authoritativeStudyCalculation'
import { splitIntervalAcrossCycles } from './studyLifecycle'
import type { CycleConfig } from './cycle'

export function toLocalDateInputValue(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function toLocalTimeInputValue(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export function buildExplicitManualInterval(params: {
  dateStr: string
  startTimeStr: string
  endTimeStr?: string
  durationMinutes?: number
}): { startTime: string; endTime: string; durationSeconds: number } | { error: string } {
  const dateMatch = params.dateStr?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const startMatch = params.startTimeStr?.match(/^(\d{2}):(\d{2})$/)
  if (!dateMatch || !startMatch) {
    return { error: 'Please provide a valid session date and start time.' }
  }
  const y = Number(dateMatch[1])
  const m = Number(dateMatch[2])
  const d = Number(dateMatch[3])
  const sh = Number(startMatch[1])
  const sm = Number(startMatch[2])
  const startDate = new Date(y, m - 1, d, sh, sm, 0, 0)
  if (Number.isNaN(startDate.getTime())) {
    return { error: 'Invalid start date or time.' }
  }

  let endMs: number
  if (params.endTimeStr && /^\d{2}:\d{2}$/.test(params.endTimeStr)) {
    const [eh, em] = params.endTimeStr.split(':').map(Number)
    const endDate = new Date(y, m - 1, d, eh, em, 0, 0)
    if (endDate.getTime() <= startDate.getTime()) {
      endDate.setDate(endDate.getDate() + 1)
    }
    endMs = endDate.getTime()
  } else if (params.durationMinutes && params.durationMinutes > 0) {
    endMs = startDate.getTime() + params.durationMinutes * 60_000
  } else {
    return { error: 'Please provide a valid end time or duration.' }
  }

  const durationSeconds = Math.round((endMs - startDate.getTime()) / 1000)
  if (durationSeconds <= 0 || durationSeconds > 86400) {
    return { error: 'Session duration must be between 1 minute and 24 hours.' }
  }

  return {
    startTime: startDate.toISOString(),
    endTime: new Date(endMs).toISOString(),
    durationSeconds,
  }
}

export interface ManualStudyNetCreditPreview {
  requestedSeconds: number
  netAddedSeconds: number
  overlappedOrExcludedSeconds: number
  overlappingSessions: Array<{ id: string; title: string; startTime: string; endTime: string }>
}

export function previewManualStudyNetCredit(params: {
  startTime: string
  endTime: string
  existingStudySessions: StudySession[]
  trackingSessions: ActivitySession[]
  idleSessions: IdleSession[]
  studyResources: StudyResource[]
  overrides: Record<string, ClassificationType>
  cycleConfig: CycleConfig
}): ManualStudyNetCreditPreview {
  const sMs = Date.parse(params.startTime)
  const eMs = Date.parse(params.endTime)
  if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs <= sMs) {
    return {
      requestedSeconds: 0,
      netAddedSeconds: 0,
      overlappedOrExcludedSeconds: 0,
      overlappingSessions: [],
    }
  }

  const requestedSeconds = Math.round((eMs - sMs) / 1000)
  const slices = splitIntervalAcrossCycles(params.startTime, params.endTime, params.cycleConfig)
  const overlappingSessions = params.existingStudySessions
    .filter((s) => {
      if (s.deletedAt !== null || s.status === 'pending_review') return false
      const ss = Date.parse(s.startTime)
      const se = Date.parse(s.endTime)
      return Number.isFinite(ss) && Number.isFinite(se) && se > sMs && ss < eMs
    })
    .map((s) => ({ id: s.id, title: s.title, startTime: s.startTime, endTime: s.endTime }))

  let beforeTotal = 0
  let afterTotal = 0
  const syntheticBase: Omit<StudySession, 'cycleConfigSnapshot' | 'cycleDate'> = {
    id: 'preview-manual-candidate',
    userId: 'preview',
    deviceId: 'preview',
    source: 'manual',
    originType: 'manual_entry',
    status: 'confirmed',
    resourceId: null,
    title: 'Preview',
    startTime: params.startTime,
    endTime: params.endTime,
    durationSeconds: requestedSeconds,
    grossDurationSeconds: requestedSeconds,
    notes: null,
    syncStatus: 'local_only',
    version: 1,
    createdAt: params.endTime,
    updatedAt: params.endTime,
    deletedAt: null,
  }

  for (const slice of slices) {
    const anchor = new Date(Date.parse(slice.startTime) + 1)
    const before = calculateAuthoritativeStudyMetrics({
      trackingSessions: params.trackingSessions,
      studySessions: params.existingStudySessions,
      period: 'Daily',
      selectedDate: anchor,
      cycleConfig: params.cycleConfig,
      studyResources: params.studyResources,
      idleSessions: params.idleSessions,
      overrides: params.overrides,
    })
    const after = calculateAuthoritativeStudyMetrics({
      trackingSessions: params.trackingSessions,
      studySessions: [
        ...params.existingStudySessions,
        {
          ...syntheticBase,
          id: `preview-${slice.cycleDate}`,
          startTime: slice.startTime,
          endTime: slice.endTime,
          durationSeconds: slice.durationSeconds,
          grossDurationSeconds: slice.durationSeconds,
          cycleDate: slice.cycleDate,
          cycleConfigSnapshot: slice.configSnapshot,
        },
      ],
      period: 'Daily',
      selectedDate: anchor,
      cycleConfig: params.cycleConfig,
      studyResources: params.studyResources,
      idleSessions: params.idleSessions,
      overrides: params.overrides,
    })
    beforeTotal += before.totalStudySeconds
    afterTotal += after.totalStudySeconds
  }

  const netAddedSeconds = Math.max(0, afterTotal - beforeTotal)
  const overlappedOrExcludedSeconds = Math.max(0, requestedSeconds - netAddedSeconds)

  return {
    requestedSeconds,
    netAddedSeconds,
    overlappedOrExcludedSeconds,
    overlappingSessions,
  }
}
