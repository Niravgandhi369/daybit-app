import { test } from "node:test"
import assert from "node:assert/strict"

const memoryStore: Record<string, string> = {}
const globalTarget = globalThis as unknown as {
  localStorage: Storage
  window: typeof globalThis
}
globalTarget.localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => {
    memoryStore[k] = v
  },
  removeItem: (k: string) => {
    delete memoryStore[k]
  },
  clear: () => {
    Object.keys(memoryStore).forEach((k) => delete memoryStore[k])
  },
  length: 0,
  key: () => null,
}
globalTarget.window = globalThis

import {
  parseYouTubeRuleTarget,
  getYouTubeRuleExternalUrl,
} from "../../src/core/utils/youtubeParser"
import {
  YouTubeClassificationService,
  youtubeClassificationService,
} from "../../src/core/services/youtubeClassificationService"
import { classificationHistoryService } from "../../src/core/services/classificationHistoryService"
import { dataModeService } from "../../src/core/services/dataModeService"
import { generateEffectiveClassificationTimeline } from "../../src/core/utils/effectiveClassificationTimeline"
import { calculateProductivityDistribution } from "../../src/core/utils/productivityDistribution"
import { calculateAuthoritativeStudyMetrics } from "../../src/core/utils/authoritativeStudyCalculation"
import type { ActivitySession } from "../../src/core/models"
import type { CycleConfig } from "../../src/core/utils/cycle"

const cycleConfig: CycleConfig = {
  resetTime: "00:00",
  timezone: "UTC",
  weekStartDay: "monday",
}

function resetAll() {
  localStorage.clear()
  dataModeService.setMode("real")
  youtubeClassificationService.clearAllRules()
  youtubeClassificationService.setConsent("granted")
}

test("1-2-3-4-5-6-7: Video, Playlist, Channel (@GOClassesforGATECS), precedence, independent channels & website fallback", () => {
  resetAll()
  const t0 = Date.parse("2026-11-27T06:00:00.000Z")
  const tQuery = Date.parse("2026-11-27T07:00:00.000Z")

  // Parse and add Channel rule using owner-supplied @GOClassesforGATECS URL (never hardcoded)
  const parsedChannel = parseYouTubeRuleTarget(
    "channel",
    "https://www.youtube.com/@GOClassesforGATECS",
  )
  assert.ok(parsedChannel)
  assert.equal(parsedChannel.targetId, "@goclassesforgatecs")

  const parsedOtherChannel = parseYouTubeRuleTarget(
    "channel",
    "@GamingEntertainment",
  )
  assert.ok(parsedOtherChannel)
  assert.equal(parsedOtherChannel.targetId, "@gamingentertainment")

  const parsedPlaylist = parseYouTubeRuleTarget(
    "playlist",
    "https://www.youtube.com/playlist?list=PLgatecs1234567890",
  )
  assert.ok(parsedPlaylist)
  assert.equal(parsedPlaylist.targetId, "PLgatecs1234567890")

  const parsedVideo = parseYouTubeRuleTarget(
    "video",
    "https://www.youtube.com/watch?v=vidStudy123",
  )
  assert.ok(parsedVideo)
  assert.equal(parsedVideo.targetId, "vidStudy123")

  // Website fallback rule: youtube.com = Unproductive
  classificationHistoryService.recordRuleChange(
    "website",
    "youtube.com",
    "Unproductive",
    false,
    t0,
  )

  // Channel @goclassesforgatecs -> Study; @gamingentertainment -> Unproductive
  youtubeClassificationService.addRule({
    ruleType: "channel",
    targetId: parsedChannel.targetId,
    title: "GO Classes for GATE CS",
    classification: "Study",
    category: "Productivity",
    isStudy: true,
    isEnabled: true,
    effectiveFrom: new Date(t0).toISOString(),
  })
  youtubeClassificationService.addRule({
    ruleType: "channel",
    targetId: parsedOtherChannel.targetId,
    title: "Gaming Channel",
    classification: "Unproductive",
    category: "Entertainment",
    isStudy: false,
    isEnabled: true,
    effectiveFrom: new Date(t0).toISOString(),
  })

  // Playlist -> Study (used to verify Playlist > Channel Unproductive)
  youtubeClassificationService.addRule({
    ruleType: "playlist",
    targetId: parsedPlaylist.targetId,
    title: "GATE Playlist",
    classification: "Study",
    category: "Productivity",
    isStudy: true,
    isEnabled: true,
    effectiveFrom: new Date(t0).toISOString(),
  })

  // Video -> Unproductive (used to verify Video > Study Channel)
  youtubeClassificationService.addRule({
    ruleType: "video",
    targetId: parsedVideo.targetId,
    title: "Specific Off-Topic Clip",
    classification: "Unproductive",
    category: "Entertainment",
    isStudy: false,
    isEnabled: true,
    effectiveFrom: new Date(t0).toISOString(),
  })

  // Channel @goclassesforgatecs -> Study
  const resGo = youtubeClassificationService.resolveVideoClassification(
    { videoId: "goVid000001", channelId: "@GOClassesforGATECS" },
    tQuery,
  )
  assert.equal(resGo.classification, "Study")
  assert.equal(resGo.matchLevel, "channel")

  // Independent channel retains Unproductive
  const resGaming = youtubeClassificationService.resolveVideoClassification(
    { videoId: "gmVid000001", channelId: "@GamingEntertainment" },
    tQuery,
  )
  assert.equal(resGaming.classification, "Unproductive")
  assert.equal(resGaming.matchLevel, "channel")

  // Verified playlist overrides channel rule
  const resPlOverCh = youtubeClassificationService.resolveVideoClassification(
    {
      videoId: "plVid000001",
      playlistId: "PLgatecs1234567890",
      channelId: "@GamingEntertainment",
    },
    tQuery,
  )
  assert.equal(resPlOverCh.classification, "Study")
  assert.equal(resPlOverCh.matchLevel, "playlist")

  // Video rule overrides Study channel
  const resVidOverCh = youtubeClassificationService.resolveVideoClassification(
    { videoId: "vidStudy123", channelId: "@GOClassesforGATECS" },
    tQuery,
  )
  assert.equal(resVidOverCh.classification, "Unproductive")
  assert.equal(resVidOverCh.matchLevel, "video")

  // Website fallback when no higher verified rule applies
  const resFallback = youtubeClassificationService.resolveVideoClassification(
    { videoId: "unlistedVid1" },
    tQuery,
  )
  assert.equal(resFallback.classification, "Unproductive")
  assert.equal(resFallback.matchLevel, "website_youtube")
})

