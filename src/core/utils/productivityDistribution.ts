import type { ElementType } from 'react'
import { GraduationCap, Zap, Flame, Sparkles } from 'lucide-react'
import type {
  ActivitySession,
  ClassificationType,
  IdleSession,
  Period,
  StudyResource,
  StudySession,
} from '../models'
import {
  getPeriodCycleBounds,
  subtractIntervals,
  calculateDetailedIdleAccounting,
  type CycleConfig,
} from './cycle'
import {
  generateEffectiveClassificationTimeline,
  mergeDisjointIntervals,
} from './effectiveClassificationTimeline'
import {
  normalizeBrowserAppName,
  getSessionsForDatePeriod,
  getIdleSessionsForDatePeriod,
  trackingService,
} from '../services/mock/mockTrackingService'
import { isDesktopSession } from './screenTimeAccounting'
import { formatMinutes } from './formatters'
import { classificationHistoryService } from '../services/classificationHistoryService'
import {
  getOverrideForTarget,
  isTargetStudyResource,
  resolveTargetAliases,
} from './targetAliases'

export interface ProductivityContributor {
  name: string
  minutes: number
  domain?: string
  isWebsite?: boolean
}

export interface ProductivityGroupItem {
  key: 'study' | 'productive' | 'unproductive' | 'other'
  name: 'Study' | 'Productive' | 'Unproductive' | 'Other'
  minutes: number
  value: number // percentage (0-100)
  color: string
  icon: ElementType
  description: string
  contributors: ProductivityContributor[]
  isStudy?: boolean
}

export interface ProductivityDistributionResult {
  groups: ProductivityGroupItem[]
  donutData: Array<{
    name: string
    value: number
    minutes: number
    color: string
    isStudy?: boolean
  }>
  totalMinutes: number
  totalFormatted: string
  studyMinutes: number
  productiveMinutes: number
  unproductiveMinutes: number
  otherMinutes: number
}

export interface CalculateProductivityDistributionParams {
  sessions: ActivitySession[]
  studySessions?: StudySession[]
  studyResources?: StudyResource[]
  overrides?: Record<string, ClassificationType>
  idleSessions?: IdleSession[]
  selectedDate: Date
  period: Period
  cycleConfig: CycleConfig
  palette?: {
    study?: string
    productive?: string
    unproductive?: string
    other?: string
  }
}

/**
 * Calculates the number of overlapping seconds between a target interval and disjoint reference intervals.
 */
function calculateOverlapSeconds(
  startMs: number,
  endMs: number,
  disjointIntervals: Array<{ start: number; end: number }>
): number {
  if (startMs >= endMs || disjointIntervals.length === 0) return 0
  let overlapMs = 0
  for (const interval of disjointIntervals) {
    if (interval.end <= startMs) continue
    if (interval.start >= endMs) break
    const oStart = Math.max(startMs, interval.start)
    const oEnd = Math.min(endMs, interval.end)
    if (oEnd > oStart) {
      overlapMs += oEnd - oStart
    }
  }
  return Math.round(overlapMs / 1000)
}

/**
 * Resolves overlapping intervals for different domains within a browser timeline.
 * Given a list of intervals with domain attribution, produces a list of non-overlapping
 * intervals where at each point in time, at most one domain is attributed.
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
      // Attribute to the most recently started session (active foreground tab)
      const chosen = covering.reduce((latest, cur) => (cur.start >= latest.start ? cur : latest), covering[0])
      const last = result[result.length - 1]
      if (last && last.domain === chosen.domain && last.end === segStart) {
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
 * Aggregates a list of raw contributing app/website seconds into sorted, unique contributors.
 */
function aggregateContributors(
  raw: Array<{ name: string; seconds: number; domain?: string; isWebsite?: boolean }>
): ProductivityContributor[] {
  const map = new Map<string, { seconds: number; domain?: string; isWebsite?: boolean }>()
  for (const item of raw) {
    const key = item.name.trim()
    const existing = map.get(key)
    if (existing) {
      existing.seconds += item.seconds
    } else {
      map.set(key, { seconds: item.seconds, domain: item.domain, isWebsite: item.isWebsite })
    }
  }

  const result: ProductivityContributor[] = []
  for (const [name, data] of map.entries()) {
    if (data.seconds <= 0) continue
    const mins = Math.max(1, Math.round(data.seconds / 60))
    result.push({
      name,
      minutes: mins,
      domain: data.domain,
      isWebsite: data.isWebsite,
    })
  }

  return result.sort((a, b) => b.minutes - a.minutes)
}

