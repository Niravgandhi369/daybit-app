import test from 'node:test'
import assert from 'node:assert/strict'

// Polyfill in-memory localStorage for Node test runner
const memoryStore: Record<string, string> = {}
;(globalThis as any).localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => { memoryStore[k] = v },
  removeItem: (k: string) => { delete memoryStore[k] },
  clear: () => { Object.keys(memoryStore).forEach((k) => delete memoryStore[k]) },
  length: 0,
  key: () => null,
}
;(globalThis as any).window = globalThis

import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import { calculateScreenTimeAccounting } from '../../src/core/utils/screenTimeAccounting'
import { MockTrackingService } from '../../src/core/services/mock/mockTrackingService'
import { classificationService } from '../../src/core/services/mock/mockClassificationService'
import type { ActivitySession, IdleSession, StudyResource, StudySession } from '../../src/core/models'
import type { CycleConfig } from '../../src/core/utils/cycle'

const standardCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

test('DAYBIT — Unified App + Website Productivity Classification Suite', async (t) => {
  const selectedDate = new Date('2026-11-22T12:00:00Z')

  await t.test('1. Same-category app and website usage is counted once (Zero Double-Counting)', () => {
    // Brave open 10:00 to 11:00 (60m). Designated as Study Resource.
    // chatgpt.com open 10:15 to 10:40 (25m) inside Brave. Also classified as Study.
    // Result: 60m total active app time. 60m Study. Zero double counting (not 60m + 25m = 85m!).
    const sessions: ActivitySession[] = [
      {
        id: 's-brave',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600, // 60 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-chatgpt',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        domain: 'chatgpt.com',
        sourceType: 'website',
        startTime: '2026-11-22T10:15:00.000Z',
        endTime: '2026-11-22T10:40:00.000Z',
        durationSeconds: 1500, // 25 min
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:15:00.000Z',
        updatedAt: '2026-11-22T10:40:00.000Z',
        deletedAt: null,
      },
    ]

    // Both Brave and chatgpt.com designated as active Study Resources
    const studyResources: StudyResource[] = [
      {
        id: 'sr-brave',
        userId: 'u1',
        name: 'Brave',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Study',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
      },
      {
        id: 'sr-chatgpt',
        userId: 'u1',
        name: 'chatgpt.com',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Study',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studyResources,
      studySessions: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 60, 'Total minutes strictly equals parent browser duration (60m)')
    assert.strictEqual(result.studyMinutes, 60, 'All 60 minutes attributed once to Study')
    assert.strictEqual(result.productiveMinutes, 0)
    assert.strictEqual(result.unproductiveMinutes, 0)
    assert.strictEqual(result.otherMinutes, 0)
    assert.strictEqual(result.studyMinutes + result.productiveMinutes + result.unproductiveMinutes + result.otherMinutes, 60)

    // Contributor check: both contributors represented under Study without inflating 60m
    const studyGroup = result.groups.find((g) => g.key === 'study')!
    assert.strictEqual(studyGroup.minutes, 60)
    const chatgptContrib = studyGroup.contributors.find((c) => c.name === 'chatgpt.com')!
    const braveContrib = studyGroup.contributors.find((c) => c.name === 'Brave')!
    assert.strictEqual(chatgptContrib.minutes, 25, 'chatgpt.com gets 25m')
    assert.strictEqual(braveContrib.minutes, 35, 'Remaining Brave gets 35m')
  })

  await t.test('2. Website override reallocates parent time, never adds to it', () => {
    // Brave open 60m (10:00 to 11:00, Neutral/Other).
    // chatgpt.com explicitly overridden to Study for 25m (10:15 to 10:40).
    // Result: 25m Study, 35m Other, 0m Productive. Total = 60m (zero screen time addition).
    const sessions: ActivitySession[] = [
      {
        id: 's-brave-2',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600, // 60 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-chatgpt-2',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        domain: 'chatgpt.com',
        sourceType: 'website',
        startTime: '2026-11-22T10:15:00.000Z',
        endTime: '2026-11-22T10:40:00.000Z',
        durationSeconds: 1500, // 25 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:15:00.000Z',
        updatedAt: '2026-11-22T10:40:00.000Z',
        deletedAt: null,
      },
    ]

    const studyResources: StudyResource[] = [
      {
        id: 'sr-chatgpt',
        userId: 'u1',
        name: 'chatgpt.com',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Study',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studyResources,
      studySessions: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 60, 'Total conserved at 60m')
    assert.strictEqual(result.studyMinutes, 25, 'Study receives exact 25m from chatgpt.com')
    assert.strictEqual(result.otherMinutes, 35, 'Other retains remaining 35m from Brave')
    assert.strictEqual(result.productiveMinutes, 0)
    assert.strictEqual(result.studyMinutes + result.otherMinutes, 60)
  })

  await t.test('3. Unspecified websites inherit their parent browser category', () => {
    // Edge classified as Productive (60m).
    // Unclassified website (example.com, 25m) visited inside Edge.
    // Result: example.com inherits Productive (25m), Edge remainder is Productive (35m). Total = 60m Productive.
    const sessions: ActivitySession[] = [
      {
        id: 's-edge',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'msedge.exe',
        sourceType: 'app',
        startTime: '2026-11-22T14:00:00.000Z',
        endTime: '2026-11-22T15:00:00.000Z',
        durationSeconds: 3600, // 60 min
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T14:00:00.000Z',
        updatedAt: '2026-11-22T15:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-unspecified-site',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Edge',
        domain: 'example.com',
        sourceType: 'website',
        startTime: '2026-11-22T14:10:00.000Z',
        endTime: '2026-11-22T14:35:00.000Z',
        durationSeconds: 1500, // 25 min
        classification: 'Undefined', // Unspecified
        category: 'Other',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T14:10:00.000Z',
        updatedAt: '2026-11-22T14:35:00.000Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studyResources: [],
      studySessions: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 60)
    assert.strictEqual(result.productiveMinutes, 60, '100% of 60m is Productive because website inherited Productive')
    assert.strictEqual(result.otherMinutes, 0)
    assert.strictEqual(result.studyMinutes, 0)

    const prodGroup = result.groups.find((g) => g.key === 'productive')!
    const exContrib = prodGroup.contributors.find((c) => c.name === 'example.com')!
    const edgeContrib = prodGroup.contributors.find((c) => c.name === 'msedge.exe' || c.name === 'Edge')!
    assert.strictEqual(exContrib.minutes, 25)
    assert.strictEqual(edgeContrib.minutes, 35)
  })

  await t.test('4. Cross-browser verified website time is combined correctly', () => {
    // Brave: 25m of chatgpt.com (Study, 10:00 to 10:25) inside 60m Brave session (10:00 to 11:00)
    // Chrome: 15m of chatgpt.com (Study, 11:30 to 11:45) inside 45m Chrome session (11:15 to 12:00)
    // Result: Study receives 40m (25m + 15m) from chatgpt.com.
    // Brave remaining = 35m Other. Chrome remaining = 30m Other.
    // Total Active App Time = 60m + 45m = 105m.
    const sessions: ActivitySession[] = [
      {
        id: 's-brave',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600, // 60 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-brave-chatgpt',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        domain: 'chatgpt.com',
        sourceType: 'website',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T10:25:00.000Z',
        durationSeconds: 1500, // 25 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T10:25:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T11:15:00.000Z',
        endTime: '2026-11-22T12:00:00.000Z',
        durationSeconds: 2700, // 45 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:15:00.000Z',
        updatedAt: '2026-11-22T12:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-chrome-chatgpt',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        domain: 'chatgpt.com',
        sourceType: 'website',
        startTime: '2026-11-22T11:30:00.000Z',
        endTime: '2026-11-22T11:45:00.000Z',
        durationSeconds: 900, // 15 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:30:00.000Z',
        updatedAt: '2026-11-22T11:45:00.000Z',
        deletedAt: null,
      },
    ]

    const studyResources: StudyResource[] = [
      {
        id: 'sr-chatgpt',
        userId: 'u1',
        name: 'chatgpt.com',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Study',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studyResources,
      studySessions: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 105, 'Total minutes = 60 + 45 = 105m')
    assert.strictEqual(result.studyMinutes, 40, 'Study receives 25m (Brave) + 15m (Chrome) = 40m')
    assert.strictEqual(result.otherMinutes, 65, 'Other receives 35m (Brave remainder) + 30m (Chrome remainder) = 65m')
    assert.strictEqual(result.studyMinutes + result.otherMinutes, 105)

    const studyGroup = result.groups.find((g) => g.key === 'study')!
    assert.strictEqual(studyGroup.contributors.length, 1)
    assert.strictEqual(studyGroup.contributors[0].name, 'chatgpt.com')
    assert.strictEqual(studyGroup.contributors[0].minutes, 40, 'Combined cross-browser chatgpt.com contributor = 40m')
  })

  await t.test('5. Overlap, idle, and lock/sleep are excluded without duplication', () => {
    // Chrome open 10:00 to 11:00 (60m).
    // Lock/Sleep session: 10:30 to 10:50 (20m).
    // youtube.com was playing from 10:20 to 10:45 (25m total, but 10:30-10:45 was during lock/sleep!).
    // Result:
    // Active app time = 40m (10:00-10:30 is 30m, 10:50-11:00 is 10m).
    // youtube.com during active app time = 10m (10:20 to 10:30).
    // Chrome remainder = 30m.
    // Total active app time = 40m (not 60m!).
    const sessions: ActivitySession[] = [
      {
        id: 's-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600, // 60 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-youtube',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        domain: 'youtube.com',
        sourceType: 'website',
        startTime: '2026-11-22T10:20:00.000Z',
        endTime: '2026-11-22T10:45:00.000Z',
        durationSeconds: 1500, // 25 min
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:20:00.000Z',
        updatedAt: '2026-11-22T10:45:00.000Z',
        deletedAt: null,
      },
    ]

    const idleSessions: IdleSession[] = [
      {
        id: 'idle-lock',
        userId: 'u1',
        deviceId: 'd1',
        startTime: '2026-11-22T10:30:00.000Z',
        endTime: '2026-11-22T10:50:00.000Z',
        durationSeconds: 1200, // 20 min
        thresholdMinutes: 5,
        status: 'Auto-detected',
        context: 'Workstation locked (Win + L)',
        source: 'desktop_agent',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:30:00.000Z',
        updatedAt: '2026-11-22T10:50:00.000Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      idleSessions,
      studyResources: [],
      studySessions: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 40, 'Lock time (20m) strictly excluded from total active app time (40m)')
    assert.strictEqual(result.unproductiveMinutes, 10, 'youtube.com gets only its awake active 10m (10:20-10:30), not 25m')
    assert.strictEqual(result.otherMinutes, 30, 'Chrome gets remaining 30m (10:00-10:20 + 10:50-11:00)')
    assert.strictEqual(result.totalMinutes, result.unproductiveMinutes + result.otherMinutes)
  })

  await t.test('6. Sum of four productivity categories strictly equals eligible active app time', () => {
    // 50m VS Code (Productive), 40m Coursera inside Chrome (Study), 20m Reddit inside Chrome (Unproductive),
    // 10m Slack (Other). Total active app time = 50 + (40 + 20) + 10 = 120m.
    const sessions: ActivitySession[] = [
      {
        id: 's-vscode',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'VS Code',
        sourceType: 'app',
        startTime: '2026-11-22T08:00:00.000Z',
        endTime: '2026-11-22T08:50:00.000Z',
        durationSeconds: 3000, // 50 min
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
        updatedAt: '2026-11-22T08:50:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T10:00:00.000Z',
        durationSeconds: 3600, // 60 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:00:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-coursera',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        domain: 'coursera.org',
        sourceType: 'website',
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T09:40:00.000Z',
        durationSeconds: 2400, // 40 min
        classification: 'Productive',
        category: 'Learning',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:00:00.000Z',
        updatedAt: '2026-11-22T09:40:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-reddit',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        domain: 'reddit.com',
        sourceType: 'website',
        startTime: '2026-11-22T09:40:00.000Z',
        endTime: '2026-11-22T10:00:00.000Z',
        durationSeconds: 1200, // 20 min
        classification: 'Unproductive',
        category: 'Social',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:40:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-slack',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Slack',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T10:10:00.000Z',
        durationSeconds: 600, // 10 min
        classification: 'Neutral',
        category: 'Communication',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T10:10:00.000Z',
        deletedAt: null,
      },
    ]

    const studyResources: StudyResource[] = [
      {
        id: 'sr-coursera',
        userId: 'u1',
        name: 'coursera.org',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Study',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studyResources,
      studySessions: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    const screenTime = calculateScreenTimeAccounting({
      sessions,
      idleSessions: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.studyMinutes, 40, 'Coursera = 40m Study')
    assert.strictEqual(result.productiveMinutes, 50, 'VS Code = 50m Productive')
    assert.strictEqual(result.unproductiveMinutes, 20, 'Reddit = 20m Unproductive')
    assert.strictEqual(result.otherMinutes, 10, 'Slack = 10m Other')
    assert.strictEqual(result.totalMinutes, 120, 'Total minutes = 120m')

    // Mathematical Conservation Invariant:
    assert.strictEqual(
      result.studyMinutes + result.productiveMinutes + result.unproductiveMinutes + result.otherMinutes,
      result.totalMinutes,
      'Invariant: Study + Productive + Unproductive + Other === totalMinutes'
    )
    assert.strictEqual(
      result.totalMinutes,
      screenTime.activeAppMinutes,
      'Invariant: totalMinutes === screenTimeAccounting.activeAppMinutes'
    )
  })

  await t.test('7. Total Screen Time remains unchanged by category edits', () => {
    // Changing reddit.com from Unproductive to Productive, or VS Code from Productive to Study,
    // reallocates category breakdowns, but Total Screen Time remains strictly identical.
    const sessions: ActivitySession[] = [
      {
        id: 's-app',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600, // 60 min
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-web',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        domain: 'youtube.com',
        sourceType: 'website',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T10:30:00.000Z',
        durationSeconds: 1800, // 30 min
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T10:30:00.000Z',
        deletedAt: null,
      },
    ]

    const initialScreenTime = calculateScreenTimeAccounting({
      sessions,
      idleSessions: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    // Edit 1: Baseline
    const r1 = calculateProductivityDistribution({
      sessions,
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    // Edit 2: User overrides youtube.com to Productive
    const r2 = calculateProductivityDistribution({
      sessions,
      overrides: { 'youtube.com': 'Productive' },
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    // Edit 3: User designates youtube.com as active Study Resource
    const r3 = calculateProductivityDistribution({
      sessions,
      studyResources: [
        {
          id: 'sr-yt',
          userId: 'u1',
          name: 'youtube.com',
          type: 'Website',
          isStudyEnabled: true,
          category: 'Study',
          syncStatus: 'local_only',
          version: 1,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
          deletedAt: null,
        },
      ],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    // Verify category shifts
    assert.strictEqual(r1.unproductiveMinutes, 30)
    assert.strictEqual(r2.productiveMinutes, 30)
    assert.strictEqual(r3.studyMinutes, 30)

    // Total minutes in all 3 runs is strictly 60m
    assert.strictEqual(r1.totalMinutes, 60)
    assert.strictEqual(r2.totalMinutes, 60)
    assert.strictEqual(r3.totalMinutes, 60)

    // Total Screen Time is strictly identical and unaffected by classification
    assert.strictEqual(initialScreenTime.totalScreenTimeMinutes, 60)
    assert.strictEqual(initialScreenTime.activeAppMinutes, 60)
  })

  await t.test('8. Category changes propagate live to classification listeners', () => {
    let notified = false
    const unsubscribe = classificationService.subscribe(() => {
      notified = true
    })

    classificationService.updateCategory('chatgpt.com', 'Productive')
    assert.strictEqual(notified, true, 'classificationService.subscribe must fire on category change')
    unsubscribe()
  })

  await t.test('9. Missing or ambiguous history does not create phantom usage', () => {
    // Discarded sessions, desktop background, empty intervals produce 0 phantom minutes
    const sessions: ActivitySession[] = [
      {
        id: 's-discarded',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        status: 'Discarded',
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-desktop',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Windows Desktop',
        sourceType: 'app',
        startTime: '2026-11-22T11:00:00.000Z',
        endTime: '2026-11-22T12:00:00.000Z',
        durationSeconds: 3600,
        classification: 'Neutral',
        category: 'System',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T11:00:00.000Z',
        updatedAt: '2026-11-22T12:00:00.000Z',
        deletedAt: null,
      },
    ]

    const result = calculateProductivityDistribution({
      sessions,
      studyResources: [],
      studySessions: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 0, 'Zero phantom active app minutes created')
    assert.strictEqual(result.studyMinutes, 0)
    assert.strictEqual(result.productiveMinutes, 0)
    assert.strictEqual(result.unproductiveMinutes, 0)
    assert.strictEqual(result.otherMinutes, 0)
  })
})
