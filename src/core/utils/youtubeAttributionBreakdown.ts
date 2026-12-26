/**
 * DAYBIT — Authoritative YouTube Classification Attribution Breakdown
 *
 * Produces a reconcilable, single-counting attribution breakdown of tracked YouTube
 * usage for a selected date/period and browser scope, reusing the authoritative
 * net-classification timeline (`generateEffectiveClassificationTimeline`) without
 * inventing durations, guessing video titles, or violating YouTube privacy boundaries.
 */

import type {
  ActivitySession,
  BrowserFamily,
  ClassificationType,
  IdleSession,
  Period,
  StudyResource,
  StudySession,
  WebsiteUsageSummary,
} from '../models'
import {
  getCycleDateForTimestamp,
  getPeriodCycleBounds,
  type CycleConfig,
} from './cycle'
import {
  getSessionsForDatePeriod,
  normalizeBrowserAppName,
} from '../services/mock/mockTrackingService'
import { classificationHistoryService } from '../services/classificationHistoryService'
import { youtubeClassificationService } from '../services/youtubeClassificationService'
import { getOverrideForTarget } from './targetAliases'
import {
  generateEffectiveClassificationTimeline,
  mergeDisjointIntervals,
  type EffectiveClassificationInterval,
} from './effectiveClassificationTimeline'

export const EXCLUSIVE_CLASSIFICATION_ORDER: readonly ClassificationType[] = [
  'Study',
  'Productive',
  'Unproductive',
  'Neutral',
  'Ambiguous',
  'Undefined',
]

export type AttributionRuleSource =
  | 'video'
  | 'playlist'
  | 'channel'
  | 'website'
  | 'browser'
  | 'default'
  | 'aggregate'

export interface YouTubeCategoryAttribution {
  classification: ClassificationType
  seconds: number
  percentage: number
}

export interface YouTubeAttributedItem {
  key: string
  label: string
  itemType: 'video' | 'playlist' | 'channel' | 'general_unidentified'
  classification: ClassificationType
  ruleSource: AttributionRuleSource
  ruleSourceLabel: string
  seconds: number
  percentage: number
  videoId?: string
  playlistId?: string
  channelId?: string
  browsers: string[]
}

export interface YouTubeAttributionBreakdown {
  domain: 'youtube.com'
  period: Period | 'Custom'
  cycleDates: string[]
  browserFilter: BrowserFamily | 'all'
  recordedWebsiteSeconds: number
  eligibleNetSeconds: number
  discrepancySeconds: number
  identifiedSeconds: number
  unidentifiedSeconds: number
  websiteConfiguredClassification: ClassificationType
  youtubeConsentGranted: boolean
  hasHistoricalDomainOnlyData: boolean
  byClassification: YouTubeCategoryAttribution[]
  items: YouTubeAttributedItem[]
  byBrowser: Array<{ browserFamily: string; seconds: number }>
  reconciliationNote: string | null
}

export interface CalculateYouTubeAttributionParams {
  sessions: ActivitySession[]
  idleSessions?: IdleSession[]
  studyResources?: StudyResource[]
  studySessions?: StudySession[]
  overrides?: Record<string, ClassificationType>
  selectedDate: Date
  period: Period | 'Custom'
  cycleConfig: CycleConfig
  browserFilter?: BrowserFamily | 'all'
  websiteSummary?: WebsiteUsageSummary | null
  youtubeConsentGranted?: boolean
}

export function isYouTubeDomainName(domain?: string | null): boolean {
  if (!domain) return false
  const clean = domain.trim().toLowerCase()
  return clean === 'youtube.com' || clean === 'youtu.be' || clean.endsWith('.youtube.com')
}

function normalizeExclusiveClassification(raw?: ClassificationType | string | null): ClassificationType {
  if (
    raw === 'Study' ||
    raw === 'Productive' ||
    raw === 'Unproductive' ||
    raw === 'Neutral' ||
    raw === 'Ambiguous' ||
    raw === 'Undefined'
  ) {
    return raw
  }
  return 'Neutral'
}

function resolveRuleSource(interval: EffectiveClassificationInterval): {
  source: AttributionRuleSource
  label: string
} {
  if (interval.matchLevel === 'video') {
    return { source: 'video', label: 'Video rule' }
  }
  if (interval.matchLevel === 'playlist') {
    return {
      source: 'playlist',
      label: interval.targetName && !interval.targetName.startsWith('YouTube Playlist')
        ? `Playlist rule: ${interval.targetName}`
        : 'Playlist rule',
    }
  }
  if (interval.matchLevel === 'channel') {
    return {
      source: 'channel',
      label: interval.targetName && !interval.targetName.startsWith('YouTube Channel')
        ? `Channel rule: ${interval.targetName}`
        : 'Channel rule',
    }
  }
  if (interval.matchLevel === 'browser_default' || interval.hierarchyLevel === 'app') {
    return { source: 'browser', label: `Browser app (${interval.appName})` }
  }
  if (interval.matchLevel === 'unclassified') {
    return { source: 'default', label: 'YouTube default' }
  }
  if (interval.ruleSource && interval.ruleSource.startsWith('Inherited')) {
    return { source: 'browser', label: interval.ruleSource }
  }
  return { source: 'website', label: 'Website rule (youtube.com)' }
}