test("8: Rejects invalid video, playlist, and channel inputs without misrouting channel IDs into 11-char video validator", () => {
  // Video rejects channel URLs, playlist-only URLs, handles, and non-11-char IDs
  assert.equal(
    parseYouTubeRuleTarget(
      "video",
      "https://www.youtube.com/@GOClassesforGATECS",
    ),
    null,
  )
  assert.equal(
    parseYouTubeRuleTarget(
      "video",
      "https://www.youtube.com/playlist?list=PLgatecs1234567890",
    ),
    null,
  )
  assert.equal(parseYouTubeRuleTarget("video", "short"), null)
  assert.equal(
    parseYouTubeRuleTarget("video", "UC1234567890123456789012"),
    null,
  )

  // Playlist rejects 11-char video IDs, video-only URLs, handles, and garbage
  assert.equal(parseYouTubeRuleTarget("playlist", "dQw4w9WgXcQ"), null)
  assert.equal(
    parseYouTubeRuleTarget(
      "playlist",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    ),
    null,
  )
  assert.equal(parseYouTubeRuleTarget("playlist", "@GOClassesforGATECS"), null)

  // Channel rejects 11-char video IDs, playlist URLs, and watch URLs without channel
  assert.equal(parseYouTubeRuleTarget("channel", "dQw4w9WgXcQ"), null)
  assert.equal(
    parseYouTubeRuleTarget(
      "channel",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    ),
    null,
  )
  assert.equal(
    parseYouTubeRuleTarget(
      "channel",
      "https://www.youtube.com/playlist?list=PLgatecs1234567890",
    ),
    null,
  )
  assert.equal(parseYouTubeRuleTarget("channel", "not a channel"), null)

  // Valid UC... channel ID & external URL generation
  const uc = parseYouTubeRuleTarget("channel", "UC1234567890123456789012")
  assert.ok(uc)
  assert.equal(uc.targetId, "UC1234567890123456789012")
  assert.equal(
    getYouTubeRuleExternalUrl("channel", "@goclassesforgatecs"),
    "https://www.youtube.com/@goclassesforgatecs",
  )
  assert.equal(
    getYouTubeRuleExternalUrl("playlist", "plgatecs1234567890"),
    "https://www.youtube.com/playlist?list=plgatecs1234567890",
  )
})

