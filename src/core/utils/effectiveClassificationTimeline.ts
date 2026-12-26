/**
 * DAYBIT — Authoritative Effective Classification Timeline Engine
 *
 * Implements the cross-system net classification accounting contract:
 * 1. Core Invariant: Every eligible screen-time instant has exactly one effective classification category.
 * 2. Net Effective Intervals: All category-based metrics and deductions use NET EFFECTIVE CLASSIFIED INTERVALS,
 *    never independently summed gross parent application, website, or video durations.
 * 3. 3-Tier Precedence: Grandchild (Video/URL Rule) -> Child (Website Domain Rule) -> Parent (Application Rule).
 * 4. Subset Website Principle: Website duration is strictly a subset of its verified parent application/browser
 *    active time, and child video duration is strictly a subset of website active time.
 * 5. Single Source of Truth: Reused across Study Session Review, Study Metrics A/B/C, Productivity Distribution,
 *    Daily Summaries, and Reports with zero double-counting.
 */

import type {
  ActivitySession,
  ClassificationType,
  IdleSession,
  Period,
  StudyResource,
  StudySession,
} from '../models'
import {
  type CycleConfig,
  getPeriodCycleBounds,
  subtractIntervals,
  isSyntheticAggregate,
} from './cycle'
import {
  normalizeBrowserAppName,
  getSessionsForDatePeriod,
  getIdleSessionsForDatePeriod,
} from '../services/mock/mockTrackingService'
import { isDesktopSession } from './screenTimeAccounting'
import { classificationHistoryService } from '../services/classificationHistoryService'
import {
  getOverrideForTarget,
  isTargetStudyResource,
  resolveTargetAliases,
} from './targetAliases'
import { formatFriendlyAppName } from '../desktop/desktopBridge'
import { parseYouTubeUrl, type YouTubeParsedMetadata } from './youtubeParser'
import { youtubeClassificationService } from '../services/youtubeClassificationService'
import type { YouTubeVideoMetadata } from '../models/youtubeClassification.model'

function toYouTubeVideoMetadata(parsed: YouTubeParsedMetadata | null): YouTubeVideoMetadata | undefined {
  if (!parsed || (!parsed.videoId && !parsed.playlistId && !parsed.channelId)) return undefined
  // A URL ?list= parameter on a watch URL alone is not proof of playlist membership
  const safePlaylistId = parsed.videoId ? undefined : (parsed.playlistId || undefined)
  if (!parsed.videoId && !safePlaylistId && !parsed.channelId) return undefined
  return {
    videoId: parsed.videoId || undefined,
    playlistId: safePlaylistId,
    channelId: parsed.channelId || undefined,
  }
}

export type ProductivityCategory = 'study' | 'productive' | 'unproductive' | 'other'

export interface EffectiveClassificationInterval {
  start: number // Epoch ms
  end: number // Epoch ms
  durationSeconds: number // (end - start) / 1000

  // Authoritative dynamic classifications
  classification: ClassificationType // 'Study' | 'Productive' | 'Unproductive' | 'Neutral' | 'Ambiguous' | 'Undefined'
  category: ProductivityCategory // 4-way productivity bucket
  isStudy: boolean // True if this interval is an eligible Authoritative Study Resource

  // Provenance & Target hierarchy
  targetName: string // Most specific target (e.g. "YouTube (dQw4w9WgXcQ)", "goclasses.in", "Google Chrome")
  appName: string // Root application name
  domain?: string // Child website domain
  url?: string // Grandchild URL
  videoId?: string // Video ID
  playlistId?: string // Playlist ID
  channelId?: string // Channel ID
  matchLevel?: 'video' | 'playlist' | 'channel' | 'website_youtube' | 'website' | 'browser_default' | 'app' | 'unclassified'
  ruleSource?: string // Human-readable attribution source (matched rule title/target/domain/app)
  hierarchyLevel: 'video' | 'website' | 'app'
  sourceSessionId?: string
}

export interface EffectiveTimelineResult {
  // Ordered, mutually exclusive net classified intervals
  intervals: EffectiveClassificationInterval[]

  // Active screen time union (excluding sleep & awake idle)
  activeAppIntervals: Array<{ start: number; end: number }>
  activeAppSeconds: number

  // Idle & Sleep blockers
  sleepSpans: Array<{ start: number; end: number }>
  sleepLockedSeconds: number
  awakeIdleSpans: Array<{ start: number; end: number }>
  awakeIdleSeconds: number

  // Categorized subsets (with disjoint union durations)
  studyResourceIntervals: EffectiveClassificationInterval[]
  studyResourceSeconds: number
  nonStudyIntervals: EffectiveClassificationInterval[]
  nonStudySeconds: number

  // 4-category net duration summaries
  categorySeconds: Record<ProductivityCategory, number>
}

export interface GenerateTimelineParams {
  sessions: ActivitySession[]
  idleSessions?: IdleSession[]
  studyResources?: StudyResource[]
  overrides?: Record<string, ClassificationType>
  timeRange?: { startMs: number; endMs: number }
  selectedDate?: Date
  period?: Period
  cycleConfig?: CycleConfig
  verifiedStudyIntervals?: Array<{ start: number; end: number }>
}

