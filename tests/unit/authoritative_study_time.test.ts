import { test } from 'node:test'
import assert from 'node:assert'
import {
  calculateAuthoritativeStudyMetrics,
  calculateSessionReview,
  calculateIntervalUnionSeconds,
  mergeDisjointIntervals,
} from '../../src/core/utils/authoritativeStudyCalculation'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import { calculateScreenTimeAccounting } from '../../src/core/utils/screenTimeAccounting'
import { calculateStudyTimeComparison } from '../../src/components/study/StudyTimeSummaryCard'
import type {
  ActivitySession,
  CycleConfig,
  IdleSession,
  StudyResource,
  StudySession,
  StudySessionReview,
} from '../../src/core/models'
import { getStoredItem, setStoredItem } from '../../src/core/utils/storage'

const testCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

const testDate = new Date('2026-11-22T12:00:00.000Z')

test('DAYBIT — Authoritative Total Study Time & Session Review Suite', async (t) => {
  const resetTestState = () => {
    dataModeService.setMode('real')
    setStoredItem('classification-history', null)
    setStoredItem('classification-history-demo', null)
    setStoredItem('study-sessions', [])
    setStoredItem('study-sessions-demo', [])
    setStoredItem('study-resources', [])
    setStoredItem('study-resources-demo', [])
    ;(studyService as any).cachedSessions = []
    ;(studyService as any).cachedResources = []
    ;(classificationHistoryService as any).cachedHistory = null
    ;(classificationHistoryService as any).isInitialized = false
    classificationHistoryService.initializeMigrationBaseline()
  }

  await t.test('1. Interval Union Math: Merges disjoint and overlapping intervals with zero double-counting', () => {
    const intervals = [
      { start: 1000, end: 3000 },
      { start: 2500, end: 4000 },
      { start: 5000, end: 6000 },
    ]
    const merged = mergeDisjointIntervals(intervals)
    assert.strictEqual(merged.length, 2)
    assert.strictEqual(merged[0].start, 1000)
    assert.strictEqual(merged[0].end, 4000)
    assert.strictEqual(merged[1].start, 5000)
    assert.strictEqual(merged[1].end, 6000)

    const totalSec = calculateIntervalUnionSeconds(intervals)
    // (4000 - 1000) = 3000ms + (6000 - 5000) = 1000ms => 4000ms = 4 seconds
    assert.strictEqual(totalSec, 4)
  })

  await t.test('2. Metric A Only (Resource-only study): Total Study Time equals Resource Screen Time', () => {
    resetTestState()
    const studyResources: StudyResource[] = [
      {
        id: 'sr-notion',
        userId: 'usr-1',
        name: 'Notion',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Notes',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T00:00:00Z',
        updatedAt: '2026-11-22T00:00:00Z',
        deletedAt: null,
      },
    ]

    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Notion',
        windowTitle: 'Operating Systems Chapter 5',
        category: 'Study',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z', // 60 min
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
    ]

    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions: [],
      studyResources,
      idleSessions: [],
      cycleConfig: testCycleConfig,
      selectedDate: testDate,
      period: 'Daily',
    })

    assert.strictEqual(metrics.studyResourcesScreenSeconds, 3600)
    assert.strictEqual(metrics.reviewedManualStudySeconds, 0)
    assert.strictEqual(metrics.totalStudySeconds, 3600)
    assert.strictEqual(metrics.totalStudyMinutes, 60)
  })

  await t.test('3. Metric B Only (Confirmed manual study): Total Study Time equals Reviewed Manual Study Time', () => {
    resetTestState()
    const studySessions: StudySession[] = [
      {
        id: 'stud-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        source: 'manual',
        resourceId: null,
        title: 'Offline Textbook Reading',
        startTime: '2026-11-22T14:00:00.000Z',
        endTime: '2026-11-22T15:30:00.000Z', // 90 min
        durationSeconds: 5400,
        status: 'confirmed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T15:30:00.000Z',
        updatedAt: '2026-11-22T15:30:00.000Z',
        deletedAt: null,
      },
    ]

    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: [],
      studySessions,
      studyResources: [],
      idleSessions: [],
      cycleConfig: testCycleConfig,
      selectedDate: testDate,
      period: 'Daily',
    })

    assert.strictEqual(metrics.studyResourcesScreenSeconds, 0)
    assert.strictEqual(metrics.reviewedManualStudySeconds, 5400)
    assert.strictEqual(metrics.totalStudySeconds, 5400)
    assert.strictEqual(metrics.totalStudyMinutes, 90)
  })

  await t.test('4. Partial Overlap (Union Math): Confirmed manual study overlapping with resource is not double-counted', () => {
    resetTestState()
    // Resource active 10:00 to 11:00 (60 min)
    // Manual study logged 10:30 to 11:30 (60 min)
    // Total span: 10:00 to 11:30 = 90 min (not 120 min)
    const studyResources: StudyResource[] = [
      {
        id: 'sr-notion',
        userId: 'usr-1',
        name: 'Notion',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Notes',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T00:00:00Z',
        updatedAt: '2026-11-22T00:00:00Z',
        deletedAt: null,
      },
    ]

    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Notion',
        windowTitle: 'Database Notes',
        category: 'Study',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
    ]

    const studySessions: StudySession[] = [
      {
        id: 'stud-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        source: 'manual',
        resourceId: null,
        title: 'Deep Focus Session',
        startTime: '2026-11-22T10:30:00.000Z',
        endTime: '2026-11-22T11:30:00.000Z',
        durationSeconds: 3600,
        status: 'confirmed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:30:00.000Z',
        updatedAt: '2026-11-22T11:30:00.000Z',
        deletedAt: null,
      },
    ]

    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions,
      studyResources,
      idleSessions: [],
      cycleConfig: testCycleConfig,
      selectedDate: testDate,
      period: 'Daily',
    })

    assert.strictEqual(metrics.studyResourcesScreenSeconds, 3600)
    assert.strictEqual(metrics.reviewedManualStudySeconds, 3600)
    assert.strictEqual(metrics.totalStudySeconds, 5400) // 90 min! (10:00 to 11:30)
    assert.strictEqual(metrics.totalStudyMinutes, 90)
  })

  await t.test('5. Complete Overlap: Stopwatch running entirely during resource activity does not inflate Total Study Time', () => {
    resetTestState()
    // Resource active 10:00 to 11:00 (60 min)
    // Stopwatch ran 10:15 to 10:45 (30 min)
    // Total Study Time remains exactly 60 min!
    const studyResources: StudyResource[] = [
      {
        id: 'sr-notion',
        userId: 'usr-1',
        name: 'Notion',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Notes',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T00:00:00Z',
        updatedAt: '2026-11-22T00:00:00Z',
        deletedAt: null,
      },
    ]

    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Notion',
        windowTitle: 'Notes',
        category: 'Study',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
    ]

    const studySessions: StudySession[] = [
      {
        id: 'stud-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        source: 'manual',
        resourceId: null,
        title: 'Notion Sub-session',
        startTime: '2026-11-22T10:15:00.000Z',
        endTime: '2026-11-22T10:45:00.000Z',
        durationSeconds: 1800,
        status: 'confirmed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:45:00.000Z',
        updatedAt: '2026-11-22T10:45:00.000Z',
        deletedAt: null,
      },
    ]

    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions,
      studyResources,
      idleSessions: [],
      cycleConfig: testCycleConfig,
      selectedDate: testDate,
      period: 'Daily',
    })

    assert.strictEqual(metrics.studyResourcesScreenSeconds, 3600)
    assert.strictEqual(metrics.reviewedManualStudySeconds, 1800)
    assert.strictEqual(metrics.totalStudySeconds, 3600) // Exactly 60 min!
    assert.strictEqual(metrics.totalStudyMinutes, 60)
  })

  await t.test('6. Non-Study Application Usage: Automatically deducted in session review', () => {
    resetTestState()
    // Timer ran 14:00 to 15:00 (60 min gross)
    // During this time: 15 min on Slack (Non-study productive app)
    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-slack',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Slack',
        windowTitle: 'Team Chat',
        classification: 'Productive',
        category: 'Communication',
        startTime: '2026-11-22T14:15:00.000Z',
        endTime: '2026-11-22T14:30:00.000Z', // 15 min
        durationSeconds: 900,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T14:30:00.000Z',
        updatedAt: '2026-11-22T14:30:00.000Z',
        deletedAt: null,
      },
    ]

    const review = calculateSessionReview({
      startTime: '2026-11-22T14:00:00.000Z',
      endTime: '2026-11-22T15:00:00.000Z',
      grossDurationSeconds: 3600,
      trackingSessions,
      idleSessions: [],
      studyResources: [],
      deductIdle: true,
      deductSleep: true,
    })

    assert.strictEqual(review.grossDurationSeconds, 3600)
    assert.strictEqual(review.nonStudyAppSeconds, 900) // 15 min deducted
    assert.strictEqual(review.netContributionSeconds, 2700) // 45 min net!
    assert.strictEqual(review.topNonStudyApps[0].name, 'Slack')
    assert.strictEqual(review.topNonStudyApps[0].seconds, 900)
  })

  await t.test('7. Non-Study Website Usage: Subtracted from manual study session', () => {
    resetTestState()
    // Stopwatch 09:00 to 10:00 (60 min gross)
    // Chrome used with 20 min on reddit.com (Unproductive website)
    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-reddit',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Google Chrome',
        domain: 'reddit.com',
        sourceType: 'website',
        windowTitle: 'Reddit',
        classification: 'Unproductive',
        category: 'Social Media',
        startTime: '2026-11-22T09:10:00.000Z',
        endTime: '2026-11-22T09:30:00.000Z', // 20 min
        durationSeconds: 1200,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:30:00.000Z',
        updatedAt: '2026-11-22T09:30:00.000Z',
        deletedAt: null,
      },
    ]

    const review = calculateSessionReview({
      startTime: '2026-11-22T09:00:00.000Z',
      endTime: '2026-11-22T10:00:00.000Z',
      grossDurationSeconds: 3600,
      trackingSessions,
      idleSessions: [],
      studyResources: [],
      deductIdle: true,
      deductSleep: true,
    })

    assert.strictEqual(review.grossDurationSeconds, 3600)
    assert.strictEqual(review.nonStudyAppSeconds, 1200) // 20 min deducted
    assert.strictEqual(review.netContributionSeconds, 2400) // 40 min net
    assert.strictEqual(review.topNonStudyApps[0].name, 'reddit.com')
  })

  await t.test('8. Awake Idle & Sleep Deductions: Toggling deductIdle and deductSleep recalculates net contribution', () => {
    resetTestState()
    const idleSessions: IdleSession[] = [
      {
        id: 'idle-1',
        userId: 'usr-1',
        startTime: '2026-11-22T10:10:00.000Z',
        endTime: '2026-11-22T10:20:00.000Z', // 10 min awake idle
        durationSeconds: 600,
        status: 'Active',
        source: 'automatic',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:20:00.000Z',
        updatedAt: '2026-11-22T10:20:00.000Z',
      },
      {
        id: 'lock-1',
        userId: 'usr-1',
        startTime: '2026-11-22T10:30:00.000Z',
        endTime: '2026-11-22T10:45:00.000Z', // 15 min lock screen
        durationSeconds: 900,
        status: 'Active',
        source: 'automatic',
        context: 'Windows Locked',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:45:00.000Z',
        updatedAt: '2026-11-22T10:45:00.000Z',
      },
    ]

    // With both deductions enabled (default): 60m - 10m - 15m = 35m net
    const reviewDefault = calculateSessionReview({
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      grossDurationSeconds: 3600,
      trackingSessions: [],
      idleSessions,
      studyResources: [],
      deductIdle: true,
      deductSleep: true,
    })
    assert.strictEqual(reviewDefault.awakeIdleSeconds, 600)
    assert.strictEqual(reviewDefault.sleepLockedSeconds, 900)
    assert.strictEqual(reviewDefault.netContributionSeconds, 2100) // 35 min

    // With awake idle NOT deducted: 60m - 15m = 45m net
    const reviewKeepIdle = calculateSessionReview({
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      grossDurationSeconds: 3600,
      trackingSessions: [],
      idleSessions,
      studyResources: [],
      deductIdle: false,
      deductSleep: true,
    })
    assert.strictEqual(reviewKeepIdle.netContributionSeconds, 2700) // 45 min
  })

  await t.test('9. Retained Offline Study: Adds genuine offline study without inflating Screen Time or Active App Time', () => {
    resetTestState()
    const idleSessions: IdleSession[] = [
      {
        id: 'lock-1',
        userId: 'usr-1',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T10:30:00.000Z', // 30 min lock
        durationSeconds: 1800,
        status: 'Active',
        source: 'automatic',
        context: 'Windows Locked',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:30:00.000Z',
        updatedAt: '2026-11-22T10:30:00.000Z',
      },
    ]

    // User was reading a physical book while computer was locked for 30 min.
    // Retain 20 min of offline study.
    const review = calculateSessionReview({
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      grossDurationSeconds: 3600,
      trackingSessions: [],
      idleSessions,
      studyResources: [],
      deductIdle: true,
      deductSleep: true,
      offlineStudySeconds: 1200, // 20 min retained
    })

    // Gross: 60m, Sleep: 30m deducted, Offline retained: 20m => Net: (60 - 30) + 20 = 50 min (3000s)
    assert.strictEqual(review.netContributionSeconds, 3000)

    // Verify Screen Time accounting is NOT inflated by offline study
    const screenAccounting = calculateScreenTimeAccounting({
      sessions: [],
      idleSessions,
      cycleConfig: testCycleConfig,
      selectedDate: testDate,
      period: 'Daily',
    })
    // Screen Time remains 0 min because Windows was locked (Sleep Time = 30m excluded)
    assert.strictEqual(screenAccounting.totalScreenTimeMinutes, 0)
    assert.strictEqual(screenAccounting.sleepLockedMinutes, 30)
  })

  await t.test('10. Pending Review Lifecycle: Unreviewed session is NOT counted in confirmed study time', () => {
    resetTestState()
    // Session is pending review
    const pendingSession: StudySession = {
      id: 'stud-pending-1',
      userId: 'usr-1',
      deviceId: 'dev-1',
      source: 'manual',
      resourceId: null,
      title: 'Unreviewed Stopwatch Run',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      grossDurationSeconds: 3600,
      durationSeconds: 3600,
      status: 'pending_review',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:00:00.000Z',
      updatedAt: '2026-11-22T11:00:00.000Z',
      deletedAt: null,
    }

    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: [],
      studySessions: [pendingSession],
      studyResources: [],
      idleSessions: [],
      cycleConfig: testCycleConfig,
      selectedDate: testDate,
      period: 'Daily',
    })

    assert.strictEqual(metrics.pendingReviewCount, 1)
    assert.strictEqual(metrics.pendingReviewSeconds, 3600)
    assert.strictEqual(metrics.reviewedManualStudySeconds, 0) // Strictly 0!
    assert.strictEqual(metrics.totalStudySeconds, 0) // Strictly 0!
  })

  await t.test('11. Confirming Session Review: Sets status to confirmed and updates Total Study Time', async () => {
    resetTestState()
    const pendingSession: StudySession = {
      id: 'stud-p2',
      userId: 'usr-1',
      deviceId: 'dev-1',
      source: 'manual',
      resourceId: null,
      title: 'Math Revision',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      grossDurationSeconds: 3600,
      durationSeconds: 3600,
      status: 'pending_review',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:00:00.000Z',
      updatedAt: '2026-11-22T11:00:00.000Z',
      deletedAt: null,
    }
    setStoredItem('study-sessions', [pendingSession])
    ;(studyService as any).cachedSessions = [pendingSession]

    // Confirm review with 15 min non-study deduction (net: 45 min = 2700 sec)
    const review: StudySessionReview = {
      grossDurationSeconds: 3600,
      nonStudyAppSeconds: 900,
      awakeIdleSeconds: 0,
      sleepLockedSeconds: 0,
      resourceOverlapSeconds: 0,
      unattributedSeconds: 2700,
      deductIdle: true,
      deductSleep: true,
      offlineStudySeconds: 0,
      netContributionSeconds: 2700,
      totalStudyIncrementSeconds: 2700,
      topNonStudyApps: [{ name: 'Twitter', seconds: 900 }],
      topStudyResources: [],
      confirmed: false,
    }

    const confirmed = await studyService.confirmSessionReview('stud-p2', review)
    assert.strictEqual(confirmed.status, 'confirmed')
    assert.strictEqual(confirmed.durationSeconds, 2700)
    assert.strictEqual(confirmed.grossDurationSeconds, 3600)
    assert.ok(confirmed.review?.confirmed)

    // Recalculate summary through studyService
    const summary = studyService.getSummary(testDate, 'Daily')
    assert.strictEqual(summary.totalTodaySeconds, 2700)
    assert.strictEqual(summary.studyResourcesScreenSeconds, 0)
    assert.strictEqual(summary.reviewedManualStudySeconds, 2700)
    assert.strictEqual(summary.pendingReviewCount, 0)
  })

  await t.test('12. Active App Productivity Denominator Preserved: Offline study is NOT added to Active App Time', () => {
    resetTestState()
    // 60 min VS Code (Productive)
    const sessions: ActivitySession[] = [
      {
        id: 'act-vscode',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Visual Studio Code',
        windowTitle: 'main.ts',
        classification: 'Productive',
        category: 'Development',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
    ]

    // 120 min offline study session
    const studySessions: StudySession[] = [
      {
        id: 'stud-offline',
        userId: 'usr-1',
        deviceId: 'dev-1',
        source: 'manual',
        resourceId: null,
        title: 'Algorithms Book',
        startTime: '2026-11-22T14:00:00.000Z',
        endTime: '2026-11-22T16:00:00.000Z',
        durationSeconds: 7200,
        status: 'confirmed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T16:00:00.000Z',
        updatedAt: '2026-11-22T16:00:00.000Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions,
      studyResources: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Active App Time denominator is strictly 60 min (VS Code), NOT 180 min!
    assert.strictEqual(dist.totalMinutes, 60)
    assert.strictEqual(dist.productiveMinutes, 60)
    const productiveGroup = dist.groups.find((g) => g.key === 'productive')
    assert.strictEqual(productiveGroup?.value, 100) // 100% of active computer time
  })

  await t.test('13. Overview Study Time Card Comparison: Accurate % comparison and unobserved handling', () => {
    // 90 min today vs 60 min yesterday: ((90 - 60) / 60) * 100 = +50%
    const comp1 = calculateStudyTimeComparison(90, 60)
    assert.strictEqual(comp1.detail, '+50%')
    assert.strictEqual(comp1.direction, 'up')
    assert.strictEqual(comp1.todayText, '1 hr 30 min')
    assert.strictEqual(comp1.previousText, '1 hr')

    // 60 min today vs 0 min observed yesterday: "New"
    const comp2 = calculateStudyTimeComparison(60, 0)
    assert.strictEqual(comp2.detail, 'New')
    assert.strictEqual(comp2.direction, 'up')

    // 60 min today vs unobserved/null yesterday: "New" with isObserved: false
    const comp3 = calculateStudyTimeComparison(60, null)
    assert.strictEqual(comp3.detail, 'New')
    assert.strictEqual(comp3.isObserved, false)
    assert.strictEqual(comp3.previousText, 'No prior data')
  })

  await t.test('14. Prospective-Only Study Designation: Changing resource to Study applies only forward in time', () => {
    resetTestState()
    // 08:00 to 11:00: Notion was explicitly NOT designated as study
    // At 11:00: User designates Notion as Study
    // 11:00 to 12:00: Notion IS study
    classificationHistoryService.recordRuleChange(
      'study',
      'Notion',
      'Productive',
      false,
      '2026-11-22T08:00:00.000Z'
    )
    classificationHistoryService.recordRuleChange(
      'study',
      'Notion',
      'Productive',
      true,
      '2026-11-22T11:00:00.000Z'
    )

    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Notion',
        windowTitle: 'General notes',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T12:00:00.000Z', // 2 hours
        durationSeconds: 7200,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T12:00:00.000Z',
        updatedAt: '2026-11-22T12:00:00.000Z',
        deletedAt: null,
      },
    ]

    const studyResources: StudyResource[] = [
      {
        id: 'sr-notion',
        userId: 'usr-1',
        name: 'Notion',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Notes',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:00:00Z',
        updatedAt: '2026-11-22T11:00:00Z',
        deletedAt: null,
      },
    ]

    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions: [],
      studyResources,
      idleSessions: [],
      cycleConfig: testCycleConfig,
      selectedDate: testDate,
      period: 'Daily',
    })

    // Only 11:00 to 12:00 counts as study (3600 seconds = 60 min), 10:00 to 11:00 does not!
    assert.strictEqual(metrics.studyResourcesScreenSeconds, 3600)
    assert.strictEqual(metrics.totalStudySeconds, 3600)
  })

  await t.test('15. Discarding Session: Removes pending session cleanly without trace', async () => {
    resetTestState()
    const pendingSession: StudySession = {
      id: 'stud-discard-me',
      userId: 'usr-1',
      deviceId: 'dev-1',
      source: 'manual',
      resourceId: null,
      title: 'Accidental Timer',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T10:05:00.000Z',
      grossDurationSeconds: 300,
      durationSeconds: 300,
      status: 'pending_review',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:05:00.000Z',
      updatedAt: '2026-11-22T10:05:00.000Z',
      deletedAt: null,
    }
    setStoredItem('study-sessions', [pendingSession])
    ;(studyService as any).cachedSessions = [pendingSession]

    assert.strictEqual(studyService.getPendingReviewSessions().length, 1)

    await studyService.deleteManualSession('stud-discard-me')

    assert.strictEqual(studyService.getPendingReviewSessions().length, 0)
    const summary = studyService.getSummary(testDate, 'Daily')
    assert.strictEqual(summary.pendingReviewCount, 0)
    assert.strictEqual(summary.totalTodaySeconds, 0)
  })

  await t.test('16. Storage Durability: Pending review sessions survive browser reload / service reinitialization', async () => {
    resetTestState()
    const pendingSession: StudySession = {
      id: 'stud-reload-test',
      userId: 'usr-1',
      deviceId: 'dev-1',
      source: 'manual',
      resourceId: null,
      title: 'Crash Recovery Session',
      startTime: '2026-11-22T08:00:00.000Z',
      endTime: '2026-11-22T09:00:00.000Z',
      grossDurationSeconds: 3600,
      durationSeconds: 3600,
      status: 'pending_review',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T09:00:00.000Z',
      updatedAt: '2026-11-22T09:00:00.000Z',
      deletedAt: null,
    }
    setStoredItem('study-sessions', [pendingSession])

    // Simulate complete service restart / cache drop
    ;(studyService as any).cachedSessions = null
    await studyService.initialize?.()

    const restoredPending = studyService.getPendingReviewSessions()
    assert.strictEqual(restoredPending.length, 1)
    assert.strictEqual(restoredPending[0].id, 'stud-reload-test')
    assert.strictEqual(restoredPending[0].status, 'pending_review')
  })

  await t.test('17. Custom Cycle Reset Time: Study sessions crossing custom 04:00 boundary split cleanly', () => {
    resetTestState()
    const customConfig: CycleConfig = {
      resetTime: '04:00',
      timezone: 'UTC',
      weekStartDay: 'monday',
    }

    // Session from 03:00 to 05:00 on 2026-11-22
    // Cycle boundary for 2026-11-22 with 04:00 reset starts at 04:00
    // So 03:00-04:00 belongs to 2026-11-21 cycle, and 04:00-05:00 belongs to 2026-11-22 cycle!
    const studySessions: StudySession[] = [
      {
        id: 'stud-cross-cycle',
        userId: 'usr-1',
        deviceId: 'dev-1',
        source: 'manual',
        resourceId: null,
        title: 'Night Owl Study Session',
        startTime: '2026-11-22T03:00:00.000Z',
        endTime: '2026-11-22T05:00:00.000Z', // 2 hours
        durationSeconds: 7200,
        status: 'confirmed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T05:00:00.000Z',
        updatedAt: '2026-11-22T05:00:00.000Z',
        deletedAt: null,
      },
    ]

    const metrics22 = calculateAuthoritativeStudyMetrics({
      trackingSessions: [],
      studySessions,
      studyResources: [],
      idleSessions: [],
      cycleConfig: customConfig,
      selectedDate: new Date('2026-11-22T12:00:00.000Z'),
      period: 'Daily',
    })

    // On 2026-11-22 cycle (starts 04:00), only 04:00 to 05:00 counts = 3600 seconds (60 min)
    assert.strictEqual(metrics22.totalStudySeconds, 3600)
    assert.strictEqual(metrics22.totalStudyMinutes, 60)
  })

  await t.test('18. Demo vs Real Mode Separation: Real mode sessions do not leak into demo mode and vice-versa', () => {
    resetTestState()
    dataModeService.setMode('real')
    const realSession: StudySession = {
      id: 'stud-real-123',
      userId: 'usr-real',
      deviceId: 'dev-1',
      source: 'manual',
      resourceId: null,
      title: 'Real World Study',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      durationSeconds: 3600,
      status: 'confirmed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:00:00.000Z',
      updatedAt: '2026-11-22T11:00:00.000Z',
      deletedAt: null,
      isDemo: false,
    }
    setStoredItem('study-sessions', [realSession])
    ;(studyService as any).cachedSessions = [realSession]

    // Verify Real mode has 1 session
    assert.strictEqual(studyService.getSessions().length, 1)

    // Switch to Demo Mode
    dataModeService.setMode('demo')
    const demoSessions = studyService.getSessions()
    assert.ok(demoSessions.length > 0)
    assert.ok(!demoSessions.some((s) => s.id === 'stud-real-123'), 'Real session does not leak into demo mode')

    // Switch back to Real Mode
    dataModeService.setMode('real')
    const realAgain = studyService.getSessions()
    assert.strictEqual(realAgain.length, 1)
    assert.strictEqual(realAgain[0].id, 'stud-real-123')
  })

  await t.test('19. Batch Calculation Across Cycles: getTotalStudySecondsForCycleDates calculates non-overlapping union', () => {
    resetTestState()
    const studyResources: StudyResource[] = [
      {
        id: 'sr-coursera',
        userId: 'usr-1',
        name: 'coursera.org',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Learning',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00Z',
        updatedAt: '2026-11-20T00:00:00Z',
        deletedAt: null,
      },
    ]
    setStoredItem('study-resources', studyResources)
    ;(studyService as any).cachedResources = studyResources

    const sessions: StudySession[] = [
      {
        id: 'stud-d1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        source: 'manual',
        resourceId: null,
        title: 'Day 1 Study',
        startTime: '2026-11-20T10:00:00.000Z',
        endTime: '2026-11-20T11:00:00.000Z',
        durationSeconds: 3600,
        status: 'confirmed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T11:00:00.000Z',
        updatedAt: '2026-11-20T11:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'stud-d2',
        userId: 'usr-1',
        deviceId: 'dev-1',
        source: 'manual',
        resourceId: null,
        title: 'Day 2 Study',
        startTime: '2026-11-21T14:00:00.000Z',
        endTime: '2026-11-21T15:30:00.000Z',
        durationSeconds: 5400,
        status: 'confirmed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-21T15:30:00.000Z',
        updatedAt: '2026-11-21T15:30:00.000Z',
        deletedAt: null,
      },
    ]
    setStoredItem('study-sessions', sessions)
    ;(studyService as any).cachedSessions = sessions

    const batchTotal = studyService.getTotalStudySecondsForCycleDates(
      ['2026-11-20', '2026-11-21'],
      testCycleConfig
    )
    // Day 1: 3600s + Day 2: 5400s = 9000s
    assert.strictEqual(batchTotal, 9000)
  })

  await t.test('20. Multiple Non-Study Apps & Overlapping Idle in Single Session: Correctly attributes and deducts all', () => {
    resetTestState()
    // Timer ran 10:00 to 11:30 (90 min gross = 5400s)
    // 10:05 to 10:20: Slack (15m = 900s)
    // 10:30 to 10:45: YouTube (15m = 900s)
    // 11:00 to 11:10: Idle (10m = 600s)
    // Total deductions = 900 + 900 + 600 = 2400s
    // Net contribution = 5400 - 2400 = 3000s (50 min)
    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-slack',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Slack',
        classification: 'Productive',
        category: 'Communication',
        startTime: '2026-11-22T10:05:00.000Z',
        endTime: '2026-11-22T10:20:00.000Z',
        durationSeconds: 900,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:20:00.000Z',
        updatedAt: '2026-11-22T10:20:00.000Z',
        deletedAt: null,
      },
      {
        id: 'act-yt',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'Google Chrome',
        domain: 'youtube.com',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Entertainment',
        startTime: '2026-11-22T10:30:00.000Z',
        endTime: '2026-11-22T10:45:00.000Z',
        durationSeconds: 900,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:45:00.000Z',
        updatedAt: '2026-11-22T10:45:00.000Z',
        deletedAt: null,
      },
    ]

    const idleSessions: IdleSession[] = [
      {
        id: 'idle-1',
        userId: 'usr-1',
        startTime: '2026-11-22T11:00:00.000Z',
        endTime: '2026-11-22T11:10:00.000Z',
        durationSeconds: 600,
        status: 'Active',
        source: 'automatic',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:10:00.000Z',
        updatedAt: '2026-11-22T11:10:00.000Z',
      },
    ]

    const review = calculateSessionReview({
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:30:00.000Z',
      grossDurationSeconds: 5400,
      trackingSessions,
      idleSessions,
      studyResources: [],
      deductIdle: true,
      deductSleep: true,
    })

    assert.strictEqual(review.grossDurationSeconds, 5400)
    assert.strictEqual(review.nonStudyAppSeconds, 1800)
    assert.strictEqual(review.awakeIdleSeconds, 600)
    assert.strictEqual(review.netContributionSeconds, 3000)
    assert.strictEqual(review.topNonStudyApps.length, 2)
  })
})