test("9-10-11-12-13: Persistence across restart, prospective history, privacy guard, zero double-count & cross-dashboard parity", () => {
  resetAll()
  const tBefore = Date.parse("2026-11-27T08:00:00.000Z")
  const tChange = Date.parse("2026-11-27T09:00:00.000Z")
  const tAfter = Date.parse("2026-11-27T09:30:00.000Z")

  classificationHistoryService.recordRuleChange(
    "website",
    "youtube.com",
    "Neutral",
    false,
    tBefore,
  )

  const chRule = youtubeClassificationService.addRule({
    ruleType: "channel",
    targetId: "@goclassesforgatecs",
    title: "GO Classes",
    classification: "Study",
    category: "Productivity",
    isStudy: true,
    isEnabled: true,
    effectiveFrom: new Date(tBefore).toISOString(),
  })

  // Simulated restart: fresh service instance reads persisted storage
  const restarted = new YouTubeClassificationService()
  assert.equal(
    restarted.getRule("channel", "@goclassesforgatecs")?.classification,
    "Study",
  )

  // Prospective edit at tChange: change channel rule to Productive
  youtubeClassificationService.updateRule(chRule.id, {
    classification: "Productive",
    isStudy: false,
    effectiveFrom: new Date(tChange).toISOString(),
  })

  // Before change -> Study; after change -> Productive
  assert.equal(
    restarted.resolveVideoClassification(
      { videoId: "goVid000001", channelId: "@GOClassesforGATECS" },
      tBefore + 60_000,
    ).classification,
    "Study",
  )
  assert.equal(
    restarted.resolveVideoClassification(
      { videoId: "goVid000001", channelId: "@GOClassesforGATECS" },
      tAfter,
    ).classification,
    "Productive",
  )

  // Incognito suppresses video/channel rules and falls back cleanly
  assert.equal(
    restarted.resolveVideoClassification(
      { videoId: "goVid000001", channelId: "@GOClassesforGATECS" },
      tBefore + 60_000,
      { isIncognito: true },
    ).matchLevel,
    "website_youtube",
  )

  // Cross-dashboard net accounting without double-counting: 60m Brave (30m before change = Study, 30m after = Productive)
  const sessions: ActivitySession[] = [
    {
      id: "brave-1",
      userId: "u1",
      deviceId: "d1",
      source: "desktop_agent",
      sourceType: "app",
      appName: "brave.exe",
      classification: "Neutral",
      category: "Browsing",
      detailLevel: "detailed",
      startTime: "2026-11-27T08:30:00.000Z",
      endTime: "2026-11-27T09:30:00.000Z",
      durationSeconds: 3600,
      syncStatus: "local_only",
      version: 1,
      createdAt: "2026-11-27T08:30:00.000Z",
      updatedAt: "2026-11-27T09:30:00.000Z",
      deletedAt: null,
    },
    {
      id: "yt-1",
      userId: "u1",
      deviceId: "d1",
      source: "browser_extension",
      sourceType: "website",
      appName: "Brave",
      domain: "youtube.com",
      youtubeMetadata: {
        videoId: "goVid000001",
        channelId: "@goclassesforgatecs",
      },
      classification: "Neutral",
      category: "Browsing",
      detailLevel: "detailed",
      startTime: "2026-11-27T08:30:00.000Z",
      endTime: "2026-11-27T09:30:00.000Z",
      durationSeconds: 3600,
      syncStatus: "local_only",
      version: 1,
      createdAt: "2026-11-27T08:30:00.000Z",
      updatedAt: "2026-11-27T09:30:00.000Z",
      deletedAt: null,
    },
  ]

  const selectedDate = new Date("2026-11-27T12:00:00.000Z")
  const timeline = generateEffectiveClassificationTimeline({
    sessions,
    idleSessions: [],
    studyResources: [],
    selectedDate,
    period: "Daily",
    cycleConfig,
  })
  assert.equal(timeline.categorySeconds.study, 1800)
  assert.equal(timeline.categorySeconds.productive, 1800)
  assert.equal(timeline.activeAppSeconds, 3600)

  const dist = calculateProductivityDistribution({
    sessions,
    studySessions: [],
    studyResources: [],
    idleSessions: [],
    selectedDate,
    period: "Daily",
    cycleConfig,
  })
  assert.equal(dist.studyMinutes, 30)
  assert.equal(dist.productiveMinutes, 30)
  assert.equal(dist.totalMinutes, 60)

  const metrics = calculateAuthoritativeStudyMetrics({
    trackingSessions: sessions,
    studySessions: [],
    studyResources: [],
    idleSessions: [],
    selectedDate,
    period: "Daily",
    cycleConfig,
  })
  assert.equal(metrics.studyResourcesScreenSeconds, 1800)
  assert.equal(metrics.totalStudySeconds, 1800)
})

