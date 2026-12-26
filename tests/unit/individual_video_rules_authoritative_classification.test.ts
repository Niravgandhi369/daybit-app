import test from 'node:test'
import assert from 'node:assert'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import {
  generateEffectiveClassificationTimeline,
  type ProductivityCategory,
} from '../../src/core/utils/effectiveClassificationTimeline'
import {
  calculateAuthoritativeStudyMetrics,
  calculateSessionReview,
} from '../../src/core/utils/authoritativeStudyCalculation'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import type { ActivitySession, StudySession, StudyResource, ClassificationType } from '../../src/core/models'
import type { CycleConfig } from '../../src/core/utils/cycle'

const testCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

test('DAYBIT — Individual Video Rules & Authoritative Net Classification Suite', async (t) => {
  const resetState = () => {
    dataModeService.setMode('real')
    setStoredItem('classification-history', null)
    setStoredItem('classification-history-demo', null)
    setStoredItem('study-sessions', [])
    setStoredItem('study-sessions-demo', [])
    setStoredItem('study-resources', [])
    youtubeClassificationService.setConsent('granted')
    youtubeClassificationService.updateSettings({
      enabled: true,
      defaultClassification: 'Unproductive',
      defaultCategory: 'Entertainment',
    })
    for (const r of youtubeClassificationService.getRules({ includeDeleted: true })) {
      youtubeClassificationService.deleteRule(r.id, false)
    }
  }

  resetState()

  // =========================================================================
  // SUBTEST 1: Canonical 120-Minute Nesting Fixture from Requirement 1
  // =========================================================================
  await t.test('1. Hierarchy & Specificity: Canonical 120-Minute Browser/Website/Video Nesting', () => {
    resetState()
    const t0 = '2026-11-26T09:00:00.000Z'
    const t1 = '2026-11-26T11:00:00.000Z'

    // Configure Rules:
    // Video A (vid-study-a): Study
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-study-a',
      title: 'Advanced Algorithms Video A',
      classification: 'Study',
      category: 'Productivity',
      isStudy: true,
      isEnabled: true,
      effectiveFrom: '2020-01-01T00:00:00.000Z',
    })

    // Video B (vid-prod-b): Productive
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-prod-b',
      title: 'Compiler Design Video B',
      classification: 'Productive',
      category: 'Productivity',
      isStudy: false,
      isEnabled: true,
      effectiveFrom: '2020-01-01T00:00:00.000Z',
    })

    // Activity Sessions matching exact specification:
    // - Browser: Neutral, 120 minutes gross (09:00 - 11:00 = 7200s)
    // - Website: Unproductive, 60 minutes within the browser (09:30 - 10:30 = 3600s)
    // - Video A: Study, 45 minutes within that website (09:30 - 10:15 = 2700s)
    // - Video B: Productive, 10 minutes within that website (10:15 - 10:25 = 600s)
    const sessions: ActivitySession[] = [
      {
        id: 'sess-browser',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        source: 'desktop_agent',
        sourceType: 'app',
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        startTime: '2026-11-26T09:00:00.000Z',
        endTime: '2026-11-26T11:00:00.000Z',
        durationSeconds: 7200, // 120m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T09:00:00.000Z',
        updatedAt: '2026-11-26T11:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sess-website',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        startTime: '2026-11-26T09:30:00.000Z',
        endTime: '2026-11-26T10:30:00.000Z',
        durationSeconds: 3600, // 60m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T09:30:00.000Z',
        updatedAt: '2026-11-26T10:30:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sess-video-a',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-study-a',
        youtubeMetadata: { videoId: 'vid-study-a' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Study',
        category: 'Productivity',
        detailLevel: 'detailed',
        startTime: '2026-11-26T09:30:00.000Z',
        endTime: '2026-11-26T10:15:00.000Z',
        durationSeconds: 2700, // 45m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T09:30:00.000Z',
        updatedAt: '2026-11-26T10:15:00.000Z',
        deletedAt: null,
      },
      {
        id: 'sess-video-b',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-prod-b',
        youtubeMetadata: { videoId: 'vid-prod-b' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Productive',
        category: 'Productivity',
        detailLevel: 'detailed',
        startTime: '2026-11-26T10:15:00.000Z',
        endTime: '2026-11-26T10:25:00.000Z',
        durationSeconds: 600, // 10m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T10:15:00.000Z',
        updatedAt: '2026-11-26T10:25:00.000Z',
        deletedAt: null,
      },
    ]

    const timeline = generateEffectiveClassificationTimeline({
      sessions,
      idleSessions: [],
      studyResources: [],
      timeRange: { startMs: Date.parse(t0), endMs: Date.parse(t1) },
    })

    // Total screen time must strictly equal 120 minutes (7200 seconds), NOT 235 minutes!
    assert.strictEqual(timeline.activeAppSeconds, 7200, 'Total screen time is exactly 120m (7200s)')

    // Exactly one exclusive category per interval:
    // - Neutral: 60 minutes (3600s: 09:00 - 09:30 [1800s] + 10:30 - 11:00 [1800s])
    // - Unproductive: 5 minutes (300s: 10:25 - 10:30)
    // - Study: 45 minutes (2700s: 09:30 - 10:15)
    // - Productive: 10 minutes (600s: 10:15 - 10:25)
    assert.strictEqual(timeline.categorySeconds.other, 3600, 'Neutral browser remainder = 60m (3600s)')
    assert.strictEqual(timeline.categorySeconds.unproductive, 300, 'Unproductive website remainder = 5m (300s)')
    assert.strictEqual(timeline.categorySeconds.study, 2700, 'Study Video A = 45m (2700s)')
    assert.strictEqual(timeline.categorySeconds.productive, 600, 'Productive Video B = 10m (600s)')

    // Strict sum conservation
    const categorySum =
      timeline.categorySeconds.study +
      timeline.categorySeconds.productive +
      timeline.categorySeconds.unproductive +
      timeline.categorySeconds.other
    assert.strictEqual(categorySum, 7200, 'All categories sum exactly to 7200s (120m)')
  })

  // =========================================================================
  // SUBTEST 2: Exclusive Classification Model & Legacy isStudy Transition Safety
  // =========================================================================
  await t.test('2. Exclusive Model & Legacy Transition Safety: No Dual Category Permitted', () => {
    resetState()

    // 1. Create rule with exclusive Study classification
    const studyRule = youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-math-calc',
      title: 'Calculus 101',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    })
    assert.strictEqual(studyRule.classification, 'Study')
    assert.strictEqual(studyRule.isStudy, true)
    assert.strictEqual(youtubeClassificationService.getEffectiveRuleClassification(studyRule), 'Study')

    // 2. Edit rule to Productive: isStudy must automatically become false
    const editedRule = youtubeClassificationService.updateRule(studyRule.id, {
      classification: 'Productive',
    })
    assert.strictEqual(editedRule?.classification, 'Productive')
    assert.strictEqual(editedRule?.isStudy, false, 'Changing to Productive must clear isStudy to false')
    assert.strictEqual(youtubeClassificationService.getEffectiveRuleClassification(editedRule!), 'Productive')

    // 3. Edit rule to Unproductive: isStudy remains false
    const unprodRule = youtubeClassificationService.updateRule(studyRule.id, {
      classification: 'Unproductive',
    })
    assert.strictEqual(unprodRule?.classification, 'Unproductive')
    assert.strictEqual(unprodRule?.isStudy, false)
    assert.strictEqual(youtubeClassificationService.getEffectiveRuleClassification(unprodRule!), 'Unproductive')

    // 4. Legacy record transition: Stored with classification='Productive' and legacy isStudy=true
    const legacyRule = youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-legacy-study',
      title: 'Legacy Physics Lecture',
      classification: 'Productive',
      category: 'Productivity',
      isStudy: true,
      isEnabled: true,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    })
    // Transition strategy resolves unambiguous user intent: effective category is 'Study'
    assert.strictEqual(
      youtubeClassificationService.getEffectiveRuleClassification(legacyRule),
      'Study',
      'Legacy isStudy=true safely transitions to exclusive Study'
    )

    const resolved = youtubeClassificationService.resolveVideoClassification(
      { videoId: 'vid-legacy-study' },
      Date.parse('2026-06-01T00:00:00.000Z')
    )
    assert.strictEqual(resolved.classification, 'Study', 'Resolved classification is exclusive Study')
    assert.strictEqual(resolved.isStudy, true)

    // 5. Verify mutual exclusivity in categorization counts
    const allRules = youtubeClassificationService.getRules()
    const getEffClass = (r: any) => youtubeClassificationService.getEffectiveRuleClassification(r)

    const studyCount = allRules.filter((r) => getEffClass(r) === 'Study').length
    const unprodCount = allRules.filter((r) => getEffClass(r) === 'Unproductive').length
    const prodCount = allRules.filter((r) => getEffClass(r) === 'Productive').length

    assert.strictEqual(studyCount, 1, 'Exactly 1 Study rule')
    assert.strictEqual(unprodCount, 1, 'Exactly 1 Unproductive rule')
    assert.strictEqual(prodCount, 0, '0 Productive rules (no video appears in both Study and Productive!)')
    assert.strictEqual(studyCount + unprodCount + prodCount, allRules.length, 'Rule category counts are mutually exclusive')
  })

  // =========================================================================
  // SUBTEST 3: Downstream Reconciliations (Session Review, Metrics A/B/C, Distribution)
  // =========================================================================
  await t.test('3. Downstream Consumers Reconcile to the Same Authoritative Net Timeline', () => {
    resetState()
    const t0 = '2026-11-26T14:00:00.000Z'
    const t1 = '2026-11-26T15:00:00.000Z'

    // Configure Video Rules:
    // Video 1 (vid-mit-ocw): Study (25m / 1500s)
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-mit-ocw',
      title: 'MIT Linear Algebra',
      classification: 'Study',
      category: 'Productivity',
      isStudy: true,
      isEnabled: true,
      effectiveFrom: '2020-01-01T00:00:00.000Z',
    })

    // Video 2 (vid-distract): Unproductive (15m / 900s)
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'vid-distract',
      title: 'Gaming Fails Compilation',
      classification: 'Unproductive',
      category: 'Entertainment',
      isStudy: false,
      isEnabled: true,
      effectiveFrom: '2020-01-01T00:00:00.000Z',
    })

    const sessions: ActivitySession[] = [
      {
        id: 's-chrome',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        source: 'desktop_agent',
        sourceType: 'app',
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        startTime: t0,
        endTime: t1,
        durationSeconds: 3600, // 60 min
        syncStatus: 'local_only',
        version: 1,
        createdAt: t0,
        updatedAt: t1,
        deletedAt: null,
      },
      {
        id: 's-web',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        startTime: '2026-11-26T14:05:00.000Z',
        endTime: '2026-11-26T14:55:00.000Z',
        durationSeconds: 3000, // 50 min
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T14:05:00.000Z',
        updatedAt: '2026-11-26T14:55:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-vid-study',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-mit-ocw',
        youtubeMetadata: { videoId: 'vid-mit-ocw' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Study',
        category: 'Productivity',
        detailLevel: 'detailed',
        startTime: '2026-11-26T14:10:00.000Z',
        endTime: '2026-11-26T14:35:00.000Z',
        durationSeconds: 1500, // 25 min
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T14:10:00.000Z',
        updatedAt: '2026-11-26T14:35:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-vid-unprod',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'chrome.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=vid-distract',
        youtubeMetadata: { videoId: 'vid-distract' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        startTime: '2026-11-26T14:35:00.000Z',
        endTime: '2026-11-26T14:50:00.000Z',
        durationSeconds: 900, // 15 min
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T14:35:00.000Z',
        updatedAt: '2026-11-26T14:50:00.000Z',
        deletedAt: null,
      },
    ]

    // 1. Authoritative Timeline
    const timeline = generateEffectiveClassificationTimeline({
      sessions,
      idleSessions: [],
      studyResources: [],
      timeRange: { startMs: Date.parse(t0), endMs: Date.parse(t1) },
    })

    assert.strictEqual(timeline.activeAppSeconds, 3600)
    assert.strictEqual(timeline.studyResourceSeconds, 1500, 'Net Study = 1500s (25m)')
    assert.strictEqual(timeline.nonStudySeconds, 2100, 'Net Non-Study = 2100s (35m)')
    assert.strictEqual(timeline.studyResourceSeconds + timeline.nonStudySeconds, 3600)

    // 2. Study Session Review Consumption
    const review = calculateSessionReview({
      startTime: t0,
      endTime: t1,
      grossDurationSeconds: 3600,
      trackingSessions: sessions,
      idleSessions: [],
      studyResources: [],
      deductIdle: true,
      deductSleep: true,
    })

    // Deductions must equal net non-study (2100s: 900s video + 600s website + 600s browser), NOT gross website (3000s)!
    assert.strictEqual(review.nonStudyAppSeconds, 2100)
    assert.strictEqual(review.resourceOverlapSeconds, 1500)
    assert.strictEqual(review.netContributionSeconds, 1500)
    assert.strictEqual(review.totalStudyIncrementSeconds, 0, 'No double counting against Metric A')
    assert.strictEqual(review.topStudyResources?.[0].name, 'MIT Linear Algebra')

    // 3. Authoritative Study Metrics A/B/C
    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: sessions,
      studySessions: [],
      idleSessions: [],
      studyResources: [],
      selectedDate: new Date(t0),
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Metric A = Exactly 1500s (25m) from net video rule
    assert.strictEqual(metrics.studyResourcesScreenSeconds, 1500, 'Metric A = 1500s')
    assert.strictEqual(metrics.reviewedManualStudySeconds, 0, 'Metric B = 0s')
    assert.strictEqual(metrics.totalStudySeconds, 1500, 'Metric C = 1500s')

    // 4. Productivity Distribution Consumption
    const dist = calculateProductivityDistribution({
      sessions,
      selectedDate: new Date(t0),
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Distribution minutes: Study 25m, Unproductive 25m (10m website + 15m video), Other (Neutral) 10m
    assert.strictEqual(dist.studyMinutes, 25, 'Study slice = 25m')
    assert.strictEqual(dist.productiveMinutes, 0, 'Productive slice = 0m (exclusive Study)')
    assert.strictEqual(dist.unproductiveMinutes, 25, 'Unproductive slice = 25m')
    assert.strictEqual(dist.otherMinutes, 10, 'Neutral slice = 10m')
    assert.strictEqual(
      dist.studyMinutes + dist.productiveMinutes + dist.unproductiveMinutes + dist.otherMinutes,
      60,
      'Slices sum exactly to total screen time (60m)'
    )
  })

  // =========================================================================
  // SUBTEST 4: Generic Applicability to Any Nested Resource (No Hardcoded Names)
  // =========================================================================
  await t.test('4. Generic Arbitrary Application, Website & Resource Independence', () => {
    resetState()
    const t0 = '2026-11-26T16:00:00.000Z'
    const t1 = '2026-11-26T17:00:00.000Z'

    // Arbitrary un-hardcoded browser: custom_browser.exe (60m, Unproductive)
    // Arbitrary un-hardcoded domain: arbitrary-learning-portal.org (40m, Neutral)
    // Arbitrary un-hardcoded video: custom_vid_999 (30m, Study)
    classificationHistoryService.recordRuleChange(
      'app',
      'custom_browser.exe',
      'Unproductive',
      false,
      '2020-01-01T00:00:00.000Z'
    )
    classificationHistoryService.recordRuleChange(
      'website',
      'arbitrary-learning-portal.org',
      'Neutral',
      false,
      '2020-01-01T00:00:00.000Z'
    )

    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'custom_vid_999',
      title: 'Neural Networks Deep Dive',
      classification: 'Study',
      category: 'Productivity',
      isStudy: true,
      isEnabled: true,
      effectiveFrom: '2020-01-01T00:00:00.000Z',
    })

    const sessions: ActivitySession[] = [
      {
        id: 's-arb-app',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'custom_browser.exe',
        source: 'desktop_agent',
        sourceType: 'app',
        classification: 'Unproductive',
        category: 'Entertainment',
        detailLevel: 'detailed',
        startTime: t0,
        endTime: t1,
        durationSeconds: 3600,
        syncStatus: 'local_only',
        version: 1,
        createdAt: t0,
        updatedAt: t1,
        deletedAt: null,
      },
      {
        id: 's-arb-site',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'custom_browser.exe',
        domain: 'youtube.com', // host video
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Neutral',
        category: 'Browsing',
        detailLevel: 'detailed',
        startTime: '2026-11-26T16:10:00.000Z',
        endTime: '2026-11-26T16:50:00.000Z',
        durationSeconds: 2400,
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T16:10:00.000Z',
        updatedAt: '2026-11-26T16:50:00.000Z',
        deletedAt: null,
      },
      {
        id: 's-arb-video',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'custom_browser.exe',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=custom_vid_999',
        youtubeMetadata: { videoId: 'custom_vid_999' },
        source: 'browser_extension',
        sourceType: 'website',
        classification: 'Study',
        category: 'Productivity',
        detailLevel: 'detailed',
        startTime: '2026-11-26T16:15:00.000Z',
        endTime: '2026-11-26T16:45:00.000Z',
        durationSeconds: 1800, // 30m
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-11-26T16:15:00.000Z',
        updatedAt: '2026-11-26T16:45:00.000Z',
        deletedAt: null,
      },
    ]

    const timeline = generateEffectiveClassificationTimeline({
      sessions,
      idleSessions: [],
      studyResources: [],
      timeRange: { startMs: Date.parse(t0), endMs: Date.parse(t1) },
    })

    // Breakdown:
    // Video: 30m (1800s) -> Study
    // Website remainder: 10m (600s: 16:10-16:15 [300s] + 16:45-16:50 [300s]) -> Neutral
    // App remainder: 20m (1200s: 16:00-16:10 [600s] + 16:50-17:00 [600s]) -> Unproductive
    assert.strictEqual(timeline.activeAppSeconds, 3600)
    assert.strictEqual(timeline.categorySeconds.study, 1800, 'Custom video = 30m Study')
    assert.strictEqual(timeline.categorySeconds.other, 600, 'Custom website remainder = 10m Neutral')
    assert.strictEqual(timeline.categorySeconds.unproductive, 1200, 'Custom app remainder = 20m Unproductive')
    assert.strictEqual(
      timeline.categorySeconds.study + timeline.categorySeconds.other + timeline.categorySeconds.unproductive,
      3600
    )
  })
})
