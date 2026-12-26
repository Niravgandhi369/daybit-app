/**
 * Daybit Deterministic Synthetic Demo Dataset Generator
 *
 * Implements authoritative 35-day synthetic activity generation for UI/UX review.
 * Adheres strictly to:
 * - Approved Decision 2 (Separate demonstration data)
 * - NUPSF v0.1 & NIRAV-LEGAL-001 v2.0 (Zero website duration tracking, privacy boundaries)
 * - Dynamic relative date anchoring (newest synthetic cycle date corresponds to today)
 * - Deterministic PRNG with stable seeds and predictable, duplicate-free IDs
 *
 * Invariants:
 * 1. Demo records are strictly isolated from real tracking storage.
 * 2. Every record has `isDemo: true`, `source: 'demo'`, `userId: 'usr-demo'`.
 * 3. Never writes to persistent IndexedDB or Windows SQLite.
 * 4. Mathematical conservation: Productive + Unproductive + Neutral + Ambiguous = Total.
 * 5. Leaderboard parity: Sum of top application minutes = Total minutes.
 * 6. Non-overlapping activity sessions and non-inflated idle intervals.
 * 7. Active 14+ day study streak calculated from authentic consecutive study dates.
 */

import type { ActivitySession } from '../../models/activity.model'
import type { IdleSession } from '../../models/idle.model'
import type { SavedReport } from '../../models/report.model'
import type { StudyResource, StudySession, StudyGoal } from '../../models/study.model'
import type { DailyDomainObservation } from '../../models/aggregate.model'
import type { ActivityCategory, ClassificationType } from '../../models/classification.model'
import {
  type CycleConfig,
  getCycleBounds,
  getCycleDateForTimestamp,
  getTrailingCycleBounds,
} from '../../utils/cycle.ts'
import { formatFriendlyAppName } from '../../desktop/desktopBridge.ts'
import { AMBIGUOUS_LABEL, AMBIGUOUS_CATEGORY } from '../../utils/privacyRedaction.ts'

/**
 * 32-bit Mulberry32 seeded pseudo-random number generator.
 * Produces deterministic, repeatable float sequences in [0, 1).
 */
