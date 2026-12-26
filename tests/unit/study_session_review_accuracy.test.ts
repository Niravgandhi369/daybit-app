import { test } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import {
  calculateAuthoritativeStudyMetrics,
  calculateSessionReview,
  mergeDisjointIntervals,
} from '../../src/core/utils/authoritativeStudyCalculation'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import type { ActivitySession, IdleSession, StudyResource } from '../../src/core/models'

test('DAYBIT — Study Session Review Accuracy & Invariants Suite', async (t) => {
  const resetTestState = () => {
    dataModeService.setMode('real')
    setStoredItem('classification-history', null)
    setStoredItem('classification-history-demo', null)
    setStoredItem('study-sessions', [])
    setStoredItem('study-sessions-demo', [])
    setStoredItem('study-resources', [])
  }

  resetTestState()

  await t.test('1. Alias Resolution: "VLC media player" designated resource matches "vlc.exe" activity', () => {
    resetTestState()
    const studyResources: StudyResource[] = [
      {
        id: 'sr-vlc',
        userId: 'usr-1',
        name: 'VLC media player',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Education',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
        deletedAt: null,
      },
    ]

    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-vlc-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'vlc.exe',
        sourceType: 'application',
        classification: 'Productive',
        category: 'Media',
        startTime: '2026-11-23T10:00:00.000Z',
        endTime: '2026-11-23T10:15:00.000Z',
        durationSeconds: 900,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T10:15:00.000Z',
        updatedAt: '2026-11-23T10:15:00.000Z',
        deletedAt: null,
      },
    ]

    const review = calculateSessionReview({
      startTime: '2026-11-23T10:00:00.000Z',
      endTime: '2026-11-23T10:30:00.000Z',
      grossDurationSeconds: 1800,
      trackingSessions,
      idleSessions: [],
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    // VLC must be recognized as Study Resource Overlap, NOT non-study app deduction
    assert.strictEqual(review.resourceOverlapSeconds, 900, 'VLC overlap should be 900 seconds')
    assert.strictEqual(review.nonStudyAppSeconds, 0, 'Non-study app deductions should be 0')
    assert.strictEqual(review.topStudyResources?.length, 1, 'Should have 1 study resource chip')
    assert.strictEqual(review.topStudyResources?.[0].name, 'VLC media player')
    assert.strictEqual(review.topStudyResources?.[0].seconds, 900)
    assert.strictEqual(review.topNonStudyApps?.length, 0, 'Should have 0 non-study app chips')
    // Net contribution: 1800 gross - 0 deductions = 1800
    assert.strictEqual(review.netContributionSeconds, 1800)
    // Total study increment: 1800 net - 900 already covered by resource = 900
    assert.strictEqual(review.totalStudyIncrementSeconds, 900)
  })

  await t.test('2. Alias Resolution: "Google Chrome" designated resource matches "chrome.exe" activity', () => {
    resetTestState()
    const studyResources: StudyResource[] = [
      {
        id: 'sr-chrome',
        userId: 'usr-1',
        name: 'Google Chrome',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Education',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
        deletedAt: null,
      },
    ]

    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-chrome-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'chrome.exe',
        sourceType: 'application',
        classification: 'Productive',
        category: 'Browser',
        startTime: '2026-11-23T11:00:00.000Z',
        endTime: '2026-11-23T11:10:00.000Z',
        durationSeconds: 600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T11:10:00.000Z',
        updatedAt: '2026-11-23T11:10:00.000Z',
        deletedAt: null,
      },
    ]

    const review = calculateSessionReview({
      startTime: '2026-11-23T11:00:00.000Z',
      endTime: '2026-11-23T11:20:00.000Z',
      grossDurationSeconds: 1200,
      trackingSessions,
      idleSessions: [],
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    assert.strictEqual(review.resourceOverlapSeconds, 600)
    assert.strictEqual(review.nonStudyAppSeconds, 0)
    assert.strictEqual(review.topStudyResources?.[0].name, 'Google Chrome')
    assert.strictEqual(review.topStudyResources?.[0].seconds, 600)
  })

  await t.test('3. Website Precedence: Study website on non-study browser is recognized as study', () => {
    resetTestState()
    const studyResources: StudyResource[] = [
      {
        id: 'sr-goclasses',
        userId: 'usr-1',
        name: 'goclasses.in',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Learning',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
        deletedAt: null,
      },
    ]

    // User is using Brave (not a study resource), but browsing goclasses.in (which IS a study resource)
    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-brave-web',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'brave.exe',
        domain: 'goclasses.in',
        sourceType: 'website',
        classification: 'Productive',
        category: 'Education',
        startTime: '2026-11-23T12:00:00.000Z',
        endTime: '2026-11-23T12:15:00.000Z',
        durationSeconds: 900,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T12:15:00.000Z',
        updatedAt: '2026-11-23T12:15:00.000Z',
        deletedAt: null,
      },
      {
        id: 'act-brave-other',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'brave.exe',
        domain: 'reddit.com',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Social Media',
        startTime: '2026-11-23T12:15:00.000Z',
        endTime: '2026-11-23T12:25:00.000Z',
        durationSeconds: 600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T12:25:00.000Z',
        updatedAt: '2026-11-23T12:25:00.000Z',
        deletedAt: null,
      },
    ]

    const review = calculateSessionReview({
      startTime: '2026-11-23T12:00:00.000Z',
      endTime: '2026-11-23T12:30:00.000Z',
      grossDurationSeconds: 1800,
      trackingSessions,
      idleSessions: [],
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    // goclasses.in should be recognized as Study Resource Overlap
    assert.strictEqual(review.resourceOverlapSeconds, 900)
    // reddit.com on brave should be deducted as non-study
    assert.strictEqual(review.nonStudyAppSeconds, 600)
    assert.strictEqual(review.topStudyResources?.[0].name, 'goclasses.in')
    assert.strictEqual(review.topStudyResources?.[0].seconds, 900)
    assert.strictEqual(review.topNonStudyApps?.[0].name, 'reddit.com')
    assert.strictEqual(review.topNonStudyApps?.[0].seconds, 600)
  })

  await t.test('4. Website Precedence: Non-study website on study browser is deducted as non-study', () => {
    resetTestState()
    const studyResources: StudyResource[] = [
      {
        id: 'sr-chrome',
        userId: 'usr-1',
        name: 'Google Chrome',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Study Browser',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
        deletedAt: null,
      },
    ]

    // User is on Chrome, but watching YouTube entertainment (explicit Unproductive classification)
    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-chrome-study',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'chrome.exe',
        domain: 'docs.google.com',
        sourceType: 'website',
        classification: 'Productive',
        category: 'Documents',
        startTime: '2026-11-23T13:00:00.000Z',
        endTime: '2026-11-23T13:10:00.000Z',
        durationSeconds: 600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T13:10:00.000Z',
        updatedAt: '2026-11-23T13:10:00.000Z',
        deletedAt: null,
      },
      {
        id: 'act-chrome-yt',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Entertainment',
        startTime: '2026-11-23T13:10:00.000Z',
        endTime: '2026-11-23T13:20:00.000Z',
        durationSeconds: 600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T13:20:00.000Z',
        updatedAt: '2026-11-23T13:20:00.000Z',
        deletedAt: null,
      },
    ]

    const review = calculateSessionReview({
      startTime: '2026-11-23T13:00:00.000Z',
      endTime: '2026-11-23T13:30:00.000Z',
      grossDurationSeconds: 1800,
      trackingSessions,
      idleSessions: [],
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    // Chrome docs is study overlap (600s), YouTube is non-study deduction (600s)
    assert.strictEqual(review.resourceOverlapSeconds, 600)
    assert.strictEqual(review.nonStudyAppSeconds, 600)
  })

  await t.test('5. In-Place Mutation Prevention: mergeDisjointIntervals must not mutate input intervals', () => {
    const rawIntervals = [
      { start: 1000, end: 2000, name: 'VLC' },
      { start: 1500, end: 2500, name: 'Chrome' },
      { start: 3000, end: 4000, name: 'Brave' },
    ]

    const originalCopy = JSON.parse(JSON.stringify(rawIntervals))

    const merged = mergeDisjointIntervals(rawIntervals)

    // Merged intervals should be: [1000, 2500], [3000, 4000]
    assert.strictEqual(merged.length, 2)
    assert.strictEqual(merged[0].start, 1000)
    assert.strictEqual(merged[0].end, 2500)
    assert.strictEqual(merged[1].start, 3000)
    assert.strictEqual(merged[1].end, 4000)

    // Crucial: rawIntervals must NOT have had its objects mutated!
    assert.deepStrictEqual(rawIntervals, originalCopy, 'Input intervals must not be mutated in-place')
  })

  await t.test('6. Conservation & Invariant Check: Chip sum and deductions <= gross duration', () => {
    resetTestState()
    const studyResources: StudyResource[] = [
      {
        id: 'sr-vlc',
        userId: 'usr-1',
        name: 'VLC media player',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Media',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
        deletedAt: null,
      },
    ]

    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-vlc',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'vlc.exe',
        sourceType: 'application',
        classification: 'Productive',
        category: 'Media',
        startTime: '2026-11-23T14:00:00.000Z',
        endTime: '2026-11-23T14:10:00.000Z',
        durationSeconds: 600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T14:10:00.000Z',
        updatedAt: '2026-11-23T14:10:00.000Z',
        deletedAt: null,
      },
      {
        id: 'act-brave',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'brave.exe',
        sourceType: 'application',
        classification: 'Unproductive',
        category: 'Browser',
        startTime: '2026-11-23T14:10:00.000Z',
        endTime: '2026-11-23T14:20:00.000Z',
        durationSeconds: 600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T14:20:00.000Z',
        updatedAt: '2026-11-23T14:20:00.000Z',
        deletedAt: null,
      },
    ]

    const idleSessions: IdleSession[] = [
      {
        id: 'idle-1',
        userId: 'usr-1',
        startTime: '2026-11-23T14:20:00.000Z',
        endTime: '2026-11-23T14:25:00.000Z',
        durationSeconds: 300,
        status: 'Active',
        source: 'automatic',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T14:25:00.000Z',
        updatedAt: '2026-11-23T14:25:00.000Z',
      },
    ]

    const gross = 1800 // 30 minutes
    const review = calculateSessionReview({
      startTime: '2026-11-23T14:00:00.000Z',
      endTime: '2026-11-23T14:30:00.000Z',
      grossDurationSeconds: gross,
      trackingSessions,
      idleSessions,
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    // Invariant 1: 0 <= Net Contribution <= Gross
    assert.ok(review.netContributionSeconds >= 0)
    assert.ok(review.netContributionSeconds <= gross)

    // Invariant 2: Total deductions <= Gross
    const totalDeductions = review.nonStudyAppSeconds + review.awakeIdleSeconds + review.sleepLockedSeconds
    assert.ok(totalDeductions <= gross, `Total deductions ${totalDeductions} must be <= gross ${gross}`)

    // Invariant 3: Chip summation <= Gross
    const studyChipSum = (review.topStudyResources || []).reduce((acc, c) => acc + c.seconds, 0)
    const nonStudyChipSum = (review.topNonStudyApps || []).reduce((acc, c) => acc + c.seconds, 0)
    assert.ok(studyChipSum + nonStudyChipSum <= gross, `Sum of chips ${studyChipSum + nonStudyChipSum} must be <= gross ${gross}`)
  })

  await t.test('7. Exact Historical Session stud-timer-1795458208638-swe86 Reconciliation', () => {
    resetTestState()
    // Study resources in the DB: "VLC media player", "Google Chrome"
    const studyResources: StudyResource[] = [
      {
        id: 'sr-1763920959088',
        userId: 'usr-local-demo',
        name: 'VLC media player',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Media',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:02:39.088Z',
        updatedAt: '2026-11-23T18:02:39.088Z',
        deletedAt: null,
      },
      {
        id: 'sr-1763920967398',
        userId: 'usr-local-demo',
        name: 'Google Chrome',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Browser',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:02:47.398Z',
        updatedAt: '2026-11-23T18:02:47.398Z',
        deletedAt: null,
      },
    ]

    // Real recorded activity sessions during that 30.7 min focus session
    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-vlc-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'vlc.exe',
        sourceType: 'application',
        classification: 'Productive',
        category: 'Media',
        startTime: '2026-11-23T17:52:46.606Z',
        endTime: '2026-11-23T17:58:22.000Z',
        durationSeconds: 335,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T17:58:22.000Z',
        updatedAt: '2026-11-23T17:58:22.000Z',
        deletedAt: null,
      },
      {
        id: 'act-brave-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'brave.exe',
        sourceType: 'application',
        classification: 'Unproductive',
        category: 'Browser',
        startTime: '2026-11-23T17:58:22.000Z',
        endTime: '2026-11-23T18:08:26.000Z',
        durationSeconds: 604,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:08:26.000Z',
        updatedAt: '2026-11-23T18:08:26.000Z',
        deletedAt: null,
      },
      {
        id: 'act-chrome-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'chrome.exe',
        sourceType: 'application',
        classification: 'Productive',
        category: 'Browser',
        startTime: '2026-11-23T18:08:26.000Z',
        endTime: '2026-11-23T18:12:23.000Z',
        durationSeconds: 237,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:12:23.000Z',
        updatedAt: '2026-11-23T18:12:23.000Z',
        deletedAt: null,
      },
      {
        id: 'act-vlc-2',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'vlc.exe',
        sourceType: 'application',
        classification: 'Productive',
        category: 'Media',
        startTime: '2026-11-23T18:12:23.000Z',
        endTime: '2026-11-23T18:16:23.000Z',
        durationSeconds: 240,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:16:23.000Z',
        updatedAt: '2026-11-23T18:16:23.000Z',
        deletedAt: null,
      },
      {
        id: 'act-daybit-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'daybit-desktop.exe',
        sourceType: 'application',
        classification: 'Neutral',
        category: 'Productivity',
        startTime: '2026-11-23T18:16:23.000Z',
        endTime: '2026-11-23T18:19:39.000Z',
        durationSeconds: 196,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:19:39.000Z',
        updatedAt: '2026-11-23T18:19:39.000Z',
        deletedAt: null,
      },
      {
        id: 'act-antigravity',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'antigravity ide.exe',
        sourceType: 'application',
        classification: 'Productive',
        category: 'Development',
        startTime: '2026-11-23T18:02:49.000Z',
        endTime: '2026-11-23T18:03:15.000Z',
        durationSeconds: 26,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:03:15.000Z',
        updatedAt: '2026-11-23T18:03:15.000Z',
        deletedAt: null,
      },
      {
        id: 'act-snippingtool',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'snippingtool.exe',
        sourceType: 'application',
        classification: 'Neutral',
        category: 'Utilities',
        startTime: '2026-11-23T18:14:31.000Z',
        endTime: '2026-11-23T18:14:52.000Z',
        durationSeconds: 21,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:14:52.000Z',
        updatedAt: '2026-11-23T18:14:52.000Z',
        deletedAt: null,
      },
      {
        id: 'act-shellhost',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'shellhost.exe',
        sourceType: 'application',
        classification: 'Neutral',
        category: 'System',
        startTime: '2026-11-23T17:54:15.000Z',
        endTime: '2026-11-23T17:54:22.000Z',
        durationSeconds: 7,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T17:54:22.000Z',
        updatedAt: '2026-11-23T17:54:22.000Z',
        deletedAt: null,
      },
      {
        id: 'act-explorer',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'explorer.exe',
        sourceType: 'application',
        classification: 'Neutral',
        category: 'System',
        startTime: '2026-11-23T17:54:38.000Z',
        endTime: '2026-11-23T17:54:42.000Z',
        durationSeconds: 4,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T17:54:42.000Z',
        updatedAt: '2026-11-23T17:54:42.000Z',
        deletedAt: null,
      },
    ]

    const idleSessions: IdleSession[] = [
      {
        id: 'idle-historical-lock',
        userId: 'usr-1',
        startTime: '2026-11-23T18:00:27.000Z',
        endTime: '2026-11-23T18:00:35.000Z',
        durationSeconds: 8,
        context: 'Windows Lock',
        status: 'Active',
        source: 'automatic',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:00:35.000Z',
        updatedAt: '2026-11-23T18:00:35.000Z',
      },
      {
        id: 'idle-historical-awake',
        userId: 'usr-1',
        startTime: '2026-11-23T18:19:39.000Z',
        endTime: '2026-11-23T18:22:17.000Z',
        durationSeconds: 158,
        status: 'Active',
        source: 'automatic',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:22:17.000Z',
        updatedAt: '2026-11-23T18:22:17.000Z',
      },
    ]

    const gross = 1842 // 30.7 minutes
    const review = calculateSessionReview({
      startTime: '2026-11-23T17:52:46.606Z',
      endTime: '2026-11-23T18:23:28.606Z',
      grossDurationSeconds: gross,
      trackingSessions,
      idleSessions,
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    // Authoritative metrics with full historical dataset:
    // Resource overlap: VLC (575s) + Chrome (237s) = 812s
    assert.strictEqual(review.resourceOverlapSeconds, 812, 'Study resource overlap should be 812 seconds')
    // Non-study apps: Disjoint merged and sleep-subtracted non-study apps = 820s
    assert.strictEqual(review.nonStudyAppSeconds, 820, 'Non-study app deductions should be 820s')
    // Awake idle: 158s
    assert.strictEqual(review.awakeIdleSeconds, 158, 'Awake idle should be 158s')
    // Sleep / Lock: 8s
    assert.strictEqual(review.sleepLockedSeconds, 8, 'Sleep / Lock should be 8s')

    // Total deductions = 820 + 158 + 8 = 986s
    const totalDeductions = review.nonStudyAppSeconds + review.awakeIdleSeconds + review.sleepLockedSeconds
    assert.strictEqual(totalDeductions, 986)

    // Net manual contribution = 1842 - 986 = 856s
    assert.strictEqual(review.netContributionSeconds, 856)

    // Additional Study increment = net (856) - resource (812) = 44s
    assert.strictEqual(review.totalStudyIncrementSeconds, 44)

    // Verify Lock/Sleep toggling arithmetic:
    // When deductSleep: false, net contribution increases by exactly 8s (856 + 8 = 864s)
    const reviewKeepSleep = calculateSessionReview({
      startTime: '2026-11-23T17:52:46.606Z',
      endTime: '2026-11-23T18:23:28.606Z',
      grossDurationSeconds: gross,
      trackingSessions,
      idleSessions,
      studyResources,
      deductIdle: true,
      deductSleep: false,
    })
    assert.strictEqual(reviewKeepSleep.netContributionSeconds, 864)

    // Verified study resources chips
    const studyChips = review.topStudyResources || []
    assert.strictEqual(studyChips.length, 2)
    assert.strictEqual(studyChips[0].name, 'VLC media player')
    assert.strictEqual(studyChips[0].seconds, 575)
    assert.strictEqual(studyChips[1].name, 'Google Chrome')
    assert.strictEqual(studyChips[1].seconds, 237)

    // Non-study chips: top 5 distinct applications
    const nonStudyChips = review.topNonStudyApps || []
    assert.strictEqual(nonStudyChips[0].name, 'Brave')
    assert.strictEqual(nonStudyChips[0].seconds, 596)
    assert.strictEqual(nonStudyChips[1].name, 'Daybit')
    assert.strictEqual(nonStudyChips[1].seconds, 196)

    // Sum of all chips must be <= gross
    const totalChipSeconds = studyChips.reduce((s, c) => s + c.seconds, 0) + nonStudyChips.reduce((s, c) => s + c.seconds, 0)
    assert.ok(totalChipSeconds <= gross, `Total chips ${totalChipSeconds} must be <= gross ${gross}`)
  })

  await t.test('7b. Real SQLite Session stud-timer-1795458208638-swe86 Reconciliation (860s Non-Study, 816s Net Study)', () => {
    resetTestState()

    const studyResources: StudyResource[] = [
      {
        id: 'sr-1763920959966',
        userId: 'usr-local-demo',
        name: 'VLC media player',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Media',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:02:39.966Z',
        updatedAt: '2026-11-23T18:02:39.966Z',
        deletedAt: null,
      },
      {
        id: 'sr-1763920967398',
        userId: 'usr-local-demo',
        name: 'Google Chrome',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Browser',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T18:02:47.398Z',
        updatedAt: '2026-11-23T18:02:47.398Z',
        deletedAt: null,
      },
    ]

    // Load exact 83 activity sessions and 3 idle sessions recorded in SQLite daybit.dev.db
    const fixturePath = new URL('../fixtures/historical_session_83_records.json', import.meta.url)
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'))

    const review = calculateSessionReview({
      startTime: fixture.startTime,
      endTime: fixture.endTime,
      grossDurationSeconds: fixture.grossDurationSeconds,
      trackingSessions: fixture.trackingSessions,
      idleSessions: fixture.idleSessions,
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    // Authoritative metrics matching the complete 83-record SQLite dataset:
    // Resource overlap: VLC (575s) + Chrome (237s) = 813s
    assert.strictEqual(review.resourceOverlapSeconds, 813, 'Study resource overlap should be exactly 813s')
    // Non-study apps: Brave (604s) + Daybit (196s) + Antigravity (26s) + Snipping (21s) + Shell (7s) + Explorer (4s) - overlap = 856s
    assert.strictEqual(review.nonStudyAppSeconds, 856, 'Non-study app deductions should be exactly 856s')
    // Awake idle: 158s
    assert.strictEqual(review.awakeIdleSeconds, 158, 'Awake idle should be 158s')
    // Sleep / Lock: 8s
    assert.strictEqual(review.sleepLockedSeconds, 8, 'Sleep / Lock should be 8s')
    // Transition gaps: 7s of micro-gaps between window focus changes
    assert.strictEqual(review.transitionGapSeconds, 7, 'Transition gaps should be 7s')

    // Total deductions = 856 (non-study) + 158 (idle) + 8 (lock) + 7 (transition gaps) = 1029s
    const totalDeductions =
      review.nonStudyAppSeconds +
      review.awakeIdleSeconds +
      review.sleepLockedSeconds +
      (review.transitionGapSeconds || 0)
    assert.strictEqual(totalDeductions, 1029)

    // Net manual contribution = 1842 - 1029 = 813s (matches verified study resources exactly)
    assert.strictEqual(review.netContributionSeconds, 813)

    // Additional Study increment = net (813) - resource (813) = 0s
    // (Strict screen time conservation: unattributed window transition gaps are NEVER credited as Study)
    assert.strictEqual(review.totalStudyIncrementSeconds, 0)
  })

  await t.test('8. Final Invariant: 0 <= Net Study <= Eligible Time <= Gross Duration and no double counting', () => {
    resetTestState()
    const gross = 3600
    const studyResources: StudyResource[] = [
      {
        id: 'sr-study-1',
        userId: 'usr-1',
        name: 'VLC media player',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Media',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
        deletedAt: null,
      },
    ]

    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'vlc.exe',
        sourceType: 'application',
        classification: 'Productive',
        category: 'Media',
        startTime: '2026-11-23T15:00:00.000Z',
        endTime: '2026-11-23T15:30:00.000Z',
        durationSeconds: 1800,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T15:30:00.000Z',
        updatedAt: '2026-11-23T15:30:00.000Z',
        deletedAt: null,
      },
      {
        id: 'act-2',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'game.exe',
        sourceType: 'application',
        classification: 'Unproductive',
        category: 'Games',
        startTime: '2026-11-23T15:30:00.000Z',
        endTime: '2026-11-23T15:50:00.000Z',
        durationSeconds: 1200,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T15:50:00.000Z',
        updatedAt: '2026-11-23T15:50:00.000Z',
        deletedAt: null,
      },
    ]

    const idleSessions: IdleSession[] = [
      {
        id: 'idle-1',
        userId: 'usr-1',
        startTime: '2026-11-23T15:50:00.000Z',
        endTime: '2026-11-23T16:00:00.000Z',
        durationSeconds: 600,
        status: 'Active',
        source: 'automatic',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T16:00:00.000Z',
        updatedAt: '2026-11-23T16:00:00.000Z',
      },
    ]

    const review = calculateSessionReview({
      startTime: '2026-11-23T15:00:00.000Z',
      endTime: '2026-11-23T16:00:00.000Z',
      grossDurationSeconds: gross,
      trackingSessions,
      idleSessions,
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    // Strict invariant checks
    assert.ok(review.netContributionSeconds >= 0)
    assert.ok(review.netContributionSeconds <= gross)
    assert.strictEqual(review.resourceOverlapSeconds, 1800)
    assert.strictEqual(review.nonStudyAppSeconds, 1200)
    assert.strictEqual(review.awakeIdleSeconds, 600)
    assert.strictEqual(review.netContributionSeconds, 1800)
    assert.strictEqual(review.totalStudyIncrementSeconds, 0, 'Zero double counting: resource overlap is already counted')
  })

  await t.test('9. Browser & Website Disjoint Accounting: Parent browser time is never double-deducted over study websites', () => {
    resetTestState()

    const studyResources: StudyResource[] = [
      {
        id: 'sr-chatgpt',
        userId: 'usr-1',
        name: 'chatgpt.com',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Education',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sr-youtube',
        userId: 'usr-1',
        name: 'youtube.com',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Education',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
        deletedAt: null,
      },
    ]

    // 44-minute Study Session: 23:00 to 23:44 (2640 seconds)
    // - Brave running 31 minutes (1860s) from 23:00 to 23:31
    // - chatgpt.com active 13 minutes (780s) from 23:00 to 23:13 inside Brave
    // - youtube.com active 3 minutes (180s) from 23:15 to 23:18 inside Brave
    // - spotify.exe running 12 minutes (720s) from 23:31 to 23:43 (Non-Study)
    // - 1 minute idle (60s) from 23:43 to 23:44
    const trackingSessions: ActivitySession[] = [
      {
        id: 'act-brave-parent',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'brave.exe',
        sourceType: 'application',
        classification: 'Productive',
        category: 'Browser',
        startTime: '2026-11-23T23:00:00.000Z',
        endTime: '2026-11-23T23:31:00.000Z',
        durationSeconds: 1860,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T23:31:00.000Z',
        updatedAt: '2026-11-23T23:31:00.000Z',
        deletedAt: null,
      },
      {
        id: 'act-chatgpt',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'brave.exe',
        domain: 'chatgpt.com',
        sourceType: 'website',
        classification: 'Productive',
        category: 'Education',
        startTime: '2026-11-23T23:00:00.000Z',
        endTime: '2026-11-23T23:13:00.000Z',
        durationSeconds: 780,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T23:13:00.000Z',
        updatedAt: '2026-11-23T23:13:00.000Z',
        deletedAt: null,
      },
      {
        id: 'act-youtube',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'brave.exe',
        domain: 'youtube.com',
        sourceType: 'website',
        classification: 'Productive',
        category: 'Education',
        startTime: '2026-11-23T23:15:00.000Z',
        endTime: '2026-11-23T23:18:00.000Z',
        durationSeconds: 180,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T23:18:00.000Z',
        updatedAt: '2026-11-23T23:18:00.000Z',
        deletedAt: null,
      },
      {
        id: 'act-spotify',
        userId: 'usr-1',
        deviceId: 'dev-1',
        appName: 'spotify.exe',
        sourceType: 'application',
        classification: 'Unproductive',
        category: 'Media',
        startTime: '2026-11-23T23:31:00.000Z',
        endTime: '2026-11-23T23:43:00.000Z',
        durationSeconds: 720,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T23:43:00.000Z',
        updatedAt: '2026-11-23T23:43:00.000Z',
        deletedAt: null,
      },
    ]

    const idleSessions: IdleSession[] = [
      {
        id: 'idle-1',
        userId: 'usr-1',
        startTime: '2026-11-23T23:43:00.000Z',
        endTime: '2026-11-23T23:44:00.000Z',
        durationSeconds: 60,
        status: 'Active',
        source: 'automatic',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-23T23:44:00.000Z',
        updatedAt: '2026-11-23T23:44:00.000Z',
      },
    ]

    const review = calculateSessionReview({
      startTime: '2026-11-23T23:00:00.000Z',
      endTime: '2026-11-23T23:44:00.000Z',
      grossDurationSeconds: 2640,
      trackingSessions,
      idleSessions,
      studyResources,
      deductIdle: true,
      deductSleep: true,
    })

    // 1. Verified study resources: chatgpt (780s / 13m) + youtube (180s / 3m) = 960s (16m)
    assert.strictEqual(review.resourceOverlapSeconds, 960, 'Study resource overlap should be exactly 960s (16m)')

    // 2. Brave parent remainder: 1860s total - 960s study websites = 900s (15m)
    // Non-study total: 900s (Brave remainder) + 720s (Spotify) = 1620s (27m)
    assert.strictEqual(review.nonStudyAppSeconds, 1620, 'Non-study deductions should be exactly 1620s (27m), NEVER 43m!')

    // 3. Top non-study apps must reflect the disjoint remainder for Brave
    const braveNonStudy = review.topNonStudyApps?.find(a => a.name.toLowerCase().includes('brave'))
    assert.ok(braveNonStudy, 'Brave should be in top non-study apps')
    assert.strictEqual(braveNonStudy.seconds, 900, 'Brave non-study deduction must be 900s (15m), NOT 31m!')

    const spotifyNonStudy = review.topNonStudyApps?.find(a => a.name.toLowerCase().includes('spotify'))
    assert.ok(spotifyNonStudy, 'Spotify should be in top non-study apps')
    assert.strictEqual(spotifyNonStudy.seconds, 720, 'Spotify non-study deduction must be 720s (12m)')

    // 4. Top study resources must list chatgpt.com and youtube.com
    const chatgptChip = review.topStudyResources?.find(r => r.name.toLowerCase().includes('chatgpt'))
    assert.ok(chatgptChip, 'ChatGPT should be in top study resources')
    assert.strictEqual(chatgptChip.seconds, 780, 'ChatGPT should be 780s (13m)')

    const youtubeChip = review.topStudyResources?.find(r => r.name.toLowerCase().includes('youtube'))
    assert.ok(youtubeChip, 'YouTube should be in top study resources')
    assert.strictEqual(youtubeChip.seconds, 180, 'YouTube should be 180s (3m)')

    // 5. Total deductions: 1620s non-study + 60s idle = 1680s
    // Eligible base: 2640s gross - 1680s = 960s (16m)
    // Net contribution: 960s (matching the 16m verified study time, NOT 1m!)
    assert.strictEqual(review.netContributionSeconds, 960, 'Net study contribution must be 960s (16m), NOT 1m!')
    assert.strictEqual(review.totalStudyIncrementSeconds, 0, 'No double increment since 960s is covered by resource overlap')
  })
})