/**
 * Calculates authoritative, unified productivity distribution adhering strictly to Daybit invariants:
 *
 * 1. Mathematical Invariant:
 *    Study + Productive + Unproductive + Other === Eligible Active App Time.
 *    Each eligible second contributes to exactly one category.
 *
 * 2. Subset Website Principle:
 *    Website duration is strictly a subset of its verified parent application/browser active time,
 *    NOT additional screen time. Website totals are never added independently to browser application totals.
 *
 * 3. Total Screen Time Invariant Preserved:
 *    Total Screen Time = Active App Time + Awake Idle Time + Other Awake Time.
 *    Windows lock, sleep, and genuinely unobserved intervals remain strictly excluded.
 *    Awake idle and Other Awake Time do NOT enter the four-category productivity distribution.
 *
 * 4. Classification Rules & Precedence:
 *    - Explicit website classification overrides browser classification ONLY for that website's verified eligible duration.
 *    - Website usage without an explicit classification inherits its parent browser/application classification.
 *    - If app and website are both Study: website duration is counted once, within Study.
 *    - If app is Study and website is Productive: subtract website duration from parent Study allocation and assign that exact duration to Productive.
 *    - The same reallocation logic applies to all pairwise combinations of Study, Productive, Unproductive, and Other.
 *    - An explicitly classified website does not cause unrelated/unspecified websites to inherit that category; they inherit their actual parent application category.
 *    - Unclassified parent applications default to existing supported policy (normally Other).
 *    - Study Resource rules and user classification overrides are strictly respected.
 *
 * 5. Cross-Browser Reconciliation:
 *    e.g. Brave 25m chatgpt.com + Chrome 15m chatgpt.com (Study) -> Study receives 40m only if intervals
 *    are eligible and non-overlapping, with 25m deducted from Brave and 15m from Chrome.
 *
 * 6. Deduplication & Idle/Lock Isolation:
 *    Background tab time, Windows idle, lock, sleep, and tracking-disabled periods are strictly excluded.
 */
const DEFAULT_CYCLE_CONFIG: CycleConfig = {
  resetTime: '00:00',
  timezone: 'auto',
  weekStartDay: 'monday',
}

