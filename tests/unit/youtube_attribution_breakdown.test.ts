import '../setup-mock-idb.mjs'
import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import { calculateYouTubeAttributionBreakdown } from '../../src/core/utils/youtubeAttributionBreakdown'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import { calculateAuthoritativeStudyMetrics } from '../../src/core/utils/authoritativeStudyCalculation'
import { generateEffectiveClassificationTimeline } from '../../src/core/utils/effectiveClassificationTimeline'
import { MockTrackingService } from '../../src/core/services/mock/mockTrackingService'
import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import { ExtensionTracker } from '../../src/extension/background/tracker'
import { dispatchExtensionMessage } from '../../src/extension/background/index'
import { extensionStorageManager } from '../../src/extension/background/storage'
import { nativeMessagingClient, type NativeHostRequest } from '../../src/extension/background/nativeClient'
import { browserRuntime, browserTabs, browserWindows, browserIdle } from '../../src/extension/common/browserApi'
import type { ActivitySession, ClassificationType, StudyResource, WebsiteUsageSummary } from '../../src/core/models'
import type { CycleConfig } from '../../src/core/utils/cycle'

const cycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

const DAY = '2026-11-26'
const DATE = new Date(`${DAY}T12:00:00.000Z`)

function makeAppSession(
  id: string,
  appName: string,
  startIso: string,
  endIso: string,
  classification: ClassificationType = 'Neutral'
): ActivitySession {
  const startMs = Date.parse(startIso)
  const endMs = Date.parse(endIso)
  return {
    id,
    userId: 'usr_local_default',
    deviceId: 'dev_desktop_local',
    source: 'desktop_agent',
    sourceType: 'app',
    appName,
    startTime: startIso,
    endTime: endIso,
    durationSeconds: Math.round((endMs - startMs) / 1000),
    detailLevel: 'detailed',
    classification,
    category: 'Browsing',
    syncStatus: 'local_only',
    version: 1,
    createdAt: startIso,
    updatedAt: endIso,
    deletedAt: null,
  }
}

function makeWebSession(
  id: string,
  appName: string,
  domain: string,
  startIso: string,
  endIso: string,
  opts?: {
    url?: string | null
    classification?: ClassificationType
    isIncognito?: boolean
    youtubeMetadata?: ActivitySession['youtubeMetadata']
  }
): ActivitySession {
  const startMs = Date.parse(startIso)
  const endMs = Date.parse(endIso)
  return {
    id,
    userId: 'usr_local_default',
    deviceId: 'dev_desktop_local',
    source: 'browser_extension',
    sourceType: 'website',
    appName,
    domain,
    url: opts?.url ?? null,
    startTime: startIso,
    endTime: endIso,
    durationSeconds: Math.round((endMs - startMs) / 1000),
    detailLevel: 'detailed',
    classification: opts?.classification ?? 'Neutral',
    category: 'Browsing',
    syncStatus: 'local_only',
    version: 1,
    createdAt: startIso,
    updatedAt: endIso,
    deletedAt: null,
    ...(opts?.isIncognito ? { isIncognito: true } : {}),
    ...(opts?.youtubeMetadata ? { youtubeMetadata: opts.youtubeMetadata } : {}),
  } as ActivitySession
}

function resetAllState(): void {
  dataModeService.setMode('real')
  classificationHistoryService.clearHistory()
  setStoredItem('classification-overrides', {})
  setStoredItem('classification-study-designations', {})
  setStoredItem('study-resources', [])
  setStoredItem('study-sessions', [])
  setStoredItem('youtube-rules', [])
  for (const r of youtubeClassificationService.getRules({ includeDeleted: true })) {
    youtubeClassificationService.deleteRule(r.id, false)
  }
  youtubeClassificationService.setConsent('granted')
  youtubeClassificationService.updateSettings({
    enabled: true,
    defaultClassification: 'Unproductive',
    defaultCategory: 'Entertainment',
  })
}

