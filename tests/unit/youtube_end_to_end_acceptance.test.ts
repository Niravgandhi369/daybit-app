import '../setup-mock-idb.mjs'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { parseYouTubeUrl } from '../../src/core/utils/youtubeParser'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import {
  calculateAuthoritativeStudyMetrics,
  calculateSessionReview,
} from '../../src/core/utils/authoritativeStudyCalculation'
import type { ActivitySession, StudyResource, StudySession } from '../../src/core/models'

describe('DAYBIT — YouTube End-to-End Acceptance & Study Accounting Suite', () => {
  it('persists duration messages through the disposable native-host integration', {
    skip: process.env.DAYBIT_FIXTURE_HOST ? false : 'Requires a debug native host and built Chromium artifacts',
  }, () => {
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/youtube_native_checkpoint.mjs'], { stdio: 'pipe' })
  })

  it('2. Authoritative Classification Hierarchy: Video > Playlist > Channel > Website > Browser > Default', () => {
    youtubeClassificationService.setConsent('granted')

    // Set up competing rules:
    // Video: Study
    // Playlist: Productive
    // Channel: Unproductive
    youtubeClassificationService.addRule({
      ruleType: 'channel',
      targetId: '@mitocw',
      title: 'MIT OpenCourseWare',
      classification: 'Unproductive',
      category: 'Entertainment',
      isEnabled: true,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    })

    youtubeClassificationService.addRule({
      ruleType: 'playlist',
      targetId: 'pl_linear_algebra',
      title: 'Linear Algebra Course',
      classification: 'Productive',
      category: 'Work',
      isEnabled: true,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    })

    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid_123',
      title: 'Lecture 1: Eigenvalues',
      classification: 'Study',
      category: 'Study',
      isEnabled: true,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    })

    const now = Date.parse('2026-11-25T12:00:00.000Z')

    // Match 1: Video with all three present -> Video rule wins (Study)
    const matchVideo = youtubeClassificationService.resolveVideoClassification(
      { videoId: 'vid_123', playlistId: 'pl_linear_algebra', channelId: '@mitocw' },
      now
    )
    assert.strictEqual(matchVideo.matchLevel, 'video')
    assert.strictEqual(matchVideo.classification, 'Study')
    assert.strictEqual(matchVideo.isStudy, true)

    // Match 2: Video without specific video rule -> Playlist rule wins (Productive)
    const matchPlaylist = youtubeClassificationService.resolveVideoClassification(
      { videoId: 'other_vid', playlistId: 'pl_linear_algebra', channelId: '@mitocw' },
      now
    )
    assert.strictEqual(matchPlaylist.matchLevel, 'playlist')
    assert.strictEqual(matchPlaylist.classification, 'Productive')
    assert.strictEqual(matchPlaylist.isStudy, false)

    // Match 3: Video without playlist rule -> Channel rule wins (Unproductive)
    const matchChannel = youtubeClassificationService.resolveVideoClassification(
      { videoId: 'other_vid', playlistId: 'other_pl', channelId: '@mitocw' },
      now
    )
    assert.strictEqual(matchChannel.matchLevel, 'channel')
    assert.strictEqual(matchChannel.classification, 'Unproductive')
    assert.strictEqual(matchChannel.isStudy, false)
  })

  it('3. Prospective-Only Classification: Historical records before rule effectiveFrom remain unchanged', () => {
    youtubeClassificationService.setConsent('granted')

    const ruleEffectiveDate = '2026-11-25T10:00:00.000Z'
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'prospective_vid',
      title: 'Advanced Robotics',
      classification: 'Study',
      category: 'Study',
      isEnabled: true,
      effectiveFrom: ruleEffectiveDate,
    })

    const pastTimestamp = Date.parse('2026-11-24T15:00:00.000Z')
    const futureTimestamp = Date.parse('2026-11-25T14:00:00.000Z')

    // Querying past timestamp -> rule NOT applied (falls back to unclassified/website)
    const pastResolved = youtubeClassificationService.resolveVideoClassification(
      { videoId: 'prospective_vid' },
      pastTimestamp
    )
    assert.strictEqual(pastResolved.matchLevel, 'unclassified')
    assert.strictEqual(pastResolved.isStudy, false)

    // Querying future timestamp -> rule APPLIED
    const futureResolved = youtubeClassificationService.resolveVideoClassification(
      { videoId: 'prospective_vid' },
      futureTimestamp
    )
    assert.strictEqual(futureResolved.matchLevel, 'video')
    assert.strictEqual(futureResolved.isStudy, true)
  })

  it('4. Study Dashboard & Zero Double-Counting Integration: Credits Metric A and Metric C', () => {
    youtubeClassificationService.setConsent('granted')
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'studyLect01',
      title: 'Quantum Physics Lecture',
      classification: 'Study',
      category: 'Study',
      isEnabled: true,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    })

    const baseDate = '2026-11-25'
    const cycleConfig = { resetTime: '00:00', timezone: 'auto', weekStartDay: 'monday' as const }

    // 1 hour browser session with 30 min YouTube study video inside it
    const sessions: ActivitySession[] = [
      {
        id: 'browser_fg',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        startTime: `${baseDate}T10:00:00.000Z`,
        endTime: `${baseDate}T11:00:00.000Z`,
        durationSeconds: 3600,
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        source: 'desktop_agent',
      },
      {
        id: 'yt_study_video',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=studyLect01',
        startTime: `${baseDate}T10:15:00.000Z`,
        endTime: `${baseDate}T10:45:00.000Z`,
        durationSeconds: 1800,
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        source: 'browser_extension',
      },
    ]

    const result = calculateAuthoritativeStudyMetrics({
      trackingSessions: sessions,
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      cycleConfig,
      selectedDate: new Date(`${baseDate}T12:00:00.000Z`),
      period: 'day',
    })

    // Metric A (Study Resources Screen Time): Exactly 1800s (30m)
    assert.strictEqual(result.studyResourcesScreenSeconds, 1800)
    assert.strictEqual(result.studyResourcesScreenMinutes, 30)

    // Metric B (Manual Study Time): 0s
    assert.strictEqual(result.reviewedManualStudySeconds, 0)

    // Metric C (Total Study Time): Exactly 1800s (30m), NOT 3600 + 1800
    assert.strictEqual(result.totalStudySeconds, 1800)
    assert.strictEqual(result.totalStudyMinutes, 30)
  })

  it('5. Manual Session Review Deductions: Auto-deducts Unproductive YouTube intervals from stopwatch sessions', () => {
    youtubeClassificationService.setConsent('granted')
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'gameDist001',
      title: 'Gaming Highlights',
      classification: 'Unproductive',
      category: 'Entertainment',
      isEnabled: true,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    })

    const baseDate = '2026-11-25'
    const studySession: StudySession = {
      id: 'manual_session_1',
      title: 'Deep Focus Study Block',
      startTime: `${baseDate}T14:00:00.000Z`,
      endTime: `${baseDate}T15:00:00.000Z`,
      intendedDurationMinutes: 60,
      actualDurationMinutes: 60,
      status: 'pending',
      userId: 'u1',
      deviceId: 'd1',
      source: 'stopwatch',
    }

    const sessions: ActivitySession[] = [
      {
        id: 'browser_parent',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        startTime: `${baseDate}T14:00:00.000Z`,
        endTime: `${baseDate}T15:00:00.000Z`,
        durationSeconds: 3600,
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        source: 'desktop_agent',
      },
      {
        id: 'distraction_yt',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=gameDist001',
        startTime: `${baseDate}T14:10:00.000Z`,
        endTime: `${baseDate}T14:25:00.000Z`,
        durationSeconds: 900, // 15 minutes of distraction
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        source: 'browser_extension',
      },
    ]

    const studyResources: StudyResource[] = [
      {
        id: 'sr_brave',
        userId: 'u1',
        name: 'Brave',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Education',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
        deletedAt: null,
      },
    ]

    const review = calculateSessionReview({
      startTime: studySession.startTime,
      endTime: studySession.endTime,
      grossDurationSeconds: 3600,
      trackingSessions: sessions,
      idleSessions: [],
      studyResources,
    })

    // Verified study time should be 45 minutes (2700s) = 60m gross - 15m (900s) distraction
    assert.strictEqual(review.netContributionSeconds, 2700)
    assert.strictEqual(review.nonStudyAppSeconds, 900)
  })
})