export function calculateProductivityDistribution({
  sessions: allSessions,
  studySessions = [],
  studyResources = [],
  overrides = {},
  idleSessions = [],
  selectedDate,
  period,
  cycleConfig,
  palette,
}: CalculateProductivityDistributionParams): ProductivityDistributionResult {
  const effectiveConfig = cycleConfig ?? DEFAULT_CYCLE_CONFIG
  const effDate = selectedDate || new Date()
  const effPeriod = period || 'Daily'

  // 1. Period bounds and session filtering
  const bounds = getPeriodCycleBounds(effPeriod, effDate, effectiveConfig)
  const rawSessions = getSessionsForDatePeriod(allSessions, effDate, effPeriod, effectiveConfig)
  const rawIdle = getIdleSessionsForDatePeriod(idleSessions, effDate, effPeriod, effectiveConfig)

  // 2. Identify Sleep & Awake Idle blockers (matching calculateScreenTimeAccounting)
  const sleepSpans: Array<{ start: number; end: number }> = []
  const rawAwakeIdleSpans: Array<{ start: number; end: number }> = []

  for (const idle of rawIdle) {
    if (idle.status === 'Discarded') continue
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

  // Awake idle spans = rawAwakeIdleSpans minus sleepSpans
  const awakeIdleSpans: Array<{ start: number; end: number }> = []
  for (const rawSpan of rawAwakeIdleSpans) {
    const subtracted = subtractIntervals(rawSpan, sleepSpans)
    awakeIdleSpans.push(...subtracted)
  }

  const appBlockers: Array<{ start: number; end: number }> = [...sleepSpans, ...awakeIdleSpans]

  // 3. Study resources designated as active
  const enabledStudyResourceNames = new Set(
    studyResources
      .filter((r) => r.isStudyEnabled && !r.deletedAt)
      .map((r) => r.name.toLowerCase().trim())
  )

  // Helper to resolve the productivity classification category
  const resolveCategoryFromClassification = (
    classification?: ClassificationType
  ): 'study' | 'productive' | 'unproductive' | 'other' => {
    if (classification === 'Study') return 'study'
    if (classification === 'Productive') return 'productive'
    if (classification === 'Unproductive') return 'unproductive'
    return 'other'
  }

  // 4. Generate Authoritative Net Classification Timeline
  // (Manual/stopwatch Study sessions are accounted for in Metric B / Metric C and must not
  // retroactively reclassify unrelated non-Study apps in the screen-time Productivity Breakdown.)
  const timeline = generateEffectiveClassificationTimeline({
    sessions: allSessions,
    idleSessions,
    studyResources,
    overrides,
    timeRange: { startMs: bounds.startEpochMs, endMs: bounds.endEpochMs },
    selectedDate,
    period,
    cycleConfig: effectiveConfig,
  })

  let studyTotalSec = 0
  let prodTotalSec = 0
  let unprodTotalSec = 0
  let otherTotalSec = 0

  const studyContributorsRaw: Array<{ name: string; seconds: number; domain?: string; isWebsite?: boolean }> = []
  const prodContributorsRaw: Array<{ name: string; seconds: number; domain?: string; isWebsite?: boolean }> = []
  const unprodContributorsRaw: Array<{ name: string; seconds: number; domain?: string; isWebsite?: boolean }> = []
  const otherContributorsRaw: Array<{ name: string; seconds: number; domain?: string; isWebsite?: boolean }> = []

  const getBucket = (category: 'study' | 'productive' | 'unproductive' | 'other') => {
    if (category === 'study') return studyContributorsRaw
    if (category === 'productive') return prodContributorsRaw
    if (category === 'unproductive') return unprodContributorsRaw
    return otherContributorsRaw
  }

  const addCategorySeconds = (
    category: 'study' | 'productive' | 'unproductive' | 'other',
    deltaSeconds: number
  ) => {
    if (category === 'study') studyTotalSec += deltaSeconds
    else if (category === 'productive') prodTotalSec += deltaSeconds
    else if (category === 'unproductive') unprodTotalSec += deltaSeconds
    else otherTotalSec += deltaSeconds
  }

  // Helper to record allocated seconds to the appropriate productivity category
  const recordAllocation = (
    category: 'study' | 'productive' | 'unproductive' | 'other',
    seconds: number,
    name: string,
    domain?: string,
    isWebsite?: boolean
  ) => {
    if (seconds <= 0) return
    addCategorySeconds(category, seconds)
    getBucket(category).push({ name, seconds, domain, isWebsite })
  }

  // Track unattributed parent-browser app-level allocations so untimestamped synthetic
  // website summaries can be deducted from their parent browser rather than double-counted.
  const browserAppAllocations = new Map<
    string,
    Array<{ category: 'study' | 'productive' | 'unproductive' | 'other'; targetName: string; remainingSeconds: number }>
  >()

  // Allocate all net effective intervals
  for (const interval of timeline.intervals) {
    recordAllocation(
      interval.category,
      interval.durationSeconds,
      interval.targetName,
      interval.domain,
      interval.hierarchyLevel !== 'app'
    )
    if (interval.hierarchyLevel === 'app' && interval.durationSeconds > 0) {
      const bNorm = normalizeBrowserAppName(interval.appName || interval.targetName || '')
      if (bNorm) {
        const list = browserAppAllocations.get(bNorm) || []
        const existing = list.find((e) => e.category === interval.category && e.targetName === interval.targetName)
        if (existing) {
          existing.remainingSeconds += interval.durationSeconds
        } else {
          list.push({
            category: interval.category,
            targetName: interval.targetName,
            remainingSeconds: interval.durationSeconds,
          })
        }
        browserAppAllocations.set(bNorm, list)
      }
    }
  }

  // Process fallback non-timestamped website sessions (e.g. untimestamped synthetic daily aggregates)
  const genuineSessions = rawSessions.filter(
    (s) => !isDesktopSession(s) && (s as any).status !== 'Discarded' && !s.deletedAt
  )
  const fallbackWebSessions = genuineSessions.filter((s) => {
    if (s.sourceType !== 'website' && !s.domain) return false
    const startMs = s.startTime ? Date.parse(s.startTime) : NaN
    const endMs = s.endTime ? Date.parse(s.endTime) : NaN
    return !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs
  })

  if (fallbackWebSessions.length > 0) {
    for (const wSess of fallbackWebSessions) {
      const durSec = wSess.durationSeconds || 0
      if (durSec <= 0) continue
      const domain = (wSess.domain || '').trim().toLowerCase()
      const isDomainStudy = isTargetStudyResource(enabledStudyResourceNames, domain)
      const domainOverride = getOverrideForTarget(overrides, domain)

      let assignedCat: 'study' | 'productive' | 'unproductive' | 'other'
      if (isDomainStudy) {
        assignedCat = 'study'
      } else if (domainOverride) {
        assignedCat = resolveCategoryFromClassification(domainOverride)
      } else if (wSess.classification && wSess.classification !== 'Undefined') {
        assignedCat = resolveCategoryFromClassification(wSess.classification)
      } else {
        assignedCat = 'other'
      }

      // Deduct from parent browser's unattributed focus so website time remains a subset
      const parentNorm = normalizeBrowserAppName(wSess.appName || '')
      let toDeduct = durSec
      const parentEntries = browserAppAllocations.get(parentNorm) || []
      for (const entry of parentEntries) {
        if (toDeduct <= 0) break
        if (entry.remainingSeconds <= 0) continue
        const take = Math.min(toDeduct, entry.remainingSeconds)
        entry.remainingSeconds -= take
        toDeduct -= take
        addCategorySeconds(entry.category, -take)
        const bucket = getBucket(entry.category)
        const contrib = bucket.find((c) => !c.isWebsite && c.name === entry.targetName)
        if (contrib) {
          contrib.seconds = Math.max(0, contrib.seconds - take)
        }
      }

      recordAllocation(assignedCat, durSec, domain, domain, true)
    }
  }

  // 7. Total integer minutes with strict tie-break adjustment (Conservation Invariant)
  const totalSec = studyTotalSec + prodTotalSec + unprodTotalSec + otherTotalSec
  const totalMinutes = Math.round(totalSec / 60)

  let mStudy = Math.round(studyTotalSec / 60)
  let mProd = Math.round(prodTotalSec / 60)
  let mUnprod = Math.round(unprodTotalSec / 60)
  let mOther = Math.round(otherTotalSec / 60)

  const sumMins = mStudy + mProd + mUnprod + mOther
  if (sumMins !== totalMinutes && totalMinutes > 0) {
    const diff = totalMinutes - sumMins
    const groups = [
      { key: 'study', mins: mStudy, rawSec: studyTotalSec },
      { key: 'productive', mins: mProd, rawSec: prodTotalSec },
      { key: 'unproductive', mins: mUnprod, rawSec: unprodTotalSec },
      { key: 'other', mins: mOther, rawSec: otherTotalSec },
    ].sort((a, b) => b.rawSec - a.rawSec)

    if (groups[0].rawSec > 0) {
      if (groups[0].key === 'study') mStudy += diff
      else if (groups[0].key === 'productive') mProd += diff
      else if (groups[0].key === 'unproductive') mUnprod += diff
      else if (groups[0].key === 'other') mOther += diff
    }
  }

  // 8. Percentages with exact 100% sum tie-break adjustment
  let pStudy = 0
  let pProd = 0
  let pUnprod = 0
  let pOther = 0

  if (totalMinutes > 0) {
    pStudy = Math.round((mStudy / totalMinutes) * 100)
    pProd = Math.round((mProd / totalMinutes) * 100)
    pUnprod = Math.round((mUnprod / totalMinutes) * 100)
    pOther = Math.round((mOther / totalMinutes) * 100)

    const sumPct = pStudy + pProd + pUnprod + pOther
    if (sumPct !== 100) {
      const diff = 100 - sumPct
      const groups = [
        { key: 'study', mins: mStudy },
        { key: 'productive', mins: mProd },
        { key: 'unproductive', mins: mUnprod },
        { key: 'other', mins: mOther },
      ].sort((a, b) => b.mins - a.mins)

      if (groups[0].mins > 0) {
        if (groups[0].key === 'study') pStudy += diff
        else if (groups[0].key === 'productive') pProd += diff
        else if (groups[0].key === 'unproductive') pUnprod += diff
        else if (groups[0].key === 'other') pOther += diff
      }
    }
  }

  // 9. Styling & Semantic Definitions
  const colorStudy = palette?.study || '#818CF8'
  const colorProd = palette?.productive || '#10B981'
  const colorUnprod = palette?.unproductive || '#F43F5E'
  const colorOther = palette?.other || '#64748B'

  const groups: ProductivityGroupItem[] = [
    {
      key: 'study',
      name: 'Study',
      minutes: mStudy,
      value: pStudy,
      color: colorStudy,
      icon: GraduationCap,
      description: 'Verified academic & designated learning focus',
      contributors: aggregateContributors(studyContributorsRaw),
      isStudy: true,
    },
    {
      key: 'productive',
      name: 'Productive',
      minutes: mProd,
      value: pProd,
      color: colorProd,
      icon: Zap,
      description: 'Development, design & productive software',
      contributors: aggregateContributors(prodContributorsRaw),
    },
    {
      key: 'unproductive',
      name: 'Unproductive',
      minutes: mUnprod,
      value: pUnprod,
      color: colorUnprod,
      icon: Flame,
      description: 'Entertainment, social media & distractions',
      contributors: aggregateContributors(unprodContributorsRaw),
    },
    {
      key: 'other',
      name: 'Other',
      minutes: mOther,
      value: pOther,
      color: colorOther,
      icon: Sparkles,
      description: 'Neutral utilities, browsing & unclassified',
      contributors: aggregateContributors(otherContributorsRaw),
    },
  ]

  // Filter donut data to non-zero segments when totalMinutes > 0
  const donutData = totalMinutes > 0
    ? groups
      .filter((g) => g.minutes > 0)
      .map((g) => ({
        name: g.name,
        value: g.value,
        minutes: g.minutes,
        color: g.color,
        isStudy: g.isStudy,
      }))
    : []

  return {
    groups,
    donutData,
    totalMinutes,
    totalFormatted: formatMinutes(totalMinutes),
    studyMinutes: mStudy,
    productiveMinutes: mProd,
    unproductiveMinutes: mUnprod,
    otherMinutes: mOther,
  }
}