/**
 * Computes the single-source-of-truth YouTube classification breakdown inside Website Overview.
 * Reuses `generateEffectiveClassificationTimeline` so every interval is partitioned mutually
 * exclusively and matches Productivity Distribution & Authoritative Study Metrics to the second.
 */
export function calculateYouTubeAttributionBreakdown({
  sessions,
  idleSessions = [],
  studyResources = [],
  studySessions = [],
  overrides = {},
  selectedDate,
  period,
  cycleConfig,
  browserFilter = 'all',
  websiteSummary = null,
  youtubeConsentGranted,
}: CalculateYouTubeAttributionParams): YouTubeAttributionBreakdown {
  const effectiveConsent =
    youtubeConsentGranted !== undefined
      ? youtubeConsentGranted
      : youtubeClassificationService.isTrackingPermitted()

  const periodName: Period =
    period === 'Weekly' ? 'Weekly' : period === 'Last 30 days' ? 'Last 30 days' : 'Daily'
  const bounds = getPeriodCycleBounds(periodName, selectedDate, cycleConfig)
  const normFilterBrowser = browserFilter !== 'all' ? normalizeBrowserAppName(browserFilter) : 'all'

  // Generate authoritative timeline across all sessions in period so parent/child subtraction
  // behaves identically to Productivity Distribution and Study Metrics.
  const timeline = generateEffectiveClassificationTimeline({
    sessions,
    idleSessions,
    studyResources,
    overrides,
    timeRange: { startMs: bounds.startEpochMs, endMs: bounds.endEpochMs },
    selectedDate,
    period: periodName,
    cycleConfig,
  })

  const ytIntervals = timeline.intervals.filter((interval) => {
    if (!isYouTubeDomainName(interval.domain)) return false
    if (normFilterBrowser !== 'all' && normalizeBrowserAppName(interval.appName) !== normFilterBrowser) {
      return false
    }
    return interval.durationSeconds > 0
  })

  // Track which (cycleDate, browserFamily) already have detailed timeline intervals
  const detailedCycleBrowserKeys = new Set<string>()
  for (const interval of ytIntervals) {
    const cDate = getCycleDateForTimestamp(interval.start, cycleConfig)
    const bNorm = normalizeBrowserAppName(interval.appName)
    detailedCycleBrowserKeys.add(`${cDate}:${bNorm}`)
  }

  const categorySecondsMap = new Map<ClassificationType, number>()
  for (const cat of EXCLUSIVE_CLASSIFICATION_ORDER) {
    categorySecondsMap.set(cat, 0)
  }

  const browserSecondsMap = new Map<string, number>()
  const itemAccumulator = new Map<
    string,
    {
      key: string
      label: string
      itemType: YouTubeAttributedItem['itemType']
      classification: ClassificationType
      ruleSource: AttributionRuleSource
      ruleSourceLabel: string
      seconds: number
      videoId?: string
      playlistId?: string
      channelId?: string
      browsers: Set<string>
    }
  >()

  let identifiedSeconds = 0
  let unidentifiedSeconds = 0

  const addAttributedSlice = (entry: {
    key: string
    label: string
    itemType: YouTubeAttributedItem['itemType']
    classification: ClassificationType
    ruleSource: AttributionRuleSource
    ruleSourceLabel: string
    seconds: number
    browserFamily: string
    videoId?: string
    playlistId?: string
    channelId?: string
  }) => {
    if (entry.seconds <= 0) return
    const cls = normalizeExclusiveClassification(entry.classification)
    categorySecondsMap.set(cls, (categorySecondsMap.get(cls) || 0) + entry.seconds)
    browserSecondsMap.set(entry.browserFamily, (browserSecondsMap.get(entry.browserFamily) || 0) + entry.seconds)

    if (entry.itemType === 'general_unidentified') {
      unidentifiedSeconds += entry.seconds
    } else {
      identifiedSeconds += entry.seconds
    }

    const existing = itemAccumulator.get(entry.key)
    if (!existing) {
      itemAccumulator.set(entry.key, {
        key: entry.key,
        label: entry.label,
        itemType: entry.itemType,
        classification: cls,
        ruleSource: entry.ruleSource,
        ruleSourceLabel: entry.ruleSourceLabel,
        seconds: entry.seconds,
        videoId: entry.videoId,
        playlistId: entry.playlistId,
        channelId: entry.channelId,
        browsers: new Set([entry.browserFamily]),
      })
    } else {
      existing.seconds += entry.seconds
      existing.browsers.add(entry.browserFamily)
    }
  }

  // 1. Attribute detailed timeline intervals (strictly disjoint, single category per instant)
  for (const interval of ytIntervals) {
    const cls = normalizeExclusiveClassification(interval.classification)
    const { source, label: ruleSourceLabel } = resolveRuleSource(interval)
    const bFam = normalizeBrowserAppName(interval.appName)

    const hasConsentedIdentity =
      effectiveConsent &&
      Boolean(interval.videoId || interval.playlistId || interval.channelId)

    let itemType: YouTubeAttributedItem['itemType'] = 'general_unidentified'
    let itemLabel = effectiveConsent
      ? 'General YouTube / Homepage or domain-only'
      : 'Unidentified YouTube activity (domain-only)'
    let identityKey = `unidentified:${cls}:${source}`

    if (hasConsentedIdentity) {
      if (interval.videoId) {
        itemType = 'video'
        itemLabel =
          source === 'video' && interval.targetName && !interval.targetName.startsWith('youtube.')
            ? interval.targetName
            : `YouTube Video (${interval.videoId})`
        identityKey = `video:${interval.videoId}:${cls}:${source}`
      } else if (interval.playlistId) {
        itemType = 'playlist'
        itemLabel =
          source === 'playlist' && interval.targetName && !interval.targetName.startsWith('youtube.')
            ? interval.targetName
            : `YouTube Playlist (${interval.playlistId})`
        identityKey = `playlist:${interval.playlistId}:${cls}:${source}`
      } else if (interval.channelId) {
        itemType = 'channel'
        itemLabel =
          source === 'channel' && interval.targetName && !interval.targetName.startsWith('youtube.')
            ? interval.targetName
            : `YouTube Channel (${interval.channelId})`
        const normCh = interval.channelId.startsWith('@') ? interval.channelId.toLowerCase() : interval.channelId
        identityKey = `channel:${normCh}:${cls}:${source}`
      }
    }

    addAttributedSlice({
      key: identityKey,
      label: itemLabel,
      itemType,
      classification: cls,
      ruleSource: source,
      ruleSourceLabel,
      seconds: interval.durationSeconds,
      browserFamily: bFam,
      videoId: hasConsentedIdentity ? interval.videoId : undefined,
      playlistId: hasConsentedIdentity ? interval.playlistId : undefined,
      channelId: hasConsentedIdentity ? interval.channelId : undefined,
    })
  }

  // 2. Include historical Basic-Mode synthetic daily browser aggregates on cycle dates
  //    that do not already have detailed session intervals (never double-counting).
  const periodSessions = getSessionsForDatePeriod(sessions, selectedDate, periodName, cycleConfig)
  const validCycleSet = new Set(bounds.cycleDates)

  for (const sess of periodSessions) {
    if (!sess.isSynthetic || !isYouTubeDomainName(sess.domain) || sess.deletedAt) continue
    if (!sess.durationSeconds || sess.durationSeconds <= 0) continue

    const bFam = normalizeBrowserAppName(sess.appName || 'browser')
    if (normFilterBrowser !== 'all' && bFam !== normFilterBrowser) continue

    const cDate = sess.aggregateCycleDate || bounds.cycleDates[0]
    if (cDate && !validCycleSet.has(cDate)) continue
    if (detailedCycleBrowserKeys.has(`${cDate}:${bFam}`) || detailedCycleBrowserKeys.has(`${cDate}:browser`)) {
      continue
    }

    // Resolve authoritative effective website classification for youtube.com (domain-only, never guessing videos)
    const refMs = cDate ? Date.parse(`${cDate}T12:00:00.000Z`) : bounds.startEpochMs
    const domOverride = getOverrideForTarget(overrides, 'youtube.com')
    const domRule = classificationHistoryService.getEffectiveRule('website', 'youtube.com', refMs)
    const studyRule = classificationHistoryService.getEffectiveRule('study', 'youtube.com', refMs)
    const isDomStudy =
      (studyRule && !studyRule.isDeleted && Boolean(studyRule.isStudy)) ||
      (domRule && !domRule.isDeleted && (domRule.classification === 'Study' || Boolean(domRule.isStudy))) ||
      domOverride === 'Study'

    const resolvedCls: ClassificationType = isDomStudy
      ? 'Study'
      : domOverride ||
        (domRule && !domRule.isDeleted ? domRule.classification : undefined) ||
        sess.classification ||
        'Neutral'

    addAttributedSlice({
      key: `unidentified:${resolvedCls}:aggregate`,
      label: 'Historical YouTube domain aggregate (domain-only)',
      itemType: 'general_unidentified',
      classification: resolvedCls,
      ruleSource: 'aggregate',
      ruleSourceLabel: 'Historical domain aggregate',
      seconds: Math.round(sess.durationSeconds),
      browserFamily: bFam,
    })
  }

  const eligibleNetSeconds = EXCLUSIVE_CLASSIFICATION_ORDER.reduce(
    (sum, cat) => sum + (categorySecondsMap.get(cat) || 0),
    0
  )

  // Configured website-level rule for youtube.com (explicit dropdown state in Website Overview)
  const latestDomOverride = getOverrideForTarget(overrides, 'youtube.com')
  const latestDomRule = classificationHistoryService.getEffectiveRule('website', 'youtube.com', Date.now())
  const latestStudyRule = classificationHistoryService.getEffectiveRule('study', 'youtube.com', Date.now())
  const websiteConfiguredClassification: ClassificationType =
    latestDomOverride ||
    (latestStudyRule && !latestStudyRule.isDeleted && latestStudyRule.isStudy ? 'Study' : undefined) ||
    (latestDomRule && !latestDomRule.isDeleted ? latestDomRule.classification : undefined) ||
    normalizeExclusiveClassification(websiteSummary?.classification)

  // Reconcile against Website Overview summary duration (for selected browser filter)
  let recordedWebsiteSeconds = eligibleNetSeconds
  if (websiteSummary) {
    if (normFilterBrowser === 'all') {
      recordedWebsiteSeconds = Math.max(0, Math.round(websiteSummary.totalSeconds))
    } else {
      recordedWebsiteSeconds = websiteSummary.byBrowser
        .filter((bb) => normalizeBrowserAppName(bb.browserFamily) === normFilterBrowser)
        .reduce((acc, bb) => acc + Math.max(0, Math.round(bb.seconds)), 0)
    }
  }

  // Exact-second reconciliation when no detailed sessions existed and aggregate total differs only trivially,
  // OR preserve honest difference notice when duplicate checkpoints / idle / browser bounds trimmed gross dwell.
  const discrepancySeconds = recordedWebsiteSeconds - eligibleNetSeconds

  let reconciliationNote: string | null = null
  if (recordedWebsiteSeconds > 0 && eligibleNetSeconds === 0) {
    reconciliationNote =
      'Website Overview recorded aggregate dwell, but zero detailed or active browser-bounded intervals were available inside the selected cycle bounds.'
  } else if (discrepancySeconds > 0) {
    reconciliationNote = `Recorded Website Overview total (${recordedWebsiteSeconds}s) includes ${discrepancySeconds}s excluded from net eligible accounting (e.g., overlapping checkpoints, idle/lock clamping, or parent browser focus boundaries). Study & Productivity totals use the authoritative ${eligibleNetSeconds}s net timeline.`
  } else if (discrepancySeconds < 0) {
    reconciliationNote = `Net active timeline (${eligibleNetSeconds}s) differs by ${Math.abs(discrepancySeconds)}s from stored summary counters (${recordedWebsiteSeconds}s); timeline intervals remain authoritative.`
  }

  const byClassification: YouTubeCategoryAttribution[] = EXCLUSIVE_CLASSIFICATION_ORDER.map((classification) => {
    const seconds = categorySecondsMap.get(classification) || 0
    return {
      classification,
      seconds,
      percentage: eligibleNetSeconds > 0 ? Math.round((seconds / eligibleNetSeconds) * 1000) / 10 : 0,
    }
  })

  const items: YouTubeAttributedItem[] = Array.from(itemAccumulator.values())
    .sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label))
    .map((entry) => ({
      key: entry.key,
      label: entry.label,
      itemType: entry.itemType,
      classification: entry.classification,
      ruleSource: entry.ruleSource,
      ruleSourceLabel: entry.ruleSourceLabel,
      seconds: entry.seconds,
      percentage: eligibleNetSeconds > 0 ? Math.round((entry.seconds / eligibleNetSeconds) * 1000) / 10 : 0,
      videoId: entry.videoId,
      playlistId: entry.playlistId,
      channelId: entry.channelId,
      browsers: Array.from(entry.browsers).sort(),
    }))

  const byBrowser = Array.from(browserSecondsMap.entries())
    .map(([browserFamily, seconds]) => ({ browserFamily, seconds }))
    .sort((a, b) => b.seconds - a.seconds)

  const hasHistoricalDomainOnlyData = unidentifiedSeconds > 0

  return {
    domain: 'youtube.com',
    period: periodName,
    cycleDates: bounds.cycleDates,
    browserFilter,
    recordedWebsiteSeconds,
    eligibleNetSeconds,
    discrepancySeconds,
    identifiedSeconds,
    unidentifiedSeconds,
    websiteConfiguredClassification,
    youtubeConsentGranted: effectiveConsent,
    hasHistoricalDomainOnlyData,
    byClassification,
    items,
    byBrowser,
    reconciliationNote,
  }
}