/**
 * Merges overlapping intervals into a list of sorted, mutually exclusive intervals.
 */
export function mergeDisjointIntervals(
  intervals: Array<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  if (intervals.length <= 1) {
    return intervals.map((i) => ({ start: i.start, end: i.end }))
  }
  const sorted = [...intervals].filter((i) => i.end > i.start).sort((a, b) => a.start - b.start)
  if (sorted.length <= 1) {
    return sorted.map((i) => ({ start: i.start, end: i.end }))
  }
  const merged: Array<{ start: number; end: number }> = [{ start: sorted[0].start, end: sorted[0].end }]

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]
    const last = merged[merged.length - 1]
    if (cur.start <= last.end) {
      last.end = Math.max(last.end, cur.end)
    } else {
      merged.push({ start: cur.start, end: cur.end })
    }
  }
  return merged
}

/**
 * Resolves overlapping child website intervals into mutually exclusive intervals.
 * Prioritizes sessions with specific URLs/videos over generic domain sessions,
 * and latest start timestamp for concurrent foreground tab activity.
 */
export function resolveDisjointWebsiteIntervals(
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
      // Pick the most specific covering session (video URL over generic domain), then latest start
      const chosen = covering.reduce((best, cur) => {
        const curHasUrl = Boolean(cur.session?.url || (cur.session as any)?.youtubeMetadata?.videoId)
        const bestHasUrl = Boolean(best.session?.url || (best.session as any)?.youtubeMetadata?.videoId)
        if (curHasUrl && !bestHasUrl) return cur
        if (!curHasUrl && bestHasUrl) return best
        return cur.start >= best.start ? cur : best
      }, covering[0])

      const last = result[result.length - 1]
      if (
        last &&
        last.domain === chosen.domain &&
        last.session?.id === chosen.session?.id &&
        last.session?.url === chosen.session?.url &&
        last.end === segStart
      ) {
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

function getCombinedChangeBoundaries(
  names: string[],
  start: number,
  end: number,
  verifiedStudyIntervals: Array<{ start: number; end: number }> = []
): number[] {
  const historyBoundaries = classificationHistoryService.getChangeTimestamps(names, start, end)
  const studyBoundaries = verifiedStudyIntervals
    .flatMap((v) => [v.start, v.end])
    .filter((t) => t > start && t < end)
  return Array.from(new Set([...historyBoundaries, ...studyBoundaries])).sort((a, b) => a - b)
}

function toEffectiveEpochMs(effectiveFrom: string | number): number {
  if (typeof effectiveFrom === 'number') return effectiveFrom
  const parsed = Date.parse(effectiveFrom)
  return Number.isFinite(parsed) ? parsed : 0
}

export function resolveNewestEffectiveIntent(
  primaryRule: { classification: ClassificationType; isStudy?: boolean; effectiveFrom: string | number; isDeleted?: boolean } | null | undefined,
  studyRule: { classification: ClassificationType; isStudy?: boolean; effectiveFrom: string | number; isDeleted?: boolean } | null | undefined
): { classification: ClassificationType; isStudy: boolean } | null {
  const hasPrimary = Boolean(primaryRule && !primaryRule.isDeleted)
  const hasStudy = Boolean(studyRule && !studyRule.isDeleted)
  if (!hasPrimary && !hasStudy) return null
  if (hasPrimary && !hasStudy && primaryRule) {
    const isStudy = primaryRule.classification === 'Study' || Boolean(primaryRule.isStudy)
    return { classification: isStudy ? 'Study' : primaryRule.classification, isStudy }
  }
  if (!hasPrimary && hasStudy && studyRule) {
    const isStudy = Boolean(studyRule.isStudy) || studyRule.classification === 'Study'
    return { classification: isStudy ? 'Study' : (studyRule.classification || 'Neutral'), isStudy }
  }
  // Both exist and are non-deleted: newest effectiveFrom wins (tie favors primaryRule)
  if (primaryRule && studyRule) {
    if (toEffectiveEpochMs(studyRule.effectiveFrom) > toEffectiveEpochMs(primaryRule.effectiveFrom)) {
      const isStudy = Boolean(studyRule.isStudy) || studyRule.classification === 'Study'
      return { classification: isStudy ? 'Study' : (studyRule.classification || 'Neutral'), isStudy }
    }
    const isStudy = primaryRule.classification === 'Study' || Boolean(primaryRule.isStudy)
    return { classification: isStudy ? 'Study' : primaryRule.classification, isStudy }
  }
  return null
}

/**
 * Resolves the dynamic classification, productivity category, and Study status for a specific target instant.
 */
function resolveInstantClassification({
  appName,
  domain,
  session,
  parentSession,
  timestamp,
  studyResourceNames,
  overrides,
  verifiedStudyIntervals = [],
}: {
  appName: string
  domain?: string
  session?: ActivitySession
  parentSession?: ActivitySession
  timestamp: number
  studyResourceNames: Set<string>
  overrides?: Record<string, ClassificationType>
  verifiedStudyIntervals?: Array<{ start: number; end: number }>
}): {
  classification: ClassificationType
  category: ProductivityCategory
  isStudy: boolean
  targetName: string
  hierarchyLevel: 'video' | 'website' | 'app'
  matchLevel?: 'video' | 'playlist' | 'channel' | 'website_youtube' | 'website' | 'browser_default' | 'app' | 'unclassified'
  ruleSource?: string
  videoId?: string
  playlistId?: string
  channelId?: string
  url?: string
} {
  const isCoveredByStudyTimer = false && verifiedStudyIntervals.some(
    (i) => timestamp >= i.start && timestamp < i.end
  )
  // 1. Level 3: Specific Video / URL Rule (Most Specific)
  const sessionUrl = session?.url
  const ytMeta = session?.youtubeMetadata || toYouTubeVideoMetadata(parseYouTubeUrl(sessionUrl))
  const isYouTubeDomain = domain === 'youtube.com' || domain === 'youtu.be' || (domain && domain.endsWith('.youtube.com'))
  const isIncognitoSession = Boolean((session as any)?.isIncognito)
  const allowYouTubeMetadataDisplay = youtubeClassificationService.isTrackingPermitted() && !isIncognitoSession
  const domOverride = domain ? getOverrideForTarget(overrides, domain) : undefined
  const domRuleForYt = domain ? classificationHistoryService.getEffectiveRule('website', domain, timestamp) : undefined
  const parentAppRuleForYt = classificationHistoryService.getEffectiveRule('app', appName, timestamp)
  const parentOverrideForYt = getOverrideForTarget(overrides, appName)

  if (isYouTubeDomain && (ytMeta?.videoId || ytMeta?.playlistId || ytMeta?.channelId || sessionUrl)) {
    const resolved = youtubeClassificationService.resolveVideoClassification(ytMeta, timestamp, {
      websiteClassification: domOverride || ((domRuleForYt && !domRuleForYt.isDeleted) ? (domRuleForYt.classification as any) : undefined) || session?.classification,
      browserClassification: parentOverrideForYt || ((parentAppRuleForYt && !parentAppRuleForYt.isDeleted) ? (parentAppRuleForYt.classification as any) : undefined) || parentSession?.classification as any,
      isIncognito: isIncognitoSession,
    })

    if (resolved.matchLevel === 'video' || resolved.matchLevel === 'playlist' || resolved.matchLevel === 'channel') {
      const vId = allowYouTubeMetadataDisplay ? (ytMeta?.videoId || (resolved.matchLevel === 'video' ? resolved.matchedRule?.targetId : undefined)) : undefined
      const plId = allowYouTubeMetadataDisplay ? (ytMeta?.playlistId || (resolved.matchLevel === 'playlist' ? resolved.matchedRule?.targetId : undefined)) : undefined
      const chId = allowYouTubeMetadataDisplay ? (ytMeta?.channelId || (resolved.matchLevel === 'channel' ? resolved.matchedRule?.targetId : undefined)) : undefined
      const targetName = resolved.matchedRule?.title || (vId ? `YouTube (${vId})` : plId ? `YouTube Playlist (${plId})` : chId ? `YouTube Channel (${chId})` : `YouTube (${resolved.matchLevel})`)
      const isStudy = resolved.isStudy || resolved.classification === 'Study'
      const classification: ClassificationType = isStudy ? 'Study' : (resolved.classification || 'Neutral')

      let category: ProductivityCategory
      if (isStudy || classification === 'Study') {
        category = 'study'
      } else if (classification === 'Productive') {
        category = 'productive'
      } else if (classification === 'Unproductive') {
        category = 'unproductive'
      } else {
        category = 'other'
      }

      let effIsStudy = isStudy
      let effClassification = classification
      if (isCoveredByStudyTimer && category !== 'unproductive') {
        effIsStudy = true
        effClassification = 'Study'
        category = 'study'
      }

      return {
        classification: effClassification,
        category,
        isStudy: effIsStudy,
        targetName,
        hierarchyLevel: 'video',
        matchLevel: resolved.matchLevel,
        ruleSource: resolved.matchedRule?.title || `${resolved.matchLevel}:${resolved.matchedRule?.targetId || ''}`,
        videoId: vId,
        playlistId: plId,
        channelId: chId,
        url: allowYouTubeMetadataDisplay ? (sessionUrl || undefined) : undefined,
      }
    }
  }

  // 2. Level 2: Child Website Domain Rule
  if (domain) {
    const cleanDomain = domain.trim().toLowerCase()
    const domStudyRule = classificationHistoryService.getEffectiveRule('study', cleanDomain, timestamp)
    const domRule = classificationHistoryService.getEffectiveRule('website', cleanDomain, timestamp)
    const domOverride = getOverrideForTarget(overrides, cleanDomain)

    const isDomDesignated = isTargetStudyResource(studyResourceNames, cleanDomain)

    // Domain Study status (newest effective-dated intent wins; flat overrides only when no prior history exists)
    const newestDomIntent = resolveNewestEffectiveIntent(domRule, domStudyRule)
    const hasDomHistory = Boolean(newestDomIntent)
    const hasPriorDomHistory =
      classificationHistoryService.getHistory('study', cleanDomain).length > 0 ||
      classificationHistoryService.getHistory('website', cleanDomain).length > 0
    const allowFlatDomFallback = !hasDomHistory && !hasPriorDomHistory
    let isDomainStudy = newestDomIntent
      ? newestDomIntent.isStudy
      : (allowFlatDomFallback && (domOverride === 'Study' || isDomDesignated)) ||
        (!hasDomHistory && (session?.classification === 'Study' || (session?.category as string) === 'Study'))

    // Domain explicit Non-Study status
    let isExplicitNonStudy = newestDomIntent
      ? (!newestDomIntent.isStudy && newestDomIntent.classification !== 'Undefined')
      : (allowFlatDomFallback && domOverride !== undefined && domOverride !== 'Study') ||
        (!hasDomHistory && session?.classification === 'Unproductive')

    // Parent Browser Study status (fallback)
    const parentStudyRule = classificationHistoryService.getEffectiveRule('study', appName, timestamp)
    const parentAppRule = classificationHistoryService.getEffectiveRule('app', appName, timestamp)
    const isParentDesignated = isTargetStudyResource(studyResourceNames, appName)
    const parentOverride = getOverrideForTarget(overrides, appName)

    const newestParentIntent = resolveNewestEffectiveIntent(parentAppRule, parentStudyRule)
    const hasParentHistory = Boolean(newestParentIntent)
    const isParentStudy = newestParentIntent
      ? newestParentIntent.isStudy
      : (!hasParentHistory && (parentOverride === 'Study' || isParentDesignated))

    const parentEffectiveClass =
      (newestParentIntent ? newestParentIntent.classification : undefined) ||
      parentOverride ||
      parentSession?.classification ||
      'Neutral'

    // Final website study determination
    const isStudy = isDomainStudy || (isParentStudy && !isExplicitNonStudy)

    let classification: ClassificationType
    if (domRule && !domRule.isDeleted) {
      classification = domRule.classification
    } else if (domOverride) {
      classification = domOverride
    } else if (session?.classification && session.classification !== 'Undefined') {
      classification = session.classification
    } else {
      classification = parentEffectiveClass
    }

    if (isStudy) {
      classification = 'Study'
    }

    let category: ProductivityCategory
    if (isStudy || classification === 'Study') {
      category = 'study'
    } else if (classification === 'Productive') {
      category = 'productive'
    } else if (classification === 'Unproductive') {
      category = 'unproductive'
    } else {
      category = 'other'
    }

    let effIsStudy = isStudy
    let effClassification = classification
    if (isCoveredByStudyTimer && category !== 'unproductive') {
      effIsStudy = true
      effClassification = 'Study'
      category = 'study'
    }

    return {
      classification: effClassification,
      category,
      isStudy: effIsStudy,
      targetName: cleanDomain,
      hierarchyLevel: 'website',
      matchLevel: (domOverride || (domRule && !domRule.isDeleted)) ? 'website' : 'browser_default',
      ruleSource: domOverride
        ? `Website rule (${cleanDomain})`
        : (domRule && !domRule.isDeleted)
          ? `Website rule (${cleanDomain})`
          : `Inherited (${appName})`,
      videoId: isYouTubeDomain && allowYouTubeMetadataDisplay ? ytMeta?.videoId : undefined,
      playlistId: isYouTubeDomain && allowYouTubeMetadataDisplay ? ytMeta?.playlistId : undefined,
      channelId: isYouTubeDomain && allowYouTubeMetadataDisplay ? ytMeta?.channelId : undefined,
      url: allowYouTubeMetadataDisplay ? (sessionUrl || undefined) : undefined,
    }
  }

  // 3. Level 1: Parent Application Rule
  const appStudyRule = classificationHistoryService.getEffectiveRule('study', appName, timestamp)
  const appRule = classificationHistoryService.getEffectiveRule('app', appName, timestamp)
  const appOverride = getOverrideForTarget(overrides, appName)
  const isAppDesignated = isTargetStudyResource(studyResourceNames, appName)

  const newestAppIntent = resolveNewestEffectiveIntent(appRule, appStudyRule)
  const hasAppHistory = Boolean(newestAppIntent)
  const hasPriorAppHistory =
    classificationHistoryService.getHistory('study', appName).length > 0 ||
    classificationHistoryService.getHistory('app', appName).length > 0
  const allowFlatAppFallback = !hasAppHistory && !hasPriorAppHistory
  const isStudy = newestAppIntent
    ? newestAppIntent.isStudy
    : (allowFlatAppFallback && (appOverride === 'Study' || isAppDesignated)) ||
      (!hasAppHistory && (session?.classification === 'Study' || (session?.category as string) === 'Study'))

  let classification: ClassificationType
  if (newestAppIntent) {
    classification = newestAppIntent.classification
  } else if (allowFlatAppFallback && appOverride) {
    classification = appOverride
  } else if (session?.classification && session.classification !== 'Undefined') {
    classification = session.classification
  } else {
    classification = isStudy ? 'Study' : 'Neutral'
  }

  if (isStudy) {
    classification = 'Study'
  }

  let category: ProductivityCategory
  if (isStudy || classification === 'Study') {
    category = 'study'
  } else if (classification === 'Productive') {
    category = 'productive'
  } else if (classification === 'Unproductive') {
    category = 'unproductive'
  } else {
    category = 'other'
  }

  let effIsStudy = isStudy
  let effClassification = classification
  if (isCoveredByStudyTimer && category !== 'unproductive') {
    effIsStudy = true
    effClassification = 'Study'
    category = 'study'
  }

  return {
    classification: effClassification,
    category,
    isStudy: effIsStudy,
    targetName: appName,
    hierarchyLevel: 'app',
    matchLevel: 'app',
    ruleSource: (appOverride || (appRule && !appRule.isDeleted)) ? `App rule (${appName})` : `Default (${appName})`,
    url: sessionUrl || undefined,
  }
}

/**
 * Produces the authoritative, reusable net effective classification timeline.
 * Every eligible screen-time instant receives exactly one dynamic classification.
 */
export function generateEffectiveClassificationTimeline({
  sessions,
  idleSessions = [],
  studyResources = [],
  overrides = {},
  timeRange,
  selectedDate,
  period,
  cycleConfig,
  verifiedStudyIntervals = [],
}: GenerateTimelineParams): EffectiveTimelineResult {
  // 1. Filter sessions by date period if requested
  const rawSessions = (selectedDate && period && cycleConfig)
    ? getSessionsForDatePeriod(sessions, selectedDate, period, cycleConfig)
    : sessions

  const rawIdle = (selectedDate && period && cycleConfig)
    ? getIdleSessionsForDatePeriod(idleSessions, selectedDate, period, cycleConfig)
    : idleSessions

  const clampStart = timeRange?.startMs ?? -Infinity
  const clampEnd = timeRange?.endMs ?? Infinity

  // 2. Identify Sleep & Awake Idle blockers
  const rawSleepSpans: Array<{ start: number; end: number }> = []
  const rawAwakeIdleSpans: Array<{ start: number; end: number }> = []

  for (const idle of rawIdle) {
    if (idle.status === 'Discarded') continue
    const startMs = idle.startTime ? Date.parse(idle.startTime) : NaN
    const endMs = idle.endTime ? Date.parse(idle.endTime) : NaN

    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const oStart = Math.max(clampStart, startMs)
      const oEnd = Math.min(clampEnd, endMs)
      if (oEnd > oStart) {
        const isLock = Boolean(
          (idle.context && /lock/i.test(idle.context)) ||
          (idle.notes && /lock/i.test(idle.notes))
        )
        if (isLock) {
          rawSleepSpans.push({ start: oStart, end: oEnd })
        } else {
          rawAwakeIdleSpans.push({ start: oStart, end: oEnd })
        }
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
        const oStart = Math.max(clampStart, s1End)
        const oEnd = Math.min(clampEnd, s2End)
        if (oEnd > oStart) {
          rawSleepSpans.push({ start: oStart, end: oEnd })
        }
      }
    }
  }

  const sleepSpans = mergeDisjointIntervals(rawSleepSpans)
  const sleepLockedSeconds = Math.round(sleepSpans.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000)

  const unblockedAwakeIdle: Array<{ start: number; end: number }> = []
  for (const raw of rawAwakeIdleSpans) {
    unblockedAwakeIdle.push(...subtractIntervals(raw, sleepSpans))
  }
  const awakeIdleSpans = mergeDisjointIntervals(unblockedAwakeIdle)
  const awakeIdleSeconds = Math.round(awakeIdleSpans.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000)

  const appBlockers = [...sleepSpans, ...awakeIdleSpans]

  // 3. Separate genuine application sessions
  const studyResourceNames = new Set(
    studyResources
      .filter((r) => r.isStudyEnabled && !r.deletedAt)
      .map((r) => r.name.toLowerCase().trim())
  )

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

  const rawEffectiveIntervals: EffectiveClassificationInterval[] = []
  const syntheticAggregateTotals = {
    activeSeconds: 0,
    studySeconds: 0,
    nonStudySeconds: 0,
    categorySeconds: { study: 0, productive: 0, unproductive: 0, other: 0 } as Record<ProductivityCategory, number>,
  }

  // A. Process Non-Browser Applications
  for (const app of nonBrowserApps) {
    const appName = (app.appName || '').trim()
    if (isSyntheticAggregate(app)) {
      const aggSec = Math.max(0, Math.round(app.durationSeconds || 0))
      if (aggSec > 0) {
        const evalTs = Math.floor((clampStart + clampEnd) / 2)
        const resolved = resolveInstantClassification({
          appName,
          session: app,
          timestamp: evalTs,
          studyResourceNames,
          overrides,
          verifiedStudyIntervals,
        })
        syntheticAggregateTotals.activeSeconds += aggSec
        syntheticAggregateTotals.categorySeconds[resolved.category] += aggSec
        if (resolved.isStudy) {
          syntheticAggregateTotals.studySeconds += aggSec
        } else {
          syntheticAggregateTotals.nonStudySeconds += aggSec
        }
      }
      continue
    }
    const sStart = app.startTime ? Date.parse(app.startTime) : NaN
    const rawEnd = app.endTime ? Date.parse(app.endTime) : NaN
    const sEnd = (Number.isFinite(sStart) && Number.isFinite(rawEnd) && app.durationSeconds > 0 && (rawEnd - sStart) > app.durationSeconds * 1000 + 1000)
      ? sStart + app.durationSeconds * 1000
      : rawEnd

    if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart) {
      const oStart = Math.max(clampStart, sStart)
      const oEnd = Math.min(clampEnd, sEnd)
      if (oEnd > oStart) {
        const pieces = subtractIntervals({ start: oStart, end: oEnd }, appBlockers)
        for (const piece of pieces) {
          const boundaries = getCombinedChangeBoundaries([appName], piece.start, piece.end, verifiedStudyIntervals)
          const segments = classificationHistoryService.splitIntervalByChangeBoundaries(piece.start, piece.end, boundaries)

          for (const seg of segments) {
            if (seg.end <= seg.start) continue
            const resolved = resolveInstantClassification({
              appName,
              session: app,
              timestamp: seg.start,
              studyResourceNames,
              overrides,
              verifiedStudyIntervals,
            })

            rawEffectiveIntervals.push({
              start: seg.start,
              end: seg.end,
              durationSeconds: Math.round((seg.end - seg.start) / 1000),
              classification: resolved.classification,
              category: resolved.category,
              isStudy: resolved.isStudy,
              targetName: resolved.targetName,
              appName,
              hierarchyLevel: 'app',
              sourceSessionId: app.id,
            })
          }
        }
      }
    }
  }

  // B. Process Browser Applications and their Associated Websites / Videos
  for (const bNorm of browserNames) {
    const bApps = appSessions.filter((s) => normalizeBrowserAppName(s.appName || '') === bNorm)
    const bWebs = webSessions.filter((ws) => normalizeBrowserAppName(ws.appName || '') === bNorm)

    const rawBrowserIntervals: Array<{ start: number; end: number }> = []
    for (const bApp of bApps) {
      const sStart = bApp.startTime ? Date.parse(bApp.startTime) : NaN
      const sEnd = bApp.endTime ? Date.parse(bApp.endTime) : NaN
      if (Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > sStart) {
        const oStart = Math.max(clampStart, sStart)
        const oEnd = Math.min(clampEnd, sEnd)
        if (oEnd > oStart) {
          rawBrowserIntervals.push(...subtractIntervals({ start: oStart, end: oEnd }, appBlockers))
        }
      }
    }

    // Synthesize parent browser intervals if extension-only tracking exists
    if (rawBrowserIntervals.length === 0 && bWebs.length > 0) {
      for (const bWeb of bWebs) {
        if (bWeb.isSynthetic) continue
        const wsStart = bWeb.startTime ? Date.parse(bWeb.startTime) : NaN
        const wsEnd = bWeb.endTime ? Date.parse(bWeb.endTime) : NaN
        if (Number.isFinite(wsStart) && Number.isFinite(wsEnd) && wsEnd > wsStart) {
          const oStart = Math.max(clampStart, wsStart)
          const oEnd = Math.min(clampEnd, wsEnd)
          if (oEnd > oStart) {
            rawBrowserIntervals.push(...subtractIntervals({ start: oStart, end: oEnd }, appBlockers))
          }
        }
      }
    }

    const browserIntervals = mergeDisjointIntervals(rawBrowserIntervals)
    const primaryApp = bApps[0] || bWebs[0]
    const parentAppName = (primaryApp?.appName || bNorm).trim()

    // Intersect website intervals with parent browser intervals (include timestamped synthetic website sessions too)
    const rawWebsitePieces: Array<{ start: number; end: number; domain: string; session: ActivitySession }> = []
    for (const bWeb of bWebs) {
      const domain = (bWeb.domain || '').trim().toLowerCase()
      if (!domain) continue

      const wsStart = bWeb.startTime ? Date.parse(bWeb.startTime) : NaN
      const wsEnd = bWeb.endTime ? Date.parse(bWeb.endTime) : NaN

      if (Number.isFinite(wsStart) && Number.isFinite(wsEnd) && wsEnd > wsStart && browserIntervals.length > 0) {
        const oStart = Math.max(clampStart, wsStart)
        const oEnd = Math.min(clampEnd, wsEnd)
        if (oEnd > oStart) {
          const awakePieces = subtractIntervals({ start: oStart, end: oEnd }, appBlockers)
          for (const piece of awakePieces) {
            for (const bInt of browserIntervals) {
              const pieceStart = Math.max(piece.start, bInt.start)
              const pieceEnd = Math.min(piece.end, bInt.end)
              if (pieceEnd > pieceStart) {
                rawWebsitePieces.push({
                  start: pieceStart,
                  end: pieceEnd,
                  domain,
                  session: bWeb,
                })
              }
            }
          }
        }
      }
    }

    // Partition child website and grandchild video intervals disjointly
    const disjointWebsites = resolveDisjointWebsiteIntervals(rawWebsitePieces)

    // Subtract child website intervals from parent browser intervals -> remaining browser focus
    const remainingBrowserIntervals: Array<{ start: number; end: number }> = []
    for (const bInt of browserIntervals) {
      remainingBrowserIntervals.push(...subtractIntervals(bInt, disjointWebsites))
    }

    // Classify child website / grandchild video intervals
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
      const boundaries = getCombinedChangeBoundaries(
        boundaryTargets,
        wSlice.start,
        wSlice.end,
        verifiedStudyIntervals
      )
      const segments = classificationHistoryService.splitIntervalByChangeBoundaries(
        wSlice.start,
        wSlice.end,
        boundaries
      )

      for (const seg of segments) {
        if (seg.end <= seg.start) continue
        const resolved = resolveInstantClassification({
          appName: parentAppName,
          domain: wSlice.domain,
          session: wSlice.session,
          parentSession: primaryApp,
          timestamp: seg.start,
          studyResourceNames,
          overrides,
          verifiedStudyIntervals,
        })

        rawEffectiveIntervals.push({
          start: seg.start,
          end: seg.end,
          durationSeconds: Math.round((seg.end - seg.start) / 1000),
          classification: resolved.classification,
          category: resolved.category,
          isStudy: resolved.isStudy,
          targetName: resolved.targetName,
          appName: parentAppName,
          domain: wSlice.domain,
          url: resolved.url,
          videoId: resolved.videoId,
          playlistId: resolved.playlistId,
          channelId: resolved.channelId,
          matchLevel: resolved.matchLevel,
          ruleSource: resolved.ruleSource,
          hierarchyLevel: resolved.hierarchyLevel,
          sourceSessionId: wSlice.session?.id,
        })
      }
    }

    // Classify remaining parent browser focus
    for (const bSlice of remainingBrowserIntervals) {
      const boundaries = getCombinedChangeBoundaries(
        [parentAppName],
        bSlice.start,
        bSlice.end,
        verifiedStudyIntervals
      )
      const segments = classificationHistoryService.splitIntervalByChangeBoundaries(
        bSlice.start,
        bSlice.end,
        boundaries
      )

      for (const seg of segments) {
        if (seg.end <= seg.start) continue
        const resolved = resolveInstantClassification({
          appName: parentAppName,
          session: primaryApp,
          timestamp: seg.start,
          studyResourceNames,
          overrides,
          verifiedStudyIntervals,
        })

        rawEffectiveIntervals.push({
          start: seg.start,
          end: seg.end,
          durationSeconds: Math.round((seg.end - seg.start) / 1000),
          classification: resolved.classification,
          category: resolved.category,
          isStudy: resolved.isStudy,
          targetName: resolved.targetName,
          appName: parentAppName,
          hierarchyLevel: 'app',
          sourceSessionId: primaryApp?.id,
        })
      }
    }
  }

  // Resolve any overlapping intervals into mutually exclusive slices so every eligible second is counted once
  const disjointEffective: EffectiveClassificationInterval[] = []
  if (rawEffectiveIntervals.length > 0) {
    const ptsSet = new Set<number>()
    for (const iv of rawEffectiveIntervals) {
      if (iv.end > iv.start) {
        ptsSet.add(iv.start)
        ptsSet.add(iv.end)
      }
    }
    const pts = Array.from(ptsSet).sort((a, b) => a - b)
    const rank = { video: 3, website: 2, app: 1 } as const
    for (let i = 0; i < pts.length - 1; i++) {
      const s0 = pts[i]
      const s1 = pts[i + 1]
      if (s1 <= s0) continue
      const covering = rawEffectiveIntervals.filter((iv) => iv.start <= s0 && iv.end >= s1)
      if (covering.length === 0) continue
      const chosen = covering.reduce((best, cur) => {
        if (cur.hierarchyLevel !== best.hierarchyLevel) {
          return rank[cur.hierarchyLevel] > rank[best.hierarchyLevel] ? cur : best
        }
        return cur.start >= best.start ? cur : best
      }, covering[0])
      disjointEffective.push({
        ...chosen,
        start: s0,
        end: s1,
        durationSeconds: Math.round((s1 - s0) / 1000),
      })
    }
  }

  // Sort all net effective intervals chronologically
  const sortedIntervals = disjointEffective.sort((a, b) => a.start - b.start)

  // Merge contiguous intervals that share identical classification, target identity, and rule provenance
  const consolidatedIntervals: EffectiveClassificationInterval[] = []
  for (const item of sortedIntervals) {
    const last = consolidatedIntervals[consolidatedIntervals.length - 1]
    if (
      last &&
      last.end === item.start &&
      last.category === item.category &&
      last.classification === item.classification &&
      last.isStudy === item.isStudy &&
      last.targetName === item.targetName &&
      last.appName === item.appName &&
      last.domain === item.domain &&
      last.videoId === item.videoId &&
      last.playlistId === item.playlistId &&
      last.channelId === item.channelId &&
      last.matchLevel === item.matchLevel &&
      last.hierarchyLevel === item.hierarchyLevel
    ) {
      last.end = item.end
      last.durationSeconds = Math.round((last.end - last.start) / 1000)
    } else {
      consolidatedIntervals.push({ ...item })
    }
  }

  // Active app intervals
  const activeAppIntervals = mergeDisjointIntervals(consolidatedIntervals.map((i) => ({ start: i.start, end: i.end })))
  const activeSpanMs = activeAppIntervals.reduce((acc, cur) => acc + (cur.end - cur.start), 0)
  const activeAppSeconds = Math.round(activeSpanMs / 1000)
  const totalRawMs = consolidatedIntervals.reduce((acc, cur) => acc + (cur.end - cur.start), 0)

  // Exact largest-remainder second allocation when intervals partition activeAppIntervals disjointly
  const intervalsAreDisjoint = Math.abs(totalRawMs - activeSpanMs) <= 50 && consolidatedIntervals.length > 0
  if (intervalsAreDisjoint) {
    const allocs = consolidatedIntervals.map((item, idx) => {
      const ms = Math.max(0, item.end - item.start)
      const base = Math.floor(ms / 1000)
      return { idx, base, rem: ms - base * 1000, ms }
    })
    let diff = activeAppSeconds - allocs.reduce((s, a) => s + a.base, 0)
    if (diff > 0) {
      const ranked = [...allocs].sort((a, b) => b.rem - a.rem || b.ms - a.ms || a.idx - b.idx)
      for (let i = 0; i < diff && i < ranked.length; i++) {
        allocs[ranked[i].idx].base += 1
      }
    } else if (diff < 0) {
      const ranked = [...allocs].filter((a) => a.base > 0).sort((a, b) => a.rem - b.rem || a.ms - b.ms || b.idx - a.idx)
      for (let i = 0; i < -diff && i < ranked.length; i++) {
        allocs[ranked[i].idx].base = Math.max(0, allocs[ranked[i].idx].base - 1)
      }
    }
    for (const a of allocs) {
      consolidatedIntervals[a.idx].durationSeconds = a.base
    }
  }

  // Subsets (using disjoint sum when timeline is disjoint so Study + Non-Study === activeAppSeconds)
  const studyResourceIntervals = consolidatedIntervals.filter((i) => i.isStudy)
  const disjointStudySpans = mergeDisjointIntervals(studyResourceIntervals.map((i) => ({ start: i.start, end: i.end })))
  const studyResourceSeconds = intervalsAreDisjoint
    ? studyResourceIntervals.reduce((acc, cur) => acc + cur.durationSeconds, 0)
    : Math.round(disjointStudySpans.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000)

  const nonStudyIntervals = consolidatedIntervals.filter((i) => !i.isStudy)
  const disjointNonStudySpans = mergeDisjointIntervals(nonStudyIntervals.map((i) => ({ start: i.start, end: i.end })))
  const nonStudySeconds = intervalsAreDisjoint
    ? nonStudyIntervals.reduce((acc, cur) => acc + cur.durationSeconds, 0)
    : Math.round(disjointNonStudySpans.reduce((acc, cur) => acc + (cur.end - cur.start), 0) / 1000)

  // Category seconds (reconciled interval seconds + bounded Basic Mode aggregate seconds)
  const categorySeconds: Record<ProductivityCategory, number> = {
    study: syntheticAggregateTotals.categorySeconds.study,
    productive: syntheticAggregateTotals.categorySeconds.productive,
    unproductive: syntheticAggregateTotals.categorySeconds.unproductive,
    other: syntheticAggregateTotals.categorySeconds.other,
  }

  for (const item of consolidatedIntervals) {
    categorySeconds[item.category] += item.durationSeconds
  }

  return {
    intervals: consolidatedIntervals,
    activeAppIntervals,
    activeAppSeconds: activeAppSeconds + syntheticAggregateTotals.activeSeconds,
    sleepSpans,
    sleepLockedSeconds,
    awakeIdleSpans,
    awakeIdleSeconds,
    studyResourceIntervals,
    studyResourceSeconds: studyResourceSeconds + syntheticAggregateTotals.studySeconds,
    nonStudyIntervals,
    nonStudySeconds: nonStudySeconds + syntheticAggregateTotals.nonStudySeconds,
    categorySeconds,
  }
}
