import { describe, it } from 'node:test'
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

import {
  MockTrackingService,
  normalizeBrowserAppName,
  reconcileActivitySessions,
} from '../../src/core/services/mock/mockTrackingService'
import { dataModeService } from '../../src/core/services/dataModeService'

describe('App and Website Tracking Reconciliation Suite (Section 4 & Coverage Audit)', () => {
  it('Vector 1: Chrome 40m, YouTube 25m inside Chrome, VS Code 30m reconciles to 70m total screen time', async () => {
    dataModeService.setMode('real')
    try {
      const service = new MockTrackingService()
      const testDate = new Date('2026-11-06T12:00:00.000Z')

      // 1. Chrome active for 40 minutes (Desktop Agent)
      await service.addManualSession({
        appName: 'Chrome',
        sourceType: 'app',
        durationSeconds: 40 * 60,
        startTime: '2026-11-06T10:00:00.000Z',
        endTime: '2026-11-06T10:40:00.000Z',
        classification: 'Neutral',
        category: 'Browsing',
      })

      // 2. YouTube active inside Chrome for 25 minutes (Browser Extension)
      await service.addManualSession({
        appName: 'Chrome',
        sourceType: 'website',
        domain: 'youtube.com',
        durationSeconds: 25 * 60,
        startTime: '2026-11-06T10:00:00.000Z',
        endTime: '2026-11-06T10:25:00.000Z',
        classification: 'Unproductive',
        category: 'Entertainment',
      })

      // 3. VS Code active for 30 minutes (Desktop Agent)
      await service.addManualSession({
        appName: 'VS Code',
        sourceType: 'app',
        durationSeconds: 30 * 60,
        startTime: '2026-11-06T11:00:00.000Z',
        endTime: '2026-11-06T11:30:00.000Z',
        classification: 'Productive',
        category: 'Development',
      })

      const summary = service.getSummary(testDate, 'Daily')
      const topApps = service.getTopApps('Daily', testDate)
      const topDomains = service.getTopDomains('Daily', testDate)

      // Expected 1: Total computer usage is 70 minutes (not 95 minutes)
      assert.equal(summary.totalMinutes, 70, 'Total computer usage must equal 70 minutes, NOT 95 minutes')

      // Expected 2: Chrome application usage is 40 minutes (not 65 minutes)
      const chromeApp = topApps.find((a) => a.name === 'Chrome')
      assert.ok(chromeApp, 'Chrome must appear in topApps')
      assert.equal(chromeApp.minutes, 40, 'Chrome app usage must be 40 minutes without double-counting YouTube')

      // Expected 3: VS Code application usage is 30 minutes
      const vsCodeApp = topApps.find((a) => a.name === 'VS Code')
      assert.ok(vsCodeApp, 'VS Code must appear in topApps')
      assert.equal(vsCodeApp.minutes, 30, 'VS Code app usage must be 30 minutes')

      // Expected 4: Service boundary neutralizes per-domain duration
      assert.deepEqual(topDomains, [], 'Service boundary returns empty topDomains to preserve privacy and prevent per-domain duration derivation')

      // Expected 5: TopApps total sum equals summary.totalMinutes exactly
      const sumTopApps = topApps.reduce((acc, a) => acc + a.minutes, 0)
      assert.equal(sumTopApps, 70, 'Sum of topApps must equal 70 minutes')
      assert.equal(sumTopApps, summary.totalMinutes, 'Sum of topApps must equal summary.totalMinutes')

      // Expected 6: Productivity classification conservation
      assert.equal(summary.productiveMinutes, 30, 'Productive minutes must be 30 (VS Code)')
      assert.equal(summary.unproductiveMinutes, 25, 'Unproductive minutes must be 25 (YouTube)')
      assert.equal(summary.neutralMinutes, 15, 'Neutral minutes must be 15 (Chrome generic remainder)')
      assert.equal(
        summary.productiveMinutes + summary.unproductiveMinutes + summary.neutralMinutes + summary.ambiguousMinutes,
        summary.totalMinutes,
        'Productivity breakdown must conserve exact totalMinutes'
      )
    } finally {
      dataModeService.setMode('demo')
    }
  })

  it('Vector 2: Native Windows process executable names (chrome.exe vs Chrome) normalize and reconcile', () => {
    assert.equal(normalizeBrowserAppName('chrome.exe'), 'chrome')
    assert.equal(normalizeBrowserAppName('Chrome'), 'chrome')
    assert.equal(normalizeBrowserAppName('brave.exe'), 'brave')
    assert.equal(normalizeBrowserAppName('Brave'), 'brave')
    assert.equal(normalizeBrowserAppName('msedge.exe'), 'edge')
    assert.equal(normalizeBrowserAppName('Edge'), 'edge')
    assert.equal(normalizeBrowserAppName('firefox.exe'), 'firefox')
    assert.equal(normalizeBrowserAppName('Firefox'), 'firefox')

    const sessions = [
      {
        id: '1',
        appName: 'chrome.exe',
        sourceType: 'app' as const,
        durationSeconds: 2400,
        classification: 'Neutral' as const,
        category: 'Browsing' as const,
        startTime: '2026-11-06T10:00:00Z',
        endTime: '2026-11-06T10:40:00Z',
        detailLevel: 'basic' as const,
        version: 1,
        deviceId: 'd1',
        userId: 'u1',
        createdAt: '2026-11-06T10:00:00Z',
        updatedAt: '2026-11-06T10:40:00Z',
        deletedAt: null,
        source: 'desktop_agent' as const,
        syncStatus: 'synced' as const,
      },
      {
        id: '2',
        appName: 'Chrome',
        sourceType: 'website' as const,
        domain: 'youtube.com',
        durationSeconds: 1500,
        classification: 'Unproductive' as const,
        category: 'Entertainment' as const,
        startTime: '2026-11-06T10:00:00Z',
        endTime: '2026-11-06T10:25:00Z',
        detailLevel: 'detailed' as const,
        version: 1,
        deviceId: 'd1',
        userId: 'u1',
        createdAt: '2026-11-06T10:00:00Z',
        updatedAt: '2026-11-06T10:25:00Z',
        deletedAt: null,
        source: 'browser_extension' as const,
        syncStatus: 'synced' as const,
      },
    ]

    const reconciled = reconcileActivitySessions(sessions)
    assert.equal(reconciled.length, 2)
    const yt = reconciled.find((s) => s.domain === 'youtube.com')
    const chr = reconciled.find((s) => s.appName === 'chrome.exe')
    assert.equal(yt?.durationSeconds, 1500)
    assert.equal(chr?.durationSeconds, 900)
    assert.equal((yt?.durationSeconds || 0) + (chr?.durationSeconds || 0), 2400)
  })

  it('Vector 3: Multiple website domains inside a browser reconcile without double-counting', () => {
    const sessions = [
      {
        id: '1',
        appName: 'Brave',
        sourceType: 'app' as const,
        durationSeconds: 3600, // 60 min total browser time
        classification: 'Neutral' as const,
        category: 'Browsing' as const,
        startTime: '2026-11-06T10:00:00Z',
        endTime: '2026-11-06T11:00:00Z',
        detailLevel: 'basic' as const,
        version: 1,
        deviceId: 'd1',
        userId: 'u1',
        createdAt: '2026-11-06T10:00:00Z',
        updatedAt: '2026-11-06T11:00:00Z',
        deletedAt: null,
        source: 'desktop_agent' as const,
        syncStatus: 'synced' as const,
      },
      {
        id: '2',
        appName: 'Brave',
        sourceType: 'website' as const,
        domain: 'github.com',
        durationSeconds: 1200, // 20 min
        classification: 'Productive' as const,
        category: 'Development' as const,
        startTime: '2026-11-06T10:00:00Z',
        endTime: '2026-11-06T10:20:00Z',
        detailLevel: 'detailed' as const,
        version: 1,
        deviceId: 'd1',
        userId: 'u1',
        createdAt: '2026-11-06T10:00:00Z',
        updatedAt: '2026-11-06T10:20:00Z',
        deletedAt: null,
        source: 'browser_extension' as const,
        syncStatus: 'synced' as const,
      },
      {
        id: '3',
        appName: 'Brave',
        sourceType: 'website' as const,
        domain: 'youtube.com',
        durationSeconds: 900, // 15 min
        classification: 'Unproductive' as const,
        category: 'Entertainment' as const,
        startTime: '2026-11-06T10:20:00Z',
        endTime: '2026-11-06T10:35:00Z',
        detailLevel: 'detailed' as const,
        version: 1,
        deviceId: 'd1',
        userId: 'u1',
        createdAt: '2026-11-06T10:20:00Z',
        updatedAt: '2026-11-06T10:35:00Z',
        deletedAt: null,
        source: 'browser_extension' as const,
        syncStatus: 'synced' as const,
      },
    ]

    const reconciled = reconcileActivitySessions(sessions)
    const totalSec = reconciled.reduce((sum, s) => sum + s.durationSeconds, 0)
    // 20 min github + 15 min youtube + 25 min brave remainder = 60 min (3600s)
    assert.equal(totalSec, 3600, 'Total reconciled duration must strictly equal 3600s (60 min)')
  })

  it('Vector 4: Extension-only tracking without desktop agent maintains standalone durations', () => {
    const sessions = [
      {
        id: '1',
        appName: 'Firefox',
        sourceType: 'website' as const,
        domain: 'docs.google.com',
        durationSeconds: 1800, // 30 min
        classification: 'Productive' as const,
        category: 'Productivity' as const,
        startTime: '2026-11-06T14:00:00Z',
        endTime: '2026-11-06T14:30:00Z',
        detailLevel: 'detailed' as const,
        version: 1,
        deviceId: 'd1',
        userId: 'u1',
        createdAt: '2026-11-06T14:00:00Z',
        updatedAt: '2026-11-06T14:30:00Z',
        deletedAt: null,
        source: 'browser_extension' as const,
        syncStatus: 'synced' as const,
      },
    ]

    const reconciled = reconcileActivitySessions(sessions)
    assert.equal(reconciled.length, 1)
    assert.equal(reconciled[0].durationSeconds, 1800)
  })
})

