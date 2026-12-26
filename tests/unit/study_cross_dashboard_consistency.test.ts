import { test } from 'node:test'
import assert from 'node:assert'
import {
  calculateAuthoritativeStudyMetrics,
} from '../../src/core/utils/authoritativeStudyCalculation'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { classificationService } from '../../src/core/services/mock/mockClassificationService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import type { ActivitySession, CycleConfig, IdleSession, StudyResource } from '../../src/core/models'

const testCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

const testDate = new Date('2026-11-22T12:00:00.000Z')

test('DAYBIT — Cross-Dashboard Classification & Study Time Consistency Suite', async (t) => {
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
  }

  await t.test('1. Website study duration contributes to both Productivity Distribution and Authoritative Study Metrics', () => {
    resetTestState()

    // 1 browser session for Chrome (3600s = 60 min)
    const trackingSessions: ActivitySession[] = [
      {
        id: 'sess-chrome-1',
        appName: 'chrome.exe',
        sourceType: 'desktop',
        domain: null,
        url: null,
        windowTitle: 'Google Chrome',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T11:00:00.000Z',
        durationSeconds: 3600,
        category: 'Browsing',
        cycleDate: '2026-11-22',
        productivityScore: 0,
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
      },
      // Synthetic website sessions inside Chrome: practicepaper.in (1200s), chatgpt.com (1800s)
      {
        id: 'web-practicepaper',
        appName: 'Google Chrome',
        sourceType: 'website',
        domain: 'practicepaper.in',
        url: 'https://practicepaper.in',
        windowTitle: 'Practice Paper',
        startTime: '2026-11-22T10:00:00.000Z',
        endTime: '2026-11-22T10:20:00.000Z',
        durationSeconds: 1200,
        category: 'Study',
        cycleDate: '2026-11-22',
        aggregateCycleDate: '2026-11-22',
        productivityScore: 100,
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T10:00:00.000Z',
        isSynthetic: true,
      },
      {
        id: 'web-chatgpt',
        appName: 'Google Chrome',
        sourceType: 'website',
        domain: 'chatgpt.com',
        url: 'https://chatgpt.com',
        windowTitle: 'ChatGPT',
        startTime: '2026-11-22T10:20:00.000Z',
        endTime: '2026-11-22T10:50:00.000Z',
        durationSeconds: 1800,
        category: 'Productive',
        cycleDate: '2026-11-22',
        aggregateCycleDate: '2026-11-22',
        productivityScore: 75,
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T10:20:00.000Z',
        isSynthetic: true,
      },
    ]

    const overrides = {
      'practicepaper.in': 'Study' as const,
      'chatgpt.com': 'Productive' as const,
    }

    const studyResources: StudyResource[] = [
      {
        id: 'sr-pp',
        userId: 'usr-1',
        name: 'practicepaper.in',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Online Learning',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T00:00:00.000Z',
      },
    ]

    // 1. Productivity Distribution
    const prodDist = calculateProductivityDistribution({
      sessions: trackingSessions,
      studySessions: [],
      studyResources,
      overrides,
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // practicepaper.in is 1200s = 20 mins of Study
    assert.strictEqual(prodDist.studyMinutes, 20, 'Productivity distribution should count 20 minutes of Study for practicepaper.in')
    // chatgpt.com is 1800s = 30 mins of Productive
    assert.strictEqual(prodDist.productiveMinutes, 30, 'Productivity distribution should count 30 minutes of Productive for chatgpt.com')
    // remaining browser focus: 3600 - (1200 + 1800) = 600s = 10 mins of Other (Browsing default)
    assert.strictEqual(prodDist.otherMinutes, 10, 'Remaining browser focus should be 10 minutes of Other')
    // Total sum invariant: 20 + 30 + 10 = 60 minutes
    assert.strictEqual(prodDist.totalMinutes, 60, 'Total minutes must equal 60 minutes exactly')

    // 2. Authoritative Study Metrics
    const studyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions: [],
      studyResources,
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
      overrides,
    })

    assert.strictEqual(studyMetrics.totalStudySeconds, 1200, 'Authoritative total study seconds should be 1200s (20 mins)')
    assert.strictEqual(studyMetrics.studyResourcesScreenSeconds, 1200, 'Study resources screen seconds should be 1200s')
  })

  await t.test('2. Study Resource auto-detects Website for domain inputs and normalizes existing domain resources', () => {
    resetTestState()

    // Add domain via addResource
    studyService.addResource('coursera.org', 'Application' as any, 'Online Course')
    const resources = studyService.getResources()
    const added = resources.find((r) => r.name === 'coursera.org')
    assert.ok(added, 'Resource coursera.org should exist')
    assert.strictEqual(added?.type, 'Website', 'Domain should be auto-detected as Website even if Application was passed')

    // Add regular app via addResource
    studyService.addResource('code.exe', 'Application', 'Editor')
    const appRes = studyService.getResources().find((r) => r.name === 'code.exe')
    assert.ok(appRes, 'Resource code.exe should exist')
    assert.strictEqual(appRes?.type, 'Application', 'Executable should remain Application')
  })

  await t.test('3. Unified classification synchronization across classificationService and studyService', () => {
    resetTestState()

    // Set website category to Study
    classificationService.updateCategory('gateoverflow.in', 'Study')

    // Verify classification override
    const items = classificationService.getItems()
    const gateItem = items.find((i) => i.name === 'gateoverflow.in')
    assert.ok(gateItem, 'gateoverflow.in should be in classification items')
    assert.strictEqual(gateItem?.category, 'Study', 'Category should be Study')
    assert.strictEqual(gateItem?.isStudy, true, 'isStudy should be true')

    // Verify study resource synchronization
    const studyResources = studyService.getResources()
    const studyGate = studyResources.find((r) => r.name === 'gateoverflow.in')
    assert.ok(studyGate, 'gateoverflow.in should be synchronized to Study Resources')
    assert.strictEqual(studyGate?.type, 'Website', 'Synchronized resource should have Website type')
    assert.strictEqual(studyGate?.isStudyEnabled, true, 'Study resource should be enabled')

    // Switch website category to Productive
    classificationService.updateCategory('gateoverflow.in', 'Productive')
    const gateItem2 = classificationService.getItems().find((i) => i.name === 'gateoverflow.in')
    assert.strictEqual(gateItem2?.category, 'Productive', 'Category should update to Productive')
    assert.strictEqual(gateItem2?.isStudy, false, 'isStudy should be false')

    const studyGate2 = studyService.getResources().find((r) => r.name === 'gateoverflow.in')
    assert.strictEqual(studyGate2?.isStudyEnabled, false, 'Study resource should be disabled when reclassified away from Study')
  })

  await t.test('4. Browser focus conservation with multiple website domains preserves total active time', () => {
    resetTestState()

    const trackingSessions: ActivitySession[] = [
      {
        id: 'sess-brave',
        appName: 'brave.exe',
        sourceType: 'desktop',
        domain: null,
        url: null,
        windowTitle: 'Brave Browser',
        startTime: '2026-11-22T08:00:00.000Z',
        endTime: '2026-11-22T10:00:00.000Z',
        durationSeconds: 7200, // 2 hours
        category: 'Browsing',
        cycleDate: '2026-11-22',
        productivityScore: 0,
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
      },
      // Synthetic website sessions inside Brave
      {
        id: 'web-1',
        appName: 'Brave Browser',
        sourceType: 'website',
        domain: 'chatgpt.com',
        url: 'https://chatgpt.com',
        windowTitle: 'ChatGPT',
        startTime: '2026-11-22T08:00:00.000Z',
        endTime: '2026-11-22T08:30:00.000Z',
        durationSeconds: 1800,
        category: 'Productive',
        cycleDate: '2026-11-22',
        aggregateCycleDate: '2026-11-22',
        productivityScore: 75,
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:00:00.000Z',
        isSynthetic: true,
      },
      {
        id: 'web-2',
        appName: 'Brave Browser',
        sourceType: 'website',
        domain: 'practicepaper.in',
        url: 'https://practicepaper.in',
        windowTitle: 'Practice Paper',
        startTime: '2026-11-22T08:30:00.000Z',
        endTime: '2026-11-22T09:00:00.000Z',
        durationSeconds: 1800,
        category: 'Study',
        cycleDate: '2026-11-22',
        aggregateCycleDate: '2026-11-22',
        productivityScore: 100,
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T08:30:00.000Z',
        isSynthetic: true,
      },
    ]

    const overrides = {
      'practicepaper.in': 'Study' as const,
      'chatgpt.com': 'Productive' as const,
    }

    const prodDist = calculateProductivityDistribution({
      sessions: trackingSessions,
      studySessions: [],
      studyResources: [{
        id: 'sr-pp',
        userId: 'usr-1',
        name: 'practicepaper.in',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Online Learning',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-11-22T00:00:00.000Z',
      }],
      overrides,
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Total must be 7200s = 120 minutes
    assert.strictEqual(prodDist.totalMinutes, 120, 'Total tracked minutes must equal 120')
    // Study is 1800s = 30 min
    assert.strictEqual(prodDist.studyMinutes, 30)
    // Productive is 1800s = 30 min
    assert.strictEqual(prodDist.productiveMinutes, 30)
    // Remaining browser focus: 7200 - 3600 = 3600s = 60 min of Other
    assert.strictEqual(prodDist.otherMinutes, 60)
    // Sum of components
    assert.strictEqual(prodDist.studyMinutes + prodDist.productiveMinutes + prodDist.otherMinutes, 120)
  })
})
