import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { parseYouTubeUrl } from '../../src/core/utils/youtubeParser'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import {
  calculateAuthoritativeStudyMetrics,
  calculateSessionReview,
} from '../../src/core/utils/authoritativeStudyCalculation'
import { calculateScreenTimeAccounting } from '../../src/core/utils/screenTimeAccounting'
import type { ActivitySession, IdleSession, StudyResource, StudySession } from '../../src/core/models'

describe('DAYBIT — YouTube Smart Classification & Zero Double-Counting', () => {
  beforeEach(() => {
    // Reset service state
    youtubeClassificationService.setConsent('prompt')
    youtubeClassificationService.updateSettings({
      enabled: false,
      defaultClassification: 'Unproductive',
      defaultCategory: 'Entertainment',
    })
    // Clear rules
    const existingRules = youtubeClassificationService.getRules()
    for (const r of existingRules) {
      youtubeClassificationService.deleteRule(r.id)
    }
  })

  describe('1. YouTube URL Sanitization & Privacy Preservation', () => {
    it('correctly extracts 11-char videoId from watch, youtu.be, shorts, and embed URLs', () => {
      const watchUrl = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      const parsedWatch = parseYouTubeUrl(watchUrl)
      assert.strictEqual(parsedWatch?.videoId, 'dQw4w9WgXcQ')
      assert.strictEqual(parsedWatch?.isShort, false)

      const shortUrl = 'https://youtu.be/dQw4w9WgXcQ'
      const parsedShort = parseYouTubeUrl(shortUrl)
      assert.strictEqual(parsedShort?.videoId, 'dQw4w9WgXcQ')

      const shortsUrl = 'https://www.youtube.com/shorts/3jZwtZ0hC-U'
      const parsedShorts = parseYouTubeUrl(shortsUrl)
      assert.strictEqual(parsedShorts?.videoId, '3jZwtZ0hC-U')
      assert.strictEqual(parsedShorts?.isShort, true)

      const embedUrl = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
      const parsedEmbed = parseYouTubeUrl(embedUrl)
      assert.strictEqual(parsedEmbed?.videoId, 'dQw4w9WgXcQ')
    })

    it('extracts playlistId and channelId while completely stripping tracking parameters', () => {
      const trackingUrl =
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef&si=track_abc&feature=share&ab_channel=RickAstley&t=45s'
      const parsed = parseYouTubeUrl(trackingUrl)
      assert.strictEqual(parsed?.videoId, 'dQw4w9WgXcQ')
      assert.strictEqual(parsed?.playlistId, 'PL1234567890abcdef')
      // Canonical URL must not contain si= or feature=
      assert.ok(!parsed?.canonicalUrl.includes('si='), 'si= parameter must be scrubbed')
      assert.ok(!parsed?.canonicalUrl.includes('feature='), 'feature= parameter must be scrubbed')
      assert.ok(!parsed?.canonicalUrl.includes('ab_channel='), 'ab_channel= parameter must be scrubbed')

      const channelUrl = 'https://www.youtube.com/@3blue1brown?sub_confirmation=1'
      const parsedChannel = parseYouTubeUrl(channelUrl)
      assert.strictEqual(parsedChannel?.channelId, '@3blue1brown')
      assert.strictEqual(parsedChannel?.videoId, null)
    })

    it('refuses to extract private search queries, credentials, or non-YouTube URLs', () => {
      const searchUrl = 'https://www.youtube.com/results?search_query=daybit+private+query'
      const parsedSearch = parseYouTubeUrl(searchUrl)
      assert.strictEqual(parsedSearch, null, 'Search query must return null')

      const nonYt = 'https://vimeo.com/123456789'
      assert.strictEqual(parseYouTubeUrl(nonYt), null)
      assert.strictEqual(parseYouTubeUrl(null), null)
      assert.strictEqual(parseYouTubeUrl(''), null)
    })
  })

  describe('2. Privacy Guard & Affirmative Consent Status', () => {
    it('fails closed: video-level metadata resolution is disabled when consent is prompt or denied', () => {
      youtubeClassificationService.setConsent('prompt')
      assert.strictEqual(youtubeClassificationService.isTrackingPermitted(), false)

      // Add a video rule
      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'dQw4w9WgXcQ',
        title: 'Math Lecture',
        classification: 'Study',
        category: 'Study',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })

      const now = Date.parse('2026-11-25T10:00:00.000Z')
      const metadata = { videoId: 'dQw4w9WgXcQ' }

      // With prompt consent, resolution fails closed to unclassified / website fallback
      const resolved = youtubeClassificationService.resolveVideoClassification(metadata, now)
      assert.strictEqual(resolved.matchLevel, 'unclassified')
      assert.strictEqual(resolved.isStudy, false)
      assert.strictEqual(resolved.classification, 'Unproductive')

      // Even if set to denied
      youtubeClassificationService.setConsent('denied')
      assert.strictEqual(youtubeClassificationService.isTrackingPermitted(), false)
      const resolvedDenied = youtubeClassificationService.resolveVideoClassification(metadata, now)
      assert.strictEqual(resolvedDenied.matchLevel, 'unclassified')
    })

    it('suppresses video-level resolution if context indicates incognito/private mode', () => {
      youtubeClassificationService.setConsent('granted')
      assert.strictEqual(youtubeClassificationService.isTrackingPermitted(), true)

      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'dQw4w9WgXcQ',
        title: 'Math Lecture',
        classification: 'Study',
        category: 'Study',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })

      const now = Date.parse('2026-11-25T10:00:00.000Z')
      const metadata = { videoId: 'dQw4w9WgXcQ' }

      // Normal mode: matches video rule
      const normalRes = youtubeClassificationService.resolveVideoClassification(metadata, now, { isIncognito: false })
      assert.strictEqual(normalRes.matchLevel, 'video')
      assert.strictEqual(normalRes.classification, 'Study')

      // Incognito mode: suppresses video rule completely
      const incognitoRes = youtubeClassificationService.resolveVideoClassification(metadata, now, { isIncognito: true })
      assert.strictEqual(incognitoRes.matchLevel, 'unclassified')
      assert.strictEqual(incognitoRes.isStudy, false)
    })
  })

  describe('3. Authoritative Hierarchy & Prospective Enforcement', () => {
    it('enforces Video > Playlist > Channel > YouTube Website > Browser > Default', () => {
      youtubeClassificationService.setConsent('granted')
      const now = Date.parse('2026-11-25T12:00:00.000Z')

      // Add Channel rule (Productive)
      youtubeClassificationService.addRule({
        ruleType: 'channel',
        targetId: '@3blue1brown',
        classification: 'Productive',
        category: 'Learning',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })

      // Add Playlist rule (Study)
      youtubeClassificationService.addRule({
        ruleType: 'playlist',
        targetId: 'pl_calculus_101',
        classification: 'Study',
        category: 'Study',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })

      // Case A: Only channel matches -> resolves to channel
      const resA = youtubeClassificationService.resolveVideoClassification(
        { channelId: '@3blue1brown' },
        now
      )
      assert.strictEqual(resA.matchLevel, 'channel')
      assert.strictEqual(resA.classification, 'Productive')

      // Case B: Channel AND Playlist match -> Playlist wins over Channel
      const resB = youtubeClassificationService.resolveVideoClassification(
        { channelId: '@3blue1brown', playlistId: 'pl_calculus_101' },
        now
      )
      assert.strictEqual(resB.matchLevel, 'playlist')
      assert.strictEqual(resB.classification, 'Study')

      // Case C: Video rule exists (Unproductive break video) -> Video wins over Playlist and Channel
      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'vid_funny_clip',
        classification: 'Unproductive',
        category: 'Entertainment',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      const resC = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'vid_funny_clip', playlistId: 'pl_calculus_101', channelId: '@3blue1brown' },
        now
      )
      assert.strictEqual(resC.matchLevel, 'video')
      assert.strictEqual(resC.classification, 'Unproductive')
    })

    it('enforces prospective-only rule activation based on effectiveFrom timestamp', () => {
      youtubeClassificationService.setConsent('granted')
      const ruleCreationTime = '2026-11-25T14:00:00.000Z'
      const pastSessionTime = Date.parse('2026-11-25T10:00:00.000Z')
      const futureSessionTime = Date.parse('2026-11-25T16:00:00.000Z')

      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'vid_physics_lecture',
        classification: 'Study',
        category: 'Study',
        isEnabled: true,
        effectiveFrom: ruleCreationTime,
      })

      // Query before effectiveFrom -> should NOT match the video rule
      const pastRes = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'vid_physics_lecture' },
        pastSessionTime
      )
      assert.strictEqual(pastRes.matchLevel, 'unclassified')
      assert.strictEqual(pastRes.isStudy, false)

      // Query after effectiveFrom -> matches the video rule
      const futureRes = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'vid_physics_lecture' },
        futureSessionTime
      )
      assert.strictEqual(futureRes.matchLevel, 'video')
      assert.strictEqual(futureRes.classification, 'Study')
    })
  })

  describe('4. Study Accounting & Session Review Integration', () => {
    it('credits Study video as Study Resource Screen Time (Metric A)', () => {
      youtubeClassificationService.setConsent('granted')
      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'vid_algo_01',
        title: 'Algorithms Lecture',
        classification: 'Study',
        category: 'Study',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })

      const baseDate = '2026-11-25'
      const cycleConfig = { resetTime: '00:00', timezone: 'auto', weekStartDay: 'monday' as const }
      const selectedDate = new Date(`${baseDate}T12:00:00.000Z`)

      // Chrome running from 10:00 to 11:00 (60m)
      // Website YouTube with videoId 'vid_algorithms' from 10:10 to 10:40 (30m)
      const trackingSessions: ActivitySession[] = [
        {
          id: 'sess_chrome',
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
          updatedAt: `${baseDate}T10:00:00.000Z`,
          deletedAt: null,
        },
        {
          id: 'sess_yt_video',
          userId: 'u1',
          deviceId: 'd1',
          source: 'browser_extension',
          sourceType: 'website',
          appName: 'Google Chrome',
          domain: 'youtube.com',
          url: 'https://www.youtube.com/watch?v=vid_algo_01',
          startTime: `${baseDate}T10:10:00.000Z`,
          endTime: `${baseDate}T10:40:00.000Z`,
          durationSeconds: 1800,
          detailLevel: 'detailed',
          classification: 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T10:10:00.000Z`,
          updatedAt: `${baseDate}T10:10:00.000Z`,
          deletedAt: null,
        },
      ]

      const studyResources: StudyResource[] = [] // YouTube is not globally designated, only this video rule is Study
      const studySessions: StudySession[] = []
      const idleSessions: IdleSession[] = []

      const metrics = calculateAuthoritativeStudyMetrics({
        trackingSessions,
        studySessions,
        studyResources,
        idleSessions,
        cycleConfig,
        selectedDate,
        period: 'Daily',
      })

      // Metric A should capture the 30m of Study video
      assert.strictEqual(metrics.studyResourcesScreenSeconds, 1800, 'Metric A must be exactly 1800s (30m)')
      assert.strictEqual(metrics.totalStudySeconds, 1800, 'Metric C must be exactly 1800s (30m)')
      assert.strictEqual(metrics.resourceIntervals.length, 1)
    })

    it('auto-deducts Unproductive YouTube video during manual Study Session Review', () => {
      youtubeClassificationService.setConsent('granted')
      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'vid_game_01',
        title: 'Gaming Stream',
        classification: 'Unproductive',
        category: 'Entertainment',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })

      const baseDate = '2026-11-25'
      // Manual study session: 10:00 to 11:00 (3600s gross)
      // User watched gaming video on Chrome: 10:15 to 10:35 (1200s = 20m)
      const trackingSessions: ActivitySession[] = [
        {
          id: 'sess_chrome_study_1',
          userId: 'u1',
          deviceId: 'd1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'Google Chrome',
          startTime: `${baseDate}T10:00:00.000Z`,
          endTime: `${baseDate}T10:15:00.000Z`,
          durationSeconds: 900,
          detailLevel: 'app',
          classification: 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T10:00:00.000Z`,
          updatedAt: `${baseDate}T10:15:00.000Z`,
          deletedAt: null,
        },
        {
          id: 'sess_yt_distraction',
          userId: 'u1',
          deviceId: 'd1',
          source: 'browser_extension',
          sourceType: 'website',
          appName: 'Google Chrome',
          domain: 'youtube.com',
          url: 'https://www.youtube.com/watch?v=vid_game_01',
          startTime: `${baseDate}T10:15:00.000Z`,
          endTime: `${baseDate}T10:35:00.000Z`,
          durationSeconds: 1200,
          detailLevel: 'detailed',
          classification: 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T10:15:00.000Z`,
          updatedAt: `${baseDate}T10:35:00.000Z`,
          deletedAt: null,
        },
        {
          id: 'sess_chrome_study_2',
          userId: 'u1',
          deviceId: 'd1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'Google Chrome',
          startTime: `${baseDate}T10:35:00.000Z`,
          endTime: `${baseDate}T11:00:00.000Z`,
          durationSeconds: 1500,
          detailLevel: 'app',
          classification: 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T10:35:00.000Z`,
          updatedAt: `${baseDate}T11:00:00.000Z`,
          deletedAt: null,
        },
      ]

      const review = calculateSessionReview({
        startTime: `${baseDate}T10:00:00.000Z`,
        endTime: `${baseDate}T11:00:00.000Z`,
        grossDurationSeconds: 3600,
        trackingSessions,
        idleSessions: [],
        studyResources: [{ id: 'res1', name: 'Google Chrome', isStudyEnabled: true, color: '#4285F4', createdAt: `${baseDate}T00:00:00.000Z`, updatedAt: `${baseDate}T00:00:00.000Z`, deletedAt: null }],
        deductIdle: true,
        deductSleep: true,
      })

      // Even though Chrome was a study resource, the 20m Unproductive video was deducted!
      assert.strictEqual(review.nonStudyAppSeconds, 1200, 'Non-study deduction must be 1200s (20m gaming video)')
      assert.strictEqual(review.netContributionSeconds, 2400, 'Net study contribution must be 2400s (40m)')
      assert.strictEqual(review.resourceOverlapSeconds, 2400, 'Resource overlap must be remaining Chrome 2400s')
    })
  })

  describe('5. Zero Double-Counting Guarantee Across App, Website, Video, and Study', () => {
    it('guarantees Screen Time Conservation: Total Screen Time is bounded by parent browser duration', () => {
      const baseDate = '2026-11-25'
      // 60 minutes of Brave
      // 40 minutes of youtube.com
      // 25 minutes of a Study video
      const sessions = [
        {
          id: 'sess_brave',
          appName: 'Brave',
          sourceType: 'app',
          startTime: `${baseDate}T10:00:00.000Z`,
          endTime: `${baseDate}T11:00:00.000Z`,
          durationSeconds: 3600,
        },
        {
          id: 'sess_yt_web',
          appName: 'Brave',
          sourceType: 'website',
          domain: 'youtube.com',
          startTime: `${baseDate}T10:10:00.000Z`,
          endTime: `${baseDate}T10:50:00.000Z`,
          durationSeconds: 2400,
        },
        {
          id: 'sess_yt_video',
          appName: 'Brave',
          sourceType: 'website',
          domain: 'youtube.com',
          startTime: `${baseDate}T10:15:00.000Z`,
          endTime: `${baseDate}T10:40:00.000Z`,
          durationSeconds: 1500,
        },
      ]

      const result = calculateScreenTimeAccounting({
        sessions,
        idleSessions: [],
      })

      // Invariant: Total Screen Time is exactly 60 minutes (Brave), NOT 60 + 40 + 25 = 125 minutes!
      assert.strictEqual(result.activeAppMinutes, 60, 'Active App Time must be exactly 60m (Brave)')
      assert.strictEqual(result.totalScreenTimeMinutes, 60, 'Total Screen Time must be 60m, never double-counting websites or videos')
      assert.strictEqual(result.awakeIdleMinutes, 0)
      assert.strictEqual(result.otherAwakeMinutes, 0)
    })

    it('guarantees Study Time Conservation: Metric C uses union math, never arithmetic sum', () => {
      youtubeClassificationService.setConsent('granted')
      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'vid_math_01',
        title: 'Discrete Math',
        classification: 'Study',
        category: 'Study',
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })

      const baseDate = '2026-11-25'
      const cycleConfig = { resetTime: '00:00', timezone: 'auto', weekStartDay: 'monday' as const }
      const selectedDate = new Date(`${baseDate}T12:00:00.000Z`)

      // Metric A: 30 minutes of Study Video (10:15 - 10:45) inside Chrome (10:00 - 11:00)
      const trackingSessions: ActivitySession[] = [
        {
          id: 'sess_chrome',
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
          updatedAt: `${baseDate}T10:00:00.000Z`,
          deletedAt: null,
        },
        {
          id: 'sess_video',
          userId: 'u1',
          deviceId: 'd1',
          source: 'browser_extension',
          sourceType: 'website',
          appName: 'Google Chrome',
          domain: 'youtube.com',
          url: 'https://www.youtube.com/watch?v=vid_math_01',
          startTime: `${baseDate}T10:15:00.000Z`,
          endTime: `${baseDate}T10:45:00.000Z`,
          durationSeconds: 1800,
          detailLevel: 'detailed',
          classification: 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T10:15:00.000Z`,
          updatedAt: `${baseDate}T10:15:00.000Z`,
          deletedAt: null,
        },
      ]

      // Metric B: Reviewed Manual Study Session (10:30 - 11:15 = 45m = 2700s)
      const studySessions: StudySession[] = [
        {
          id: 'manual_sess_1',
          title: 'Math Homework',
          startTime: `${baseDate}T10:30:00.000Z`,
          endTime: `${baseDate}T11:15:00.000Z`,
          durationSeconds: 2700,
          status: 'completed',
          createdAt: `${baseDate}T10:30:00.000Z`,
          updatedAt: `${baseDate}T11:15:00.000Z`,
          deletedAt: null,
        },
      ]

      const metrics = calculateAuthoritativeStudyMetrics({
        trackingSessions,
        studySessions,
        studyResources: [],
        idleSessions: [],
        cycleConfig,
        selectedDate,
        period: 'Daily',
      })

      // Metric A: 10:15 to 10:45 = 30m = 1800s
      assert.strictEqual(metrics.studyResourcesScreenSeconds, 1800, 'Metric A should be 30m')
      // Metric B: Neutral Chrome is not auto-deducted, so manual session retains 45m = 2700s
      assert.strictEqual(metrics.reviewedManualStudySeconds, 2700, 'Metric B retains 45m when overlapping Neutral Chrome')

      // Metric C: Union(10:15 - 10:45, 10:30 - 11:15) = 60m = 3600s (strictly less than 30m + 45m = 75m arithmetic sum)
      assert.strictEqual(metrics.totalStudySeconds, 3600, 'Metric C must be 3600s (60m) union without double-counting')
      assert.strictEqual(metrics.totalStudyMinutes, 60)
    })
  })
})