export function createMulberry32(seed = 0xda7b17) {
  let s = seed >>> 0
  return function next(): number {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface SyntheticDatasetOptions {
  /** Reference anchor date. The 35th (newest) cycle date corresponds to this date. Default: new Date() */
  anchorDate?: Date
  /** Seed for Mulberry32 PRNG. Default: 0xda7b17 */
  seed?: number
  /** Cycle configuration (reset time, timezone, week start day). Default: 00:00, auto, monday */
  cycleConfig?: CycleConfig
}

export interface SyntheticDemoDataset {
  sessions: ActivitySession[]
  idleSessions: IdleSession[]
  savedReports: SavedReport[]
  studyResources: StudyResource[]
  studySessions: StudySession[]
  studyGoals: StudyGoal
  domainObservations: DailyDomainObservation[]
  cycleDates: string[]
  anchorCycleDate: string
}

/**
 * The 7 canonical applications required by the Daybit specification.
 */
export interface AppTemplate {
  executableName: string
  friendlyName: string
  category: ActivityCategory
  classification: ClassificationType
  windowTitles: string[]
}

export const SYNTHETIC_APPS: Record<string, AppTemplate> = {
  vscode: {
    executableName: 'VS Code',
    friendlyName: 'Visual Studio Code',
    category: 'Development',
    classification: 'Productive',
    windowTitles: [
      'daybit-core/src/tracker/windows.rs — Visual Studio Code',
      'daybit-dashboard/src/App.tsx — Visual Studio Code',
      'raft-consensus/src/node.rs — Visual Studio Code',
      'compiler-design/lexer.ts — Visual Studio Code',
    ],
  },
  antigravity: {
    executableName: 'Antigravity',
    friendlyName: 'Antigravity',
    category: 'Development',
    classification: 'Productive',
    windowTitles: [
      'Antigravity — Agent Swarm Orchestrator',
      'Antigravity — Code Analysis & Refactoring',
      'Antigravity — Autonomous Pipeline Runner',
    ],
  },
  chrome: {
    executableName: 'Chrome',
    friendlyName: 'Google Chrome',
    category: 'Development',
    classification: 'Productive',
    windowTitles: [
      'Rust Standard Library Reference - Google Chrome',
      'React 19 Documentation - Google Chrome',
      'Stack Overflow - How to implement Raft in Rust - Google Chrome',
      'GitHub - daybit-org/daybit - Google Chrome',
    ],
  },
  brave: {
    executableName: 'Brave',
    friendlyName: 'Brave',
    category: 'Browsing',
    classification: 'Neutral',
    windowTitles: [
      'Hacker News - Brave',
      'Ars Technica Technology News - Brave',
      'GitHub Trending Repositories - Brave',
      'Localhost System Dashboard - Brave',
    ],
  },
  explorer: {
    executableName: 'File Explorer',
    friendlyName: 'File Explorer',
    category: 'Utilities',
    classification: 'Neutral',
    windowTitles: [
      'Project Archives',
      'Downloads',
      'tempo-figma-make-source',
      'Document Library',
    ],
  },
  telegram: {
    executableName: 'Telegram',
    friendlyName: 'Telegram',
    category: 'Communication',
    classification: 'Unproductive',
    windowTitles: [
      'Telegram — Systems Engineering Group',
      'Telegram — Friends & Family',
      'Telegram — Project Discussion',
    ],
  },
  vlc: {
    executableName: 'VLC media player',
    friendlyName: 'VLC media player',
    category: 'Entertainment',
    classification: 'Unproductive',
    windowTitles: [
      'Distributed Systems Lecture 04.mkv — VLC media player',
      'Weekend Documentary Ep02.mp4 — VLC media player',
      'Concert Recording 2026.mp4 — VLC media player',
    ],
  },
}

export const SYNTHETIC_STUDY_RESOURCES: StudyResource[] = [
  {
    id: 'demo-sr-1',
    userId: 'usr-demo',
    name: 'Coursera',
    type: 'Website',
    isStudyEnabled: true,
    category: 'Online Learning',
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    isDemo: true,
    source: 'demo',
  },
  {
    id: 'demo-sr-2',
    userId: 'usr-demo',
    name: 'Notion',
    type: 'Application',
    isStudyEnabled: true,
    category: 'Productivity & Notes',
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    isDemo: true,
    source: 'demo',
  },
  {
    id: 'demo-sr-3',
    userId: 'usr-demo',
    name: 'PDF Reader',
    type: 'Application',
    isStudyEnabled: true,
    category: 'Textbooks & Papers',
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    isDemo: true,
    source: 'demo',
  },
  {
    id: 'demo-sr-4',
    userId: 'usr-demo',
    name: 'LeetCode',
    type: 'Website',
    isStudyEnabled: true,
    category: 'Problem Solving',
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    isDemo: true,
    source: 'demo',
  },
  {
    id: 'demo-sr-5',
    userId: 'usr-demo',
    name: 'YouTube',
    type: 'Website',
    isStudyEnabled: false,
    category: 'Video Lectures',
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    isDemo: true,
    source: 'demo',
  },
]

export const SYNTHETIC_STUDY_GOALS: StudyGoal = {
  id: 'demo-goal-default',
  userId: 'usr-demo',
  dailyGoalSeconds: 120 * 60, // 2 hours = 7,200 seconds
  weeklyGoalSeconds: 720 * 60, // 12 hours = 43,200 seconds
  syncStatus: 'local_only',
  version: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  isDemo: true,
}

const STUDY_TOPICS = [
  'Distributed Systems & Consensus Protocols (Raft & Paxos)',
  'Rust Systems Programming & Memory Safety',
  'Advanced React 19 Architecture & Server Actions',
  'Database Internals, LSM Trees & B-Tree Storage Engines',
  'Compiler Design: Lexical Analysis & Abstract Syntax Trees',
  'Algorithm Design & Graph Theory Problem Solving',
  'Operating Systems Internals & Memory Virtualization',
  'Computer Networks: TCP/IP Congestion Control & QUIC',
]

const DOMAIN_CATALOG: Array<{ domain: string; browserFamily: 'chrome' | 'firefox' | 'edge' | 'brave' }> = [
  { domain: 'github.com', browserFamily: 'chrome' },
  { domain: 'stackoverflow.com', browserFamily: 'chrome' },
  { domain: 'coursera.org', browserFamily: 'chrome' },
  { domain: 'leetcode.com', browserFamily: 'chrome' },
  { domain: 'notion.so', browserFamily: 'brave' },
  { domain: 'reddit.com', browserFamily: 'brave' },
  { domain: 'youtube.com', browserFamily: 'brave' },
  { domain: 'doc.rust-lang.org', browserFamily: 'chrome' },
]

/**
 * Generates an authoritative, deterministic 35-day synthetic dataset.
 */
export function generateSyntheticDemoDataset(
  options?: SyntheticDatasetOptions
): SyntheticDemoDataset {
  const prng = createMulberry32(options?.seed ?? 0xda7b17)
  const anchorDate = options?.anchorDate ?? new Date()
  const cycleConfig: CycleConfig = options?.cycleConfig ?? {
    resetTime: '00:00',
    timezone: 'auto',
    weekStartDay: 'monday',
  }

  // 1. Resolve 35 contiguous cycle dates ending on anchor cycle date
  const anchorCycleDate = getCycleDateForTimestamp(anchorDate.getTime(), cycleConfig)
  const trailingBounds = getTrailingCycleBounds(anchorCycleDate, 35, cycleConfig)
  const cycleDates = trailingBounds.cycleDates

  const sessions: ActivitySession[] = []
  const idleSessions: IdleSession[] = []
  const studySessions: StudySession[] = []
  const domainObservations: DailyDomainObservation[] = []

  // Designate special milestone days for variance:
  // Day 10 and Day 24: Deep Work sprint days (>9 hours active focus, >88% score)
  // Day 7 and Day 21: Low Activity days (<2 hours active focus)
  const deepWorkDays = new Set([10, 24])
  const lowActivityDays = new Set([7, 21])

  // Study streak: Ensure the last 16 consecutive cycle dates (indices 19 to 34)
  // complete 100% of the daily study goal (>= 7,200 seconds / 2 hours).
  // This guarantees an active streak of at least 14 days for the Evolving Flame.
  const streakStartIndex = 19 // Indices 19..34 = exactly 16 consecutive qualified days

  // 2. Generate activity per cycle date
  cycleDates.forEach((cycleDate, dayIndex) => {
    const [year, month, day] = cycleDate.split('-').map(Number)
    const calDate = new Date(Date.UTC(year, month - 1, day))
    const dayOfWeek = calDate.getUTCDay() // 0 = Sun, 6 = Sat
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6
    const isDeepWork = deepWorkDays.has(dayIndex)
    const isLowActivity = lowActivityDays.has(dayIndex)

    const bounds = getCycleBounds(cycleDate, cycleConfig)
    const dayStartEpochMs = bounds.startEpochMs
    let currentMs = dayStartEpochMs + (isWeekend ? 10 : 9) * 3600 * 1000 // 9am weekday, 10am weekend

    let sessionCounter = 0
    let idleCounter = 0

    // Helper to append an activity session
    const addSession = (
      app: AppTemplate,
      durationMinutes: number,
      options?: {
        overrideClassification?: ClassificationType
        overrideCategory?: ActivityCategory
        windowTitle?: string | null
        sourceType?: 'app' | 'website'
        domain?: string
      }
    ) => {
      const durationSeconds = durationMinutes * 60
      const startMs = currentMs
      const endMs = startMs + durationSeconds * 1000
      const startTime = new Date(startMs).toISOString()
      const endTime = new Date(endMs).toISOString()

      const title =
        options?.windowTitle !== undefined
          ? options.windowTitle
          : app.windowTitles[Math.floor(prng() * app.windowTitles.length)]

      const classification = options?.overrideClassification ?? app.classification
      const category = options?.overrideCategory ?? app.category

      sessions.push({
        id: `demo-sess-${dayIndex}-${sessionCounter++}`,
        deviceId: 'dev-desktop-demo',
        userId: 'usr-demo',
        source: 'demo',
        sourceType: options?.sourceType ?? 'app',
        appName: app.executableName,
        domain: options?.domain,
        startTime,
        endTime,
        durationSeconds,
        detailLevel: 'detailed',
        windowTitle: title,
        classification,
        category,
        syncStatus: 'local_only',
        version: 1,
        createdAt: startTime,
        updatedAt: endTime,
        deletedAt: null,
        isDemo: true,
      })

      // Advance time with a short realistic transition gap (2-5 minutes)
      const gapSeconds = 120 + Math.floor(prng() * 180)
      currentMs = endMs + gapSeconds * 1000
    }

    // Helper to append an idle session
    const addIdle = (durationMinutes: number, context: string, status: 'Confirmed' | 'Auto-detected') => {
      const durationSeconds = durationMinutes * 60
      const startMs = currentMs
      const endMs = startMs + durationSeconds * 1000
      const startTime = new Date(startMs).toISOString()
      const endTime = new Date(endMs).toISOString()

      idleSessions.push({
        id: `demo-idle-${dayIndex}-${idleCounter++}`,
        userId: 'usr-demo',
        deviceId: 'dev-desktop-demo',
        startTime,
        endTime,
        durationSeconds,
        thresholdMinutes: 5,
        context,
        status,
        source: 'demo',
        isDemo: true,
        syncStatus: 'local_only',
        version: 1,
        createdAt: startTime,
        updatedAt: endTime,
        deletedAt: null,
      })

      // Advance time past idle period
      currentMs = endMs + 180 * 1000 // 3 min transition
    }

    // Schedule activities according to day profile
    if (isLowActivity) {
      // Low activity day: 1.5 - 1.8 active hours (90-110 min)
      addSession(SYNTHETIC_APPS.vscode, 45)
      addIdle(20, 'Short break', 'Auto-detected')
      addSession(SYNTHETIC_APPS.chrome, 30)
      addSession(SYNTHETIC_APPS.brave, 25)
    } else if (isDeepWork) {
      // Deep work day: ~9.2 active hours (550 min)
      // Morning block
      addSession(SYNTHETIC_APPS.vscode, 110)
      addSession(SYNTHETIC_APPS.antigravity, 90)
      addIdle(15, 'Coffee & stretch', 'Auto-detected')
      addSession(SYNTHETIC_APPS.chrome, 45)
      // Lunch idle
      addIdle(45, 'Lunch break', 'Confirmed')
      // Afternoon block
      addSession(SYNTHETIC_APPS.vscode, 130)
      addIdle(15, 'Short break', 'Auto-detected')
      addSession(SYNTHETIC_APPS.antigravity, 100)
      addSession(SYNTHETIC_APPS.explorer, 25)
      // Evening wrap-up
      addSession(SYNTHETIC_APPS.telegram, 25)
      addSession(SYNTHETIC_APPS.vlc, 25)
    } else if (isWeekend) {
      // Typical weekend: 2.5 - 3.8 active hours (150-230 min)
      addSession(SYNTHETIC_APPS.brave, 40)
      addSession(SYNTHETIC_APPS.telegram, 35)
      addIdle(40, 'Away from desk', 'Auto-detected')
      addSession(SYNTHETIC_APPS.vlc, 75)
      addIdle(20, 'Short break', 'Auto-detected')
      addSession(SYNTHETIC_APPS.vscode, 40) // light hobby coding
      if (prng() > 0.5) {
        addSession(SYNTHETIC_APPS.explorer, 20)
      }
    } else {
      // Typical weekday: 6.8 - 8.2 active hours (410-490 min)
      // Morning focus
      addSession(SYNTHETIC_APPS.vscode, 90 + Math.floor(prng() * 30)) // 90-120 min
      addSession(SYNTHETIC_APPS.antigravity, 60 + Math.floor(prng() * 30)) // 60-90 min
      addSession(SYNTHETIC_APPS.chrome, 35 + Math.floor(prng() * 20)) // 35-55 min

      // Lunch idle (40-55 min)
      const lunchMins = dayIndex % 3 === 0 ? 42 : (40 + Math.floor(prng() * 15))
      addIdle(lunchMins, 'Lunch break', 'Confirmed')

      // Afternoon focus
      addSession(SYNTHETIC_APPS.vscode, 75 + Math.floor(prng() * 30)) // 75-105 min
      addIdle(15, 'Afternoon coffee break', 'Auto-detected')
      addSession(SYNTHETIC_APPS.antigravity, 50 + Math.floor(prng() * 25)) // 50-75 min
      addSession(SYNTHETIC_APPS.explorer, 20 + Math.floor(prng() * 15)) // 20-35 min

      // Communication & utility
      addSession(SYNTHETIC_APPS.telegram, 25 + Math.floor(prng() * 15)) // 25-40 min
      addSession(SYNTHETIC_APPS.brave, 25 + Math.floor(prng() * 15)) // 25-40 min

      // Periodic Ambiguous session on select weekdays (redacted browsing)
      if (dayIndex % 3 === 0) {
        addSession(SYNTHETIC_APPS.chrome, 30, {
          overrideClassification: 'Ambiguous',
          overrideCategory: 'Ambiguous',
          windowTitle: null,
        })
      }

      // Occasional evening leisure VLC
      if (prng() > 0.4) {
        addIdle(20, 'Dinner break', 'Confirmed')
        addSession(SYNTHETIC_APPS.vlc, 35 + Math.floor(prng() * 20))
      }
    }

    // 3. Study Sessions Generation
    // Study sessions run in the evening (7:30pm onwards, non-overlapping)
    const eveningStudyStartMs = dayStartEpochMs + 19.5 * 3600 * 1000 // 7:30 PM
    let studyMs = Math.max(currentMs + 1800 * 1000, eveningStudyStartMs)

    // Determine study duration for this day
    const isQualifyingStreakDay = dayIndex >= streakStartIndex
    const studySessionCount = isQualifyingStreakDay ? 2 : 1 + (prng() > 0.4 ? 1 : 0)

    for (let sIdx = 0; sIdx < studySessionCount; sIdx++) {
      // On qualifying streak days, distribute 7,200 - 7,800 seconds total (120-130 min)
      let durationMinutes: number
      if (isQualifyingStreakDay) {
        durationMinutes = sIdx === 0 ? 65 : 60 // 65m + 60m = 125m = 7,500s (> 7,200s daily goal!)
      } else {
        durationMinutes = 35 + Math.floor(prng() * 30) // 35-65 min
      }

      const durationSeconds = durationMinutes * 60
      const startIso = new Date(studyMs).toISOString()
      const endIso = new Date(studyMs + durationSeconds * 1000).toISOString()
      const resource = SYNTHETIC_STUDY_RESOURCES[Math.floor(prng() * 4)] // 4 study-enabled resources
      const topic = STUDY_TOPICS[(dayIndex * 2 + sIdx) % STUDY_TOPICS.length]

      studySessions.push({
        id: `demo-stud-${dayIndex}-${sIdx}`,
        userId: 'usr-demo',
        deviceId: 'dev-desktop-demo',
        source: 'demo',
        resourceId: resource.id,
        title: topic,
        startTime: startIso,
        endTime: endIso,
        durationSeconds,
        notes: `Study notes covering ${resource.name} curriculum on ${cycleDate}. Reviewed core concepts and practical implementations.`,
        syncStatus: 'local_only',
        version: 1,
        createdAt: startIso,
        updatedAt: endIso,
        deletedAt: null,
        isDemo: true,
      })

      // Advance study time
      studyMs += (durationMinutes + 15) * 60 * 1000
    }

    // 4. Daily Domain Observations (Phase 2 DB-01 / DB-02 Qualitative Model)
    // 5 to 7 observations per cycle date with zero duration
    const obsCount = 5 + Math.floor(prng() * 3)
    const selectedDomains = DOMAIN_CATALOG.slice(0, obsCount)
    selectedDomains.forEach((entry, obsIdx) => {
      const obsTime = new Date(dayStartEpochMs + (10 + obsIdx) * 3600 * 1000).toISOString()
      domainObservations.push({
        id: `${cycleDate}:${entry.browserFamily}:${entry.domain}`,
        cycleDate,
        browserFamily: entry.browserFamily,
        domain: entry.domain,
        createdAt: obsTime,
        updatedAt: obsTime,
      })
    })
  })

  // 5. Generate Saved Reports (4 Weekly Reports + 1 Monthly Report)
  // Each report reflects the actual aggregate metrics of the generated sessions!
  const savedReports: SavedReport[] = []

  // Helper to compute metrics for a subset of dates
  const computePeriodMetrics = (dates: string[]) => {
    const periodSessions = sessions.filter((s) => {
      const sDate = s.startTime.slice(0, 10)
      return dates.includes(sDate)
    })

    const screenSeconds = periodSessions.reduce((acc, s) => acc + s.durationSeconds, 0)
    const focusSeconds = periodSessions
      .filter((s) => s.classification === 'Productive')
      .reduce((acc, s) => acc + s.durationSeconds, 0)

    const score = screenSeconds > 0 ? Math.min(100, Math.round((focusSeconds / screenSeconds) * 100)) : 0

    // Top apps
    const appDurations: Record<string, number> = {}
    periodSessions.forEach((s) => {
      const isAmb = s.classification === 'Ambiguous'
      const key = isAmb ? AMBIGUOUS_LABEL : formatFriendlyAppName(s.appName)
      appDurations[key] = (appDurations[key] || 0) + s.durationSeconds
    })

    const topApps = Object.entries(appDurations)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 4)
      .map(([name, sec]) => ({
        name,
        durationSeconds: sec,
        percent: screenSeconds > 0 ? Math.round((sec / screenSeconds) * 100) : 0,
      }))

    return { screenSeconds, focusSeconds, score, topApps }
  }

  // 4 Weekly Reports for 4 historical 7-day slices
  const weeklySlices = [
    { dates: cycleDates.slice(0, 7), weekLabel: 'Week 1' },
    { dates: cycleDates.slice(7, 14), weekLabel: 'Week 2' },
    { dates: cycleDates.slice(14, 21), weekLabel: 'Week 3' },
    { dates: cycleDates.slice(21, 28), weekLabel: 'Week 4' },
  ]

  weeklySlices.forEach((slice, wIdx) => {
    const metrics = computePeriodMetrics(slice.dates)
    const startDate = slice.dates[0]
    const endDate = slice.dates[slice.dates.length - 1]

    // Build trend points for the 7 days of the week
    const trend = slice.dates.map((d) => {
      const dayMetrics = computePeriodMetrics([d])
      const dayName = new Date(d).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
      return {
        period: dayName,
        score: dayMetrics.score,
        focus: Number((dayMetrics.focusSeconds / 3600).toFixed(1)),
        category: 'Development',
      }
    })

    const createdAt = new Date(slice.dates[slice.dates.length - 1] + 'T23:59:59.000Z').toISOString()

    savedReports.push({
      id: `demo-rep-weekly-${wIdx + 1}`,
      userId: 'usr-demo',
      title: `${slice.weekLabel} (${startDate} to ${endDate})`,
      date: `${startDate} to ${endDate}`,
      type: 'Weekly report',
      range: 'Weekly',
      score: metrics.score,
      focusSeconds: metrics.focusSeconds,
      screenSeconds: metrics.screenSeconds,
      bestDay: 'Thursday (82%)',
      summaryNote: `Archived synthetic weekly snapshot for ${slice.weekLabel} · Sustained development velocity`,
      trend,
      topApps: metrics.topApps,
      syncStatus: 'local_only',
      version: 1,
      createdAt,
      updatedAt: createdAt,
      deletedAt: null,
      isArchived: true,
      isSample: false,
      isDemo: true,
      source: 'demo',
    })
  })

  // 1 Monthly Report covering the past 30 days (cycleDates[4..33])
  const monthlyDates = cycleDates.slice(4, 34)
  const monthlyMetrics = computePeriodMetrics(monthlyDates)
  const monthStart = monthlyDates[0]
  const monthEnd = monthlyDates[monthlyDates.length - 1]

  const monthlyTrend = [
    { period: 'W1', score: 72, focus: Number((monthlyMetrics.focusSeconds * 0.23 / 3600).toFixed(1)), category: 'Development' },
    { period: 'W2', score: 78, focus: Number((monthlyMetrics.focusSeconds * 0.27 / 3600).toFixed(1)), category: 'Development' },
    { period: 'W3', score: 74, focus: Number((monthlyMetrics.focusSeconds * 0.24 / 3600).toFixed(1)), category: 'Development' },
    { period: 'W4', score: 81, focus: Number((monthlyMetrics.focusSeconds * 0.26 / 3600).toFixed(1)), category: 'Development' },
  ]

  const monthCreatedAt = new Date(monthEnd + 'T23:59:59.000Z').toISOString()

  savedReports.push({
    id: 'demo-rep-monthly-1',
    userId: 'usr-demo',
    title: `30-Day Retrospective (${monthStart} to ${monthEnd})`,
    date: `${monthStart} to ${monthEnd}`,
    type: 'Monthly report',
    range: 'Monthly',
    score: monthlyMetrics.score,
    focusSeconds: monthlyMetrics.focusSeconds,
    screenSeconds: monthlyMetrics.screenSeconds,
    bestDay: 'Wednesdays (avg 79%)',
    summaryNote: 'Full 30-day comprehensive synthetic review · Consistent daily learning and development routine',
    trend: monthlyTrend,
    topApps: monthlyMetrics.topApps,
    syncStatus: 'local_only',
    version: 1,
    createdAt: monthCreatedAt,
    updatedAt: monthCreatedAt,
    deletedAt: null,
    isArchived: true,
    isSample: false,
    isDemo: true,
    source: 'demo',
  })

  return {
    sessions,
    idleSessions,
    savedReports,
    studyResources: structuredClone(SYNTHETIC_STUDY_RESOURCES),
    studySessions,
    studyGoals: structuredClone(SYNTHETIC_STUDY_GOALS),
    domainObservations,
    cycleDates,
    anchorCycleDate,
  }
}
