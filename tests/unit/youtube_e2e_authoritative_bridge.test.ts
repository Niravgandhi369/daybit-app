import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import {
  calculateAuthoritativeStudyMetrics,
  calculateSessionReview,
} from '../../src/core/utils/authoritativeStudyCalculation'
import { getPeriodCycleBounds } from '../../src/core/utils/cycle'
import { getSessionsForDatePeriod } from '../../src/core/services/mock/mockTrackingService'
import type { ActivitySession, StudyResource } from '../../src/core/models'

describe('DAYBIT — YouTube Classification End-to-End Authoritative Bridge Acceptance', () => {
  const VIDEO_1_ID = 'dQw4w9WgXcQ'
  const VIDEO_2_ID = '3jZwtZ0hC-U'

  beforeEach(async () => {
    // 1. Establish affirmative consent and enabled tracking
    youtubeClassificationService.setConsent('granted')
    youtubeClassificationService.updateSettings({
      enabled: true,
      defaultClassification: 'Unproductive',
      defaultCategory: 'Entertainment',
    })

    // Clean existing test rules
    const existing = youtubeClassificationService.getRules({ includeDeleted: true })
    for (const r of existing) {
      youtubeClassificationService.deleteRule(r.id, false)
      await storageAdapter.softDelete('classification_rules', r.id).catch(() => { })
    }
  })

  it('verifies complete lifecycle: Add, Storage Bridge, Decoupled Study, Prospective Edit, Disable, Soft-Delete & Incognito', async () => {
    const t0 = '2026-11-26T10:00:00.000Z'
    const t0Ms = Date.parse(t0)

    // =========================================================================
    // 1. SELECT / ENTER VIDEOS & PERSIST TO AUTHORITATIVE STORAGE ADAPTER
    // =========================================================================
    // Video 1: Productive, Study = false
    const rule1 = youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: VIDEO_1_ID,
      title: 'Advanced TypeScript Systems',
      classification: 'Productive',
      category: 'Productivity',
      isStudy: false,
      isEnabled: true,
      effectiveFrom: t0,
    })

    // Video 2: Exclusive Study classification
    const rule2 = youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: VIDEO_2_ID,
      title: 'Acoustic Lo-Fi Study Stream',
      classification: 'Study',
      category: 'Productivity',
      isStudy: true,
      isEnabled: true,
      effectiveFrom: t0,
    })

    assert.strictEqual(rule1.classification, 'Productive')
    assert.strictEqual(rule1.isStudy, false)
    assert.strictEqual(rule2.classification, 'Study')
    assert.strictEqual(rule2.isStudy, true)

    // Allow async storageAdapter bridge microtasks/promises to settle
    await new Promise((r) => setTimeout(r, 20))
    // Verify rules genuinely reached storageAdapter under 'classification_rules'
    const storedRules = await storageAdapter.query('classification_rules')
    const storedRule1 = storedRules.find((r) => r.matchPattern === `youtube:${VIDEO_1_ID}`)
    const storedRule2 = storedRules.find((r) => r.matchPattern === `youtube:${VIDEO_2_ID}`)

    assert.ok(storedRule1, 'Rule 1 must be bridged to storageAdapter classification_rules')
    assert.strictEqual(storedRule1.classification, 'Productive')
    assert.strictEqual(storedRule1.category, 'Productivity')
    assert.strictEqual(storedRule1.isStudy, false)
    assert.strictEqual(storedRule1.priority, 5)

    assert.ok(storedRule2, 'Rule 2 must be bridged to storageAdapter classification_rules')
    assert.strictEqual(storedRule2.classification, 'Study')
    assert.strictEqual(storedRule2.category, 'Productivity')
    assert.strictEqual(storedRule2.isStudy, true)

    // =========================================================================
    // 2. SUBSEQUENT BROWSER/NATIVE TRACKING RESOLUTION
    // =========================================================================
    const obsTime1 = Date.parse('2026-11-26T10:15:00.000Z')
    const res1 = youtubeClassificationService.resolveVideoClassification(
      { videoId: VIDEO_1_ID },
      obsTime1
    )
    assert.strictEqual(res1.matchLevel, 'video')
    assert.strictEqual(res1.classification, 'Productive')
    assert.strictEqual(res1.category, 'Productivity')
    assert.strictEqual(res1.isStudy, false)

    const res2 = youtubeClassificationService.resolveVideoClassification(
      { videoId: VIDEO_2_ID },
      obsTime1
    )
    assert.strictEqual(res2.matchLevel, 'video')
    assert.strictEqual(res2.classification, 'Study')
    assert.strictEqual(res2.category, 'Productivity')
    assert.strictEqual(res2.isStudy, true)

    // =========================================================================
    // 3. AUTHORITATIVE STUDY & PRODUCTIVITY CALCULATIONS
    // =========================================================================
    const cycleDate = new Date('2026-11-26T12:00:00.000Z')
    const cycleConfig = {
      resetTime: '00:00',
      timezone: 'UTC',
      weekStartDay: 'monday' as const,
      cycleResetTime: '00:00',
      cycleTimezone: 'UTC',
      enableCycleView: true,
      cycleType: '24h' as const,
    }

    const browserAppSession: ActivitySession = {
      id: 'sess_browser_fg',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      source: 'desktop_agent',
      sourceType: 'app',
      appName: 'Google Chrome',
      startTime: '2026-11-26T10:00:00.000Z',
      endTime: '2026-11-26T11:00:00.000Z',
      durationSeconds: 3600,
      detailLevel: 'app',
      classification: 'Neutral',
      category: 'Browsing',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-26T10:00:00.000Z',
      updatedAt: '2026-11-26T11:00:00.000Z',
      deletedAt: null,
    }

    // Video 1 session (Productive, Non-Study: 10:00 - 10:20, 1200s)
    const video1Session: ActivitySession = {
      id: 'sess_video_1',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      source: 'browser_extension',
      sourceType: 'website',
      appName: 'Google Chrome',
      domain: 'youtube.com',
      url: `https://www.youtube.com/watch?v=${VIDEO_1_ID}`,
      startTime: '2026-11-26T10:00:00.000Z',
      endTime: '2026-11-26T10:20:00.000Z',
      durationSeconds: 1200,
      classification: 'Productive',
      category: 'Productivity',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-26T10:00:00.000Z',
      updatedAt: '2026-11-26T10:20:00.000Z',
      deletedAt: null,
    }

    // Video 2 session (Unproductive, Study: 10:20 - 10:50, 1800s)
    const video2Session: ActivitySession = {
      id: 'sess_video_2',
      userId: 'usr_local_default',
      deviceId: 'dev_desktop_local',
      source: 'browser_extension',
      sourceType: 'website',
      appName: 'Google Chrome',
      domain: 'youtube.com',
      url: `https://www.youtube.com/watch?v=${VIDEO_2_ID}`,
      startTime: '2026-11-26T10:20:00.000Z',
      endTime: '2026-11-26T10:50:00.000Z',
      durationSeconds: 1800,
      classification: 'Unproductive',
      category: 'Entertainment',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-26T10:20:00.000Z',
      updatedAt: '2026-11-26T10:50:00.000Z',
      deletedAt: null,
    }

    const studyResources: StudyResource[] = []

    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: [browserAppSession, video1Session, video2Session],
      studySessions: [],
      studyResources,
      idleSessions: [],
      cycleConfig,
      selectedDate: cycleDate,
      period: 'Daily',
    })

    // Metric A must include Video 2 duration (1800s = 30m), but NOT Video 1 (Productive non-study)
    assert.strictEqual(
      metrics.studyResourcesScreenSeconds,
      1800,
      `Metric A must credit exactly 1800s for Video 2 Study session. Got: ${metrics.studyResourcesScreenSeconds}`
    )
    assert.strictEqual(metrics.totalStudySeconds, 1800)

    // =========================================================================
    // 4. PROSPECTIVE UPDATE & AUDIT INTEGRITY (No retro-altering)
    // =========================================================================
    const tUpdate = '2026-11-26T11:00:00.000Z'
    const tUpdateMs = Date.parse(tUpdate)

    // Update Video 1 to Study prospectively from tUpdate
    const updatedRule1 = youtubeClassificationService.updateRule(rule1.id, {
      classification: 'Study',
      category: 'Productivity',
      isStudy: true,
      effectiveFrom: tUpdate,
    })
    assert.strictEqual(updatedRule1?.classification, 'Study')
    assert.strictEqual(updatedRule1?.isStudy, true)

    // Observation before update retains historical Productive, isStudy = false
    const pastObs = youtubeClassificationService.resolveVideoClassification(
      { videoId: VIDEO_1_ID },
      obsTime1
    )
    assert.strictEqual(pastObs.classification, 'Productive', 'Historical classification must be preserved')
    assert.strictEqual(pastObs.isStudy, false, 'Historical non-study must be preserved')

    // Future observation after update receives new Study
    const futureObs = youtubeClassificationService.resolveVideoClassification(
      { videoId: VIDEO_1_ID },
      Date.parse('2026-11-26T11:30:00.000Z')
    )
    assert.strictEqual(futureObs.classification, 'Study', 'Future observation adopts new classification')
    assert.strictEqual(futureObs.isStudy, true, 'Future observation adopts new Study designation')

    // =========================================================================
    // 5. DISABLE RULE & FALLBACK LEVEL RESOLUTION
    // =========================================================================
    youtubeClassificationService.updateRule(rule2.id, {
      isEnabled: false,
      effectiveFrom: '2026-11-26T11:20:00.000Z',
    })
    const res2Disabled = youtubeClassificationService.resolveVideoClassification(
      { videoId: VIDEO_2_ID },
      Date.parse('2026-11-26T11:30:00.000Z')
    )
    // Disabled rule falls back to default unclassified
    assert.strictEqual(res2Disabled.matchLevel, 'unclassified')
    assert.strictEqual(res2Disabled.classification, 'Unproductive')

    // Check fallback description
    const fallbackInfo = youtubeClassificationService.getEffectiveFallback('video', VIDEO_2_ID)
    assert.ok(fallbackInfo.description.includes('Default YouTube fallback'))

    // Re-enable rule
    youtubeClassificationService.updateRule(rule2.id, {
      isEnabled: true,
      effectiveFrom: '2026-11-26T11:25:00.000Z',
    })
    const res2Reenabled = youtubeClassificationService.resolveVideoClassification(
      { videoId: VIDEO_2_ID },
      Date.parse('2026-11-26T11:30:00.000Z')
    )
    assert.strictEqual(res2Reenabled.matchLevel, 'video')
    assert.strictEqual(res2Reenabled.classification, 'Study')

    // =========================================================================
    // 6. SOFT-DELETE (TOMBSTONE AUDIT PRESERVATION)
    // =========================================================================
    youtubeClassificationService.deleteRule(rule2.id, true)
    const activeRules = youtubeClassificationService.getRules()
    assert.ok(!activeRules.some((r) => r.id === rule2.id), 'Active rules must not list soft-deleted rule')

    const allRules = youtubeClassificationService.getRules({ includeDeleted: true })
    const deletedRule = allRules.find((r) => r.id === rule2.id)
    assert.ok(deletedRule, 'Soft-deleted rule must remain in tombstone audit history')
    assert.strictEqual(deletedRule.isDeleted, true)
    assert.ok(deletedRule.effectiveTo, 'effectiveTo must be set on deletion')

    // Verify soft-deletion mirrored to storageAdapter
    await youtubeClassificationService.flushPersistence()
    const storageRule2 = await storageAdapter.getById('classification_rules', rule2.id)
    assert.ok(storageRule2, 'Tombstone must exist in storageAdapter')
    assert.ok(storageRule2.deletedAt !== null, 'deletedAt must be set in storageAdapter')

    // =========================================================================
    // 7. PRIVACY CONSENT & INCOGNITO SUPPRESSION (FAIL-CLOSED)
    // =========================================================================
    // Case A: Incognito tab suppresses video rule and fails closed to domain
    const incognitoRes = youtubeClassificationService.resolveVideoClassification(
      { videoId: VIDEO_1_ID },
      Date.parse('2026-11-26T11:45:00.000Z'),
      { isIncognito: true }
    )
    assert.notStrictEqual(incognitoRes.matchLevel, 'video', 'Incognito must NEVER match video rule')
    assert.strictEqual(incognitoRes.matchLevel, 'unclassified')

    // Case B: Revoked consent suppresses video tracking entirely
    youtubeClassificationService.setConsent('revoked')
    const revokedRes = youtubeClassificationService.resolveVideoClassification(
      { videoId: VIDEO_1_ID },
      Date.parse('2026-11-26T11:50:00.000Z')
    )
    assert.notStrictEqual(revokedRes.matchLevel, 'video', 'Revoked consent must NEVER match video rule')
    assert.strictEqual(revokedRes.matchLevel, 'unclassified')
  })
})
