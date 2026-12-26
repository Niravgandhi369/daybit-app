import '../setup-mock-idb.mjs'
import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert'
import { parseYouTubeUrl } from '../../src/core/utils/youtubeParser'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import {
  calculateAuthoritativeStudyMetrics,
  calculateSessionReview,
} from '../../src/core/utils/authoritativeStudyCalculation'
import { calculateScreenTimeAccounting } from '../../src/core/utils/screenTimeAccounting'
import { ExtensionTracker } from '../../src/extension/background/tracker'
import { nativeMessagingClient, type NativeHostRequest, type NativeHostResponse } from '../../src/extension/background/nativeClient'
import { browserRuntime, browserTabs, browserWindows, browserIdle, browserStorage } from '../../src/extension/common/browserApi'
import { extensionStorageManager } from '../../src/extension/background/storage'
import type { ActivitySession, StudyResource, StudySession } from '../../src/core/models'

describe('DAYBIT — YouTube Extension End-to-End Integration & Consent Enforcement', () => {
  let tracker: ExtensionTracker | null = null
  let sentMessages: NativeHostRequest[] = []

  describe('1 & 2: Browser Collection Boundary & Video Transitions', () => {
    beforeEach(async () => {
      sentMessages = []

      browserRuntime.sendNativeMessage = async <T, R>(host: string, msg: T): Promise<R> => {
        sentMessages.push(msg as any)
        return {
          status: 'recorded',
          cycleDate: '2026-11-25',
          browserFamily: (msg as any).browserFamily || 'chrome',
          domain: (msg as any).domain,
          recordedDelta: (msg as any).duration_delta_seconds || 0,
        } as R
      }

      await extensionStorageManager.initialize()
      await extensionStorageManager.updateSettings({
        websiteConsent: 'granted',
        websiteTrackingEnabled: true,
        isPaused: false,
        excludedDomains: [],
      })
      await extensionStorageManager.activateWebsiteTrackingSession()

      tracker = new ExtensionTracker()
      tracker['isRunning'] = true
      tracker['focusedWindowId'] = 1
      tracker.resetRevocationLatch()
    })

    afterEach(() => {
      if (tracker) {
        tracker.stopTrackingImmediate()
        tracker['isRunning'] = false
        tracker = null
      }
    })

    it('fails closed: suppresses video ID and URL when YouTube tracking consent is prompt or revoked', async () => {
      await extensionStorageManager.updateSettings({
        youtubeConsent: 'prompt' as any,
        youtubeTrackingEnabled: false,
      } as any)

      const tab = {
        id: 101,
        active: true,
        windowId: 1,
        incognito: false,
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=tracking_abc',
      }

      await tracker!.evaluateTab(tab as any, 1)
      await new Promise((resolve) => setTimeout(resolve, 80))

      const active = tracker!.activeSession
      assert.ok(active, 'Session on youtube.com must be created')
      assert.strictEqual(active.domain, 'youtube.com')
      assert.strictEqual(active.videoId, undefined, 'videoId must not be captured without affirmative YouTube consent')
      assert.strictEqual(active.url, undefined, 'URL must not be captured without affirmative YouTube consent')

      const obs = sentMessages.find((m) => m.domain === 'youtube.com')
      assert.ok(obs, 'Native observation must be sent for youtube.com')
      assert.strictEqual(obs.video_id, undefined)
      assert.strictEqual(obs.url, undefined)
    })

    it('transmits sanitized video ID and canonical URL when YouTube tracking consent is affirmatively granted', async () => {
      await extensionStorageManager.updateSettings({
        youtubeConsent: 'granted' as any,
        youtubeTrackingEnabled: true,
      } as any)

      const tab = {
        id: 102,
        active: true,
        windowId: 1,
        incognito: false,
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef&si=ad_tracker_123&feature=share',
      }

      await tracker!.evaluateTab(tab as any, 1)
      await new Promise((resolve) => setTimeout(resolve, 80))

      const active = tracker!.activeSession
      assert.ok(active, 'Active session must exist')
      assert.strictEqual(active.domain, 'youtube.com')
      assert.strictEqual(active.videoId, 'dQw4w9WgXcQ')
      assert.strictEqual(active.playlistId, undefined, 'Unverified URL &list= parameter must not claim playlist membership')
      assert.strictEqual(active.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef')
      assert.ok(!active.url?.includes('si='), 'Tracking parameter si= must be scrubbed')
      assert.ok(!active.url?.includes('feature='), 'feature= parameter must be scrubbed')

      const obs = sentMessages.find((m) => m.domain === 'youtube.com')
      assert.ok(obs)
      assert.strictEqual(obs.video_id, 'dQw4w9WgXcQ')
      assert.strictEqual(obs.playlist_id, undefined)
      assert.strictEqual(obs.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef')
    })

    it('strictly suppresses video ID and URL during incognito/private browsing even if consent is granted', async () => {
      await extensionStorageManager.updateSettings({
        youtubeConsent: 'granted' as any,
        youtubeTrackingEnabled: true,
      } as any)

      const incognitoTab = {
        id: 103,
        active: true,
        windowId: 2,
        incognito: true,
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      }

      await tracker!.evaluateTab(incognitoTab as any, 2)

      assert.strictEqual(tracker!.isTrackingActive(), false)
      assert.strictEqual(tracker!.getCurrentTrackingReason(), 'private_window_excluded')
      assert.strictEqual(tracker!.activeSession, null)
    })

    it('detects video transitions on youtube.com and finalizes previous video session', async () => {
      await extensionStorageManager.updateSettings({
        youtubeConsent: 'granted' as any,
        youtubeTrackingEnabled: true,
      } as any)

      const tabVideo1 = {
        id: 104,
        active: true,
        windowId: 1,
        incognito: false,
        url: 'https://www.youtube.com/watch?v=video_one_1',
      }
      await tracker!.evaluateTab(tabVideo1 as any, 1)
      assert.strictEqual(tracker!.activeSession?.videoId, 'video_one_1')
      const sess1Id = tracker!.activeSession?.id

      const tabVideo2 = {
        id: 104,
        active: true,
        windowId: 1,
        incognito: false,
        url: 'https://www.youtube.com/watch?v=video_two_2',
      }
      await tracker!.evaluateTab(tabVideo2 as any, 1)

      assert.ok(tracker!.activeSession)
      assert.strictEqual(tracker!.activeSession.videoId, 'video_two_2')
      assert.notStrictEqual(tracker!.activeSession.id, sess1Id, 'New video session ID must be generated')
    })
  })

  describe('3. End-to-End Pipeline: Extension → Native Messaging → SQLite → Classification → Study Dashboard', () => {
    beforeEach(() => {
      youtubeClassificationService.setConsent('prompt')
      youtubeClassificationService.updateSettings({
        enabled: false,
        defaultClassification: 'Unproductive',
        defaultCategory: 'Entertainment',
      })
      for (const r of youtubeClassificationService.getRules()) {
        youtubeClassificationService.deleteRule(r.id)
      }
    })
    it('credits Study YouTube video to Study Resources Screen Time (Metric A) and Total Study Time (Metric C)', () => {
      youtubeClassificationService.setConsent('granted')

      youtubeClassificationService.addRule({
        ruleType: 'channel',
        targetId: '@mitocw',
        title: 'MIT OpenCourseWare',
        classification: 'Study',
        category: 'Study',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })

      const baseDate = '2026-11-25'
      const cycleConfig = { resetTime: '00:00', timezone: 'auto', weekStartDay: 'monday' as const }
      const selectedDate = new Date(`${baseDate}T12:00:00.000Z`)

      const trackingSessions: ActivitySession[] = [
        {
          id: 'sess_chrome',
          userId: 'u1',
          deviceId: 'd1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'Google Chrome',
          startTime: `${baseDate}T14:00:00.000Z`,
          endTime: `${baseDate}T15:00:00.000Z`,
          durationSeconds: 3600,
          detailLevel: 'app',
          classification: 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T14:00:00.000Z`,
          updatedAt: `${baseDate}T14:00:00.000Z`,
          deletedAt: null,
        },
        {
          id: 'sess_mit_lecture',
          userId: 'u1',
          deviceId: 'd1',
          source: 'browser_extension',
          sourceType: 'website',
          appName: 'Google Chrome',
          domain: 'youtube.com',
          url: 'https://www.youtube.com/@mitocw',
          startTime: `${baseDate}T14:10:00.000Z`,
          endTime: `${baseDate}T14:40:00.000Z`,
          durationSeconds: 1800,
          detailLevel: 'detailed',
          classification: 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T14:10:00.000Z`,
          updatedAt: `${baseDate}T14:10:00.000Z`,
          deletedAt: null,
        },
      ]

      const studyResources: StudyResource[] = []
      const studySessions: StudySession[] = []

      const metrics = calculateAuthoritativeStudyMetrics({
        trackingSessions,
        studySessions,
        studyResources,
        idleSessions: [],
        cycleConfig,
        selectedDate,
        period: 'Daily',
      })

      assert.strictEqual(metrics.studyResourcesScreenSeconds, 1800, 'Metric A must be 1800s (30m)')
      assert.strictEqual(metrics.totalStudySeconds, 1800, 'Metric C must be 1800s (30m)')
      assert.strictEqual(metrics.resourceIntervals.length, 1)
      assert.strictEqual(metrics.resourceIntervals[0].start, new Date(`${baseDate}T14:10:00.000Z`).getTime())
      assert.strictEqual(metrics.resourceIntervals[0].end, new Date(`${baseDate}T14:40:00.000Z`).getTime())
    })

    it('auto-deducts Unproductive YouTube video during manual Study Session Review', () => {
      youtubeClassificationService.setConsent('granted')

      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'vid_comedy1',
        title: 'Comedy Sketch',
        classification: 'Unproductive',
        category: 'Entertainment',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })

      const baseDate = '2026-11-25'
      const trackingSessions: ActivitySession[] = [
        {
          id: 'sess_chrome_study',
          userId: 'u1',
          deviceId: 'd1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'Google Chrome',
          startTime: `${baseDate}T10:00:00.000Z`,
          endTime: `${baseDate}T11:00:00.000Z`,
          durationSeconds: 3600,
          detailLevel: 'app',
          classification: 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T10:00:00.000Z`,
          updatedAt: `${baseDate}T11:00:00.000Z`,
          deletedAt: null,
        },
        {
          id: 'sess_yt_comedy',
          userId: 'u1',
          deviceId: 'd1',
          source: 'browser_extension',
          sourceType: 'website',
          appName: 'Google Chrome',
          domain: 'youtube.com',
          url: 'https://www.youtube.com/watch?v=vid_comedy1',
          startTime: `${baseDate}T10:15:00.000Z`,
          endTime: `${baseDate}T10:30:00.000Z`,
          durationSeconds: 900,
          detailLevel: 'detailed',
          classification: 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T10:15:00.000Z`,
          updatedAt: `${baseDate}T10:30:00.000Z`,
          deletedAt: null,
        },
      ]

      const studyResources: StudyResource[] = [
        {
          id: 'res_chrome',
          name: 'Google Chrome',
          isStudyEnabled: true,
          color: '#4285F4',
          createdAt: `${baseDate}T00:00:00.000Z`,
          updatedAt: `${baseDate}T00:00:00.000Z`,
          deletedAt: null,
        },
      ]

      const review = calculateSessionReview({
        startTime: `${baseDate}T10:00:00.000Z`,
        endTime: `${baseDate}T11:00:00.000Z`,
        grossDurationSeconds: 3600,
        trackingSessions,
        idleSessions: [],
        studyResources,
        deductIdle: true,
        deductSleep: true,
      })

      assert.strictEqual(review.nonStudyAppSeconds, 900, 'Non-study deduction must be 900s')
      assert.strictEqual(review.netContributionSeconds, 2700, 'Net study contribution must be 2700s (45m)')
    })
  })
})
