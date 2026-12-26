import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { parseYouTubeUrl, isValidYouTubeVideoId } from '../../src/core/utils/youtubeParser'
import { youtubeClassificationService } from '../../src/core/services/youtubeClassificationService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { calculateAuthoritativeStudyMetrics, calculateSessionReview } from '../../src/core/utils/authoritativeStudyCalculation'
import type { ActivitySession, StudyResource } from '../../src/core/models'

describe('DAYBIT — YouTube Video Classification Management Workflow', () => {
  beforeEach(() => {
    youtubeClassificationService.setConsent('granted')
    youtubeClassificationService.updateSettings({
      enabled: true,
      defaultClassification: 'Unproductive',
      defaultCategory: 'Entertainment',
    })
    // Clear all rules (hard delete for clean test harness)
    const existingRules = youtubeClassificationService.getRules({ includeDeleted: true })
    for (const r of existingRules) {
      youtubeClassificationService.deleteRule(r.id, false)
    }
  })

  describe('1. Video URL Validation & Stable Identifier Extraction', () => {
    it('accepts raw 11-character video IDs and canonical URLs across all YouTube variants', () => {
      const validIds = ['dQw4w9WgXcQ', '3jZwtZ0hC-U', 'o-YBDTqX_ZU', '1234567890_']
      for (const id of validIds) {
        assert.strictEqual(isValidYouTubeVideoId(id), true, `Expected ${id} to be valid 11-char ID`)
      }

      const invalidIds = ['short', 'toolongvideoid123', 'invalid@char', '', '   ']
      for (const id of invalidIds) {
        assert.strictEqual(isValidYouTubeVideoId(id), false, `Expected ${id} to be invalid`)
      }

      // Check URL variants
      const watchUrl = parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s')
      assert.strictEqual(watchUrl?.videoId, 'dQw4w9WgXcQ')

      const shortUrl = parseYouTubeUrl('https://youtu.be/dQw4w9WgXcQ?si=tracker')
      assert.strictEqual(shortUrl?.videoId, 'dQw4w9WgXcQ')

      const shortsUrl = parseYouTubeUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')
      assert.strictEqual(shortsUrl?.videoId, 'dQw4w9WgXcQ')
      assert.strictEqual(shortsUrl?.isShort, true)

      const embedUrl = parseYouTubeUrl('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
      assert.strictEqual(embedUrl?.videoId, 'dQw4w9WgXcQ')
    })

    it('rejects non-video URLs and external malicious links cleanly', () => {
      assert.strictEqual(parseYouTubeUrl('https://vimeo.com/123456789'), null)
      assert.strictEqual(parseYouTubeUrl('https://google.com/search?q=youtube'), null)
      assert.strictEqual(parseYouTubeUrl('https://www.youtube.com/results?search_query=daybit'), null)
      assert.strictEqual(parseYouTubeUrl('javascript:alert(1)'), null)
    })
  })

  describe('2. Independent Study Designation & Productivity Decoupling', () => {
    it('allows designating Study Resource independently of Productivity (Study is decoupled)', () => {
      // Case A: Productive video that is NOT designated for Study
      const codeVideo = youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'codeVid1234',
        title: 'React Performance Tuning',
        classification: 'Productive',
        category: 'Productivity',
        isStudy: false,
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      assert.strictEqual(codeVideo.classification, 'Productive')
      assert.strictEqual(codeVideo.isStudy, false)

      const resA = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'codeVid1234' },
        Date.parse('2026-06-01T00:00:00.000Z')
      )
      assert.strictEqual(resA.classification, 'Productive')
      assert.strictEqual(resA.isStudy, false, 'Productive video must not automatically be Study')

      // Case B: Exclusive Study video rule
      const lectureVideo = youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'lectVid5678',
        title: 'Philosophy Documentary',
        classification: 'Study',
        category: 'Productivity',
        isStudy: true,
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      assert.strictEqual(lectureVideo.classification, 'Study')
      assert.strictEqual(lectureVideo.isStudy, true)

      const resB = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'lectVid5678' },
        Date.parse('2026-06-01T00:00:00.000Z')
      )
      assert.strictEqual(resB.classification, 'Study', 'Classification is exclusive Study')
      assert.strictEqual(resB.isStudy, true, 'Designated as Study Resource')

      // Case C: Legacy record safety & transition (isStudy: true transitions to exclusive Study)
      const legacyVideo = youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'legacyVid123',
        title: 'Legacy Video Rule',
        classification: 'Productive',
        category: 'Productivity',
        isStudy: true,
        isEnabled: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      const resC = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'legacyVid123' },
        Date.parse('2026-06-01T00:00:00.000Z')
      )
      assert.strictEqual(resC.classification, 'Study', 'Legacy isStudy=true transitions safely to exclusive Study')
      assert.strictEqual(resC.isStudy, true)
    })
  })

  describe('3. Rule Management: Update, Enable/Disable, Soft-Delete & Fallback', () => {
    it('supports inline editing, toggle enabling/disabling, and tombstone soft-deletion with fallback', () => {
      const nowMs = Date.parse('2026-11-25T12:00:00.000Z')

      // 1. Add rule
      const rule = youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'toggVid9999',
        title: 'Initial Title',
        classification: 'Study',
        category: 'Productivity',
        isStudy: true,
        isEnabled: true,
        effectiveFrom: '2026-11-25T10:00:00.000Z',
      })

      // 2. Edit rule (prospective from 11:00Z, preserving pre-11:00Z Study history)
      const updated = youtubeClassificationService.updateRule(rule.id, {
        title: 'Updated Title',
        classification: 'Neutral',
        isStudy: false,
        effectiveFrom: '2026-11-25T11:00:00.000Z',
      })
      assert.strictEqual(updated?.title, 'Updated Title')
      assert.strictEqual(updated?.classification, 'Neutral')
      assert.strictEqual(updated?.isStudy, false)
      const beforeEdit = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'toggVid9999' },
        Date.parse('2026-11-25T10:30:00.000Z')
      )
      assert.strictEqual(beforeEdit.classification, 'Study', 'Historical interval before edit stays Study')

      // 3. Toggle Disabled (isEnabled: false) prospectively before nowMs
      youtubeClassificationService.updateRule(rule.id, {
        isEnabled: false,
        effectiveFrom: '2026-11-25T11:30:00.000Z',
      })
      const resDisabled = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'toggVid9999' },
        nowMs
      )
      // When disabled, video rule does not apply; falls back to domain or default
      assert.strictEqual(resDisabled.matchLevel, 'unclassified')
      assert.strictEqual(resDisabled.classification, 'Unproductive', 'Falls back to default unclassified')

      // 4. Re-enable prospectively before nowMs
      youtubeClassificationService.updateRule(rule.id, {
        isEnabled: true,
        effectiveFrom: '2026-11-25T11:45:00.000Z',
      })
      const resReenabled = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'toggVid9999' },
        nowMs
      )
      assert.strictEqual(resReenabled.matchLevel, 'video')
      assert.strictEqual(resReenabled.classification, 'Neutral')

      // 5. Check effective fallback helper
      const fallback = youtubeClassificationService.getEffectiveFallback('video', 'toggVid9999', nowMs)
      assert.ok(fallback.description.length > 0)
      assert.strictEqual(fallback.classification, 'Unproductive')

      // 6. Soft Delete (tombstone)
      const deleteSuccess = youtubeClassificationService.deleteRule(rule.id, true)
      assert.strictEqual(deleteSuccess, true)

      // Active rules list should no longer show the deleted rule
      const activeRules = youtubeClassificationService.getRules()
      assert.strictEqual(activeRules.some((r) => r.id === rule.id), false)

      // Historical rule list retains it with isDeleted: true and effectiveTo set
      const allRules = youtubeClassificationService.getRules({ includeDeleted: true })
      const deletedRule = allRules.find((r) => r.id === rule.id)
      assert.strictEqual(deletedRule?.isDeleted, true)
      assert.ok(deletedRule?.effectiveTo, 'Tombstone must set effectiveTo')
    })
  })

  describe('4. Prospective Enforcement & Historical Audit Preservation', () => {
    it('applies rules strictly prospectively: past intervals remain conserved', () => {
      const pastTimestamp = Date.parse('2026-11-20T10:00:00.000Z')
      const ruleCreationTimestamp = '2026-11-25T00:00:00.000Z'
      const futureTimestamp = Date.parse('2026-11-25T14:00:00.000Z')

      // User creates a rule on Nov 25
      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: 'prospVid001',
        title: 'New Math Channel Video',
        classification: 'Study',
        category: 'Productivity',
        isStudy: true,
        isEnabled: true,
        effectiveFrom: ruleCreationTimestamp,
      })

      // Query at Nov 20 (before rule creation): rule was NOT effective yet!
      const pastResolution = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'prospVid001' },
        pastTimestamp
      )
      assert.strictEqual(
        pastResolution.matchLevel,
        'unclassified',
        'Historical session before rule was created must not be altered'
      )
      assert.strictEqual(pastResolution.isStudy, false)

      // Query at Nov 25 14:00 (after rule creation): rule is active!
      const futureResolution = youtubeClassificationService.resolveVideoClassification(
        { videoId: 'prospVid001' },
        futureTimestamp
      )
      assert.strictEqual(futureResolution.matchLevel, 'video')
      assert.strictEqual(futureResolution.classification, 'Study')
      assert.strictEqual(futureResolution.isStudy, true)
    })
  })

  describe('5. Study Accounting Integration (Metric A & Metric C)', () => {
    it('seamlessly credits Study videos toward Authoritative Study Time and Session Review', () => {
      const baseDate = '2026-11-25'
      const studyVideoId = 'studyVidMIT'

      youtubeClassificationService.addRule({
        ruleType: 'video',
        targetId: studyVideoId,
        title: 'MIT OCW Lecture',
        classification: 'Study',
        category: 'Productivity',
        isStudy: true,
        isEnabled: true,
        effectiveFrom: `${baseDate}T00:00:00.000Z`,
      })

      const trackingSessions: ActivitySession[] = [
        {
          id: 'sess_chrome_parent',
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
          id: 'sess_mit_video',
          userId: 'u1',
          deviceId: 'd1',
          source: 'browser_extension',
          sourceType: 'website',
          appName: 'Google Chrome',
          domain: 'youtube.com',
          url: `https://www.youtube.com/watch?v=${studyVideoId}`,
          startTime: `${baseDate}T10:00:00.000Z`,
          endTime: `${baseDate}T10:45:00.000Z`,
          durationSeconds: 2700,
          detailLevel: 'detailed',
          classification: 'Productive',
          category: 'Productivity',
          syncStatus: 'local_only',
          version: 1,
          createdAt: `${baseDate}T10:00:00.000Z`,
          updatedAt: `${baseDate}T10:45:00.000Z`,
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

      const cycleConfig = { resetTime: '00:00', timezone: 'auto', weekStartDay: 'monday' as const }
      const selectedDate = new Date(`${baseDate}T12:00:00.000Z`)

      // Metric A & C calculation
      const metrics = calculateAuthoritativeStudyMetrics({
        trackingSessions,
        studySessions: [],
        studyResources,
        idleSessions: [],
        cycleConfig,
        selectedDate,
        period: 'Daily',
      })

      assert.ok(metrics.studyResourcesScreenSeconds >= 2700, 'Metric A must include study video duration')
      assert.ok(metrics.totalStudySeconds >= 2700, 'Metric C must include study video duration')

      // Session review
      const review = calculateSessionReview({
        startTime: `${baseDate}T10:00:00.000Z`,
        endTime: `${baseDate}T11:00:00.000Z`,
        grossDurationSeconds: 3600,
        trackingSessions,
        idleSessions: [],
        studyResources,
      })

      assert.strictEqual(review.nonStudyAppSeconds, 0, 'No non-study deductions for study video')
      assert.strictEqual(review.netContributionSeconds, 3600, 'Full net contribution credited')
    })
  })
})