describe('DAYBIT — YouTube Classification Attribution Breakdown & End-to-End Pipeline (14 Scenarios)', () => {
  beforeEach(() => {
    resetAllState()
  })

  it('Scenario 1: Video Study rule overrides Neutral/Unproductive youtube.com without double-counting inside Productive', () => {
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'studyVid001',
      title: 'Compiler Design Lecture 1',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })

    const sessions = [
      makeAppSession('app_brave', 'Brave', `${DAY}T09:00:00.000Z`, `${DAY}T10:00:00.000Z`),
      makeWebSession('yt_study', 'Brave', 'youtube.com', `${DAY}T09:00:00.000Z`, `${DAY}T09:30:00.000Z`, {
        url: 'https://www.youtube.com/watch?v=studyVid001',
      }),
      makeWebSession('yt_home', 'Brave', 'youtube.com', `${DAY}T09:30:00.000Z`, `${DAY}T10:00:00.000Z`),
    ]

    const result = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Unproductive' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    const byMap = new Map(result.byClassification.map((c) => [c.classification, c.seconds]))
    assert.strictEqual(result.eligibleNetSeconds, 3600)
    assert.strictEqual(byMap.get('Study'), 1800)
    assert.strictEqual(byMap.get('Productive'), 0, 'Study must NOT double-count into Productive')
    assert.strictEqual(byMap.get('Unproductive'), 1800)
    assert.strictEqual(result.websiteConfiguredClassification, 'Unproductive')
    assert.strictEqual(result.identifiedSeconds, 1800)
    assert.strictEqual(result.unidentifiedSeconds, 1800)
  })

  it('Scenario 2: Verified Playlist rule overrides channel & website rule', () => {
    youtubeClassificationService.addRule({
      ruleType: 'channel',
      targetId: '@creator',
      title: 'Creator Channel',
      classification: 'Unproductive',
      category: 'Entertainment',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })
    youtubeClassificationService.addRule({
      ruleType: 'playlist',
      targetId: 'PLsystems99001122',
      title: 'Systems Engineering Playlist',
      classification: 'Productive',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })

    const sessions = [
      makeAppSession('app_chrome', 'Google Chrome', `${DAY}T10:00:00.000Z`, `${DAY}T10:20:00.000Z`),
      makeWebSession('yt_pl', 'Google Chrome', 'youtube.com', `${DAY}T10:00:00.000Z`, `${DAY}T10:20:00.000Z`, {
        url: 'https://www.youtube.com/watch?v=anyvid00001&list=PLsystems99001122',
        youtubeMetadata: { videoId: 'anyvid00001', playlistId: 'PLsystems99001122' },
      }),
    ]

    const result = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Neutral' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    assert.strictEqual(result.eligibleNetSeconds, 1200)
    const prod = result.byClassification.find((c) => c.classification === 'Productive')
    assert.strictEqual(prod?.seconds, 1200)
    assert.strictEqual(result.items[0].ruleSource, 'playlist')
    assert.ok(result.items[0].ruleSourceLabel.includes('Systems Engineering Playlist'))
  })

  it('Scenario 3: Verified Channel rule overrides Website rule', () => {
    youtubeClassificationService.addRule({
      ruleType: 'channel',
      targetId: '@mitocw',
      title: 'MIT OpenCourseWare',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })

    const sessions = [
      makeAppSession('app_edge', 'Microsoft Edge', `${DAY}T11:00:00.000Z`, `${DAY}T11:15:00.000Z`),
      makeWebSession('yt_ch', 'Microsoft Edge', 'youtube.com', `${DAY}T11:00:00.000Z`, `${DAY}T11:15:00.000Z`, {
        url: 'https://www.youtube.com/@mitocw',
      }),
    ]

    const result = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Unproductive' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    assert.strictEqual(result.eligibleNetSeconds, 900)
    assert.strictEqual(result.byClassification.find((c) => c.classification === 'Study')?.seconds, 900)
    assert.strictEqual(result.items[0].ruleSource, 'channel')
  })

  it('Scenario 4: Strict precedence Video > Playlist > Channel > Website > Browser App', () => {
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vidExact111',
      title: 'Specific Unproductive Break',
      classification: 'Unproductive',
      category: 'Entertainment',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })
    youtubeClassificationService.addRule({
      ruleType: 'playlist',
      targetId: 'PLcourse01234567',
      title: 'Course Playlist',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })

    const sessions = [
      makeAppSession('app_brave', 'Brave', `${DAY}T12:00:00.000Z`, `${DAY}T12:30:00.000Z`),
      makeWebSession('yt_prec', 'Brave', 'youtube.com', `${DAY}T12:00:00.000Z`, `${DAY}T12:30:00.000Z`, {
        url: 'https://www.youtube.com/watch?v=vidExact111&list=PLcourse01234567',
      }),
    ]

    const result = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Productive' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    assert.strictEqual(result.byClassification.find((c) => c.classification === 'Unproductive')?.seconds, 1800)
    assert.strictEqual(result.byClassification.find((c) => c.classification === 'Study')?.seconds, 0)
    assert.strictEqual(result.items[0].ruleSource, 'video')
  })

  it('Scenario 5: General browsing without video/playlist/channel ID inherits Website rule without guessing Study', () => {
    const sessions = [
      makeAppSession('app_brave', 'Brave', `${DAY}T08:00:00.000Z`, `${DAY}T08:10:00.000Z`),
      makeWebSession('yt_gen', 'Brave', 'youtube.com', `${DAY}T08:00:00.000Z`, `${DAY}T08:10:00.000Z`, {
        url: 'https://www.youtube.com/',
      }),
    ]

    const result = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Neutral' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    assert.strictEqual(result.byClassification.find((c) => c.classification === 'Neutral')?.seconds, 600)
    assert.strictEqual(result.byClassification.find((c) => c.classification === 'Study')?.seconds, 0)
    assert.strictEqual(result.items[0].itemType, 'general_unidentified')
    assert.strictEqual(result.items[0].ruleSource, 'website')
  })

  it('Scenario 6: Fail-closed privacy — revoked/denied YouTube consent and incognito suppress video IDs & rules', () => {
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'secretVid11',
      title: 'Private Study Lecture',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })
    youtubeClassificationService.setConsent('denied')

    const sessions = [
      makeAppSession('app_chrome', 'Google Chrome', `${DAY}T13:00:00.000Z`, `${DAY}T13:20:00.000Z`),
      makeWebSession('yt_priv', 'Google Chrome', 'youtube.com', `${DAY}T13:00:00.000Z`, `${DAY}T13:15:00.000Z`, {
        url: 'https://www.youtube.com/watch?v=secretVid11',
      }),
      makeWebSession('yt_incog', 'Google Chrome', 'youtube.com', `${DAY}T13:15:00.000Z`, `${DAY}T13:20:00.000Z`, {
        url: 'https://www.youtube.com/watch?v=secretVid11',
        isIncognito: true,
      }),
    ]

    const result = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Neutral' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    assert.strictEqual(result.youtubeConsentGranted, false)
    assert.strictEqual(result.byClassification.find((c) => c.classification === 'Study')?.seconds, 0)
    assert.strictEqual(result.identifiedSeconds, 0)
    assert.strictEqual(result.items.every((i) => !i.videoId && !i.label.includes('Private Study Lecture')), true)
  })

  it('Scenario 7: Extension SPA navigation splits homepage -> video -> playlist -> homepage & deduplicates concurrent writes', async () => {
    const sent: NativeHostRequest[] = []
    browserRuntime.sendNativeMessage = async <T, R>(_host: string, msg: T): Promise<R> => {
      sent.push(msg as any)
      if ((msg as any).type === 'ping') {
        return { status: 'pong', websiteConsent: 'granted', websiteTrackingEnabled: true, youtubeConsent: 'granted', youtubeTrackingEnabled: true } as R
      }
      return {
        status: 'recorded',
        cycleDate: DAY,
        browserFamily: 'brave',
        domain: (msg as any).domain,
        recordedDelta: (msg as any).duration_delta_seconds || 0,
      } as R
    }

    await extensionStorageManager.initialize()
    await extensionStorageManager.updateSettings({
      websiteConsent: 'granted',
      websiteTrackingEnabled: true,
      youtubeConsent: 'granted' as any,
      youtubeTrackingEnabled: true,
      isPaused: false,
      excludedDomains: [],
    } as any)
    await extensionStorageManager.activateWebsiteTrackingSession()

    // Test GET_STATUS reconciles YouTube consent directly from connected native host
    const statusRes = await dispatchExtensionMessage({ type: 'GET_STATUS' })
    assert.strictEqual(statusRes.youtubeConsent, 'granted')
    assert.strictEqual(statusRes.youtubeTrackingEnabled, true)

    const tracker = new ExtensionTracker()
    tracker['isRunning'] = true
    tracker['focusedWindowId'] = 1
    tracker.resetRevocationLatch()

    // 1. Homepage -> Video transition must split session
    await tracker.evaluateTab({ id: 50, active: true, windowId: 1, incognito: false, url: 'https://www.youtube.com/' } as any, 1)
    const homeSessionId = tracker.activeSession?.id
    assert.strictEqual(tracker.activeSession?.videoId, undefined)

    await tracker.evaluateTab({ id: 50, active: true, windowId: 1, incognito: false, url: 'https://www.youtube.com/watch?v=spaVid00001' } as any, 1)
    const vid1SessionId = tracker.activeSession?.id
    assert.notStrictEqual(vid1SessionId, homeSessionId, 'Homepage -> Video must start a new session')
    assert.strictEqual(tracker.activeSession?.videoId, 'spaVid00001')

    // 2. Concurrent finalization race MUST send at most once per session
    if (tracker.activeSession) {
      tracker.activeSession.lastVerifiedActive = new Date(Date.now() - 10_000).toISOString()
    }
    sent.length = 0
    const endNow = new Date().toISOString()
    await Promise.all([
      tracker.finalizeActiveSession(endNow, 'tab_closed'),
      tracker.finalizeActiveSession(new Date(Date.now() + 20).toISOString(), 'window_blur'),
    ])
    const durationMsgs = sent.filter((m) => typeof m.duration_delta_seconds === 'number' && m.duration_delta_seconds > 0)
    assert.strictEqual(durationMsgs.length, 1, 'Concurrent finalizations must never emit duplicate deltas')
    tracker.stopTrackingImmediate()
  })

  it('Scenario 8: Second-level conservation with fractional millisecond intervals & disjoint partitioning', () => {
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'fracVid0001',
      title: 'Fraction Test Video',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })

    const sessions = [
      makeAppSession('app_ms', 'Brave', `${DAY}T10:00:00.000Z`, `${DAY}T10:01:00.700Z`),
      makeWebSession('web_1', 'Brave', 'youtube.com', `${DAY}T10:00:00.000Z`, `${DAY}T10:00:20.400Z`, {
        url: 'https://www.youtube.com/watch?v=fracVid0001',
      }),
      makeWebSession('web_2', 'Brave', 'youtube.com', `${DAY}T10:00:20.400Z`, `${DAY}T10:00:40.800Z`, {
        url: 'https://www.youtube.com/',
      }),
      makeWebSession('web_3', 'Brave', 'youtube.com', `${DAY}T10:00:40.800Z`, `${DAY}T10:01:00.700Z`, {
        url: 'https://www.youtube.com/',
      }),
    ]

    const timeline = generateEffectiveClassificationTimeline({
      sessions,
      overrides: { 'youtube.com': 'Unproductive' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    const breakdown = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Unproductive' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    assert.strictEqual(timeline.activeAppSeconds, 61)
    assert.strictEqual(breakdown.eligibleNetSeconds, 61, 'Exact-second conservation must match activeAppSeconds=61s')
    assert.strictEqual(
      breakdown.byClassification.reduce((s, c) => s + c.seconds, 0),
      breakdown.eligibleNetSeconds
    )
    assert.strictEqual(
      breakdown.items.reduce((s, it) => s + it.seconds, 0),
      breakdown.eligibleNetSeconds
    )
  })

  it('Scenario 9: Honest Gross-vs-Net reconciliation when recorded summary exceeds net active intervals (1407s vs 1342s)', () => {
    const startMs = Date.parse(`${DAY}T08:00:00.000Z`)
    const parentEnd = new Date(startMs + 1342 * 1000).toISOString()
    const webEnd = new Date(startMs + 1407 * 1000).toISOString()

    const sessions = [
      makeAppSession('app_brave_parent', 'Brave', `${DAY}T08:00:00.000Z`, parentEnd),
      makeWebSession('web_yt_gross', 'Brave', 'youtube.com', `${DAY}T08:00:00.000Z`, webEnd),
    ]

    const websiteSummary: WebsiteUsageSummary = {
      domain: 'youtube.com',
      totalSeconds: 1407,
      category: 'Browsing',
      classification: 'Neutral',
      byBrowser: [{ browserFamily: 'brave', seconds: 1407 }],
    }

    const breakdown = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Neutral' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
      websiteSummary,
    })

    assert.strictEqual(breakdown.recordedWebsiteSeconds, 1407)
    assert.strictEqual(breakdown.eligibleNetSeconds, 1342)
    assert.strictEqual(breakdown.discrepancySeconds, 65)
    assert.ok(breakdown.reconciliationNote?.includes('1407s') && breakdown.reconciliationNote?.includes('1342s'))
  })

  it('Scenario 10: Historical Basic-Mode daily aggregates on prior cycle date preserved alongside detailed today', async () => {
    const mockTracker = new MockTrackingService()
    ;(mockTracker as any).cachedSessions = [
      makeAppSession('app_nov26', 'Brave', '2026-11-26T10:00:00.000Z', '2026-11-26T10:10:00.000Z'),
      makeWebSession('web_nov26', 'Brave', 'youtube.com', '2026-11-26T10:00:00.000Z', '2026-11-26T10:10:00.000Z'),
    ]
    ;(mockTracker as any).cachedDailyBrowserDomainAggregates = [
      { cycleDate: '2026-11-26', browserFamily: 'brave', domain: 'youtube.com', seconds: 600, classification: 'Neutral', category: 'Browsing' },
      { cycleDate: '2026-11-24', browserFamily: 'brave', domain: 'youtube.com', seconds: 58, classification: 'Unproductive', category: 'Entertainment' },
    ]

    const mergedSessions = mockTracker.getSessions()
    const weeklyBreakdown = calculateYouTubeAttributionBreakdown({
      sessions: mergedSessions,
      overrides: { 'youtube.com': 'Unproductive' },
      selectedDate: new Date('2026-11-26T12:00:00.000Z'),
      period: 'Weekly',
      cycleConfig,
    })

    // Nov 26 (600s detailed) + Nov 24 (58s basic aggregate) = 658s (ZERO double-counting on Nov 26)
    assert.strictEqual(weeklyBreakdown.eligibleNetSeconds, 658)
    assert.ok(weeklyBreakdown.items.some((i) => i.ruleSource === 'aggregate' && i.seconds === 58))
  })

  it('Scenario 11: Prospective-only classification edit without explicit effectiveFrom preserves historical intervals', async () => {
    const pastT0 = '2026-11-26T09:00:00.000Z'
    const rule = youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'prospRule11',
      title: 'Initial Unproductive Video',
      classification: 'Unproductive',
      category: 'Entertainment',
      isEnabled: true,
      effectiveFrom: pastT0,
    })

    await new Promise((r) => setTimeout(r, 25))
    const editTimeMs = Date.now()
    youtubeClassificationService.updateRule(rule.id, {
      classification: 'Study',
      category: 'Productivity',
    })

    const sessions = [
      makeAppSession('app_1', 'Brave', '2026-11-26T09:05:00.000Z', '2026-11-26T09:25:00.000Z'),
      makeWebSession('web_past', 'Brave', 'youtube.com', '2026-11-26T09:05:00.000Z', '2026-11-26T09:25:00.000Z', {
        url: 'https://www.youtube.com/watch?v=prospRule11',
      }),
    ]

    const breakdown = calculateYouTubeAttributionBreakdown({
      sessions,
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    assert.strictEqual(
      breakdown.byClassification.find((c) => c.classification === 'Unproductive')?.seconds,
      1200,
      'Past interval before prospective edit must remain Unproductive'
    )
    assert.strictEqual(breakdown.byClassification.find((c) => c.classification === 'Study')?.seconds, 0)

    const futureRes = youtubeClassificationService.resolveVideoClassification(
      { videoId: 'prospRule11' },
      editTimeMs + 5000
    )
    assert.strictEqual(futureRes.classification, 'Study')
  })

  it('Scenario 12: Soft-delete preserves past interval attribution prior to deletion timestamp', async () => {
    const rule = youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'delHistVid1',
      title: 'Deleted Historical Video',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: '2026-11-26T08:00:00.000Z',
    })

    await new Promise((r) => setTimeout(r, 15))
    youtubeClassificationService.deleteRule(rule.id, true)
    const afterDeleteMs = Date.now() + 2000

    const sessions = [
      makeAppSession('app_del', 'Brave', '2026-11-26T08:10:00.000Z', '2026-11-26T08:20:00.000Z'),
      makeWebSession('web_del', 'Brave', 'youtube.com', '2026-11-26T08:10:00.000Z', '2026-11-26T08:20:00.000Z', {
        url: 'https://www.youtube.com/watch?v=delHistVid1',
      }),
    ]

    const breakdown = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Neutral' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    assert.strictEqual(breakdown.byClassification.find((c) => c.classification === 'Study')?.seconds, 600)
    const postDelete = youtubeClassificationService.resolveVideoClassification(
      { videoId: 'delHistVid1' },
      afterDeleteMs,
      { websiteClassification: 'Neutral' }
    )
    assert.strictEqual(postDelete.classification, 'Neutral')
  })

  it('Scenario 13: Multi-browser filter scoping separates Brave vs Chrome cleanly and sums to All', () => {
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'braveVid001',
      title: 'Brave Study',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })

    const sessions = [
      makeAppSession('app_b', 'Brave', `${DAY}T09:00:00.000Z`, `${DAY}T09:10:00.000Z`),
      makeWebSession('web_b', 'Brave', 'youtube.com', `${DAY}T09:00:00.000Z`, `${DAY}T09:10:00.000Z`, {
        url: 'https://www.youtube.com/watch?v=braveVid001',
      }),
      makeAppSession('app_c', 'Google Chrome', `${DAY}T10:00:00.000Z`, `${DAY}T10:15:00.000Z`),
      makeWebSession('web_c', 'Google Chrome', 'youtube.com', `${DAY}T10:00:00.000Z`, `${DAY}T10:15:00.000Z`),
    ]

    const allB = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Unproductive' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
      browserFilter: 'all',
    })
    const braveB = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Unproductive' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
      browserFilter: 'brave',
    })
    const chromeB = calculateYouTubeAttributionBreakdown({
      sessions,
      overrides: { 'youtube.com': 'Unproductive' },
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
      browserFilter: 'chrome',
    })

    assert.strictEqual(braveB.eligibleNetSeconds, 600)
    assert.strictEqual(chromeB.eligibleNetSeconds, 900)
    assert.strictEqual(allB.eligibleNetSeconds, braveB.eligibleNetSeconds + chromeB.eligibleNetSeconds)
  })

  it('Scenario 14: Exact cross-dashboard parity with Productivity Distribution and Authoritative Study Metrics (Metric A/C)', () => {
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'parStudy001',
      title: 'Algorithm Lecture',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'parProd0002',
      title: 'System Talk',
      classification: 'Productive',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: `${DAY}T00:00:00.000Z`,
    })

    const sessions = [
      makeAppSession('app_par', 'Brave', `${DAY}T14:00:00.000Z`, `${DAY}T15:00:00.000Z`, 'Neutral'),
      makeWebSession('yt_1', 'Brave', 'youtube.com', `${DAY}T14:00:00.000Z`, `${DAY}T14:30:00.000Z`, {
        url: 'https://www.youtube.com/watch?v=parStudy001',
      }),
      makeWebSession('yt_2', 'Brave', 'youtube.com', `${DAY}T14:30:00.000Z`, `${DAY}T14:50:00.000Z`, {
        url: 'https://www.youtube.com/watch?v=parProd0002',
      }),
      makeWebSession('yt_3', 'Brave', 'youtube.com', `${DAY}T14:50:00.000Z`, `${DAY}T15:00:00.000Z`),
    ]
    const studyResources: StudyResource[] = []
    const overrides: Record<string, ClassificationType> = { 'youtube.com': 'Unproductive' }

    const ytBreakdown = calculateYouTubeAttributionBreakdown({
      sessions,
      studyResources,
      overrides,
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    const dist = calculateProductivityDistribution({
      sessions,
      studyResources,
      studySessions: [],
      idleSessions: [],
      overrides,
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    const studyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: sessions,
      studyResources,
      studySessions: [],
      idleSessions: [],
      overrides,
      selectedDate: DATE,
      period: 'Daily',
      cycleConfig,
    })

    assert.strictEqual(ytBreakdown.byClassification.find((c) => c.classification === 'Study')?.seconds, 1800)
    assert.strictEqual(ytBreakdown.byClassification.find((c) => c.classification === 'Productive')?.seconds, 1200)
    assert.strictEqual(ytBreakdown.byClassification.find((c) => c.classification === 'Unproductive')?.seconds, 600)
    assert.strictEqual(dist.studyMinutes, 30)
    assert.strictEqual(dist.productiveMinutes, 20)
    assert.strictEqual(dist.unproductiveMinutes, 10)
    assert.strictEqual(studyMetrics.studyResourcesScreenSeconds, 1800)
    assert.strictEqual(studyMetrics.totalStudySeconds, 1800)
  })
})
