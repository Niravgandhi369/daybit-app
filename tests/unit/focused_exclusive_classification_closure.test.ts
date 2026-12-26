import test from 'node:test'
import assert from 'node:assert/strict'
import {
  youtubeClassificationService,
  getEffectiveRuleClassification,
} from '../../src/core/services/youtubeClassificationService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { generateEffectiveClassificationTimeline } from '../../src/core/utils/effectiveClassificationTimeline'
import { calculateAuthoritativeStudyMetrics } from '../../src/core/utils/authoritativeStudyCalculation'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import type { YouTubeRule } from '../../src/core/models/youtubeClassification.model'
import type { ActivitySession } from '../../src/core/models'
import type { CycleConfig } from '../../src/core/utils/cycle'

import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'

const testCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

test('DAYBIT — Focused Exclusive Classification Contract Closure Suite', async (t) => {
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

  // 1. UI-to-Rule-Store Flow: Exclusive Category Assignment & Synchronized isStudy
  await t.test('1. UI-to-Rule-Store Flow: Exclusive Category Selection & Auto-Synchronized Storage', () => {
    resetState()
    // A. Add rule with exclusive 'Study' category (matching single UI selector)
    const ruleStudy = youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'focusvid001',
      title: 'Advanced Linear Algebra',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: '2026-11-26T10:00:00.000Z',
    })

    assert.strictEqual(ruleStudy.classification, 'Study', 'Rule stored with classification="Study"')
    assert.strictEqual(ruleStudy.isStudy, true, 'isStudy automatically synchronized to true for Study')
    assert.strictEqual(youtubeClassificationService.getEffectiveRuleClassification(ruleStudy), 'Study')

    // B. Inline / Modal Update: Change to 'Productive' (single selector change)
    const updatedProd = youtubeClassificationService.updateRule(ruleStudy.id, {
      classification: 'Productive',
    })

    assert.ok(updatedProd)
    assert.strictEqual(updatedProd.classification, 'Productive', 'Classification updated to Productive')
    assert.strictEqual(updatedProd.isStudy, false, 'isStudy automatically cleared to false on Productive')
    assert.strictEqual(youtubeClassificationService.getEffectiveRuleClassification(updatedProd), 'Productive')

    // C. Change to 'Unproductive'
    const updatedUnprod = youtubeClassificationService.updateRule(ruleStudy.id, {
      classification: 'Unproductive',
    })

    assert.ok(updatedUnprod)
    assert.strictEqual(updatedUnprod.classification, 'Unproductive')
    assert.strictEqual(updatedUnprod.isStudy, false, 'isStudy remains false on Unproductive')
    assert.strictEqual(youtubeClassificationService.getEffectiveRuleClassification(updatedUnprod), 'Unproductive')

    // D. Change back to 'Study'
    const updatedBackToStudy = youtubeClassificationService.updateRule(ruleStudy.id, {
      classification: 'Study',
    })

    assert.ok(updatedBackToStudy)
    assert.strictEqual(updatedBackToStudy.classification, 'Study')
    assert.strictEqual(updatedBackToStudy.isStudy, true, 'isStudy synchronized back to true')
    assert.strictEqual(youtubeClassificationService.getEffectiveRuleClassification(updatedBackToStudy), 'Study')
  })

  // 2. Legacy Dual-Property Rule Interpretation: Merely Backward-Compatible Storage, Zero Conflicting Effect
  await t.test('2. Legacy Dual-Property Rule: Interpreted As Exclusive Study Without Conflicting Output', () => {
    resetState()
    // Simulating a legacy pre-existing rule in storage with classification: 'Productive' and isStudy: true
    const legacyRule: YouTubeRule = {
      id: 'ytr_legacy_dual_001',
      ruleType: 'video',
      targetId: 'legacyvid99',
      title: 'Legacy MIT OCW Lecture',
      classification: 'Productive', // Old dual property representation
      category: 'Productivity',
      isStudy: true, // Old independent flag
      isEnabled: true,
      isDeleted: false,
      effectiveFrom: '2026-11-26T08:00:00.000Z',
      effectiveTo: null,
      createdAt: '2026-11-26T08:00:00.000Z',
      updatedAt: '2026-11-26T08:00:00.000Z',
    }

    setStoredItem('youtube-rules', [legacyRule])
    classificationHistoryService.recordRuleChange(
      'website',
      'youtube:legacyvid99',
      'Productive',
      true,
      '2026-11-26T08:00:00.000Z'
    )
    classificationHistoryService.recordRuleChange(
      'study',
      'youtube:legacyvid99',
      'Productive',
      true,
      '2026-11-26T08:00:00.000Z'
    )

    // A. Helper resolution
    const effectiveCategory = getEffectiveRuleClassification(legacyRule)
    assert.strictEqual(effectiveCategory, 'Study', 'Effective category resolves strictly to exclusive Study')

    // B. Direct Video Classification Resolution
    const resolved = youtubeClassificationService.resolveVideoClassification(
      { videoId: 'legacyvid99' },
      new Date('2026-11-26T09:00:00.000Z').getTime()
    )

    assert.strictEqual(resolved.classification, 'Study', 'Legacy rule resolves to exclusive Study classification')
    assert.strictEqual(resolved.isStudy, true, 'isStudy is true')
    assert.strictEqual(resolved.matchLevel, 'video')

    // C. Effective Classification Timeline Resolution
    const tStart = '2026-11-26T10:00:00.000Z'
    const tEnd = '2026-11-26T10:30:00.000Z'
    const sessions: ActivitySession[] = [
      {
        id: 'sess-browser',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        source: 'desktop_agent',
        sourceType: 'app',
        category: 'Browsing',
        detailLevel: 'detailed',
        startTime: tStart,
        endTime: tEnd,
        durationSeconds: 1800,
        classification: 'Neutral',
        syncStatus: 'local_only',
        version: 1,
        createdAt: tStart,
        updatedAt: tEnd,
        deletedAt: null,
      },
      {
        id: 'sess-video-legacy',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Brave',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=legacyvid99',
        source: 'browser_extension',
        sourceType: 'website',
        category: 'Productivity',
        detailLevel: 'detailed',
        startTime: tStart,
        endTime: tEnd,
        durationSeconds: 1800,
        classification: 'Productive', // Old session classification
        syncStatus: 'local_only',
        version: 1,
        createdAt: tStart,
        updatedAt: tEnd,
        deletedAt: null,
      },
    ]

    const timeline = generateEffectiveClassificationTimeline({
      sessions,
      idleSessions: [],
      studyResources: [],
      timeRange: { startMs: Date.parse(tStart), endMs: Date.parse(tEnd) },
    })

    // Assert that the video interval has category: 'study' and classification: 'Study'
    assert.strictEqual(timeline.intervals.length, 1)
    const videoInterval = timeline.intervals[0]
    assert.strictEqual(videoInterval.category, 'study', 'Category must be strictly study')
    assert.strictEqual(videoInterval.classification, 'Study', 'Classification must be strictly Study')
    assert.strictEqual(videoInterval.isStudy, true)
    assert.strictEqual(timeline.studyResourceSeconds, 1800)
    assert.strictEqual(timeline.nonStudySeconds, 0, 'No non-study time leaked')
  })

  // 3. Consistency across App, Website, Playlist, Channel, and Individual Video
  await t.test('3. Consistency across App, Website, Playlist, Channel, and Individual Video', () => {
    resetState()
    const queryTime = new Date('2026-11-26T11:00:00.000Z').getTime()

    // A. Playlist Rule
    const playlistRule = youtubeClassificationService.addRule({
      ruleType: 'playlist',
      targetId: 'PL0011223344',
      title: 'Calculus Course',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: '2026-11-26T10:00:00.000Z',
    })
    const resolvedPlaylist = youtubeClassificationService.resolveVideoClassification(
      { playlistId: 'PL0011223344' },
      queryTime
    )
    assert.strictEqual(resolvedPlaylist.classification, 'Study')
    assert.strictEqual(resolvedPlaylist.isStudy, true)
    assert.strictEqual(resolvedPlaylist.matchLevel, 'playlist')

    // B. Channel Rule
    const channelRule = youtubeClassificationService.addRule({
      ruleType: 'channel',
      targetId: 'khanacademy',
      title: 'Khan Academy',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: '2026-11-26T10:00:00.000Z',
    })
    const resolvedChannel = youtubeClassificationService.resolveVideoClassification(
      { channelId: 'khanacademy' },
      queryTime
    )
    assert.strictEqual(resolvedChannel.classification, 'Study')
    assert.strictEqual(resolvedChannel.isStudy, true)
    assert.strictEqual(resolvedChannel.matchLevel, 'channel')

    // C. App Rule in classificationHistoryService
    classificationHistoryService.recordRuleChange('app', 'CodeStudio', 'Study', true, '2026-11-26T10:00:00.000Z')
    const appEffective = classificationHistoryService.getEffectiveClassification('CodeStudio', queryTime)
    assert.strictEqual(appEffective, 'Study', 'App rule resolves to exclusive Study')

    // D. Website Rule in classificationHistoryService
    classificationHistoryService.recordRuleChange('website', 'learnplatform.org', 'Study', true, '2026-11-26T10:00:00.000Z')
    const webEffective = classificationHistoryService.getEffectiveClassification('learnplatform.org', queryTime)
    assert.strictEqual(webEffective, 'Study', 'Website rule resolves to exclusive Study')
  })

  // 4. Downstream Calculations Reconcile to Exactly One Category per Interval
  await t.test('4. Downstream Calculations Reconcile to Exactly One Category per Interval', () => {
    resetState()
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: 'focusvid001',
      title: 'Advanced Linear Algebra',
      classification: 'Study',
      category: 'Productivity',
      isEnabled: true,
      effectiveFrom: '2026-11-26T10:00:00.000Z',
    })

    const t0 = '2026-11-26T14:00:00.000Z'
    const t1 = '2026-11-26T15:00:00.000Z' // 60 min

    // 60m Browser (Neutral) with 30m Video (Study) and 30m Website (Unproductive)
    const sessions: ActivitySession[] = [
      {
        id: 's-browser-60',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Edge',
        source: 'desktop_agent',
        sourceType: 'app',
        category: 'Browsing',
        detailLevel: 'detailed',
        startTime: t0,
        endTime: t1,
        durationSeconds: 3600,
        classification: 'Neutral',
        syncStatus: 'local_only',
        version: 1,
        createdAt: t0,
        updatedAt: t1,
        deletedAt: null,
      },
      {
        id: 's-web-30',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Edge',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/watch?v=focusvid001', // Rule: Study
        source: 'browser_extension',
        sourceType: 'website',
        category: 'Productivity',
        detailLevel: 'detailed',
        startTime: '2026-11-26T14:00:00.000Z',
        endTime: '2026-11-26T14:30:00.000Z',
        durationSeconds: 1800,
        classification: 'Productive', // Old session label overridden by rule
        syncStatus: 'local_only',
        version: 1,
        createdAt: t0,
        updatedAt: t1,
        deletedAt: null,
      },
      {
        id: 's-web-unprod',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Edge',
        domain: 'reddit.com',
        source: 'browser_extension',
        sourceType: 'website',
        category: 'Entertainment',
        detailLevel: 'detailed',
        startTime: '2026-11-26T14:30:00.000Z',
        endTime: '2026-11-26T15:00:00.000Z',
        durationSeconds: 1800,
        classification: 'Unproductive',
        syncStatus: 'local_only',
        version: 1,
        createdAt: t0,
        updatedAt: t1,
        deletedAt: null,
      },
    ]

    // 1. Productivity Distribution
    const dist = calculateProductivityDistribution({
      sessions,
      selectedDate: new Date(t0),
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(dist.studyMinutes, 30, 'Study = 30m')
    assert.strictEqual(dist.productiveMinutes, 0, 'Productive = 0m (Study is exclusive)')
    assert.strictEqual(dist.unproductiveMinutes, 30, 'Unproductive = 30m')
    assert.strictEqual(dist.otherMinutes, 0, 'Neutral remainder = 0m (fully covered)')
    assert.strictEqual(dist.studyMinutes + dist.productiveMinutes + dist.unproductiveMinutes + dist.otherMinutes, 60)

    // 2. Authoritative Study Metrics
    const metrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: sessions,
      studySessions: [],
      idleSessions: [],
      studyResources: [],
      selectedDate: new Date(t0),
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(metrics.studyResourcesScreenSeconds, 1800, 'Metric A = 1800s (30m)')
    assert.strictEqual(metrics.reviewedManualStudySeconds, 0, 'Metric B = 0s')
    assert.strictEqual(metrics.totalStudySeconds, 1800, 'Metric C = 1800s')
  })
})