import { extractYouTubeWatchIdentityFromDom } from '../../src/extension/content/youtubeIdentity'

test('14: Exact reproduction wHxoaYTChEI resolves Study with verified @GOClassesforGATECS and falls back to Unproductive without channel identity', () => {
  resetAll()
  const tRule = Date.parse('2026-11-27T08:00:00.000Z')
  const tWatch = Date.parse('2026-11-27T09:15:00.000Z')

  classificationHistoryService.recordRuleChange('website', 'youtube.com', 'Unproductive', false, tRule)

  youtubeClassificationService.addRule({
    ruleType: 'channel',
    targetId: '@goclassesforgatecs',
    title: 'GO Classes for GATE CS',
    classification: 'Study',
    category: 'Productivity',
    isStudy: true,
    isEnabled: true,
    effectiveFrom: new Date(tRule).toISOString(),
  })

  // Case A: Direct watch URL wHxoaYTChEI WITHOUT verified channel identity -> falls back to youtube.com (Unproductive)
  const withoutChannel = youtubeClassificationService.resolveVideoClassification(
    { videoId: 'wHxoaYTChEI' },
    tWatch
  )
  assert.equal(withoutChannel.classification, 'Unproductive')
  assert.equal(withoutChannel.matchLevel, 'website_youtube')

  // Case B: Direct watch URL wHxoaYTChEI WITH verified channel identity (@GOClassesforGATECS + UC... id) -> Study
  const withVerifiedChannel = youtubeClassificationService.resolveVideoClassification(
    { videoId: 'wHxoaYTChEI', channelId: 'UCabcdefghijklmnopqrstuv', channelHandle: '@GOClassesforGATECS' },
    tWatch
  )
  assert.equal(withVerifiedChannel.classification, 'Study')
  assert.equal(withVerifiedChannel.isStudy, true)
  assert.equal(withVerifiedChannel.matchLevel, 'channel')

  // Case C: Minimal DOM extractor extracts @goclassesforgatecs for wHxoaYTChEI watch page
  const mockDoc = {
    querySelector: (sel: string) =>
      sel.includes('itemprop="channelId"')
        ? { getAttribute: () => 'UCabcdefghijklmnopqrstuv' }
        : null,
    querySelectorAll: () => [
      { getAttribute: () => '/@GOClassesforGATECS' },
    ],
  } as unknown as Document

  const extracted = extractYouTubeWatchIdentityFromDom(
    'https://www.youtube.com/watch?v=wHxoaYTChEI',
    mockDoc
  )
  assert.ok(extracted)
  assert.equal(extracted.videoId, 'wHxoaYTChEI')
  assert.equal(extracted.channelHandle, '@goclassesforgatecs')
  assert.equal(extracted.channelId, 'UCabcdefghijklmnopqrstuv')
})

