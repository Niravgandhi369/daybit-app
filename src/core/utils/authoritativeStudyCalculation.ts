/**
 * Daybit Authoritative Total Study Time & Session Review Engine
 *
 * Implements the owner's approved 3-metric study accounting model:
 * 1. Metric A: Study Resources Screen Time (verified eligible screen time from Designated Study Resources)
 * 2. Metric B: Reviewed Manual Study Time (confirmed manual/stopwatch/offline study intervals)
 * 3. Metric C: Total Study Time (mathematical union of Metric A and Metric B without double-counting)
 *
 * Invariants:
 * - Total Study Time = duration(union of eligible resource study intervals and confirmed manual study intervals).
 * - Never simply add the two aggregate totals together.
 * - Website duration remains strictly a subset of parent browser activity.
 * - Non-study apps (Productive, Unproductive, Other) are automatically excluded from manual study sessions.
 * - Running a study stopwatch NEVER overrides verified non-study classifications or alters Active App Time.
 * - Retained offline study does not alter Total Screen Time or Windows lock/sleep records.
 * - All dashboards and cards consume the identical authoritative study calculation.
 */

import type {
  ActivitySession,
  ClassificationType,
  IdleSession,
  Period,
  StudyResource,
  StudySession,
  StudySessionReview,
} from '../models'
import {
  getPeriodCycleBounds,
  getCycleBounds,
  getAlignedWeekBounds,
  subtractIntervals,
  type CycleConfig,
} from './cycle'
import {
  normalizeBrowserAppName,
  getSessionsForDatePeriod,
  getIdleSessionsForDatePeriod,
} from '../services/mock/mockTrackingService'
import { isDesktopSession } from './screenTimeAccounting'
import { classificationHistoryService } from '../services/classificationHistoryService'
import { formatMinutes } from './formatters'
import {
  getOverrideForTarget,
  isTargetStudyResource,
  resolveTargetAliases,
} from './targetAliases'
import { formatFriendlyAppName } from '../desktop/desktopBridge'
import { parseYouTubeUrl, type YouTubeParsedMetadata } from './youtubeParser'
import { youtubeClassificationService } from '../services/youtubeClassificationService'
import { generateEffectiveClassificationTimeline, resolveNewestEffectiveIntent } from './effectiveClassificationTimeline'
import type { YouTubeVideoMetadata } from '../models/youtubeClassification.model'

function toYouTubeVideoMetadata(parsed: YouTubeParsedMetadata | null): YouTubeVideoMetadata | undefined {
  if (!parsed || (!parsed.videoId && !parsed.playlistId && !parsed.channelId)) return undefined
  return {
    videoId: parsed.videoId || undefined,
    playlistId: parsed.videoId ? undefined : parsed.playlistId || undefined,
    channelId: parsed.channelId || undefined,
  }
}

export interface AuthoritativeStudyCalculationParams {
  trackingSessions: ActivitySession[]
  studySessions: StudySession[]
  studyResources: StudyResource[]
  idleSessions: IdleSession[]
  cycleConfig: CycleConfig
  selectedDate?: Date
  period?: Period
  overrides?: Record<string, ClassificationType>
}

export interface AuthoritativeStudyMetricsResult {
  totalStudySeconds: number
  totalStudyMinutes: number
  totalStudyFormatted: string

  // Metric A: Verified Designated Study Resources Screen Time
  studyResourcesScreenSeconds: number
  studyResourcesScreenMinutes: number
  studyResourcesScreenFormatted: string
  resourceIntervals: Array<{ start: number; end: number; name?: string }>

  // Metric B: Reviewed Manual Study Time
  reviewedManualStudySeconds: number
  reviewedManualStudyMinutes: number
  reviewedManualStudyFormatted: string
  manualIntervals: Array<{ start: number; end: number; title?: string }>

  // Metric C: Union Intervals (Non-overlapping union of Metric A + Metric B)
  unionIntervals: Array<{ start: number; end: number }>

  // Pending Reviews
  estimatedManualSessionIds: string[]
  pendingReviewCount: number
  pendingReviewSeconds: number
}

/**
 * Merges overlapping intervals into a list of disjoint, sorted intervals.
 */
export function mergeDisjointIntervals<T extends { start: number; end: number }>(
  intervals: Array<T>
): Array<T> {
  if (intervals.length <= 1) {
    return intervals.map((i) => ({ ...i }))
  }
  const sorted = [...intervals].filter((i) => i.end > i.start).sort((a, b) => a.start - b.start)
  if (sorted.length <= 1) {
    return sorted.map((i) => ({ ...i }))
  }
  const merged: Array<T> = [{ ...sorted[0] }]

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]
    const last = merged[merged.length - 1]
    if (cur.start <= last.end) {
      last.end = Math.max(last.end, cur.end)
      if (!(last as any).name && (cur as any).name) {
        ; (last as any).name = (cur as any).name
      }
      if (!(last as any).title && (cur as any).title) {
        ; (last as any).title = (cur as any).title
      }
    } else {
      merged.push({ ...cur })
    }
  }
  return merged
}

/**
 * Calculates non-overlapping union duration between time intervals in seconds.
 */
export function calculateIntervalUnionSeconds(intervals: Array<{ start: number; end: number }>): number {
  const merged = mergeDisjointIntervals(intervals)
  const totalMs = merged.reduce((acc, curr) => acc + (curr.end - curr.start), 0)
  return Math.round(totalMs / 1000)
}

/**
 * Resolves overlapping intervals for different domains within a browser timeline.
 */
function resolveDisjointWebsiteIntervals(
  intervals: Array<{ start: number; end: number; domain: string; session: ActivitySession }>
): Array<{ start: number; end: number; domain: string; session: ActivitySession }> {
  if (intervals.length <= 1) return intervals
  const sorted = [...intervals].filter((i) => i.end > i.start).sort((a, b) => a.start - b.start || b.end - a.end)
  const result: Array<{ start: number; end: number; domain: string; session: ActivitySession }> = []

  const pointsSet = new Set<number>()
  for (const item of sorted) {
    pointsSet.add(item.start)
    pointsSet.add(item.end)
  }
  const points = Array.from(pointsSet).sort((a, b) => a - b)

  for (let i = 0; i < points.length - 1; i++) {
    const segStart = points[i]
    const segEnd = points[i + 1]
    if (segEnd <= segStart) continue

    const covering = sorted.filter((item) => item.start <= segStart && item.end >= segEnd)
    if (covering.length > 0) {
      const chosen = covering.reduce((latest, cur) => (cur.start >= latest.start ? cur : latest), covering[0])
      const last = result[result.length - 1]
      if (last && last.domain === chosen.domain && last.session?.id === chosen.session?.id && last.end === segStart) {
        last.end = segEnd
      } else {
        result.push({
          start: segStart,
          end: segEnd,
          domain: chosen.domain,
          session: chosen.session,
        })
      }
    }
  }

  return result
}

/**
 * Calculates authoritative study metrics adhering strictly to Daybit invariants:
 * 1. Metric A: Verified Designated Study Resources Screen Time
 * 2. Metric B: Reviewed Manual Study Time
 * 3. Metric C: Total Study Time = Union(Metric A, Metric B)
 */
