import { test } from 'node:test'
import assert from 'node:assert/strict'

// Polyfill in-memory localStorage for Node test runner
const memoryStore: Record<string, string> = {}
  ; (globalThis as any).localStorage = {
    getItem: (k: string) => memoryStore[k] ?? null,
    setItem: (k: string, v: string) => { memoryStore[k] = v },
    removeItem: (k: string) => { delete memoryStore[k] },
    clear: () => { Object.keys(memoryStore).forEach((k) => delete memoryStore[k]) },
    length: 0,
    key: () => null,
  }
  ; (globalThis as any).window = globalThis

import {
  calculateAuthoritativeStudyMetrics,
  calculateSessionReview,
} from '../../src/core/utils/authoritativeStudyCalculation'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import {
  generateEffectiveClassificationTimeline,
  mergeDisjointIntervals,
} from '../../src/core/utils/effectiveClassificationTimeline'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import type { ActivitySession, IdleSession, StudyResource, StudySession } from '../../src/core/models'
import type { CycleConfig } from '../../src/core/utils/cycle'

const testCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

test('DAYBIT — Cross-System Net Classification Accounting Suite', async (t) => {
  const resetState = () => {
    dataModeService.setMode('real')
    setStoredItem('classification-history', null)
    setStoredItem('classification-history-demo', null)
    setStoredItem('study-sessions', [])
    setStoredItem('study-sessions-demo', [])
    setStoredItem('study-resources', [])
    youtubeClassificationService.clearAllRules()
    youtubeClassificationService.setConsent('granted')
  }

  resetState()

  await t.test('1. Core Invariant: Net Effective Partitioning of Parent Browser, Child Website & Grandchild Videos', () => {
    resetState()
    const t0 = '2026-11-26T10:00:00.000Z'
    const t1 = '2026-11-26T11:00:00.000Z'

    // Configure Video Rules:
    // Video 1 (vid-study): Productive, Study Resource
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-study-1',
      title: 'Advanced Engineering Lecture',
      classification: 'Productive',
      category: 'Productivity',
      isStudy: true,
      isEnabled: true,
      priority: 5,
      effectiveFrom: t0,
    })

    // Video 2 (vid-fun): Unproductive, Non-Study
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-fun-2',
      title: 'Gaming Highlights',
      classification: 'Unproductive',
      category: 'Entertainment',
      isStudy: false,
      isEnabled: true,
      priority: 5,
      effectiveFrom: t0,
    })

    // Video 3 (vid-code): Productive, but Non-Study
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-code-3',
      title: 'Commercial Framework Teardown',
      classification: 'Productive',
      category: 'Development',
      isStudy: false,
      isEnabled: true,
      priority: 5,
      effectiveFrom: t0,
    })

    // Sessions:
    // Parent Browser: Chrome (10:00 to 11:00 = 60m / 3600s), Neutral
    // Child Website: youtube.com (10:05 to 10:55 = 50m / 3000s), Unproductive
    // Grandchild Video 1: 10:10 to 10:30 (20m / 1200s), Productive + Study
    // Grandchild Video 2: 10:30 to 10:40 (10m / 600s), Unproductive
    // Grandchild Video 3: 10:40 to 10:45 (5m / 300s), Productive + Non-Study
    const sessions: ActivitySession[] = [
      {
        id: 'sess-parent-browser',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        source: 'desktop_agent',
        sourceType: 'app',
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        startTime: t0,
        endTime: t1,
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: t0,
        updatedAt: t1,
        deletedAt: null,
      },
      {
        id: 'sess-child-website',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        startTime: '2026-11-26T10:05:00.000Z',
        endTime: '2026-11-26T10:55:00.000Z',
        durationSeconds: 3000,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T10:05:00.000Z',
        updatedAt: '2026-11-26T10:55:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sess-grandchild-video-1',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-study-1',
        youtubeMetadata: { videoId: 'vid-study-1' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Productive',
        category: 'Productivity',
        detailLevel: 'detailed',
        startTime: '2026-11-26T10:10:00.000Z',
        endTime: '2026-11-26T10:30:00.000Z',
        durationSeconds: 1200,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T10:10:00.000Z',
        updatedAt: '2026-11-26T10:30:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sess-grandchild-video-2',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-fun-2',
        youtubeMetadata: { videoId: 'vid-fun-2' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        startTime: '2026-11-26T10:30:00.000Z',
        endTime: '2026-11-26T10:40:00.000Z',
        durationSeconds: 600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T10:30:00.000Z',
        updatedAt: '2026-11-26T10:40:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sess-grandchild-video-3',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-code-3',
        youtubeMetadata: { videoId: 'vid-code-3' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        startTime: '2026-11-26T10:40:00.000Z',
        endTime: '2026-11-26T10:45:00.000Z',
        durationSeconds: 300,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T10:40:00.000Z',
        updatedAt: '2026-11-26T10:45:00.000Z',
        deletedAt: null,
      },
    ]

    // 1. Generate Authoritative Net Classification Timeline
    const timeline = generateEffectiveClassificationTimeline({
      sessions,
      idleSessions: [],
      studyResources: [],
      timeRange: { startMs: Date.parse(t0), endMs: Date.parse(t1) },
    })

    // Total net time must exactly equal 3600 seconds (60m)
    assert.strictEqual(timeline.activeAppSeconds, 3600, 'Net active app time strictly equals 3600s')

    // Net Effective Classified Seconds:
    // Study: Video 1 = 1200s (20m)
    // Productive Non-Study: Video 3 = 300s (5m)
    // Unproductive: Website (5m + 10m = 15m = 900s) + Video 2 (10m = 600s) = 1500s (25m)
    // Neutral (Other): Chrome remaining = 5m + 5m = 10m = 600s
    // Total sum = 1200 + 300 + 1500 + 600 = 3600s
    assert.strictEqual(timeline.categorySeconds.study, 1200, 'Study net seconds = 1200s')
    assert.strictEqual(timeline.categorySeconds.productive, 300, 'Productive net seconds = 300s')
    assert.strictEqual(timeline.categorySeconds.unproductive, 1500, 'Unproductive net seconds = 1500s')
    assert.strictEqual(timeline.categorySeconds.other, 600, 'Other (Neutral) net seconds = 600s')
    assert.strictEqual(
      timeline.categorySeconds.study +
      timeline.categorySeconds.productive +
      timeline.categorySeconds.unproductive +
      timeline.categorySeconds.other,
      3600,
      'Categories sum exactly to 3600s'
    )

    // Study Resource Seconds = 1200s
    assert.strictEqual(timeline.studyResourceSeconds, 1200)
    // Non-Study Seconds = 2400s (300 productive non-study + 1500 unproductive + 600 neutral)
    assert.strictEqual(timeline.nonStudySeconds, 2400)
    assert.strictEqual(timeline.studyResourceSeconds + timeline.nonStudySeconds, 3600)

    // 2. Special Study Session Review Acceptance:
    // The reviewer must deduct ONLY the final effective Non-Study intervals (2400s), NOT the gross browser (3600s) or website (3000s)
    const review = calculateSessionReview({
      startTime: t0,
      endTime: t1,
      grossDurationSeconds: 3600,
      trackingSessions: sessions,
      idleSessions: [],
      studyResources: [],
      deductIdle: true,
      deductSleep: true,
    })

    // Resource overlap: Video 1 (1200s) is credited as Study Resource, NOT deducted
    assert.strictEqual(review.resourceOverlapSeconds, 1200, 'Video 1 credited to resource overlap')
    // Non-study app deductions: exactly 2400s (NOT 3000s gross website, NOT 3600s gross browser)
    assert.strictEqual(review.nonStudyAppSeconds, 2400, 'Non-study deductions equal net non-study intervals (2400s)')
    // Net manual contribution = 3600 gross - 2400 deductions = 1200s
    assert.strictEqual(review.netContributionSeconds, 1200, 'Net contribution = 1200s')
    // Increment to Metric C: 1200 net - 1200 resource overlap = 0s
    assert.strictEqual(review.totalStudyIncrementSeconds, 0, 'Zero double counting against Metric A')

    // Top study resources: Video 1
    assert.strictEqual(review.topStudyResources?.length, 1)
    assert.strictEqual(review.topStudyResources?.[0].seconds, 1200)
    assert.strictEqual(review.topStudyResources?.[0].name, 'Advanced Engineering Lecture')

    // Top non-study apps: contains youtube.com (900s), Gaming Highlights (600s), chrome.exe (600s), Commercial Framework Teardown (300s)
    const nonStudyNames = review.topNonStudyApps?.map((a) => a.name)
    assert.ok(nonStudyNames?.includes('youtube.com'), 'Contains net youtube.com website interval')
    assert.ok(nonStudyNames?.includes('Gaming Highlights'), 'Contains Unproductive video interval')
    assert.ok(nonStudyNames?.includes('Commercial Framework Teardown'), 'Contains Productive non-study video interval')

    // 3. Metric A & Metric C Reconciliation
    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: sessions,
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      cycleConfig: testCycleConfig,
      selectedDate: new Date(t0),
      period: 'Daily',
    })

    assert.strictEqual(metrics.studyResourcesScreenSeconds, 1200, 'Metric A credits exactly 1200s for Video 1')
    assert.strictEqual(metrics.totalStudySeconds, 1200, 'Metric C equals Metric A union (1200s)')

    // 4. Productivity Distribution Reuses Exact Same Timeline
    const distribution = calculateProductivityDistribution({
      sessions,
      studyResources: [],
      studySessions: [],
      overrides: {},
      selectedDate: new Date(t0),
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(distribution.totalMinutes, 60, 'Total minutes = 60')
    assert.strictEqual(distribution.studyMinutes, 20, 'Study = 20m (1200s)')
    assert.strictEqual(distribution.productiveMinutes, 5, 'Productive = 5m (300s)')
    assert.strictEqual(distribution.unproductiveMinutes, 25, 'Unproductive = 25m (1500s)')
    assert.strictEqual(distribution.otherMinutes, 10, 'Other = 10m (600s)')
    assert.strictEqual(
      distribution.studyMinutes +
      distribution.productiveMinutes +
      distribution.unproductiveMinutes +
      distribution.otherMinutes,
      60
    )
  })

  await t.test('2. Unproductive Child Video is Deducted when Overriding a Study Parent', () => {
    resetState()
    const t0 = '2026-11-26T12:00:00.000Z'
    const t1 = '2026-11-26T13:00:00.000Z'

    // Chrome designated as Study Resource
    const studyResources: StudyResource[] = [
      {
        id: 'sr-chrome',
        userId: 'u1',
        name: 'Google Chrome',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Study Browser',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
      },
    ]

    // Video rule: Unproductive video (20m)
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-distraction',
      title: 'Distracting Clips',
      classification: 'Unproductive',
      category: 'Entertainment',
      isStudy: false,
      isEnabled: true,
      priority: 5,
      effectiveFrom: t0,
    })

    const sessions: ActivitySession[] = [
      {
        id: 'sess-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        source: 'desktop_agent',
        sourceType: 'app',
        classification: 'Productive',
        category: 'Browsing',
        detailLevel: 'detailed',
        startTime: t0,
        endTime: t1,
        durationSeconds: 3600, // 60 min
        syncStatus: 'local_only',
        version: 1,
        createdAt: t0,
        updatedAt: t1,
        deletedAt: null,
      },
      {
        id: 'sess-video-distraction',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-distraction',
        youtubeMetadata: { videoId: 'vid-distraction' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        startTime: '2026-11-26T12:10:00.000Z',
        endTime: '2026-11-26T12:30:00.000Z',
        durationSeconds: 1200, // 20 min
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T12:10:00.000Z',
        updatedAt: '2026-11-26T12:30:00.000Z',
        deletedAt: null,
      },
    ]

    // In Session Review:
    // Chrome Study Resource overlap = 3600 - 1200 = 2400s (40m)
    // Non-study app deduction = 1200s (20m, the Unproductive child video!)
    const review = calculateSessionReview({
      startTime: t0,
      endTime: t1,
      grossDurationSeconds: 3600,
      trackingSessions: sessions,
      idleSessions: [],
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    assert.strictEqual(review.resourceOverlapSeconds, 2400, 'Chrome study overlap is 2400s')
    assert.strictEqual(review.nonStudyAppSeconds, 1200, 'Unproductive child video IS deducted (1200s)')
    assert.strictEqual(review.netContributionSeconds, 2400, 'Net manual contribution = 2400s')
    assert.strictEqual(review.totalStudyIncrementSeconds, 0)
    assert.strictEqual(review.topNonStudyApps?.[0].name, 'Distracting Clips')
    assert.strictEqual(review.topNonStudyApps?.[0].seconds, 1200)
  })

  await t.test('3. Productive but Non-Study Interval is Deducted from Manual Session', () => {
    resetState()
    const t0 = '2026-11-26T14:00:00.000Z'
    const t1 = '2026-11-26T14:30:00.000Z'

    // User watching a technical coding video (Productive, but NOT designated as Study Resource)
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-work-code',
      title: 'Rust Architecture Teardown',
      classification: 'Productive',
      category: 'Development',
      isStudy: false, // NOT Study
      isEnabled: true,
      priority: 5,
    })

    const sessions: ActivitySession[] = [
      {
        id: 'sess-code-vid',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-work-code',
        youtubeMetadata: { videoId: 'vid-work-code' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        startTime: '2026-11-26T14:00:00.000Z',
        endTime: '2026-11-26T14:20:00.000Z',
        durationSeconds: 1200, // 20m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T14:00:00.000Z',
        updatedAt: '2026-11-26T14:20:00.000Z',
        deletedAt: null,
      },
    ]

    // Metric A must NOT include this video (isStudy = false)
    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: sessions,
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      cycleConfig: testCycleConfig,
      selectedDate: new Date(t0),
      period: 'Daily',
    })
    assert.strictEqual(metrics.studyResourcesScreenSeconds, 0, 'Metric A = 0s (not study)')

    // Session review: Non-study apps must deduct this video from manual study session
    const review = calculateSessionReview({
      startTime: t0,
      endTime: t1,
      grossDurationSeconds: 1800,
      trackingSessions: sessions,
      idleSessions: [],
      studyResources: [],
      deductIdle: true,
      deductSleep: true,
    })

    assert.strictEqual(review.resourceOverlapSeconds, 0, 'Resource overlap = 0s')
    assert.strictEqual(review.nonStudyAppSeconds, 1200, 'Non-study deduction = 1200s (Productive non-study is deducted)')
    assert.strictEqual(review.netContributionSeconds, 600, 'Net manual contribution = 600s')
    assert.strictEqual(review.totalStudyIncrementSeconds, 600, 'Study increment = 600s')
  })

  await t.test('4. Full Cross-System Arithmetic Reconciliation: Gross vs Net vs Deductions', () => {
    resetState()
    const t0 = '2026-11-26T16:00:00.000Z'
    const t1 = '2026-11-26T17:00:00.000Z'

    // Configure video rule:
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-reconcile-1',
      title: 'Linear Algebra Lecture',
      classification: 'Productive',
      category: 'Productivity',
      isStudy: true,
      isEnabled: true,
      priority: 5,
      effectiveFrom: t0,
    })

    // Gross activities:
    // Browser: 60m (3600s)
    // Website: 40m (2400s)
    // Video: 25m (1500s)
    // Gross tracked total across all sources = 3600 + 2400 + 1500 = 7500s (125 mins!)
    const sessions: ActivitySession[] = [
      {
        id: 's-browser-rec',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        source: 'desktop_agent',
        sourceType: 'app',
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        startTime: t0,
        endTime: t1,
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: t0,
        updatedAt: t1,
        deletedAt: null,
      },
      {
        id: 's-web-rec',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        startTime: '2026-11-26T16:10:00.000Z',
        endTime: '2026-11-26T16:50:00.000Z',
        durationSeconds: 2400,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T16:10:00.000Z',
        updatedAt: '2026-11-26T16:50:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-vid-rec',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-reconcile-1',
        youtubeMetadata: { videoId: 'vid-reconcile-1' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Productive',
        category: 'Productivity',
        detailLevel: 'detailed',
        startTime: '2026-11-26T16:15:00.000Z',
        endTime: '2026-11-26T16:40:00.000Z',
        durationSeconds: 1500,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T16:15:00.000Z',
        updatedAt: '2026-11-26T16:40:00.000Z',
        deletedAt: null,
      },
    ]

    const timeline = generateEffectiveClassificationTimeline({
      sessions,
      idleSessions: [],
      studyResources: [],
      timeRange: { startMs: Date.parse(t0), endMs: Date.parse(t1) },
    })

    // Net Screen Time = EXACTLY 3600s (zero gross addition)
    assert.strictEqual(timeline.activeAppSeconds, 3600)

    // Net Classified intervals:
    // Study: Video = 1500s (25m)
    // Non-Study: 3600 - 1500 = 2100s (35m)
    assert.strictEqual(timeline.studyResourceSeconds, 1500)
    assert.strictEqual(timeline.nonStudySeconds, 2100)
    assert.strictEqual(timeline.studyResourceSeconds + timeline.nonStudySeconds, 3600)

    // Review Session Deductions
    const review = calculateSessionReview({
      startTime: t0,
      endTime: t1,
      grossDurationSeconds: 3600,
      trackingSessions: sessions,
      idleSessions: [],
      studyResources: [],
      deductIdle: true,
      deductSleep: true,
    })

    assert.strictEqual(review.resourceOverlapSeconds, 1500)
    assert.strictEqual(review.nonStudyAppSeconds, 2100)
    assert.strictEqual(review.netContributionSeconds, 1500)
    assert.strictEqual(review.totalStudyIncrementSeconds, 0)

    // Cross-system invariant:
    // Net Classified Time == Deductions + Net Contribution == Gross Screen Time
    assert.strictEqual(review.nonStudyAppSeconds + review.netContributionSeconds, 3600)
  })

  await t.test('5. Prospective Rule Modification During Active Session', () => {
    resetState()
    const t0 = '2026-11-26T18:00:00.000Z'
    const t1 = '2026-11-26T19:00:00.000Z'
    const tMid = Date.parse('2026-11-26T18:30:00.000Z')

    // Rule change at 18:30:
    // From 18:00 to 18:30: domain 'docs.example.com' was Neutral
    // At 18:30: rule updated to Study
    classificationHistoryService.recordRuleChange({
      targetType: 'website',
      targetName: 'docs.example.com',
      classification: 'Productive',
      category: 'Productivity',
      isStudy: true,
      effectiveFrom: tMid,
    })

    const sessions: ActivitySession[] = [
      {
        id: 's-docs',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'docs.example.com',
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Neutral',
        category: 'Productivity',
        detailLevel: 'detailed',
        startTime: t0,
        endTime: t1,
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: t0,
        updatedAt: t1,
        deletedAt: null,
      },
    ]

    const timeline = generateEffectiveClassificationTimeline({
      sessions,
      idleSessions: [],
      studyResources: [],
      timeRange: { startMs: Date.parse(t0), endMs: Date.parse(t1) },
    })

    // Slices:
    // [18:00, 18:30]: Neutral (Non-Study, 1800s)
    // [18:30, 19:00]: Study (Study, 1800s)
    assert.strictEqual(timeline.intervals.length, 2)
    assert.strictEqual(timeline.intervals[0].isStudy, false)
    assert.strictEqual(timeline.intervals[0].durationSeconds, 1800)
    assert.strictEqual(timeline.intervals[1].isStudy, true)
    assert.strictEqual(timeline.intervals[1].durationSeconds, 1800)
    assert.strictEqual(timeline.studyResourceSeconds, 1800)
    assert.strictEqual(timeline.nonStudySeconds, 1800)
  })
})