test('15: Playlist ID in URL alone is not treated as proof of playlist membership without rendered playlist panel', () => {
  const docWithoutPanel = {
    querySelector: (sel: string) =>
      sel.includes('itemprop="channelId"')
        ? { getAttribute: () => 'UCabcdefghijklmnopqrstuv' }
        : null,
    querySelectorAll: () => [{ getAttribute: () => '/@GOClassesforGATECS' }],
  } as unknown as Document

  const unverifiedList = extractYouTubeWatchIdentityFromDom(
    'https://www.youtube.com/watch?v=wHxoaYTChEI&list=PLtest1234567890',
    docWithoutPanel
  )
  assert.ok(unverifiedList)
  assert.equal(unverifiedList.playlistId, null)

  const docWithPanel = {
    querySelector: (sel: string) => {
      if (sel.includes('itemprop="channelId"')) {
        return { getAttribute: () => 'UCabcdefghijklmnopqrstuv' }
      }
      if (sel.startsWith('ytd-playlist-panel-renderer')) {
        return {
          querySelectorAll: () => [
            { getAttribute: () => '/watch?v=wHxoaYTChEI&list=PLtest1234567890&index=1' },
          ],
        }
      }
      return null
    },
    querySelectorAll: () => [{ getAttribute: () => '/@GOClassesforGATECS' }],
  } as unknown as Document

  const verifiedList = extractYouTubeWatchIdentityFromDom(
    'https://www.youtube.com/watch?v=wHxoaYTChEI&list=PLtest1234567890',
    docWithPanel
  )
  assert.ok(verifiedList)
  assert.equal(verifiedList.playlistId, 'PLtest1234567890')
})

test('16: Case-sensitive video/playlist/UC channel IDs, handle normalization & duplicate detection', () => {
  resetAll()

  const vid = parseYouTubeRuleTarget('video', 'https://www.youtube.com/watch?v=AbCdEfGhIjK')
  assert.ok(vid)
  assert.equal(vid.targetId, 'AbCdEfGhIjK')

  const pl = parseYouTubeRuleTarget('playlist', 'https://www.youtube.com/playlist?list=PLCaseSens123456')
  assert.ok(pl)
  assert.equal(pl.targetId, 'PLCaseSens123456')

  const chUc = parseYouTubeRuleTarget('channel', 'https://www.youtube.com/channel/UCAbCdEfGhIjKlMnOpQrStUv')
  assert.ok(chUc)
  assert.equal(chUc.targetId, 'UCAbCdEfGhIjKlMnOpQrStUv')

  const chHandle = parseYouTubeRuleTarget('channel', 'https://www.youtube.com/@MixedCaseHandle')
  assert.ok(chHandle)
  assert.equal(chHandle.targetId, '@mixedcasehandle')

  // Disabled rule still occupies canonical identity and blocks duplicate creation
  const created = youtubeClassificationService.addRule({
    ruleType: 'channel',
    targetId: '@MixedCaseHandle',
    title: 'First Title',
    classification: 'Productive',
    category: 'Productivity',
    isStudy: false,
    isEnabled: false,
  })
  const dup = youtubeClassificationService.findDuplicateRule('channel', '@mixedcasehandle')
  assert.ok(dup)
  assert.equal(dup.id, created.id)
  assert.equal(dup.isEnabled, false)
})


