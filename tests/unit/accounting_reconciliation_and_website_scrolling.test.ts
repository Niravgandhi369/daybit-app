import { test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import { calculateScreenTimeAccounting } from '../../src/core/utils/screenTimeAccounting'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import { calculateAuthoritativeStudyMetrics } from '../../src/core/utils/authoritativeStudyCalculation'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { classificationService } from '../../src/core/services/mock/mockClassificationService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import type { ActivitySession, CycleConfig, IdleSession, StudyResource, StudySession } from '../../src/core/models'

const testCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

const testDate = new Date('2026-11-22T12:00:00.000Z')

test('DAYBIT — Critical Accounting Reconciliation & Website Scrolling Suite', async (t) => {
  const resetTestState = () => {
    dataModeService.setMode('real')
    setStoredItem('classification-history', null)
    setStoredItem('classification-history-demo', null)
    setStoredItem('study-sessions', [])
    setStoredItem('study-sessions-demo', [])
    setStoredItem('study-resources', [])
    setStoredItem('study-resources-demo', [])
    setStoredItem('classification-overrides', {})
    setStoredItem('classification-overrides-demo', {})
    setStoredItem('study-designations', {})
    setStoredItem('study-designations-demo', {})
    ;(classificationHistoryService as any).cachedHistory = null
    ;(classificationHistoryService as any).isInitialized = false
  }

  await t.test('1. Eligible Active App Time equals four-category distribution total (Study + Prod + Unprod + Other)', () => {
    resetTestState()

    // 1 browser session (Brave: 3600s = 60 min)
    // 1 desktop app session (VS Code: 1800s = 30 min)
    // 2 synthetic website sessions inside Brave (chatgpt: 1200s, github: 600s)
    const sessions: ActivitySession[] = [
      {
        id: 'sess-brave',
        appName: 'brave.exe',
        sourceType: 'desktop',
        domain: null,
        url: null,
        startTime: '2026-11-22T08:00:00.000Z',
        endTime: '2026-11-22T09:00:00.000Z',
        durationSeconds: 3600,
        category: 'Browsing',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
      },
      {
        id: 'sess-code',
        appName: 'Code.exe',
        sourceType: 'desktop',
        domain: null,
        url: null,
        startTime: '2026-11-22T09:00:00.000Z',
        endTime: '2026-11-22T09:30:00.000Z',
        durationSeconds: 1800,
        category: 'Development',
        classification: 'Productive',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T09:00:00.000Z',
      },
      {
        id: 'web-chatgpt',
        appName: 'Brave',
        sourceType: 'website',
        domain: 'chatgpt.com',
        startTime: '',
        endTime: '',
        durationSeconds: 1200,
        category: 'Browsing',
        classification: 'Study',
        isSynthetic: true,
        aggregateCycleDate: '2026-11-22',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
      },
      {
        id: 'web-github',
        appName: 'Brave',
        sourceType: 'website',
        domain: 'github.com',
        startTime: '',
        endTime: '',
        durationSeconds: 600,
        category: 'Development',
        classification: 'Productive',
        isSynthetic: true,
        aggregateCycleDate: '2026-11-22',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
      },
    ]

    const overrides = {
      'chatgpt.com': 'Study' as const,
      'github.com': 'Productive' as const,
      'Code.exe': 'Productive' as const,
    }

    // 1. Screen Time Accounting
    const sta = calculateScreenTimeAccounting({
      sessions,
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Active App Time should be exactly 3600 + 1800 = 5400s = 90 min.
    // Synthetic website sessions must NOT be added on top!
    assert.strictEqual(sta.activeAppMinutes, 90, 'Active App Time must be 90 minutes (60m Brave + 30m Code), not inflated by website sessions')

    // 2. Productivity Distribution
    const prod = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: [],
      overrides,
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(prod.totalMinutes, 90, 'Productivity distribution total minutes must equal 90 minutes')
    // Study: chatgpt.com = 1200s = 20 min
    assert.strictEqual(prod.studyMinutes, 20, 'Study minutes must be 20')
    // Productive: Code (1800s = 30m) + github (600s = 10m) = 40 min
    assert.strictEqual(prod.productiveMinutes, 40, 'Productive minutes must be 40')
    // Other: Remaining Brave focus = 3600 - (1200 + 600) = 1800s = 30 min
    assert.strictEqual(prod.otherMinutes, 30, 'Other minutes must be 30')

    // Mathematical reconciliation invariant:
    const categorySum = prod.studyMinutes + prod.productiveMinutes + prod.unproductiveMinutes + prod.otherMinutes
    assert.strictEqual(categorySum, sta.activeAppMinutes, 'Study + Prod + Unprod + Other must strictly equal Active App Time')
  })

  await t.test('2. getTopApps excludes website sessions and does not produce duplicate Brave rows', () => {
    resetTestState()

    const allSessions: ActivitySession[] = [
      {
        id: 's-brave-desktop',
        appName: 'brave.exe',
        sourceType: 'desktop',
        domain: null,
        url: null,
        startTime: '2026-11-22T08:00:00.000Z',
        endTime: '2026-11-22T11:36:00.000Z',
        durationSeconds: 12960, // 3h 36m
        category: 'Browsing',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
      },
      // Synthetic website sessions that previously appeared as duplicate "Brave" in App Usage
      {
        id: 'synth_web_brave_chatgpt',
        appName: 'Brave',
        sourceType: 'website',
        domain: 'chatgpt.com',
        startTime: '',
        endTime: '',
        durationSeconds: 17220, // 4h 47m
        category: 'Browsing',
        isSynthetic: true,
        aggregateCycleDate: '2026-11-22',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
      },
    ]

    // Set sessions in trackingService
    trackingService.setSessions(allSessions)

    const topApps = trackingService.getTopApps('Daily', testDate)
    const braveEntries = topApps.filter((a) => a.name.toLowerCase().includes('brave'))

    // Must have exactly ONE Brave entry
    assert.strictEqual(braveEntries.length, 1, 'There must be exactly ONE Brave entry in getTopApps, not duplicate rows')
    assert.strictEqual(braveEntries[0].minutes, 216, 'Brave minutes must be 216 min (3h 36m), representing genuine application time')
  })

  await t.test('3. Study-classified website is automatically included in studyService.getResources() and Metric A', () => {
    resetTestState()

    // Classify chatgpt.com as Study
    classificationService.updateCategory('chatgpt.com', 'Study')

    // 1. Verify getResources automatically includes chatgpt.com as Website
    const resources = studyService.getResources()
    const chatgptRes = resources.find((r) => r.name.toLowerCase() === 'chatgpt.com')
    assert.ok(chatgptRes, 'chatgpt.com must be present in study resources')
    assert.strictEqual(chatgptRes?.type, 'Website', 'chatgpt.com must be typed as Website')
    assert.strictEqual(chatgptRes?.isStudyEnabled, true, 'chatgpt.com must have isStudyEnabled: true')

    // 2. Verify calculateAuthoritativeStudyMetrics recognizes chatgpt.com
    const trackingSessions: ActivitySession[] = [
      {
        id: 's-brave',
        appName: 'brave.exe',
        sourceType: 'desktop',
        domain: null,
        url: null,
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T12:35:00.000Z',
        durationSeconds: 9300,
        category: 'Browsing',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
      },
      {
        id: 'synth-chatgpt',
        appName: 'Brave',
        sourceType: 'website',
        domain: 'chatgpt.com',
        startTime: '',
        endTime: '',
        durationSeconds: 9300,
        category: 'Browsing',
        classification: 'Study',
        isSynthetic: true,
        aggregateCycleDate: '2026-11-22',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
      },
    ]

    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions: [],
      studyResources: resources,
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
      overrides: { 'chatgpt.com': 'Study' },
    })

    assert.strictEqual(metrics.studyResourcesScreenSeconds, 9300, 'Study Resources Screen Time must be 9300s (155 min)')
    assert.strictEqual(metrics.totalStudySeconds, 9300, 'Total Study Time must be 9300s (155 min)')

    // 3. Productivity distribution must match to the exact minute
    const prod = calculateProductivityDistribution({
      sessions: trackingSessions,
      studySessions: [],
      studyResources: resources,
      overrides: { 'chatgpt.com': 'Study' },
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(prod.studyMinutes, 155, 'Productivity distribution Study minutes must be 155 min')
    assert.strictEqual(metrics.studyResourcesScreenMinutes, prod.studyMinutes, 'Study Resources Screen Time must match Productivity Distribution Study minutes exactly')
  })

  await t.test('4. Daily website summaries per cycle date do not leak multi-day totals into a single day', () => {
    resetTestState()

    // 2026-11-21: 4362s
    // 2026-11-22: 9333s
    // Today (2026-11-22) session must only have 9333s (~2h 35m / 2h 34m), NOT 13695s (~3h 48m)
    const todayWebSession: ActivitySession = {
      id: 'synth_web_2026-11-22_brave_chatgpt_com',
      appName: 'Brave',
      sourceType: 'website',
      domain: 'chatgpt.com',
      startTime: '',
      endTime: '',
      durationSeconds: 9333,
      category: 'Browsing',
      classification: 'Study',
      isSynthetic: true,
      aggregateCycleDate: '2026-11-22',
      cycleDate: '2026-11-22',
      syncStatus: 'synced',
      version: 1,
      createdAt: '2026-11-22T00:00:00.000Z',
    }

    const browserAppSession: ActivitySession = {
      id: 'sess-brave',
      appName: 'brave.exe',
      sourceType: 'desktop',
      domain: null,
      url: null,
      startTime: '2026-11-22T08:00:00.000Z',
      endTime: '2026-11-22T12:00:00.000Z',
      durationSeconds: 14400, // 4 hours
      category: 'Browsing',
      cycleDate: '2026-11-22',
      syncStatus: 'synced',
      version: 1,
      createdAt: '2026-11-22T08:00:00.000Z',
    }

    const prod = calculateProductivityDistribution({
      sessions: [browserAppSession, todayWebSession],
      studySessions: [],
      studyResources: [],
      overrides: { 'chatgpt.com': 'Study' },
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // 9333s = 155.55 min -> 156 min (2h 36m)
    assert.strictEqual(prod.studyMinutes, Math.round(9333 / 60), 'Study contributor for Today must be 156 min, matching the 9333s recorded for 2026-11-22')
    // Total must be 240 min (4 hours)
    assert.strictEqual(prod.totalMinutes, 240, 'Total minutes must be 240 min')
  })

  await t.test('5. Prospective-only classification boundary splits website sessions cleanly across change timestamp', () => {
    resetTestState()

    const startTime = new Date('2026-11-22T09:00:00.000Z').getTime()
    const changeTime = new Date('2026-11-22T10:30:00.000Z').getTime()

    // Step 1: Initial rule at 09:00: chatgpt.com is Study
    classificationHistoryService.recordRuleChange('website', 'chatgpt.com', 'Study', undefined, startTime)
    classificationHistoryService.recordRuleChange('study', 'chatgpt.com', 'Study', true, startTime)

    // Step 2: At 10:30, user changes chatgpt.com to Productive
    classificationHistoryService.recordRuleChange('website', 'chatgpt.com', 'Productive', undefined, changeTime)
    classificationHistoryService.recordRuleChange('study', 'chatgpt.com', 'Productive', false, changeTime)

    // Browser session from 10:00 to 11:00 (3600s = 60 min)
    // chatgpt.com session from 10:00 to 11:00 (3600s = 60 min)
    // Before 10:30: Study (30 min)
    // After 10:30: Productive (30 min)
    const sessions: ActivitySession[] = [
      {
        id: 's-chrome',
        appName: 'chrome.exe',
        sourceType: 'desktop',
        domain: null,
        url: null,
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        category: 'Browsing',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
      },
      {
        id: 'ws-chatgpt',
        appName: 'Google Chrome',
        sourceType: 'website',
        domain: 'chatgpt.com',
        url: 'https://chatgpt.com',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        category: 'Browsing',
        classification: 'Study',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
      },
    ]

    const prod = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: [],
      overrides: { 'chatgpt.com': 'Productive' },
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(prod.studyMinutes, 30, 'Usage before change timestamp T must remain Study (30 min)')
    assert.strictEqual(prod.productiveMinutes, 30, 'Usage after change timestamp T must use the new rule Productive (30 min)')
    assert.strictEqual(prod.totalMinutes, 60, 'Total minutes must be strictly conserved at 60 min')
  })

  await t.test('6. Total Screen Time invariant holds strictly across active app, awake idle, and sleep exclusion', () => {
    resetTestState()

    const sessions: ActivitySession[] = [
      {
        id: 's1',
        appName: 'Code.exe',
        sourceType: 'desktop',
        domain: null,
        url: null,
        startTime: '2026-11-22T08:00:00.000Z',
        endTime: '2026-11-22T10:00:00.000Z',
        durationSeconds: 7200, // 2h
        category: 'Development',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
      },
      // Windows Desktop shell session (0.5h)
      {
        id: 's2',
        appName: 'Windows Desktop',
        sourceType: 'desktop',
        domain: null,
        url: null,
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T10:30:00.000Z',
        durationSeconds: 1800,
        category: 'System',
        cycleDate: '2026-11-22',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
      },
    ]

    const idleSessions: IdleSession[] = [
      // 30 min awake idle during Code (08:30 - 09:00)
      {
        id: 'idle1',
        userId: 'usr-1',
        deviceId: 'dev-1',
        startTime: '2026-11-22T08:30:00.000Z',
        endTime: '2026-11-22T09:00:00.000Z',
        durationSeconds: 1800,
        status: 'Confirmed',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:30:00.000Z',
      },
      // 30 min workstation lock (10:30 - 11:00) -> Sleep time
      {
        id: 'idle2',
        userId: 'usr-1',
        deviceId: 'dev-1',
        startTime: '2026-11-22T10:30:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 1800,
        context: 'Workstation Locked (Win+L)',
        status: 'Confirmed',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T10:30:00.000Z',
      },
    ]

    const sta = calculateScreenTimeAccounting({
      sessions,
      idleSessions,
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Active App: 120m Code minus 30m idle = 90 min
    assert.strictEqual(sta.activeAppMinutes, 90, 'Active App Time must be 90 min')
    // Awake Idle: 30 min
    assert.strictEqual(sta.awakeIdleMinutes, 30, 'Awake Idle Time must be 30 min')
    // Other Awake: 30 min desktop shell
    assert.strictEqual(sta.otherAwakeMinutes, 30, 'Other Awake Time must be 30 min')
    // Sleep: 30 min locked
    assert.strictEqual(sta.sleepLockedMinutes, 30, 'Sleep/Locked must be 30 min')
    // Total Screen Time = 90 + 30 + 30 = 150 min (2h 30m)
    assert.strictEqual(sta.totalScreenTimeMinutes, 150, 'Total Screen Time must equal Active App + Awake Idle + Other Awake exactly')
    assert.strictEqual(sta.activeAppMinutes + sta.awakeIdleMinutes + sta.otherAwakeMinutes, sta.totalScreenTimeMinutes)
  })

  await t.test('7. Website Usage scroll container markup enforces bounded height and independent scrolling', () => {
    // Read WebsiteUsagePage.tsx source code to verify markup and hooks
    const pageSrc = fs.readFileSync('src/pages/dashboard/WebsiteUsagePage.tsx', 'utf-8')

    assert.ok(pageSrc.includes('websiteListScrollRef'), 'WebsiteUsagePage must declare websiteListScrollRef')
    assert.ok(pageSrc.includes('max-h-[580px] sm:max-h-[640px] lg:max-h-[680px]'), 'WebsiteUsagePage must have responsive bounded max-height')
    assert.ok(pageSrc.includes('overflow-y-auto overflow-x-hidden'), 'WebsiteUsagePage must enable vertical scrolling and prevent horizontal overflow')
    assert.ok(pageSrc.includes('websiteListScrollRef.current.scrollTop = 0'), 'WebsiteUsagePage must reset scroll position to 0 on filter or search changes')
    assert.ok(pageSrc.includes('role="region"'), 'Scrollable list must have accessibility region role')
    assert.ok(pageSrc.includes('aria-label="Websites by duration list"'), 'Scrollable list must have aria-label')
  })
})