export function calculateAuthoritativeStudyMetrics(params: AuthoritativeStudyCalculationParams): AuthoritativeStudyMetricsResult {
  const {
    trackingSessions,
    studySessions,
    studyResources,
    idleSessions,
    cycleConfig,
    selectedDate,
    period,
    overrides = {},
  } = params
  const effDate = selectedDate || (params as any).targetCycleDate || new Date()
  const effPeriod = period || 'Daily'
  const bounds = getPeriodCycleBounds(effPeriod, effDate, cycleConfig)
  const rawSessions = getSessionsForDatePeriod(trackingSessions, effDate, effPeriod, cycleConfig)
  const rawIdle = getIdleSessionsForDatePeriod(idleSessions, effDate, effPeriod, cycleConfig)

  // 1. Identify Sleep & Awake Idle blockers
  const sleepSpans: Array<{ start: number; end: number }> = []
  const rawAwakeIdleSpans: Array<{ start: number; end: number }> = []

  for (const idle of rawIdle) {
    if (idle.status === 'Discarded') continue
    const startMs = idle.startTime ? Date.parse(idle.startTime) : NaN
    const endMs = idle.endTime ? Date.parse(idle.endTime) : NaN

    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const isLock = Boolean(
        (idle as { isSleep?: boolean }).isSleep ||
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

  // Detect sleep suspension gaps across overlapping idle sessions
  for (let i = 0; i < rawIdle.length; i++) {
    const s1 = rawIdle[i]
    const s1Start = s1.startTime ? Date.parse(s1.startTime) : NaN
    const s1End = s1.endTime ? Date.parse(s1.endTime) : NaN
    if (!Number.isFinite(s1Start) || !Number.isFinite(s1End) || s1End <= s1Start) continue

    for (let j = 0; j < rawIdle.length; j++) {
      if (i === j) continue
      const s2 = rawIdle[j]
      const s2Start = s2.startTime ? Date.parse(s2.startTime) : NaN
      const s2End = s2.endTime ? Date.parse(s2.endTime) : NaN
      if (!Number.isFinite(s2Start) || !Number.isFinite(s2End) || s2End <= s2Start) continue

      if (Math.abs(s1Start - s2Start) <= 5000 && s1End < s2End && s2End - s1End >= 60000) {
        sleepSpans.push({ start: s1End, end: s2End })
      }
    }
  }

  const awakeIdleSpans: Array<{ start: number; end: number }> = []
  for (const rawSpan of rawAwakeIdleSpans) {
    const subtracted = subtractIntervals(rawSpan, sleepSpans)
    awakeIdleSpans.push(...subtracted)
  }

  const appBlockers: Array<{ start: number; end: number }> = [...sleepSpans, ...awakeIdleSpans]

  // 2. Identify active Designated Study Resources
  const enabledStudyResourceNames = new Set(
    studyResources
      .filter((r) => r.isStudyEnabled && !r.deletedAt)
      .map((r) => r.name.toLowerCase().trim())
  )

  // 3. Metric A: Compute verified Designated Study Resources screen time intervals
  const genuineSessions = rawSessions.filter(
    (s) => !isDesktopSession(s) && (s as any).status !== 'Discarded' && !s.deletedAt
  )

  const appSessions = genuineSessions.filter((s) => s.sourceType !== 'website' && !s.domain)
  const webSessions = genuineSessions.filter((s) => s.sourceType === 'website' || Boolean(s.domain))

  const browserNames = new Set<string>()
  for (const s of genuineSessions) {
    const norm = normalizeBrowserAppName(s.appName || '')
    if (['chrome', 'brave', 'edge', 'firefox', 'opera', 'vivaldi', 'safari', 'browser'].includes(norm)) {
      browserNames.add(norm)
    }
  }
  for (const ws of webSessions) {
    const norm = normalizeBrowserAppName(ws.appName || '')
    if (norm) browserNames.add(norm)
  }

  const nonBrowserApps = appSessions.filter(
    (s) => !browserNames.has(normalizeBrowserAppName(s.appName || ''))
  )

  const rawResourceIntervals: Array<{ start: number; end: number; name?: string }> = []

  // A. Non-Browser Apps
  for (const app of nonBrowserApps) {
    const appName = (app.appName || '').trim()
    const sStart = app.startTime ? Date.parse(app.startTime) : NaN
    const sEnd = app.endTime ? Date.parse(app.endTime) : NaN

    if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart) {
      const pieces = subtractIntervals({ start: sStart, end: sEnd }, appBlockers)
      for (const piece of pieces) {
        const boundaries = classificationHistoryService.getChangeTimestamps([appName], piece.start, piece.end)
        const segments = classificationHistoryService.splitIntervalByChangeBoundaries(piece.start, piece.end, boundaries)

        for (const seg of segments) {
          if (seg.end <= seg.start) continue
          const studyRule = classificationHistoryService.getEffectiveRule('study', appName, seg.start)
          const appRule = classificationHistoryService.getEffectiveRule('app', appName, seg.start)
          const hasAppHistoryAtTime = Boolean(
            (studyRule && !studyRule.isDeleted) || (appRule && !appRule.isDeleted)
          )
          const isStudy = (studyRule && !studyRule.isDeleted && Boolean(studyRule.isStudy)) ||
            (appRule && !appRule.isDeleted && appRule.classification === 'Study') ||
            (!hasAppHistoryAtTime && (getOverrideForTarget(overrides, appName) === 'Study' || isTargetStudyResource(enabledStudyResourceNames, appName)))

          if (isStudy) {
            rawResourceIntervals.push({ start: seg.start, end: seg.end, name: appName })
          }
        }
      }
    }
  }

  // B. Browser Apps & Websites
  for (const bNorm of browserNames) {
    const bApps = appSessions.filter((s) => normalizeBrowserAppName(s.appName || '') === bNorm)
    const bWebs = webSessions.filter((ws) => normalizeBrowserAppName(ws.appName || '') === bNorm)

    const rawBrowserIntervals: Array<{ start: number; end: number }> = []
    for (const bApp of bApps) {
      const sStart = bApp.startTime ? Date.parse(bApp.startTime) : NaN
      const sEnd = bApp.endTime ? Date.parse(bApp.endTime) : NaN
      if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart) {
        rawBrowserIntervals.push(...subtractIntervals({ start: sStart, end: sEnd }, appBlockers))
      }
    }

    if (rawBrowserIntervals.length === 0 && bWebs.length > 0) {
      for (const bWeb of bWebs) {
        const wsStart = bWeb.startTime ? Date.parse(bWeb.startTime) : NaN
        const wsEnd = bWeb.endTime ? Date.parse(bWeb.endTime) : NaN
        if (Number.isFinite(wsStart) && Number.isFinite(wsEnd) && wsEnd > wsStart) {
          rawBrowserIntervals.push(...subtractIntervals({ start: wsStart, end: wsEnd }, appBlockers))
        }
      }
    }

    const browserIntervals = mergeDisjointIntervals(rawBrowserIntervals)
    const primaryApp = bApps[0] || bWebs[0]
    const parentAppName = (primaryApp?.appName || bNorm).trim()
    const isParentDesignatedStudy = isTargetStudyResource(enabledStudyResourceNames, parentAppName)

    const rawWebsitePieces: Array<{ start: number; end: number; domain: string; session: ActivitySession }> = []
    const fallbackWebSessions: ActivitySession[] = []
    for (const bWeb of bWebs) {
      const domain = (bWeb.domain || '').trim().toLowerCase()
      if (!domain) continue
      const wsStart = bWeb.startTime ? Date.parse(bWeb.startTime) : NaN
      const wsEnd = bWeb.endTime ? Date.parse(bWeb.endTime) : NaN
      if (!bWeb.isSynthetic && Number.isFinite(wsStart) && Number.isFinite(wsEnd) && wsEnd > wsStart && browserIntervals.length > 0) {
        const awakePieces = subtractIntervals({ start: wsStart, end: wsEnd }, appBlockers)
        for (const piece of awakePieces) {
          for (const bInt of browserIntervals) {
            const oStart = Math.max(piece.start, bInt.start)
            const oEnd = Math.min(piece.end, bInt.end)
            if (oEnd > oStart) {
              rawWebsitePieces.push({ start: oStart, end: oEnd, domain, session: bWeb })
            }
          }
        }
      } else {
        fallbackWebSessions.push(bWeb)
      }
    }

    const disjointWebsites = resolveDisjointWebsiteIntervals(rawWebsitePieces)
    const remainingBrowserIntervals: Array<{ start: number; end: number }> = []
    for (const bInt of browserIntervals) {
      remainingBrowserIntervals.push(...subtractIntervals(bInt, disjointWebsites))
    }

    // Classify disjoint websites
    for (const wSlice of disjointWebsites) {
      const ytMetaForBoundaries = wSlice.session?.youtubeMetadata || toYouTubeVideoMetadata(parseYouTubeUrl(wSlice.session?.url))
      const boundaryTargets = [wSlice.domain, parentAppName]
      if (ytMetaForBoundaries?.videoId) {
        const videoId = ytMetaForBoundaries.videoId.trim()
        boundaryTargets.push(`youtube:${videoId}`, `youtube:video:${videoId}`)
      }
      if (ytMetaForBoundaries?.playlistId) {
        boundaryTargets.push(`youtube:playlist:${ytMetaForBoundaries.playlistId.trim()}`)
      }
      if (ytMetaForBoundaries?.channelHandle) {
        boundaryTargets.push(`youtube:channel:${ytMetaForBoundaries.channelHandle.trim().toLowerCase()}`)
      }
      if (ytMetaForBoundaries?.channelId) {
        boundaryTargets.push(`youtube:channel:${ytMetaForBoundaries.channelId.trim()}`)
      }
      const boundaries = classificationHistoryService.getChangeTimestamps(boundaryTargets, wSlice.start, wSlice.end)
      const segments = classificationHistoryService.splitIntervalByChangeBoundaries(wSlice.start, wSlice.end, boundaries)

      for (const seg of segments) {
        if (seg.end <= seg.start) continue
        const domain = wSlice.domain
        const domStudyRule = classificationHistoryService.getEffectiveRule('study', domain, seg.start)
        const domRule = classificationHistoryService.getEffectiveRule('website', domain, seg.start)
        const hasDomHistoryAtTime = Boolean(
          (domStudyRule && !domStudyRule.isDeleted) || (domRule && !domRule.isDeleted)
        )
        let isDomainStudy = (domStudyRule && !domStudyRule.isDeleted && Boolean(domStudyRule.isStudy)) ||
          (domRule && !domRule.isDeleted && domRule.classification === 'Study') ||
          (!hasDomHistoryAtTime && (
            getOverrideForTarget(overrides, domain) === 'Study' ||
            isTargetStudyResource(enabledStudyResourceNames, domain) ||
            (wSlice.session?.classification === 'Study' || (wSlice.session?.classification === 'Productive' && String(wSlice.session.category) === 'Study'))
          ))

        const parentStudyRule = classificationHistoryService.getEffectiveRule('study', parentAppName, seg.start)
        const parentAppRule = classificationHistoryService.getEffectiveRule('app', parentAppName, seg.start)
        const hasParentHistoryAtTime = Boolean(
          (parentStudyRule && !parentStudyRule.isDeleted) || (parentAppRule && !parentAppRule.isDeleted)
        )
        const isParentStudy = resolveNewestEffectiveIntent(parentAppRule, parentStudyRule)?.isStudy ?? ((parentStudyRule && !parentStudyRule.isDeleted && Boolean(parentStudyRule.isStudy)) ||
          (parentAppRule && !parentAppRule.isDeleted && parentAppRule.classification === 'Study') ||
          (!hasParentHistoryAtTime && (
            getOverrideForTarget(overrides, parentAppName) === 'Study' ||
            isParentDesignatedStudy
          )))

        let isExplicitNonStudy = (domStudyRule && !domStudyRule.isDeleted && !domStudyRule.isStudy) ||
          (domRule && !domRule.isDeleted && domRule.classification !== 'Study' && domRule.classification !== 'Undefined') ||
          (!hasDomHistoryAtTime && getOverrideForTarget(overrides, domain) !== undefined && getOverrideForTarget(overrides, domain) !== 'Study') ||
          (!hasDomHistoryAtTime && wSlice.session?.classification === 'Unproductive')

        const domainIntent = resolveNewestEffectiveIntent(domRule, domStudyRule)
        if (domainIntent) {
          isDomainStudy = domainIntent.isStudy
          isExplicitNonStudy = !domainIntent.isStudy && domainIntent.classification !== 'Undefined'
        }
        let resourceLabel = domain

        // YouTube Smart Classification integration
        const isYouTube = domain === 'youtube.com' || domain === 'youtu.be' || domain.endsWith('.youtube.com')
        if (isYouTube) {
          const parsed = parseYouTubeUrl(wSlice.session?.url)
          const ytMeta = wSlice.session?.youtubeMetadata || toYouTubeVideoMetadata(parsed)
          const resolved = youtubeClassificationService.resolveVideoClassification(ytMeta, seg.start, {
            websiteClassification: domRule?.classification as any,
            browserClassification: parentAppRule?.classification as any,
          })
          if (resolved.matchLevel === 'video' || resolved.matchLevel === 'playlist' || resolved.matchLevel === 'channel') {
            resourceLabel = resolved.matchedRule?.title || (resolved.matchedRule?.targetId ? `YouTube (${resolved.matchedRule.targetId})` : `YouTube (${resolved.matchLevel})`)
            if (resolved.isStudy) {
              isDomainStudy = true
              isExplicitNonStudy = false
            } else {
              isExplicitNonStudy = true
              isDomainStudy = false
            }
          }
        }

        if (isDomainStudy || (isParentStudy && !isExplicitNonStudy)) {
          rawResourceIntervals.push({ start: seg.start, end: seg.end, name: resourceLabel })
        }
      }
    }

    // Remaining browser intervals
    for (const bSlice of remainingBrowserIntervals) {
      const boundaries = classificationHistoryService.getChangeTimestamps([parentAppName], bSlice.start, bSlice.end)
      const segments = classificationHistoryService.splitIntervalByChangeBoundaries(bSlice.start, bSlice.end, boundaries)

      for (const seg of segments) {
        if (seg.end <= seg.start) continue
        const parentStudyRule = classificationHistoryService.getEffectiveRule('study', parentAppName, seg.start)
        const parentAppRule = classificationHistoryService.getEffectiveRule('app', parentAppName, seg.start)
        const hasParentHistoryAtTime = Boolean(
          (parentStudyRule && !parentStudyRule.isDeleted) || (parentAppRule && !parentAppRule.isDeleted)
        )
        const isParentStudy = resolveNewestEffectiveIntent(parentAppRule, parentStudyRule)?.isStudy ?? ((parentStudyRule && !parentStudyRule.isDeleted && Boolean(parentStudyRule.isStudy)) ||
          (parentAppRule && !parentAppRule.isDeleted && parentAppRule.classification === 'Study') ||
          (!hasParentHistoryAtTime && (
            getOverrideForTarget(overrides, parentAppName) === 'Study' ||
            isParentDesignatedStudy
          )))

        if (isParentStudy) {
          rawResourceIntervals.push({ start: seg.start, end: seg.end, name: parentAppName })
        }
      }
    }

    // Process fallback web sessions (e.g. synthetic from daily_browser_domain_aggregates)
    if (fallbackWebSessions.length > 0) {
      const remainingBrowserSec = remainingBrowserIntervals.reduce(
        (acc, cur) => acc + Math.round((cur.end - cur.start) / 1000),
        0
      )
      const totalWebFallbackSec = fallbackWebSessions.reduce((acc, w) => acc + (w.durationSeconds || 0), 0)
      const scaleFactor = totalWebFallbackSec > remainingBrowserSec && remainingBrowserSec > 0 ? remainingBrowserSec / totalWebFallbackSec : 1

      const parentStudyRule = classificationHistoryService.getEffectiveRule('study', parentAppName, bounds.startEpochMs)
      const parentAppRule = classificationHistoryService.getEffectiveRule('app', parentAppName, bounds.startEpochMs)
      const parentAliases = resolveTargetAliases(parentAppName).map((a) => a.toLowerCase())
      const hasParentStudyHistory = classificationHistoryService.getHistory().some(
        (e) => (e.targetType === 'study' || e.targetType === 'app') && parentAliases.includes(e.targetName.toLowerCase())
      )
      const isParentStudy = resolveNewestEffectiveIntent(parentAppRule, parentStudyRule)?.isStudy ?? ((parentStudyRule && !parentStudyRule.isDeleted && Boolean(parentStudyRule.isStudy)) ||
        (parentAppRule && !parentAppRule.isDeleted && parentAppRule.classification === 'Study') ||
        (getOverrideForTarget(overrides, parentAppName) === 'Study') ||
        (!hasParentStudyHistory && isParentDesignatedStudy))

      let allocatedWebSec = 0
      for (const wSess of fallbackWebSessions) {
        const rawSec = wSess.durationSeconds || 0
        const scaledSec = Math.round(rawSec * scaleFactor)
        if (scaledSec <= 0) continue

        const domain = (wSess.domain || '').trim().toLowerCase() || parentAppName
        const domStudyRule = classificationHistoryService.getEffectiveRule('study', domain, bounds.startEpochMs)
        const domRule = classificationHistoryService.getEffectiveRule('website', domain, bounds.startEpochMs)
        const domAliases = resolveTargetAliases(domain).map((a) => a.toLowerCase())
        const hasDomStudyHistory = classificationHistoryService.getHistory().some(
          (e) => (e.targetType === 'study' || e.targetType === 'website') && domAliases.includes(e.targetName.toLowerCase())
        )
        let isDomainStudy = (domStudyRule && !domStudyRule.isDeleted && Boolean(domStudyRule.isStudy)) ||
          (domRule && !domRule.isDeleted && domRule.classification === 'Study') ||
          (getOverrideForTarget(overrides, domain) === 'Study') ||
          (!hasDomStudyHistory && isTargetStudyResource(enabledStudyResourceNames, domain)) ||
          (wSess.classification === 'Study')

        let isExplicitNonStudy = (domStudyRule && !domStudyRule.isDeleted && !domStudyRule.isStudy) ||
          (domRule && !domRule.isDeleted && domRule.classification !== 'Study' && domRule.classification !== 'Undefined') ||
          (getOverrideForTarget(overrides, domain) !== undefined && getOverrideForTarget(overrides, domain) !== 'Study') ||
          (wSess.classification === 'Unproductive')

        let resourceLabel = domain

        // YouTube Smart Classification integration for fallback sessions
        const isYouTube = domain === 'youtube.com' || domain === 'youtu.be' || domain.endsWith('.youtube.com')
        if (isYouTube) {
          const parsed = parseYouTubeUrl(wSess.url)
          const ytMeta = wSess.youtubeMetadata || toYouTubeVideoMetadata(parsed)
          const resolved = youtubeClassificationService.resolveVideoClassification(ytMeta, bounds.startEpochMs, {
            websiteClassification: domRule?.classification as any,
            browserClassification: parentAppRule?.classification as any,
          })
          if (resolved.matchLevel === 'video' || resolved.matchLevel === 'playlist' || resolved.matchLevel === 'channel') {
            resourceLabel = resolved.matchedRule?.title || (resolved.matchedRule?.targetId ? `YouTube (${resolved.matchedRule.targetId})` : `YouTube (${resolved.matchLevel})`)
            if (resolved.isStudy) {
              isDomainStudy = true
              isExplicitNonStudy = false
            } else {
              isExplicitNonStudy = true
              isDomainStudy = false
            }
          }
        }

        if (isDomainStudy || (isParentStudy && !isExplicitNonStudy)) {
          const fakeStart = bounds.startEpochMs + allocatedWebSec * 1000
          rawResourceIntervals.push({
            start: fakeStart,
            end: fakeStart + scaledSec * 1000,
            name: resourceLabel,
          })
        }
        allocatedWebSec += scaledSec
      }
    }
  }

  const disjointResourceIntervals = mergeDisjointIntervals(rawResourceIntervals)
  const studyResourcesScreenSeconds = Math.round(
    disjointResourceIntervals.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000
  )

  // 4. Metric B: Reviewed Manual Study Time
  // Only user-confirmed manual sessions (status !== 'pending_review' and deletedAt === null)
  const rawManualIntervals: Array<{ start: number; end: number; title?: string }> = []
  const estimatedManualSessionIds: string[] = []
  let pendingReviewCount = 0
  let pendingReviewSeconds = 0

  let minManualStart = Infinity
  let maxManualEnd = -Infinity
  for (const sess of studySessions) {
    if (
      sess.deletedAt !== null ||
      sess.status === 'pending_review' ||
      sess.status === 'discarded' ||
      sess.status === 'legacy_paused'
    )
      continue
    const sStart = sess.startTime ? Date.parse(sess.startTime) : NaN
    const sEnd = sess.endTime ? Date.parse(sess.endTime) : NaN
    if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart && sEnd > bounds.startEpochMs && sStart < bounds.endEpochMs) {
      if (sStart < minManualStart) minManualStart = sStart
      if (sEnd > maxManualEnd) maxManualEnd = sEnd
    }
  }

  // Build cross-cycle sleep/lock and awake-idle spans ONLY overlapping [minManualStart, maxManualEnd]
  let mergedAllSleepSpans: Array<{ start: number; end: number }> = []
  let allAwakeIdleSpans: Array<{ start: number; end: number }> = []
  let nonStudySpans: Array<{ start: number; end: number }> = []
  if (Number.isFinite(minManualStart) && Number.isFinite(maxManualEnd) && maxManualEnd > minManualStart) {
    const allSleepSpans: Array<{ start: number; end: number }> = sleepSpans.filter(
      (s) => s.end > minManualStart && s.start < maxManualEnd
    )
    const rawAllAwakeIdleSpans: Array<{ start: number; end: number }> = []
    for (const idle of idleSessions) {
      if (idle.status === 'Discarded') continue
      const startMs = idle.startTime ? Date.parse(idle.startTime) : NaN
      const endMs = idle.endTime ? Date.parse(idle.endTime) : NaN
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue
      if (endMs <= minManualStart || startMs >= maxManualEnd) continue
      const isLock = Boolean(
        (idle as { isSleep?: boolean }).isSleep ||
        (idle.context && /lock/i.test(idle.context)) ||
        (idle.notes && /lock/i.test(idle.notes))
      )
      if (isLock) {
        allSleepSpans.push({ start: startMs, end: endMs })
      } else {
        rawAllAwakeIdleSpans.push({ start: startMs, end: endMs })
      }
    }
    mergedAllSleepSpans = mergeDisjointIntervals(allSleepSpans)
    allAwakeIdleSpans = mergeDisjointIntervals(
      rawAllAwakeIdleSpans.flatMap((span) => subtractIntervals(span, mergedAllSleepSpans))
    )
    if (trackingSessions.length > 0) {
      const manualTimeline = generateEffectiveClassificationTimeline({
        sessions: trackingSessions,
        idleSessions,
        studyResources,
        overrides,
        timeRange: { startMs: minManualStart, endMs: maxManualEnd },
      })
      nonStudySpans = mergeDisjointIntervals(
        manualTimeline.intervals
          .filter((iv) => !iv.isStudy && iv.end > iv.start)
          .map((iv) => ({ start: iv.start, end: iv.end }))
      )
    }
  }

  for (const sess of studySessions) {
    if (sess.deletedAt !== null || sess.status === 'discarded' || sess.status === 'legacy_paused') continue

    const sStart = sess.startTime ? Date.parse(sess.startTime) : NaN
    const sEnd = sess.endTime ? Date.parse(sess.endTime) : NaN
    if (!Number.isFinite(sStart) || !Number.isFinite(sEnd) || sEnd <= sStart) continue

    const clampedStart = Math.max(bounds.startEpochMs, sStart)
    const clampedEnd = Math.min(bounds.endEpochMs, sEnd)
    if (clampedEnd <= clampedStart) continue

    if (sess.status === 'pending_review') {
      pendingReviewCount += 1
      pendingReviewSeconds += Math.round((clampedEnd - clampedStart) / 1000)
      continue
    }

    // Preserve explicit confirmed zero duration (never fall through to gross/unlocked duration)
    const hasExplicitDuration = typeof sess.durationSeconds === 'number' && Number.isFinite(sess.durationSeconds)
    if (hasExplicitDuration && sess.durationSeconds <= 0) {
      continue
    }

    // Subtract actual timestamped exclusions (Windows Lock/Sleep, timestamped non-Study activity, and awake idle if deducted in review) BEFORE cycle clipping
    const deductSleep = sess.review ? sess.review.deductSleep !== false : true
    const deductIdle = Boolean(sess.review?.deductIdle)
    const sessionExclusions = mergeDisjointIntervals([
      ...(deductSleep ? mergedAllSleepSpans : []),
      ...nonStudySpans,
      ...(deductIdle ? allAwakeIdleSpans : []),
    ])

    let eligiblePieces = sess.review?.eligibleSpans ?? subtractIntervals({ start: sStart, end: sEnd }, sessionExclusions)
    // Aggregate-only historical rows may contradict subsequently collected activity.
    if (!sess.review?.eligibleSpans && hasExplicitDuration &&
      eligiblePieces.reduce((ms, span) => ms + span.end - span.start, 0) < sess.durationSeconds * 1000) {
      eligiblePieces = [{ start: sStart, end: sEnd }]
    }
    const totalEligibleMs = eligiblePieces.reduce((acc, p) => acc + Math.max(0, p.end - p.start), 0)
    if (totalEligibleMs <= 0) continue

    const confirmedDurationSec = hasExplicitDuration ? sess.durationSeconds : Math.round(totalEligibleMs / 1000)
    if (confirmedDurationSec <= 0) continue

    const confirmedMs = confirmedDurationSec * 1000
    if (!sess.review?.eligibleSpans && confirmedMs !== totalEligibleMs) estimatedManualSessionIds.push(sess.id)
    const scale = confirmedMs < totalEligibleMs ? confirmedMs / totalEligibleMs : 1

    for (const piece of eligiblePieces) {
      const cStart = Math.max(bounds.startEpochMs, piece.start)
      const cEnd = Math.min(bounds.endEpochMs, piece.end)
      if (cEnd <= cStart) continue
      const pieceDurationMs = Math.round((cEnd - cStart) * scale)
      if (pieceDurationMs <= 0) continue
      rawManualIntervals.push({
        start: cStart,
        end: Math.min(cEnd, cStart + pieceDurationMs),
        title: sess.title,
      })
    }
  }

  const disjointManualIntervals = mergeDisjointIntervals(rawManualIntervals)
  const reviewedManualStudySeconds = Math.round(
    disjointManualIntervals.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000
  )

  // 5. Metric C: Total Study Time = Union(Metric A, Metric B)
  const allIntervals = [...disjointResourceIntervals, ...disjointManualIntervals]
  const unionIntervals = mergeDisjointIntervals(allIntervals)
  const totalStudySeconds = Math.round(
    unionIntervals.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000
  )

  const totalStudyMinutes = Math.round(totalStudySeconds / 60)
  const studyResourcesScreenMinutes = Math.round(studyResourcesScreenSeconds / 60)
  const reviewedManualStudyMinutes = Math.round(reviewedManualStudySeconds / 60)

  return {
    totalStudySeconds,
    totalStudyMinutes,
    totalStudyFormatted: formatMinutes(totalStudyMinutes),
    studyResourcesScreenSeconds,
    studyResourcesScreenMinutes,
    studyResourcesScreenFormatted: formatMinutes(studyResourcesScreenMinutes),
    resourceIntervals: disjointResourceIntervals,
    reviewedManualStudySeconds,
    reviewedManualStudyMinutes,
    reviewedManualStudyFormatted: formatMinutes(reviewedManualStudyMinutes),
    manualIntervals: disjointManualIntervals,
    unionIntervals,
    estimatedManualSessionIds,
    pendingReviewCount,
    pendingReviewSeconds,
  }
}