test('17: Disabled playlist rule falls through to enabled Study channel and Study Review does not deduct verified Study YouTube or parent Brave', async () => {
  const { calculateSessionReview } = await import('../../src/core/utils/authoritativeStudyCalculation')
  const { ExtensionTracker } = await import('../../src/extension/background/tracker')
  const { extensionStorageManager } = await import('../../src/extension/background/storage')
  const { nativeMessagingClient } = await import('../../src/extension/background/nativeClient')

  // 1. Background tracker reconciles youtubeConsent from connected host without popup GET_STATUS
  await extensionStorageManager.updateSettings({
    websiteConsent: 'granted',
    websiteTrackingEnabled: true,
    youtubeConsent: 'prompt' as any,
    youtubeTrackingEnabled: false,
    isPaused: false,
  })
  await extensionStorageManager.activateWebsiteTrackingSession()
  const origPing = nativeMessagingClient.pingHost.bind(nativeMessagingClient)
  const origGetStatus = nativeMessagingClient.getHostStatus.bind(nativeMessagingClient)
  nativeMessagingClient.pingHost = async () => ({ status: 'pong', databaseReady: true, websiteConsent: 'granted', youtubeConsent: 'granted', youtubeTrackingEnabled: true } as any)
  nativeMessagingClient.getHostStatus = () => ({ isConnected: true, websiteConsent: 'granted', youtubeConsent: 'granted', youtubeTrackingEnabled: true } as any)
  try {
    const tracker = new ExtensionTracker()
    const ok = await tracker.verifySessionAuthorizationActive('test_background_sync')
    assert.equal(ok, true)
    const updated = await extensionStorageManager.getSettings()
    assert.equal((updated as any).youtubeConsent, 'granted')
    assert.equal((updated as any).youtubeTrackingEnabled, true)
  } finally {
    nativeMessagingClient.pingHost = origPing
    nativeMessagingClient.getHostStatus = origGetStatus
  }

  // 2. Disabled playlist rule + enabled @goclasses_test17 Study channel + Unproductive youtube.com
  const tRule = Date.parse('2026-11-29T14:37:00.000Z')
  youtubeClassificationService.addRule({
    ruleType: 'channel',
    targetId: '@goclasses_test17',
    title: 'GO Classes Test 17',
    classification: 'Study',
    category: 'Development',
    isStudy: true,
    isEnabled: true,
    effectiveFrom: new Date(tRule).toISOString(),
  })
  youtubeClassificationService.addRule({
    ruleType: 'playlist',
    targetId: 'PLIPZ2_p3RNHIm3NUsnoB7FFyHAE5mSKmE_T17',
    title: 'CN Playlist Test 17',
    classification: 'Productive',
    category: 'Other',
    isStudy: false,
    isEnabled: false,
    effectiveFrom: new Date(tRule).toISOString(),
  })

  const resolved = youtubeClassificationService.resolveVideoClassification(
    {
      videoId: 'wHxoaYTChEI',
      playlistId: 'PLIPZ2_p3RNHIm3NUsnoB7FFyHAE5mSKmE_T17',
      channelHandle: '@GOClasses_Test17',
    },
    Date.parse('2026-11-29T14:39:00.000Z'),
  )
  assert.equal(resolved.classification, 'Study')
  assert.equal(resolved.isStudy, true)
  assert.equal(resolved.matchLevel, 'channel')

  // 3. Study Review on 5m session (4m Study YouTube inside Brave + 1m instagram.com)
  const review = calculateSessionReview({
    startTime: '2026-11-29T14:38:00.000Z',
    endTime: '2026-11-29T14:43:00.000Z',
    grossDurationSeconds: 300,
    trackingSessions: [
      {
        id: 'app_brave',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Brave',
        startTime: '2026-11-29T14:38:00.000Z',
        endTime: '2026-11-29T14:43:00.000Z',
        durationSeconds: 300,
        detailLevel: 'detailed',
        classification: 'Neutral',
        category: 'Browsing',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-29T14:38:00.000Z',
        updatedAt: '2026-11-29T14:43:00.000Z',
        deletedAt: null,
      },
      {
        id: 'yt_go',
        userId: 'u1',
        deviceId: 'd1',
        source: 'browser_extension',
        sourceType: 'website',
        appName: 'Brave',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=wHxoaYTChEI',
        youtubeMetadata: {
          videoId: 'wHxoaYTChEI',
          playlistId: 'PLIPZ2_p3RNHIm3NUsnoB7FFyHAE5mSKmE_T17',
          channelId: '@goclasses_test17',
        },
        startTime: '2026-11-29T14:38:00.000Z',
        endTime: '2026-11-29T14:42:00.000Z',
        durationSeconds: 240,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-29T14:38:00.000Z',
        updatedAt: '2026-11-29T14:42:00.000Z',
        deletedAt: null,
      } as any,
      {
        id: 'web_ig',
        userId: 'u1',
        deviceId: 'd1',
        source: 'browser_extension',
        sourceType: 'website',
        appName: 'Brave',
        domain: 'instagram.com',
        startTime: '2026-11-29T14:42:00.000Z',
        endTime: '2026-11-29T14:43:00.000Z',
        durationSeconds: 60,
        detailLevel: 'detailed',
        classification: 'Unproductive',
        category: 'Other',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-29T14:42:00.000Z',
        updatedAt: '2026-11-29T14:43:00.000Z',
        deletedAt: null,
      },
    ],
    idleSessions: [],
    studyResources: [],
    overrides: { 'youtube.com': 'Unproductive', Brave: 'Neutral' },
  })
  assert.equal(review.resourceOverlapSeconds, 240)
  assert.equal(review.nonStudyAppSeconds, 60)
  assert.equal(review.netContributionSeconds, 240)
  assert.equal(review.totalStudyIncrementSeconds, 0)
})
