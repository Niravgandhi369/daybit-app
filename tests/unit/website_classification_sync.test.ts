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
import { calculateAuthoritativeStudyMetrics } from '../../src/core/utils/authoritativeStudyCalculation'
import { calculateScreenTimeAccounting } from '../../src/core/utils/screenTimeAccounting'
import { classificationService } from '../../src/core/services/mock/mockClassificationService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import type { ActivitySession, StudyResource, StudySession } from '../../src/core/models'
import type { CycleConfig } from '../../src/core/utils/cycle'

const standardCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

const resetTestHistory = () => {
  dataModeService.setMode('real')
  setStoredItem('classification-history', null)
  setStoredItem('classification-history-demo', null)
  setStoredItem('classification-overrides', {})
  setStoredItem('classification-overrides-demo', {})
  setStoredItem('classification-study-designations', {})
  setStoredItem('classification-study-designations-demo', {})
  setStoredItem('study-resources', [])
  ;(classificationHistoryService as any).cachedHistory = null
  ;(classificationHistoryService as any).isInitialized = false
  ;(studyService as any).cachedResources = null
}

test('DAYBIT — Website Classifications Synchronization Suite', async (t) => {
  const selectedDate = new Date('2026-11-22T12:00:00Z')

  t.beforeEach(() => {
    localStorage.clear()
    resetTestHistory()
  })

  await t.test('1. Neutral website classified as Study synchronizes with StudyService & History', () => {
    const domain = 'practicepaper.in'
    
    // Classify as Study
    classificationService.updateCategory(domain, 'Productive')
    classificationService.toggleStudyDesignation(domain, true)

    // Check classificationService.getItems()
    const items = classificationService.getItems()
    const item = items.find((i) => i.name.toLowerCase() === domain)
    assert.ok(item, 'Item exists in classificationService')
    assert.strictEqual(item?.category, 'Study')
    assert.strictEqual(item?.isStudy, true)

    // Check studyService.getResources()
    const resources = studyService.getResources()
    const resource = resources.find((r) => r.name.toLowerCase() === domain)
    assert.ok(resource, 'Study resource was automatically created in studyService')
    assert.strictEqual(resource?.isStudyEnabled, true)
    assert.strictEqual(resource?.type, 'Website')

    // Check classificationHistoryService
    const effectiveStudy = classificationHistoryService.getEffectiveRule('study', domain, Date.now())
    assert.ok(effectiveStudy, 'Study rule recorded in history')
    assert.strictEqual(effectiveStudy?.isStudy, true)
  })

  await t.test('2. Verified Study website dwell contributes to Metric A and Total Study Time', () => {
    const domain = 'gateoverflow.in'
    const t0 = new Date('2026-11-22T08:00:00.000Z').getTime()
    classificationService.updateCategory(domain, 'Productive', t0)
    classificationService.toggleStudyDesignation(domain, true, t0)

    const sessions: ActivitySession[] = [
      {
        id: 's-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T10:30:00.000Z', // 90 min = 5400s
        durationSeconds: 5400,
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:00:00.000Z',
        updatedAt: '2026-11-22T10:30:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-gateoverflow',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        domain: 'gateoverflow.in',
        sourceType: 'website',
        startTime: '2026-11-22T09:15:00.000Z',
        endTime: '2026-11-22T10:00:00.000Z', // 45 min = 2700s
        durationSeconds: 2700,
        classification: 'Neutral',
        category: 'Education',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:15:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        deletedAt: null,
      },
    ]

    const studyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: sessions,
      studySessions: [],
      studyResources: studyService.getResources(),
      idleSessions: [],
      cycleConfig: standardCycleConfig,
      selectedDate,
      period: 'Daily',
    })

    assert.strictEqual(studyMetrics.studyResourcesScreenSeconds, 2700, 'Metric A is exactly 45m (2700s)')
    assert.strictEqual(studyMetrics.totalStudySeconds, 2700, 'Total study time receives 45m from gateoverflow.in')
    assert.strictEqual(studyMetrics.resourceIntervals[0]?.name, 'gateoverflow.in')
  })

  await t.test('3. Changing from Study to Productive de-allocates future study prospectively', () => {
    const domain = 'chatgpt.com'
    const t0 = new Date('2026-11-22T08:00:00.000Z').getTime()
    const tChange = new Date('2026-11-22T10:00:00.000Z').getTime()

    // 1. Initial Study designation at t0
    classificationHistoryService.recordRuleChange('study', domain, 'Study', true, t0)
    classificationHistoryService.recordRuleChange('website', domain, 'Study', true, t0)

    // 2. Change away from Study to Productive at tChange
    classificationHistoryService.recordRuleChange('website', domain, 'Productive', false, tChange)
    classificationHistoryService.recordRuleChange('study', domain, 'Productive', false, tChange)

    // Session 1: 08:30 to 09:30 (before change) -> Study
    // Session 2: 10:30 to 11:30 (after change) -> Productive
    const sessions: ActivitySession[] = [
      {
        id: 's-brave-1',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        sourceType: 'app',
        startTime: '2026-11-22T08:00:00.000Z',
        endTime: '2026-11-22T12:00:00.000Z', // 4h = 240m
        durationSeconds: 14400,
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
        updatedAt: '2026-11-22T12:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-chatgpt-1',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        domain: 'chatgpt.com',
        sourceType: 'website',
        startTime: '2026-11-22T08:30:00.000Z',
        endTime: '2026-11-22T09:30:00.000Z', // 60 min before tChange
        durationSeconds: 3600,
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T08:30:00.000Z',
        updatedAt: '2026-11-22T09:30:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-chatgpt-2',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        domain: 'chatgpt.com',
        sourceType: 'website',
        startTime: '2026-11-22T10:30:00.000Z',
        endTime: '2026-11-22T11:30:00.000Z', // 60 min after tChange
        durationSeconds: 3600,
        classification: 'Productive',
        category: 'Development',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:30:00.000Z',
        updatedAt: '2026-11-22T11:30:00.000Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(dist.totalMinutes, 240, 'Total conserved at 240m')
    assert.strictEqual(dist.studyMinutes, 60, 'Past session before tChange remains Study (60m)')
    assert.strictEqual(dist.productiveMinutes, 60, 'Subsequent session after tChange is Productive (60m)')
    assert.strictEqual(dist.otherMinutes, 120, 'Remaining Brave time is Other (120m)')
  })

  await t.test('4. Explicit website classification takes precedence over parent browser classification', () => {
    // Parent Browser (Chrome) classified as Productive (60m).
    // Website (youtube.com) explicitly classified as Unproductive (25m).
    // Expected: 25m Unproductive (youtube.com), 35m Productive (Chrome remainder). Total = 60m.
    const domain = 'youtube.com'
    classificationHistoryService.recordRuleChange('website', domain, 'Unproductive', undefined, new Date('2026-11-22T00:00:00Z').getTime())

    const sessions: ActivitySession[] = [
      {
        id: 's-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T14:00:00.000Z',
        endTime: '2026-11-22T15:00:00.000Z', // 60 min
        durationSeconds: 3600,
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
        id: 's-youtube',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        domain: 'youtube.com',
        sourceType: 'website',
        startTime: '2026-11-22T14:15:00.000Z',
        endTime: '2026-11-22T14:40:00.000Z', // 25 min
        durationSeconds: 1500,
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T14:15:00.000Z',
        updatedAt: '2026-11-22T14:40:00.000Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: [],
      overrides: { 'youtube.com': 'Unproductive', 'Google Chrome': 'Productive' },
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(dist.totalMinutes, 60, 'Total conserved at 60m')
    assert.strictEqual(dist.unproductiveMinutes, 25, 'Website takes precedence: exactly 25m Unproductive')
    assert.strictEqual(dist.productiveMinutes, 35, 'Parent browser receives remaining 35m Productive')
    assert.strictEqual(dist.studyMinutes, 0)
    assert.strictEqual(dist.otherMinutes, 0)
  })

  await t.test('5. Non-study website keeps its classification during an active Study Timer', () => {
    // A manual study timer is running from 10:00 to 11:00 (60m).
    // During this time (10:15 to 10:45 = 30m), user visits youtube.com (Unproductive) inside Brave.
    // Invariant: youtube.com remains Unproductive (30m). Unrelated non-study activity is NOT turned into Study!
    const domain = 'youtube.com'
    classificationHistoryService.recordRuleChange('website', domain, 'Unproductive', undefined, new Date('2026-11-22T00:00:00Z').getTime())

    const sessions: ActivitySession[] = [
      {
        id: 's-brave',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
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
        id: 's-yt',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        domain: 'youtube.com',
        sourceType: 'website',
        startTime: '2026-11-22T10:15:00.000Z',
        endTime: '2026-11-22T10:45:00.000Z', // 30 min
        durationSeconds: 1800,
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:15:00.000Z',
        updatedAt: '2026-11-22T10:45:00.000Z',
        deletedAt: null,
      },
    ]

    const studySessions: StudySession[] = [
      {
        id: 'ss-timer',
        userId: 'u1',
        deviceId: 'd1',
        source: 'stopwatch',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        title: 'Deep Study',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        updatedAt: '2026-11-22T11:00:00.000Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions,
      studyResources: [],
      overrides: { 'youtube.com': 'Unproductive' },
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(dist.unproductiveMinutes, 30, 'youtube.com strictly remains Unproductive (30m)')
    assert.strictEqual(dist.studyMinutes, 0, 'Stopwatch timer does not reclassify unrelated browser remainder to Study')
    assert.strictEqual(dist.otherMinutes, 30, 'Unclassified browser remainder stays Other (30m)')
    assert.strictEqual(dist.totalMinutes, 60, 'Total conserved at 60m')
  })

  await t.test('6. Multi-browser website attribution shares authoritative classification rule', () => {
    // chatgpt.com is classified as Study.
    // 20m in Chrome + 25m in Firefox + 15m in Brave + 10m in Edge.
    // Result: Study receives 70m from chatgpt.com. Zero double-counting.
    const domain = 'chatgpt.com'
    classificationHistoryService.recordRuleChange('study', domain, 'Productive', true, new Date('2026-11-22T00:00:00Z').getTime())

    const sessions: ActivitySession[] = [
      // Chrome
      {
        id: 's-ch',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T09:30:00.000Z', // 30m
        durationSeconds: 1800,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:00:00Z',
        updatedAt: '2026-11-22T09:30:00Z',
        deletedAt: null,
      },
      {
        id: 's-ch-web',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        domain: 'chatgpt.com',
        sourceType: 'website',
        startTime: '2026-11-22T09:05:00.000Z',
        endTime: '2026-11-22T09:25:00.000Z', // 20m
        durationSeconds: 1200,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:05:00Z',
        updatedAt: '2026-11-22T09:25:00Z',
        deletedAt: null,
      },
      // Firefox
      {
        id: 's-ff',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Firefox',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T10:40:00.000Z', // 40m
        durationSeconds: 2400,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00Z',
        updatedAt: '2026-11-22T10:40:00Z',
        deletedAt: null,
      },
      {
        id: 's-ff-web',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Firefox',
        domain: 'chatgpt.com',
        sourceType: 'website',
        startTime: '2026-11-22T10:10:00.000Z',
        endTime: '2026-11-22T10:35:00.000Z', // 25m
        durationSeconds: 1500,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:10:00Z',
        updatedAt: '2026-11-22T10:35:00Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: [{ id: 'sr-1', userId: 'u1', name: 'chatgpt.com', type: 'Website', isStudyEnabled: true, syncStatus: 'synced', version: 1, createdAt: '', updatedAt: '', deletedAt: null }],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(dist.totalMinutes, 70, '30m Chrome + 40m Firefox = 70m Total')
    assert.strictEqual(dist.studyMinutes, 45, '20m Chrome + 25m Firefox = 45m Study from chatgpt.com')
    assert.strictEqual(dist.otherMinutes, 25, '10m Chrome + 15m Firefox = 25m Other browser remainder')

    const studyGroup = dist.groups.find((g) => g.key === 'study')!
    const chatgptContrib = studyGroup.contributors.find((c) => c.name === 'chatgpt.com')!
    assert.strictEqual(chatgptContrib.minutes, 45, 'chatgpt.com aggregated across browsers to 45m')
  })

  await t.test('7. Total Screen Time invariant holds when website classifications change', () => {
    // Total Screen Time = Active App Time + Awake Idle Time + Other Awake Time.
    // Changing a website classification from Neutral to Study or Unproductive
    // must NOT alter Total Screen Time, Active App Time, or Awake Idle Time.
    const sessions: ActivitySession[] = [
      {
        id: 's-browser',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'msedge.exe',
        sourceType: 'app',
        startTime: '2026-11-22T13:00:00.000Z',
        endTime: '2026-11-22T14:30:00.000Z', // 90m
        durationSeconds: 5400,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T13:00:00Z',
        updatedAt: '2026-11-22T14:30:00Z',
        deletedAt: null,
      },
      {
        id: 's-google',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'msedge.exe',
        domain: 'google.com',
        sourceType: 'website',
        startTime: '2026-11-22T13:10:00.000Z',
        endTime: '2026-11-22T13:40:00.000Z', // 30m
        durationSeconds: 1800,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T13:10:00Z',
        updatedAt: '2026-11-22T13:40:00Z',
        deletedAt: null,
      },
    ]

    // Scenario A: google.com is Neutral
    const screenTimeA = calculateScreenTimeAccounting({
      sessions,
      idleSessions: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    // Scenario B: google.com is Study
    classificationHistoryService.recordRuleChange('study', 'google.com', 'Productive', true)
    const screenTimeB = calculateScreenTimeAccounting({
      sessions,
      idleSessions: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    // Scenario C: google.com is Unproductive
    classificationHistoryService.recordRuleChange('website', 'google.com', 'Unproductive', false)
    const screenTimeC = calculateScreenTimeAccounting({
      sessions,
      idleSessions: [],
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(screenTimeA.totalScreenTimeMinutes, 90, '90m active app time')
    assert.strictEqual(screenTimeB.totalScreenTimeMinutes, 90, 'Total Screen Time identical under Study')
    assert.strictEqual(screenTimeC.totalScreenTimeMinutes, 90, 'Total Screen Time identical under Unproductive')
    assert.strictEqual(screenTimeA.activeAppMinutes, screenTimeB.activeAppMinutes)
    assert.strictEqual(screenTimeB.activeAppMinutes, screenTimeC.activeAppMinutes)
  })

  await t.test('8. Reactive listener notifications fire on website classification change', () => {
    let classNotified = 0
    let studyNotified = 0

    const unsubClass = classificationService.subscribe(() => {
      classNotified++
    })
    const unsubStudy = studyService.subscribe(() => {
      studyNotified++
    })

    // Toggle study on a domain
    classificationService.toggleStudyDesignation('gateoverflow.in', true)

    assert.ok(classNotified >= 1, 'classificationService notified subscribers')
    assert.ok(studyNotified >= 1, 'studyService notified subscribers')

    unsubClass()
    unsubStudy()
  })
})