export interface CalculateSessionReviewParams {
  activeSpans?: StudySessionReview['activeSpans']
  startTime: string
  endTime: string
  grossDurationSeconds?: number
  trackingSessions: ActivitySession[]
  idleSessions: IdleSession[]
  studyResources: StudyResource[]
  deductIdle?: boolean
  deductSleep?: boolean
  offlineStudySeconds?: number
  overrides?: Record<string, ClassificationType>
}

/**
 * Calculates complete session review deductions and net study contribution for a manual session.
 */
export function calculateSessionReview({
  startTime,
  endTime,
  grossDurationSeconds: passedGrossSec,
  activeSpans,
  trackingSessions,
  idleSessions,
  studyResources,
  deductIdle = true,
  deductSleep = true,
  offlineStudySeconds = 0,
  overrides = {},
}: CalculateSessionReviewParams): StudySessionReview {
  const t0 = Date.parse(startTime)
  const t1 = Date.parse(endTime)
  const bounds = { start: t0, end: t1 }
  const active = mergeDisjointIntervals((activeSpans ?? [bounds])
    .map(s => ({ start: Math.max(t0, s.start), end: Math.min(t1, s.end) }))
    .filter(s => s.end > s.start))
  const pauses = subtractIntervals(bounds, active)
  const calculatedGross = Math.max(1, Math.round((t1 - t0) / 1000))
  const grossDurationSeconds = passedGrossSec !== undefined && passedGrossSec > 0 ? passedGrossSec : calculatedGross

  // 1. Identify Sleep / Lock intervals during session
  const sleepSpans: Array<{ start: number; end: number }> = []
  const rawAwakeIdleSpans: Array<{ start: number; end: number }> = []

  for (const idle of idleSessions) {
    if (idle.status === 'Discarded') continue
    const sStart = idle.startTime ? Date.parse(idle.startTime) : NaN
    const sEnd = idle.endTime ? Date.parse(idle.endTime) : NaN

    if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart) {
      const oStart = Math.max(t0, sStart)
      const oEnd = Math.min(t1, sEnd)
      if (oEnd > oStart) {
        const isLock = Boolean(
          (idle as { isSleep?: boolean }).isSleep ||
          (idle.context && /lock/i.test(idle.context)) ||
          (idle.notes && /lock/i.test(idle.notes))
        )
        if (isLock) {
          sleepSpans.push({ start: oStart, end: oEnd })
        } else {
          rawAwakeIdleSpans.push({ start: oStart, end: oEnd })
        }
      }
    }
  }

  // Detect sleep suspension gaps during session
  for (let i = 0; i < idleSessions.length; i++) {
    const s1 = idleSessions[i]
    const s1Start = s1.startTime ? Date.parse(s1.startTime) : NaN
    const s1End = s1.endTime ? Date.parse(s1.endTime) : NaN
    if (!Number.isFinite(s1Start) || !Number.isFinite(s1End) || s1End <= s1Start) continue

    for (let j = 0; j < idleSessions.length; j++) {
      if (i === j) continue
      const s2 = idleSessions[j]
      const s2Start = s2.startTime ? Date.parse(s2.startTime) : NaN
      const s2End = s2.endTime ? Date.parse(s2.endTime) : NaN
      if (!Number.isFinite(s2Start) || !Number.isFinite(s2End) || s2End <= s2Start) continue

      if (Math.abs(s1Start - s2Start) <= 5000 && s1End < s2End && s2End - s1End >= 60000) {
        const oStart = Math.max(t0, s1End)
        const oEnd = Math.min(t1, s2End)
        if (oEnd > oStart) {
          sleepSpans.push({ start: oStart, end: oEnd })
        }
      }
    }
  }

  const disjointSleepSpans = mergeDisjointIntervals(sleepSpans.flatMap(s => subtractIntervals(s, pauses)))
  const sleepLockedSeconds = Math.round(
    disjointSleepSpans.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000
  )

  // 2. Identify Awake Idle intervals (minus sleep spans)
  const awakeIdleSpans: Array<{ start: number; end: number }> = []
  for (const raw of rawAwakeIdleSpans) {
    awakeIdleSpans.push(...subtractIntervals(raw, [...disjointSleepSpans, ...pauses]))
  }
  const disjointAwakeIdleSpans = mergeDisjointIntervals(awakeIdleSpans)
  const awakeIdleSeconds = Math.round(
    disjointAwakeIdleSpans.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000
  )

  const appBlockers = mergeDisjointIntervals([...disjointSleepSpans, ...disjointAwakeIdleSpans, ...pauses])

  // 3. Identify Study Resources and Non-Study App activity
  const enabledStudyResourceNames = new Set(
    studyResources
      .filter((r) => r.isStudyEnabled && !r.deletedAt)
      .map((r) => r.name.toLowerCase().trim())
  )

  const nonStudyAppPieces: Array<{ start: number; end: number; name: string }> = []
  const studyResourcePieces: Array<{ start: number; end: number; name: string }> = []

  const genuineSessions = trackingSessions.filter(
    (s) => !isDesktopSession(s) && (s as any).status !== 'Discarded' && !s.deletedAt
  )

  const appSessions = genuineSessions.filter((s) => s.sourceType !== 'website' && !s.domain)
  const webSessions = genuineSessions.filter((s) => s.sourceType === 'website' || Boolean(s.domain))

  const browserNames = new Set<string>()
  for (const s of genuineSessions) {
    const norm = normalizeBrowserAppName(s.appName || '')
    if (['chrome', 'brave', 'edge', 'firefox', 'opera', 'vivaldi', 'safari', 'browser'].includes(norm)) {
      browserNames.add(norm)
    }
  }
  for (const ws of webSessions) {
    const norm = normalizeBrowserAppName(ws.appName || '')
    if (norm) browserNames.add(norm)
  }

  const nonBrowserApps = appSessions.filter(
    (s) => !browserNames.has(normalizeBrowserAppName(s.appName || ''))
  )

  // A. Non-Browser Apps
  for (const app of nonBrowserApps) {
    const appName = (app.appName || '').trim()
    const sStart = app.startTime ? Date.parse(app.startTime) : NaN
    const sEnd = app.endTime ? Date.parse(app.endTime) : NaN

    if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart) {
      const oStart = Math.max(t0, sStart)
      const oEnd = Math.min(t1, sEnd)
      if (oEnd > oStart) {
        const pieces = subtractIntervals({ start: oStart, end: oEnd }, appBlockers)
        for (const piece of pieces) {
          const boundaries = classificationHistoryService.getChangeTimestamps([appName], piece.start, piece.end)
          const segments = classificationHistoryService.splitIntervalByChangeBoundaries(piece.start, piece.end, boundaries)

          for (const seg of segments) {
            if (seg.end <= seg.start) continue
            const appAliases = resolveTargetAliases(appName).map((a) => a.toLowerCase())
            const studyRule = classificationHistoryService.getEffectiveRule('study', appName, seg.start)
            const appRule = classificationHistoryService.getEffectiveRule('app', appName, seg.start)
            const hasStudyHistory = classificationHistoryService.getHistory().some(
              (e) => (e.targetType === 'study' || e.targetType === 'app') && appAliases.includes(e.targetName.toLowerCase())
            )
            const appIntent = resolveNewestEffectiveIntent(appRule, studyRule)
            const isAppStudy = (studyRule && !studyRule.isDeleted && Boolean(studyRule.isStudy)) ||
              (appRule && !appRule.isDeleted && appRule.classification === 'Study') ||
              (getOverrideForTarget(overrides, appName) === 'Study') ||
              (!hasStudyHistory && isTargetStudyResource(enabledStudyResourceNames, appName))

            const effectiveClass =
              classificationHistoryService.getEffectiveClassification(appName, seg.start) ||
              getOverrideForTarget(overrides, appName) ||
              app.classification

            const isStudy = appIntent?.isStudy ?? (isAppStudy || (effectiveClass === 'Productive' && (app.category as string) === 'Study'))

            if (isStudy) {
              studyResourcePieces.push({ start: seg.start, end: seg.end, name: appName })
            } else {
              nonStudyAppPieces.push({ start: seg.start, end: seg.end, name: appName })
            }
          }
        }
      }
    }
  }

  // B. Browser Apps & Websites (partitioned disjointly so child website study time is never double-deducted)
  for (const bNorm of browserNames) {
    const bApps = appSessions.filter((s) => normalizeBrowserAppName(s.appName || '') === bNorm)
    const bWebs = webSessions.filter((ws) => normalizeBrowserAppName(ws.appName || '') === bNorm)

    const rawBrowserIntervals: Array<{ start: number; end: number }> = []
    for (const bApp of bApps) {
      const sStart = bApp.startTime ? Date.parse(bApp.startTime) : NaN
      const sEnd = bApp.endTime ? Date.parse(bApp.endTime) : NaN
      if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart) {
        const oStart = Math.max(t0, sStart)
        const oEnd = Math.min(t1, sEnd)
        if (oEnd > oStart) {
          rawBrowserIntervals.push(...subtractIntervals({ start: oStart, end: oEnd }, appBlockers))
        }
      }
    }

    // Extend parent coverage only where no competing foreground application was recorded.
    const otherForeground = appSessions.filter(app => normalizeBrowserAppName(app.appName || '') !== bNorm && !app.isSynthetic)
      .map(app => ({ start: Date.parse(app.startTime), end: Date.parse(app.endTime) }))
      .filter(span => span.end > t0 && span.start < t1)
    const childBlockers = mergeDisjointIntervals([...appBlockers, ...otherForeground])
    for (const bWeb of bWebs) {
      if (bWeb.isSynthetic) continue
      const wsStart = bWeb.startTime ? Date.parse(bWeb.startTime) : NaN
      const wsEnd = bWeb.endTime ? Date.parse(bWeb.endTime) : NaN
      if (Number.isFinite(wsStart) && Number.isFinite(wsEnd) && wsEnd > wsStart) {
        const oStart = Math.max(t0, wsStart)
        const oEnd = Math.min(t1, wsEnd)
        if (oEnd > oStart) {
          rawBrowserIntervals.push(...subtractIntervals({ start: oStart, end: oEnd }, childBlockers))
        }
      }
    }

    const browserIntervals = mergeDisjointIntervals(rawBrowserIntervals)
    const primaryApp = bApps[0] || bWebs[0]
    const parentAppName = (primaryApp?.appName || bNorm).trim()

    const rawWebsitePieces: Array<{ start: number; end: number; domain: string; session: ActivitySession }> = []
    for (const bWeb of bWebs) {
      const domain = (bWeb.domain || '').trim().toLowerCase()
      if (!domain) continue
      const wsStart = bWeb.startTime ? Date.parse(bWeb.startTime) : NaN
      const wsEnd = bWeb.endTime ? Date.parse(bWeb.endTime) : NaN
      if (!bWeb.isSynthetic && Number.isFinite(wsStart) && Number.isFinite(wsEnd) && wsEnd > wsStart && browserIntervals.length > 0) {
        const oStart = Math.max(t0, wsStart)
        const oEnd = Math.min(t1, wsEnd)
        if (oEnd > oStart) {
          const awakePieces = subtractIntervals({ start: oStart, end: oEnd }, appBlockers)
          for (const piece of awakePieces) {
            for (const bInt of browserIntervals) {
              const oStartPiece = Math.max(piece.start, bInt.start)
              const oEndPiece = Math.min(piece.end, bInt.end)
              if (oEndPiece > oStartPiece) {
                rawWebsitePieces.push({ start: oStartPiece, end: oEndPiece, domain, session: bWeb })
              }
            }
          }
        }
      }
    }

    const disjointWebsites = resolveDisjointWebsiteIntervals(rawWebsitePieces)
    const remainingBrowserIntervals: Array<{ start: number; end: number }> = []
    for (const bInt of browserIntervals) {
      remainingBrowserIntervals.push(...subtractIntervals(bInt, disjointWebsites))
    }

    // Classify disjoint websites
    for (const wSlice of disjointWebsites) {
      const ytMetaForBoundaries = wSlice.session?.youtubeMetadata || toYouTubeVideoMetadata(parseYouTubeUrl(wSlice.session?.url))
      const boundaryTargets = [wSlice.domain, parentAppName]
      if (ytMetaForBoundaries?.videoId) {
        const videoId = ytMetaForBoundaries.videoId.trim()
        boundaryTargets.push(`youtube:${videoId}`, `youtube:video:${videoId}`)
      }
      if (ytMetaForBoundaries?.playlistId) {
        boundaryTargets.push(`youtube:playlist:${ytMetaForBoundaries.playlistId.trim()}`)
      }
      if (ytMetaForBoundaries?.channelHandle) {
        boundaryTargets.push(`youtube:channel:${ytMetaForBoundaries.channelHandle.trim().toLowerCase()}`)
      }
      if (ytMetaForBoundaries?.channelId) {
        boundaryTargets.push(`youtube:channel:${ytMetaForBoundaries.channelId.trim()}`)
      }
      const boundaries = classificationHistoryService.getChangeTimestamps(boundaryTargets, wSlice.start, wSlice.end)
      const segments = classificationHistoryService.splitIntervalByChangeBoundaries(wSlice.start, wSlice.end, boundaries)

      for (const seg of segments) {
        if (seg.end <= seg.start) continue
        const domain = wSlice.domain
        const domStudyRule = classificationHistoryService.getEffectiveRule('study', domain, seg.start)
        const domRule = classificationHistoryService.getEffectiveRule('website', domain, seg.start)
        const domAliases = resolveTargetAliases(domain).map((a) => a.toLowerCase())
        const hasDomStudyHistory = classificationHistoryService.getHistory().some(
          (e) => (e.targetType === 'study' || e.targetType === 'website') && domAliases.includes(e.targetName.toLowerCase())
        )
        let isDomainStudy = (domStudyRule && !domStudyRule.isDeleted && Boolean(domStudyRule.isStudy)) ||
          (domRule && !domRule.isDeleted && domRule.classification === 'Study') ||
          (getOverrideForTarget(overrides, domain) === 'Study') ||
          (!hasDomStudyHistory && isTargetStudyResource(enabledStudyResourceNames, domain)) ||
          ((wSlice.session?.classification === 'Study' || (wSlice.session?.classification === 'Productive' && String(wSlice.session.category) === 'Study')))

        const parentStudyRule = classificationHistoryService.getEffectiveRule('study', parentAppName, seg.start)
        const parentAppRule = classificationHistoryService.getEffectiveRule('app', parentAppName, seg.start)
        const parentAliases = resolveTargetAliases(parentAppName).map((a) => a.toLowerCase())
        const hasParentStudyHistory = classificationHistoryService.getHistory().some(
          (e) => (e.targetType === 'study' || e.targetType === 'app') && parentAliases.includes(e.targetName.toLowerCase())
        )
        const isParentDesignatedStudy = isTargetStudyResource(enabledStudyResourceNames, parentAppName)
        const isParentStudy = resolveNewestEffectiveIntent(parentAppRule, parentStudyRule)?.isStudy ?? ((parentStudyRule && !parentStudyRule.isDeleted && Boolean(parentStudyRule.isStudy)) ||
          (parentAppRule && !parentAppRule.isDeleted && parentAppRule.classification === 'Study') ||
          (getOverrideForTarget(overrides, parentAppName) === 'Study') ||
          (!hasParentStudyHistory && isParentDesignatedStudy))

        let isExplicitNonStudy = (domStudyRule && !domStudyRule.isDeleted && !domStudyRule.isStudy) ||
          (domRule && !domRule.isDeleted && domRule.classification !== 'Study' && domRule.classification !== 'Undefined') ||
          (getOverrideForTarget(overrides, domain) !== undefined && getOverrideForTarget(overrides, domain) !== 'Study') ||
          (wSlice.session?.classification === 'Unproductive')

        let resourceLabel = domain

        // YouTube Smart Classification integration
        const isYouTube = domain === 'youtube.com' || domain === 'youtu.be' || domain.endsWith('.youtube.com')
        if (isYouTube) {
          const parsed = parseYouTubeUrl(wSlice.session?.url)
          const ytMeta = wSlice.session?.youtubeMetadata || toYouTubeVideoMetadata(parsed)
          const resolved = youtubeClassificationService.resolveVideoClassification(ytMeta, seg.start, {
            websiteClassification: (domRule?.classification as any) || wSlice.session?.classification,
            browserClassification: parentAppRule?.classification as any,
          })
          if (resolved.matchLevel === 'video' || resolved.matchLevel === 'playlist' || resolved.matchLevel === 'channel') {
            resourceLabel = resolved.matchedRule?.title || (resolved.matchedRule?.targetId ? `YouTube (${resolved.matchedRule.targetId})` : `YouTube (${resolved.matchLevel})`)
            if (resolved.isStudy) {
              isDomainStudy = true
              isExplicitNonStudy = false
            } else {
              isExplicitNonStudy = true
              isDomainStudy = false
            }
          }
        }

        const isStudy = isDomainStudy || (isParentStudy && !isExplicitNonStudy)

        if (isStudy) {
          studyResourcePieces.push({ start: seg.start, end: seg.end, name: resourceLabel })
        } else {
          nonStudyAppPieces.push({ start: seg.start, end: seg.end, name: resourceLabel })
        }
      }
    }

    // Classify remaining browser intervals (where no child website was active)
    for (const bSlice of remainingBrowserIntervals) {
      const boundaries = classificationHistoryService.getChangeTimestamps([parentAppName], bSlice.start, bSlice.end)
      const segments = classificationHistoryService.splitIntervalByChangeBoundaries(bSlice.start, bSlice.end, boundaries)

      for (const seg of segments) {
        if (seg.end <= seg.start) continue
        const parentStudyRule = classificationHistoryService.getEffectiveRule('study', parentAppName, seg.start)
        const parentAppRule = classificationHistoryService.getEffectiveRule('app', parentAppName, seg.start)
        const parentAliases = resolveTargetAliases(parentAppName).map((a) => a.toLowerCase())
        const hasParentStudyHistory = classificationHistoryService.getHistory().some(
          (e) => (e.targetType === 'study' || e.targetType === 'app') && parentAliases.includes(e.targetName.toLowerCase())
        )
        const isParentDesignatedStudy = isTargetStudyResource(enabledStudyResourceNames, parentAppName)
        const isParentStudy = resolveNewestEffectiveIntent(parentAppRule, parentStudyRule)?.isStudy ?? ((parentStudyRule && !parentStudyRule.isDeleted && Boolean(parentStudyRule.isStudy)) ||
          (parentAppRule && !parentAppRule.isDeleted && parentAppRule.classification === 'Study') ||
          (getOverrideForTarget(overrides, parentAppName) === 'Study') ||
          (!hasParentStudyHistory && isParentDesignatedStudy))

        if (isParentStudy) {
          studyResourcePieces.push({ start: seg.start, end: seg.end, name: parentAppName })
        } else {
          nonStudyAppPieces.push({ start: seg.start, end: seg.end, name: parentAppName })
        }
      }
    }
  }

  // Disjoint non-study app spans
  const disjointNonStudySpans = mergeDisjointIntervals(nonStudyAppPieces)
  const nonStudyAppSeconds = Math.round(
    disjointNonStudySpans.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000
  )

  // Disjoint study resource spans
  const disjointStudyResourceSpans = mergeDisjointIntervals(studyResourcePieces)
  const resourceOverlapSeconds = Math.round(
    disjointStudyResourceSpans.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000
  )

  // 4. Calculate Top Non-Study Apps & Top Study Resources (merged disjointly per distinct app/domain)
  const nonStudyByApp = new Map<string, Array<{ start: number; end: number }>>()
  for (const piece of nonStudyAppPieces) {
    const displayName = (piece.name.includes('.') && !piece.name.endsWith('.exe')) || piece.name.includes(' ')
      ? piece.name
      : formatFriendlyAppName(piece.name)
    if (!nonStudyByApp.has(displayName)) {
      nonStudyByApp.set(displayName, [])
    }
    nonStudyByApp.get(displayName)!.push({ start: piece.start, end: piece.end })
  }
  const topNonStudyApps = Array.from(nonStudyByApp.entries())
    .map(([name, pieces]) => {
      const merged = mergeDisjointIntervals(pieces)
      const seconds = Math.round(merged.reduce((acc, p) => acc + (p.end - p.start), 0) / 1000)
      return { name, seconds }
    })
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 5)

  const studyByResource = new Map<string, Array<{ start: number; end: number }>>()
  for (const piece of studyResourcePieces) {
    const displayName = (piece.name.includes('.') && !piece.name.endsWith('.exe')) || piece.name.includes(' ')
      ? piece.name
      : formatFriendlyAppName(piece.name)
    if (!studyByResource.has(displayName)) {
      studyByResource.set(displayName, [])
    }
    studyByResource.get(displayName)!.push({ start: piece.start, end: piece.end })
  }
  const topStudyResources = Array.from(studyByResource.entries())
    .map(([name, pieces]) => {
      const merged = mergeDisjointIntervals(pieces)
      const seconds = Math.round(merged.reduce((acc, p) => acc + (p.end - p.start), 0) / 1000)
      return { name, seconds }
    })
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 5)

  // 5. Unattributed time and transition gap detection
  const accountedSeconds = sleepLockedSeconds + awakeIdleSeconds + nonStudyAppSeconds + resourceOverlapSeconds
  const unattributedSeconds = Math.max(0, grossDurationSeconds - accountedSeconds)

  // Identify window transition gaps (micro-gaps between active computer sessions <= 15s)
  // These represent OS window switching and focus transitions, NEVER intentional study.
  const transitions: Array<{ start: number; end: number }> = []
  let transitionGapSeconds = 0
  if (genuineSessions.length > 0) {
    const allSpans: Array<{ start: number; end: number }> = [...pauses]
    for (const sess of genuineSessions) {
      const sStart = sess.startTime ? Date.parse(sess.startTime) : NaN
      const sEnd = sess.endTime ? Date.parse(sess.endTime) : NaN
      if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart) {
        allSpans.push({ start: Math.max(t0, sStart), end: Math.min(t1, sEnd) })
      }
    }
    for (const idle of idleSessions) {
      if (idle.status === 'Discarded') continue
      const sStart = idle.startTime ? Date.parse(idle.startTime) : NaN
      const sEnd = idle.endTime ? Date.parse(idle.endTime) : NaN
      if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart) {
        allSpans.push({ start: Math.max(t0, sStart), end: Math.min(t1, sEnd) })
      }
    }
    const mergedCovered = mergeDisjointIntervals(allSpans)
    let transMs = 0
    let curr = t0
    for (const m of mergedCovered) {
      if (m.start > curr) {
        const gap = m.start - curr
        if (gap <= 15000) {
          transitions.push({ start: curr, end: m.start })
          transMs += gap
        }
      }
      curr = Math.max(curr, m.end)
    }
    if (curr < t1) {
      const gap = t1 - curr
      if (gap <= 15000) {
        transitions.push({ start: curr, end: t1 })
        transMs += gap
      }
    }
    // If raw unattributed gap is small (<= 15s), it represents transition gaps and integer rounding
    if (unattributedSeconds > 0 && unattributedSeconds <= 15) {
      transitionGapSeconds = unattributedSeconds
    } else {
      transitionGapSeconds = Math.round(transMs / 1000)
    }
  }

  // 6. Net Manual Contribution Calculation
  // Non-study apps are automatically deducted. Idle & sleep are deducted according to user choices.
  // Unattributed window transition time is strictly deducted and NEVER credited as Study.
  const deductedIdleSec = deductIdle ? awakeIdleSeconds : 0
  const deductedSleepSec = deductSleep ? sleepLockedSeconds : 0
  const totalDeductionsSec = nonStudyAppSeconds + deductedIdleSec + deductedSleepSec + transitionGapSeconds

  const eligibleBaseSec = Math.max(0, grossDurationSeconds - totalDeductionsSec)
  const safeOfflineStudySec = Math.max(0, Math.min(deductedIdleSec + deductedSleepSec, offlineStudySeconds))

  const netContributionSeconds = Math.max(
    0,
    Math.min(grossDurationSeconds, eligibleBaseSec + safeOfflineStudySec)
  )

  // 7. Increment to authoritative Total Study Time (accounting for existing resource overlap)
  // Time already covered by Study Resources is not incremented again
  const totalStudyIncrementSeconds = Math.max(0, netContributionSeconds - resourceOverlapSeconds)

  const deductedRest = mergeDisjointIntervals([
    ...(deductIdle ? disjointAwakeIdleSpans : []), ...(deductSleep ? disjointSleepSpans : []),
  ])
  let creditMs = safeOfflineStudySec * 1000
  const restExclusions = deductedRest.map(span => {
    const restored = Math.min(creditMs, span.end - span.start)
    creditMs -= restored
    return { start: span.start + restored, end: span.end }
  })
  const exclusions = mergeDisjointIntervals([...restExclusions, ...disjointNonStudySpans, ...transitions])
  const eligibleSpans = active.flatMap(span => subtractIntervals(span, exclusions))
  return {
    activeSpans: active,
    eligibleSpans,
    grossDurationSeconds,
    nonStudyAppSeconds,
    awakeIdleSeconds,
    sleepLockedSeconds,
    resourceOverlapSeconds,
    unattributedSeconds,
    transitionGapSeconds,
    deductIdle,
    deductSleep,
    offlineStudySeconds: safeOfflineStudySec,
    netContributionSeconds,
    totalStudyIncrementSeconds,
    topNonStudyApps,
    topStudyResources,
    confirmed: false,
  }
}
