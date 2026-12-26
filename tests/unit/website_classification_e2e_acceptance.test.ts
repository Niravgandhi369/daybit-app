import test from 'node:test'
import assert from 'node:assert/strict'
import { classificationService } from '../../src/core/services/mock/mockClassificationService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import { targetsMatch, isTargetStudyResource } from '../../src/core/utils/targetAliases'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import type { ClassificationType, ActivitySession, WebsiteUsageSummary } from '../../src/core/models'
import { calculateAuthoritativeStudyMetrics } from '../../src/core/utils/authoritativeStudyCalculation'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'

test('DAYBIT — Website Classification & Exclusive Accounting E2E Acceptance Suite', async (t) => {
  // Helper to simulate WebsiteUsagePage enrichedWebsites resolution
  const getRenderedSite = (domain: string, summaries: WebsiteUsageSummary[] = []) => {
    const cleanDomain = domain.toLowerCase().trim()
    const allClassifications = classificationService.getItems()
    const studyResources = studyService.getResources()
    const studyEnabledNames = new Set(
      studyResources.filter((r) => r.isStudyEnabled && !r.deletedAt).map((r) => r.name.toLowerCase().trim())
    )

    const sum = summaries.find((s) => targetsMatch(s.domain, cleanDomain))
    const userItem = allClassifications.find((item) => targetsMatch(item.name, cleanDomain))
    const isStudy = userItem?.category === 'Study' || 
                    Boolean(userItem?.isStudy) || 
                    isTargetStudyResource(studyEnabledNames, cleanDomain)
    const effectiveClassification = (
      isStudy ? 'Study' : (userItem ? userItem.category : (sum?.classification || 'Neutral'))
    ) as ClassificationType
    const selectValue = isStudy || effectiveClassification === 'Study' ? 'Study' : effectiveClassification

    return {
      domain,
      userItem,
      isStudy,
      effectiveClassification,
      selectValue,
    }
  }

  // Setup Real Mode
  dataModeService.setMode('real')
  setStoredItem('classification-overrides', {})
  setStoredItem('classification-study-designations', {})
  setStoredItem('classification-history', null)
  setStoredItem('study-resources', [])

  await t.test('1. youtube.com transitions cleanly through all supported categories', () => {
    const domain = 'youtube.com'

    // A. Transition to Study
    classificationService.updateCategory(domain, 'Study')
    let res = getRenderedSite(domain)
    assert.equal(res.selectValue, 'Study', 'youtube.com renders Study when selected')
    assert.equal(res.isStudy, true, 'isStudy is true')

    // B. Transition to Productive (The reported regression bug!)
    classificationService.updateCategory(domain, 'Productive')
    res = getRenderedSite(domain)
    assert.equal(res.selectValue, 'Productive', 'youtube.com successfully changes to Productive!')
    assert.equal(res.isStudy, false, 'isStudy is de-allocated when changing to Productive')
    assert.equal(res.effectiveClassification, 'Productive')

    // C. Transition to Unproductive
    classificationService.updateCategory(domain, 'Unproductive')
    res = getRenderedSite(domain)
    assert.equal(res.selectValue, 'Unproductive', 'youtube.com successfully changes to Unproductive!')
    assert.equal(res.isStudy, false)
    assert.equal(res.effectiveClassification, 'Unproductive')

    // D. Transition to Neutral
    classificationService.updateCategory(domain, 'Neutral')
    res = getRenderedSite(domain)
    assert.equal(res.selectValue, 'Neutral', 'youtube.com successfully changes to Neutral!')
    assert.equal(res.isStudy, false)
    assert.equal(res.effectiveClassification, 'Neutral')

    // E. Transition to Ambiguous
    classificationService.updateCategory(domain, 'Ambiguous')
    res = getRenderedSite(domain)
    assert.equal(res.selectValue, 'Ambiguous', 'youtube.com successfully changes to Ambiguous!')
    assert.equal(res.isStudy, false)
    assert.equal(res.effectiveClassification, 'Ambiguous')

    // F. Transition to Undefined
    classificationService.updateCategory(domain, 'Undefined')
    res = getRenderedSite(domain)
    assert.equal(res.selectValue, 'Undefined', 'youtube.com successfully changes to Undefined!')
    assert.equal(res.isStudy, false)
    assert.equal(res.effectiveClassification, 'Undefined')
  })

  await t.test('2. Two arbitrary unrelated domains transition through all categories', () => {
    const domains = ['wikipedia.org', 'emergent.sh']
    const categories: ClassificationType[] = ['Study', 'Productive', 'Unproductive', 'Neutral', 'Ambiguous', 'Undefined']

    for (const dom of domains) {
      for (const cat of categories) {
        classificationService.updateCategory(dom, cat)
        const res = getRenderedSite(dom)
        assert.equal(res.selectValue, cat, `${dom} cleanly transitions to ${cat}`)
        assert.equal(res.effectiveClassification, cat, `${dom} effectiveClassification is ${cat}`)
      }
    }
  })

  await t.test('3. Rule persistence survives simulated application restart / reload', async () => {
    // Save rule for a new domain
    const domain = 'khanacademy.org'
    classificationService.updateCategory(domain, 'Productive')

    // Simulate reload by calling initialize()
    await classificationService.initialize()

    const res = getRenderedSite(domain)
    assert.equal(res.selectValue, 'Productive', 'khanacademy.org Productive classification persists after reload')
  })

  await t.test('4. Specific YouTube video rule overrides general website classification', () => {
    // 1. youtube.com general classification is Unproductive
    classificationService.updateCategory('youtube.com', 'Unproductive')

    // Explicitly grant YouTube tracking consent and enable rules
    youtubeClassificationService.clearAllRules()
    youtubeClassificationService.setConsent('granted')

    // 2. Add specific Video rule for educational video (Study)
    const videoId = 'dQw4w9WgXcQ'
    const now = Date.now()
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: videoId,
      classification: 'Study',
      isStudy: true,
      title: 'Advanced Calculus Lecture 1',
      effectiveFrom: new Date(now - 1000).toISOString(),
    })

    // Resolve classification for matching video
    const resolvedVideo = youtubeClassificationService.resolveVideoClassification({
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
    }, now)

    assert.equal(resolvedVideo.isStudy, true, 'Specific video rule overrides parent domain')
    assert.equal(resolvedVideo.classification, 'Study', 'Effective classification is Study')
    assert.equal(resolvedVideo.matchLevel, 'video', 'Precedence is exact video match')

    // Resolve classification for non-matching video on youtube.com
    const nonMatching = youtubeClassificationService.resolveVideoClassification({
      videoId: 'other123456',
      url: 'https://www.youtube.com/watch?v=other123456',
    }, now)
    assert.equal(nonMatching.isStudy, false, 'Non-matching video follows domain classification')
    assert.equal(nonMatching.classification, 'Unproductive', 'Falls back to website rule')
  })

  await t.test('5. Net-time accounting: 120m Browser, 60m Website, 45m Study Video, 10m Productive Video', () => {
    // Browser: 120m (08:00 to 10:00) -> Parent: Neutral
    // Website: 60m (08:30 to 09:30) -> Website: Unproductive
    // Child Video 1: 45m (08:30 to 09:15) -> Study Video
    // Child Video 2: 10m (09:15 to 09:25) -> Productive Video
    // Unmatched Website interval: 5m (09:25 to 09:30) -> Unproductive
    // Remaining Browser intervals: 60m (08:00 to 08:30 and 09:30 to 10:00) -> Neutral

    const t0 = new Date('2026-11-26T08:00:00.000Z').getTime()
    const tBrowserEnd = new Date('2026-11-26T10:00:00.000Z').getTime()
    const tWebStart = new Date('2026-11-26T08:30:00.000Z').getTime()
    const tWebEnd = new Date('2026-11-26T09:30:00.000Z').getTime()
    const tVid1End = new Date('2026-11-26T09:15:00.000Z').getTime()
    const tVid2End = new Date('2026-11-26T09:25:00.000Z').getTime()

    // Reset rules and enable tracking
    classificationHistoryService.clearHistory()
    setStoredItem('study-resources', [])
    youtubeClassificationService.clearAllRules()
    youtubeClassificationService.setConsent('granted')

    // Rules
    classificationHistoryService.recordRuleChange('app', 'Brave', 'Neutral', false, t0)
    classificationHistoryService.recordRuleChange('website', 'youtube.com', 'Unproductive', false, t0)
    classificationHistoryService.recordRuleChange('study', 'youtube.com', 'Unproductive', false, t0)

    const vid1Id = 'vidStudy123'
    const vid2Id = 'vidProd1234'
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: vid1Id,
      classification: 'Study',
      isStudy: true,
      title: 'Study Lecture',
      effectiveFrom: new Date(t0).toISOString(),
    })
    youtubeClassificationService.addRule({
      ruleType: 'video',
      targetId: vid2Id,
      classification: 'Productive',
      isStudy: false,
      title: 'Productive Tutorial',
      effectiveFrom: new Date(t0).toISOString(),
    })

    const sessions: ActivitySession[] = [
      // Browser parent app
      {
        id: 'sess-browser',
        userId: 'usr-local-demo',
        deviceId: 'dev-desktop-local',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Brave',
        startTime: new Date(t0).toISOString(),
        endTime: new Date(tBrowserEnd).toISOString(),
        durationSeconds: 120 * 60,
        detailLevel: 'detailed',
        classification: 'Neutral',
        category: 'Browsing',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date(t0).toISOString(),
        updatedAt: new Date(tBrowserEnd).toISOString(),
        deletedAt: null,
      },
      // Video 1 (Study: 45 min)
      {
        id: 'sess-vid1',
        userId: 'usr-local-demo',
        deviceId: 'dev-desktop-local',
        source: 'browser_extension',
        sourceType: 'website',
        appName: 'Brave',
        domain: 'youtube.com',
        url: `https://www.youtube.com/watch?v=${vid1Id}`,
        startTime: new Date(tWebStart).toISOString(),
        endTime: new Date(tVid1End).toISOString(),
        durationSeconds: 45 * 60,
        detailLevel: 'detailed',
        classification: 'Study',
        category: 'Education',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date(tWebStart).toISOString(),
        updatedAt: new Date(tVid1End).toISOString(),
        deletedAt: null,
      },
      // Video 2 (Productive: 10 min)
      {
        id: 'sess-vid2',
        userId: 'usr-local-demo',
        deviceId: 'dev-desktop-local',
        source: 'browser_extension',
        sourceType: 'website',
        appName: 'Brave',
        domain: 'youtube.com',
        url: `https://www.youtube.com/watch?v=${vid2Id}`,
        startTime: new Date(tVid1End).toISOString(),
        endTime: new Date(tVid2End).toISOString(),
        durationSeconds: 10 * 60,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date(tVid1End).toISOString(),
        updatedAt: new Date(tVid2End).toISOString(),
        deletedAt: null,
      },
      // Remaining Website (Unproductive: 5 min)
      {
        id: 'sess-web-unproductive',
        userId: 'usr-local-demo',
        deviceId: 'dev-desktop-local',
        source: 'browser_extension',
        sourceType: 'website',
        appName: 'Brave',
        domain: 'youtube.com',
        url: 'https://www.youtube.com/feed/trending',
        startTime: new Date(tVid2End).toISOString(),
        endTime: new Date(tWebEnd).toISOString(),
        durationSeconds: 5 * 60,
        detailLevel: 'detailed',
        classification: 'Unproductive',
        category: 'Entertainment',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date(tVid2End).toISOString(),
        updatedAt: new Date(tWebEnd).toISOString(),
        deletedAt: null,
      },
    ]

    const testCycleConfig = { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' as const }

    // Calculate Authoritative Study Metrics
    const studyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: sessions,
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      cycleConfig: testCycleConfig,
      selectedDate: new Date(t0),
      period: 'Daily',
    })

    // Metric A should receive exactly 45 minutes from the Study video
    assert.equal(studyMetrics.studyResourcesScreenMinutes, 45, 'Metric A receives exactly 45m from Study video')

    // Calculate Productivity Distribution across the 120-minute interval
    const dist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources: [],
      overrides: {},
      selectedDate: new Date(t0),
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Invariant: Total classified minutes must strictly equal 120 minutes
    assert.equal(dist.totalMinutes, 120, 'Zero double counting: mutually exclusive net intervals sum to exactly 120m')
    assert.equal(dist.studyMinutes, 45, 'Study video = 45m')
    assert.equal(dist.productiveMinutes, 10, 'Productive video = 10m')
    assert.equal(dist.unproductiveMinutes, 5, 'Unproductive website slice = 5m')
    assert.equal(dist.otherMinutes, 60, 'Remaining parent browser = 60m')
    assert.equal(
      dist.studyMinutes + dist.productiveMinutes + dist.unproductiveMinutes + dist.otherMinutes,
      120,
      'Constituents sum exactly to 120m total'
    )
  })
})
