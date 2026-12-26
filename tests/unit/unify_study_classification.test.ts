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
import type { ActivitySession, StudySession } from '../../src/core/models'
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

test('DAYBIT — Unified Study Resource and Productivity Classification Suite', async (t) => {
  const selectedDate = new Date('2026-11-22T12:00:00Z')

  t.beforeEach(() => {
    localStorage.clear()
    resetTestHistory()
  })

  await t.test('1. Neutral → Study: Automatically designates app/domain as a Study Resource and sets category to Study', () => {
    const domain = 'gateoverflow.in'
    
    // Select Study from unified dropdown
    classificationService.updateCategory(domain, 'Study')

    // 1. Classification service state
    const items = classificationService.getItems()
    const item = items.find((i) => i.name.toLowerCase() === domain)
    assert.ok(item, 'Item exists in classificationService')
    assert.strictEqual(item?.category, 'Study', 'Category is strictly Study')
    assert.strictEqual(item?.isStudy, true, 'isStudy is true')

    // 2. Study service synchronization
    const resources = studyService.getResources()
    const res = resources.find((r) => r.name.toLowerCase() === domain)
    assert.ok(res, 'Study resource was automatically created in studyService')
    assert.strictEqual(res?.isStudyEnabled, true, 'Resource is active in studyService')
    assert.strictEqual(res?.type, 'Website', 'Detected domain as Website type')

    // 3. Classification history
    const effectiveStudy = classificationHistoryService.getEffectiveRule('study', domain, Date.now())
    assert.ok(effectiveStudy?.isStudy, 'Study rule recorded in history')
    const effectiveClass = classificationHistoryService.getEffectiveRule('website', domain, Date.now())
    assert.strictEqual(effectiveClass?.classification, 'Study', 'Website rule recorded as Study')
  })

  await t.test('2. Study → Productive: Automatically de-allocates Study Resource status and stops future study attribution', () => {
    const appName = 'VS Code'
    const t0 = new Date('2026-11-22T08:00:00Z').getTime()
    const tChange = new Date('2026-11-22T10:00:00Z').getTime()

    // 1. Initial Study designation at t0
    classificationService.updateCategory(appName, 'Study', t0)

    let items = classificationService.getItems()
    let item = items.find((i) => i.name.toLowerCase() === appName.toLowerCase())
    assert.strictEqual(item?.category, 'Study')
    assert.strictEqual(item?.isStudy, true)

    // 2. Change to Productive at tChange
    classificationService.updateCategory(appName, 'Productive', tChange)

    items = classificationService.getItems()
    item = items.find((i) => i.name.toLowerCase() === appName.toLowerCase())
    assert.strictEqual(item?.category, 'Productive', 'Category transitioned to Productive')
    assert.strictEqual(item?.isStudy, false, 'isStudy is now false')

    // Check studyService resource was deactivated
    const resources = studyService.getResources({ includeDeleted: true })
    const res = resources.find((r) => r.name.toLowerCase() === appName.toLowerCase())
    assert.strictEqual(res?.isStudyEnabled, false, 'Study resource deactivated in studyService')

    // 3. Verify prospective-only calculation
    // Session 1: 08:30 to 09:30 (before change) -> Study (60m)
    // Session 2: 10:30 to 11:30 (after change) -> Productive (60m)
    const sessions: ActivitySession[] = [
      {
        id: 's-vscode-1',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'VS Code',
        sourceType: 'app',
        startTime: '2026-11-22T08:30:00.000Z',
        endTime: '2026-11-22T09:30:00.000Z',
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T08:30:00Z',
        updatedAt: '2026-11-22T09:30:00Z',
        deletedAt: null,
      },
      {
        id: 's-vscode-2',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'VS Code',
        sourceType: 'app',
        startTime: '2026-11-22T10:30:00.000Z',
        endTime: '2026-11-22T11:30:00.000Z',
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:30:00Z',
        updatedAt: '2026-11-22T11:30:00Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: studyService.getResources(),
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(dist.studyMinutes, 60, 'Historical interval before tChange preserved as Study')
    assert.strictEqual(dist.productiveMinutes, 60, 'Subsequent interval after tChange classified as Productive')
    assert.strictEqual(dist.totalMinutes, 120, 'Total conserved at 120m')
  })

  await t.test('3. Productive → Unproductive: Correctly reclassifies without study attribution', () => {
    const domain = 'reddit.com'
    const t0 = new Date('2026-11-22T08:00:00Z').getTime()
    const tChange = new Date('2026-11-22T10:00:00Z').getTime()

    classificationService.updateCategory(domain, 'Productive', t0)
    classificationService.updateCategory(domain, 'Unproductive', tChange)

    const items = classificationService.getItems()
    const item = items.find((i) => i.name.toLowerCase() === domain)
    assert.strictEqual(item?.category, 'Unproductive')
    assert.strictEqual(item?.isStudy, false)

    const sessions: ActivitySession[] = [
      {
        id: 's-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T10:15:00.000Z',
        endTime: '2026-11-22T11:15:00.000Z', // 60m
        durationSeconds: 3600,
        classification: 'Productive',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:15:00Z',
        updatedAt: '2026-11-22T11:15:00Z',
        deletedAt: null,
      },
      {
        id: 's-reddit',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        domain: 'reddit.com',
        sourceType: 'website',
        startTime: '2026-11-22T10:30:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z', // 30m
        durationSeconds: 1800,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:30:00Z',
        updatedAt: '2026-11-22T11:00:00Z',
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

    assert.strictEqual(dist.unproductiveMinutes, 30, 'reddit.com is 30m Unproductive')
    assert.strictEqual(dist.productiveMinutes, 30, 'Chrome remainder is 30m Productive')
    assert.strictEqual(dist.studyMinutes, 0, 'Zero study minutes')
    assert.strictEqual(dist.totalMinutes, 60, 'Total conserved at 60m')
  })

  await t.test('4. Study classification removal: Removes rule and reverts future activity safely', () => {
    const domain = 'coursera.org'
    classificationService.updateCategory(domain, 'Study')
    assert.strictEqual(classificationService.getItems().find((i) => i.name.toLowerCase() === domain)?.category, 'Study')

    // Delete rule
    classificationService.deleteItem(domain)

    const item = classificationService.getItems().find((i) => i.name.toLowerCase() === domain)
    assert.strictEqual(item, undefined, 'Item removed from classification items')

    const res = studyService.getResources().find((r) => r.name.toLowerCase() === domain)
    assert.strictEqual(res, undefined, 'Resource removed from studyService')
  })

  await t.test('5. Browser Study + Website Productive: Website takes precedence, browser retains remainder', () => {
    // Brave is Study (60m). chatgpt.com is explicitly Productive (25m).
    // Expected: 25m Productive (chatgpt.com), 35m Study (Brave remainder). Total = 60m. Zero double counting.
    const t0 = new Date('2026-11-22T08:00:00Z').getTime()
    classificationService.updateCategory('Brave', 'Study', t0)
    classificationService.updateCategory('chatgpt.com', 'Productive', t0)

    const sessions: ActivitySession[] = [
      {
        id: 's-brave',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z', // 60m
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00Z',
        updatedAt: '2026-11-22T11:00:00Z',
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
        endTime: '2026-11-22T10:40:00.000Z', // 25m
        durationSeconds: 1500,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:15:00Z',
        updatedAt: '2026-11-22T10:40:00Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: studyService.getResources(),
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(dist.totalMinutes, 60, 'Total conserved at 60m')
    assert.strictEqual(dist.studyMinutes, 35, 'Brave remainder is exactly 35m Study')
    assert.strictEqual(dist.productiveMinutes, 25, 'chatgpt.com takes precedence with 25m Productive')
    assert.strictEqual(dist.unproductiveMinutes, 0)
    assert.strictEqual(dist.otherMinutes, 0)
  })

  await t.test('6. Browser Productive + Website Study: Website takes precedence, parent remains Productive', () => {
    // Chrome is Productive (90m). practicepaper.in is Study (40m).
    // Expected: 40m Study (practicepaper.in), 50m Productive (Chrome remainder). Total = 90m.
    const t0 = new Date('2026-11-22T08:00:00Z').getTime()
    classificationService.updateCategory('Google Chrome', 'Productive', t0)
    classificationService.updateCategory('practicepaper.in', 'Study', t0)

    const sessions: ActivitySession[] = [
      {
        id: 's-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T14:00:00.000Z',
        endTime: '2026-11-22T15:30:00.000Z', // 90m
        durationSeconds: 5400,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T14:00:00Z',
        updatedAt: '2026-11-22T15:30:00Z',
        deletedAt: null,
      },
      {
        id: 's-practicepaper',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        domain: 'practicepaper.in',
        sourceType: 'website',
        startTime: '2026-11-22T14:20:00.000Z',
        endTime: '2026-11-22T15:00:00.000Z', // 40m
        durationSeconds: 2400,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T14:20:00Z',
        updatedAt: '2026-11-22T15:00:00Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: studyService.getResources(),
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(dist.totalMinutes, 90, 'Total conserved at 90m')
    assert.strictEqual(dist.studyMinutes, 40, 'practicepaper.in is exactly 40m Study')
    assert.strictEqual(dist.productiveMinutes, 50, 'Chrome remainder is 50m Productive')
    assert.strictEqual(dist.unproductiveMinutes, 0)
    assert.strictEqual(dist.otherMinutes, 0)
  })

  await t.test('7. Multiple browser attribution: Aggregates website Study across browsers without duplication', () => {
    // gateoverflow.in classified as Study.
    // 30m in Chrome + 20m in Firefox + 10m in Edge.
    // Expected: 60m Study from gateoverflow.in. Chrome, Firefox, Edge remainders are Other/Productive.
    const t0 = new Date('2026-11-22T08:00:00Z').getTime()
    classificationService.updateCategory('gateoverflow.in', 'Study', t0)

    const sessions: ActivitySession[] = [
      // Chrome: 45m total, 30m on site
      {
        id: 's-ch',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T09:45:00.000Z',
        durationSeconds: 2700,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:00:00Z',
        updatedAt: '2026-11-22T09:45:00Z',
        deletedAt: null,
      },
      {
        id: 's-ch-web',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        domain: 'gateoverflow.in',
        sourceType: 'website',
        startTime: '2026-11-22T09:10:00.000Z',
        endTime: '2026-11-22T09:40:00.000Z',
        durationSeconds: 1800, // 30m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T09:10:00Z',
        updatedAt: '2026-11-22T09:40:00Z',
        deletedAt: null,
      },
      // Firefox: 30m total, 20m on site
      {
        id: 's-ff',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Firefox',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T10:30:00.000Z',
        durationSeconds: 1800,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00Z',
        updatedAt: '2026-11-22T10:30:00Z',
        deletedAt: null,
      },
      {
        id: 's-ff-web',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Firefox',
        domain: 'gateoverflow.in',
        sourceType: 'website',
        startTime: '2026-11-22T10:05:00.000Z',
        endTime: '2026-11-22T10:25:00.000Z',
        durationSeconds: 1200, // 20m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:05:00Z',
        updatedAt: '2026-11-22T10:25:00Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: studyService.getResources(),
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(dist.totalMinutes, 75, '45m Chrome + 30m Firefox = 75m Total')
    assert.strictEqual(dist.studyMinutes, 50, '30m Chrome + 20m Firefox = 50m Study from gateoverflow.in')
    assert.strictEqual(dist.otherMinutes, 25, '15m Chrome + 10m Firefox = 25m Other remainder')

    const studyGroup = dist.groups.find((g) => g.key === 'study')!
    const siteContrib = studyGroup.contributors.find((c) => c.name === 'gateoverflow.in')!
    assert.strictEqual(siteContrib.minutes, 50, 'gateoverflow.in aggregated across browsers to 50m')
  })

  await t.test('8. No duplicate Study attribution between manual timer and designated resource', () => {
    // gateoverflow.in is Study (40m, 10:10 to 10:50) inside Chrome (60m, 10:00 to 11:00).
    // A manual study timer also ran from 10:00 to 11:00 (60m).
    // Total Study Time = 60m (Union math, zero double counting of the 40m overlap).
    const t0 = new Date('2026-11-22T08:00:00Z').getTime()
    classificationService.updateCategory('gateoverflow.in', 'Study', t0)

    const sessions: ActivitySession[] = [
      {
        id: 's-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        sourceType: 'app',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00Z',
        updatedAt: '2026-11-22T11:00:00Z',
        deletedAt: null,
      },
      {
        id: 's-site',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        domain: 'gateoverflow.in',
        sourceType: 'website',
        startTime: '2026-11-22T10:10:00.000Z',
        endTime: '2026-11-22T10:50:00.000Z',
        durationSeconds: 2400, // 40m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:10:00Z',
        updatedAt: '2026-11-22T10:50:00Z',
        deletedAt: null,
      },
    ]

    const studySessions: StudySession[] = [
      {
        id: 'ss-1',
        userId: 'u1',
        deviceId: 'd1',
        source: 'stopwatch',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600, // 60m
        title: 'Gate Overflow Prep',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00Z',
        updatedAt: '2026-11-22T11:00:00Z',
        deletedAt: null,
      },
    ]

    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: sessions,
      studySessions,
      studyResources: studyService.getResources(),
      idleSessions: [],
      cycleConfig: standardCycleConfig,
      selectedDate,
      period: 'Daily',
    })

    assert.strictEqual(metrics.studyResourcesScreenSeconds, 2400, 'Metric A is 40m (2400s)')
    assert.strictEqual(metrics.reviewedManualStudySeconds, 3600, 'Metric B is 60m (3600s)')
    assert.strictEqual(metrics.totalStudySeconds, 3600, 'Metric C Union is 60m (NOT 40m + 60m = 100m!)')
  })

  await t.test('9. Active Study Timer does not convert non-study websites into Study', () => {
    // Active Study Timer running 10:00 to 11:00.
    // User browses youtube.com (classified as Unproductive) from 10:15 to 10:45 (30m).
    // Invariant: youtube.com remains Unproductive (30m). Non-study activity is NEVER converted to Study!
    const t0 = new Date('2026-11-22T08:00:00Z').getTime()
    classificationService.updateCategory('youtube.com', 'Unproductive', t0)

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
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00Z',
        updatedAt: '2026-11-22T11:00:00Z',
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
        endTime: '2026-11-22T10:45:00.000Z',
        durationSeconds: 1800, // 30m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:15:00Z',
        updatedAt: '2026-11-22T10:45:00Z',
        deletedAt: null,
      },
    ]

    const studySessions: StudySession[] = [
      {
        id: 'ss-1',
        userId: 'u1',
        deviceId: 'd1',
        source: 'stopwatch',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        title: 'Deep Session',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-22T10:00:00Z',
        updatedAt: '2026-11-22T11:00:00Z',
        deletedAt: null,
      },
    ]

    const dist = calculateProductivityDistribution({
      sessions,
      studySessions,
      studyResources: [],
      overrides: {},
      selectedDate,
      period: 'Daily',
      cycleConfig: standardCycleConfig,
    })

    assert.strictEqual(dist.unproductiveMinutes, 30, 'youtube.com remains strictly 30m Unproductive')
    assert.strictEqual(dist.studyMinutes, 0, 'Stopwatch timer does not reclassify unrelated browser remainder to Study')
    assert.strictEqual(dist.otherMinutes, 30, 'Unclassified browser remainder stays Other (30m)')
    assert.strictEqual(dist.totalMinutes, 60, 'Total conserved at 60m')
  })

  await t.test('10. Live dashboard subscriber notifications fire immediately on classification changes', () => {
    let notified = 0
    const unsub = classificationService.subscribe(() => {
      notified++
    })

    classificationService.updateCategory('chatgpt.com', 'Study')
    assert.ok(notified >= 1, 'classificationService notified subscribers')

    classificationService.updateCategory('chatgpt.com', 'Productive')
    assert.ok(notified >= 2, 'Subsequent update notified subscribers again')

    unsub()
  })

  await t.test('11. Legacy inconsistent classification resolution: isStudy=true safely maps to category="Study"', () => {
    // Simulate legacy storage with both 'Productive' and studyOverride=true
    setStoredItem('classification-overrides', { 'Notion': 'Productive' })
    setStoredItem('classification-study-designations', { 'Notion': true })

    const items = classificationService.getItems()
    const notion = items.find((i) => i.name === 'Notion')
    assert.ok(notion, 'Notion found')
    assert.strictEqual(notion?.category, 'Study', 'Legacy conflict resolved cleanly to category: "Study"')
    assert.strictEqual(notion?.isStudy, true)
  })
})
