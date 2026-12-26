import { test } from 'node:test'
import assert from 'node:assert'
import {
  classificationHistoryService,
  MockClassificationHistoryService,
} from '../../src/core/services/classificationHistoryService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import { calculateScreenTimeAccounting } from '../../src/core/utils/screenTimeAccounting'
import type { ActivitySession, CycleConfig, StudyResource, StudySession } from '../../src/core/models'
import { getStoredItem, setStoredItem } from '../../src/core/utils/storage'

const testCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

const testDate = new Date('2026-11-22T12:00:00.000Z')

test('DAYBIT — Prospective-Only Classification History Suite', async (t) => {
  // Helper to reset history service for clean testing
  const resetTestHistory = () => {
    dataModeService.setMode('real')
    setStoredItem('classification-history', null)
    setStoredItem('classification-history-demo', null)
    setStoredItem('classification-overrides', {})
    setStoredItem('classification-overrides-demo', {})
    setStoredItem('classification-overrides-backup-pre-prospective', null)
    setStoredItem('classification-overrides-backup-pre-prospective-demo', null)
    ;(classificationHistoryService as any).cachedHistory = null
    ;(classificationHistoryService as any).isInitialized = false
  }

  await t.test('1. Baseline Migration: creates non-destructive backup and seeds epoch 1970 baseline', () => {
    resetTestHistory()
    // Simulate pre-existing legacy overrides
    setStoredItem('classification-overrides', {
      'LegacyApp': 'Productive',
      'legacy.com': 'Unproductive',
    })

    // Trigger migration
    classificationHistoryService.initializeMigrationBaseline()

    // Verify backup was made
    const backup = getStoredItem<{ timestamp: string; overrides: Record<string, string> }>(
      'classification-overrides-backup-pre-prospective',
      { timestamp: '', overrides: {} }
    )
    assert.ok(backup && backup.overrides, 'Backup object was created')
    assert.strictEqual(backup.overrides['LegacyApp'], 'Productive')
    assert.strictEqual(backup.overrides['legacy.com'], 'Unproductive')

    // Verify epoch baseline rules
    const history = classificationHistoryService.getHistory()
    assert.strictEqual(history.length, 2)

    const legacyAppEntry = history.find((e) => e.targetName === 'legacyapp')
    assert.ok(legacyAppEntry, 'Legacy app rule was migrated')
    assert.strictEqual(legacyAppEntry.effectiveFrom, '1970-01-01T00:00:00.000Z')
    assert.strictEqual(legacyAppEntry.effectiveTo, null)
    assert.strictEqual(legacyAppEntry.classification, 'Productive')
    assert.strictEqual(legacyAppEntry.isDeleted, false)

    const legacyWebEntry = history.find((e) => e.targetName === 'legacy.com')
    assert.ok(legacyWebEntry, 'Legacy website rule was migrated')
    assert.strictEqual(legacyWebEntry.effectiveFrom, '1970-01-01T00:00:00.000Z')
    assert.strictEqual(legacyWebEntry.classification, 'Unproductive')
  })

  await t.test('2. Prospective App Reclassification: past activity retains old category, future gets new', () => {
    resetTestHistory()

    const tChange = new Date('2026-11-22T12:00:00.000Z').getTime()
    const tChangeIso = new Date(tChange).toISOString()

    // Step 1: Initial rule at 09:00 - VSCode is Productive
    classificationHistoryService.recordRuleChange(
      'app',
      'Code.exe',
      'Productive',
      false,
      '2026-11-22T09:00:00.000Z'
    )

    // Step 2: At 12:00, user designates VSCode as Study
    classificationHistoryService.recordRuleChange(
      'study',
      'Code.exe',
      'Productive',
      true,
      tChangeIso
    )

    // Create session 1: Morning 10:00 - 11:00 (before change)
    const morningSession: ActivitySession = {
      id: 'sess-morning',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Code.exe',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Productive',
      category: 'Development',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-22T11:00:00.000Z',
      deletedAt: null,
    }

    // Create session 2: Afternoon 13:00 - 14:00 (after change)
    const afternoonSession: ActivitySession = {
      id: 'sess-afternoon',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Code.exe',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T13:00:00.000Z',
      endTime: '2026-11-22T14:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Productive',
      category: 'Development',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T13:00:00.000Z',
      updatedAt: '2026-11-22T14:00:00.000Z',
      deletedAt: null,
    }

    const result = calculateProductivityDistribution({
      sessions: [morningSession, afternoonSession],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Morning must be Productive (60m), Afternoon must be Study (60m)
    assert.strictEqual(result.totalMinutes, 120, 'Total minutes conserved')
    assert.strictEqual(result.productiveMinutes, 60, 'Past activity remains Productive')
    assert.strictEqual(result.studyMinutes, 60, 'Prospective activity becomes Study')
    assert.strictEqual(result.unproductiveMinutes, 0)
    assert.strictEqual(result.otherMinutes, 0)
  })

  await t.test('3. Session Crossing Boundary: exactly splits session into distinct classifications without time drift', () => {
    resetTestHistory()

    const tChange = new Date('2026-11-22T12:00:00.000Z').getTime()
    const tChangeIso = new Date(tChange).toISOString()

    // Rule: App is Productive before 12:00, then Unproductive from 12:00 onward
    classificationHistoryService.recordRuleChange(
      'app',
      'GameOrTool.exe',
      'Productive',
      false,
      '2026-11-22T08:00:00.000Z'
    )
    classificationHistoryService.recordRuleChange(
      'app',
      'GameOrTool.exe',
      'Unproductive',
      false,
      tChangeIso
    )

    // Continuous session spanning 11:30 to 12:30 (1 hour total)
    const spanningSession: ActivitySession = {
      id: 'sess-spanning',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'GameOrTool.exe',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T11:30:00.000Z',
      endTime: '2026-11-22T12:30:00.000Z',
      durationSeconds: 3600,
      classification: 'Productive',
      category: 'Productivity',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:30:00.000Z',
      updatedAt: '2026-11-22T12:30:00.000Z',
      deletedAt: null,
    }

    const result = calculateProductivityDistribution({
      sessions: [spanningSession],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Exactly 30 min before boundary (Productive) and 30 min after boundary (Unproductive)
    assert.strictEqual(result.totalMinutes, 60, 'Conservation of exact 60m session duration')
    assert.strictEqual(result.productiveMinutes, 30, 'Segment 11:30-12:00 is Productive')
    assert.strictEqual(result.unproductiveMinutes, 30, 'Segment 12:00-12:30 is Unproductive')
    assert.strictEqual(result.studyMinutes, 0)
    assert.strictEqual(result.otherMinutes, 0)
  })

  await t.test('4. Removing Application Classification: earlier activity preserved; subsequent activity falls back', () => {
    resetTestHistory()

    const tDeleteIso = '2026-11-22T12:00:00.000Z'

    // Initial rule: CustomTool.exe is Productive
    classificationHistoryService.recordRuleChange(
      'app',
      'CustomTool.exe',
      'Productive',
      false,
      '2026-11-22T08:00:00.000Z'
    )

    // User removes classification rule at 12:00 -> tombstone
    classificationHistoryService.recordRuleDeletion(
      'app',
      'CustomTool.exe',
      tDeleteIso
    )

    const morningSession: ActivitySession = {
      id: 's-m',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'CustomTool.exe',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Productive',
      category: 'Utilities',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-22T11:00:00.000Z',
      deletedAt: null,
    }

    const afternoonSession: ActivitySession = {
      id: 's-a',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'CustomTool.exe',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T13:00:00.000Z',
      endTime: '2026-11-22T14:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Neutral', // unclassified fallback
      category: 'Utilities',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T13:00:00.000Z',
      updatedAt: '2026-11-22T14:00:00.000Z',
      deletedAt: null,
    }

    const result = calculateProductivityDistribution({
      sessions: [morningSession, afternoonSession],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(result.totalMinutes, 120)
    assert.strictEqual(result.productiveMinutes, 60, 'Morning remains Productive under prior rule')
    assert.strictEqual(result.otherMinutes, 60, 'Afternoon falls back to Other/Neutral after deletion')
  })

  await t.test('5. Removing Website Classification: earlier activity preserved; subsequent inherits parent browser', () => {
    resetTestHistory()

    const tDeleteIso = '2026-11-22T12:00:00.000Z'

    // Parent browser Chrome is Productive throughout
    classificationHistoryService.recordRuleChange(
      'app',
      'Google Chrome',
      'Productive',
      false,
      '2026-11-22T08:00:00.000Z'
    )

    // Domain reddit.com was Unproductive until 12:00
    classificationHistoryService.recordRuleChange(
      'website',
      'reddit.com',
      'Unproductive',
      false,
      '2026-11-22T08:00:00.000Z'
    )

    // User removes reddit.com override at 12:00
    classificationHistoryService.recordRuleDeletion(
      'website',
      'reddit.com',
      tDeleteIso
    )

    // Chrome app session 10:00 - 14:00 (4 hours)
    const chromeSession: ActivitySession = {
      id: 's-chrome',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Google Chrome',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T14:00:00.000Z',
      durationSeconds: 14400,
      classification: 'Productive',
      category: 'Browsing',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-22T14:00:00.000Z',
      deletedAt: null,
    }

    // Morning reddit: 10:30 - 11:30 (1 hour)
    const morningReddit: ActivitySession = {
      id: 's-w1',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Google Chrome',
      sourceType: 'website',
      source: 'browser_extension',
      domain: 'reddit.com',
      startTime: '2026-11-22T10:30:00.000Z',
      endTime: '2026-11-22T11:30:00.000Z',
      durationSeconds: 3600,
      classification: 'Unproductive',
      category: 'Entertainment',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:30:00.000Z',
      updatedAt: '2026-11-22T11:30:00.000Z',
      deletedAt: null,
    }

    // Afternoon reddit: 12:30 - 13:30 (1 hour)
    const afternoonReddit: ActivitySession = {
      id: 's-w2',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Google Chrome',
      sourceType: 'website',
      source: 'browser_extension',
      domain: 'reddit.com',
      startTime: '2026-11-22T12:30:00.000Z',
      endTime: '2026-11-22T13:30:00.000Z',
      durationSeconds: 3600,
      classification: 'Undefined',
      category: 'Entertainment',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T12:30:00.000Z',
      updatedAt: '2026-11-22T13:30:00.000Z',
      deletedAt: null,
    }

    const result = calculateProductivityDistribution({
      sessions: [chromeSession, morningReddit, afternoonReddit],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Total active browser time: 4 hours (240 min)
    // Morning reddit (10:30-11:30): 60 min Unproductive
    // Afternoon reddit (12:30-13:30): 60 min inherits Chrome (Productive)
    // Remaining Chrome (10:00-10:30, 11:30-12:30, 13:30-14:00): 120 min Productive
    // Total Productive = 120 + 60 = 180 min
    // Total Unproductive = 60 min
    assert.strictEqual(result.totalMinutes, 240, 'Total Screen Time invariant conserved')
    assert.strictEqual(result.unproductiveMinutes, 60, 'Morning reddit preserved as Unproductive')
    assert.strictEqual(result.productiveMinutes, 180, 'Afternoon reddit inherits Chrome Productive')
  })

  await t.test('6. Invariant Check: Total Screen Time is untouched by classification edits', () => {
    resetTestHistory()

    const session: ActivitySession = {
      id: 's-tst',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Figma',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:30:00.000Z',
      durationSeconds: 5400, // 90 min
      classification: 'Productive',
      category: 'Design',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-22T11:30:00.000Z',
      deletedAt: null,
    }

    const stBefore = calculateScreenTimeAccounting({
      sessions: [session],
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Reclassify Figma to Unproductive
    classificationHistoryService.recordRuleChange('app', 'Figma', 'Unproductive', false)

    const stAfter = calculateScreenTimeAccounting({
      sessions: [session],
      idleSessions: [],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(stBefore.totalScreenTimeMinutes, 90)
    assert.strictEqual(stAfter.totalScreenTimeMinutes, 90)
    assert.strictEqual(stBefore.totalScreenTimeMinutes, stAfter.totalScreenTimeMinutes)
  })

  await t.test('7. Durable Persistence & Tombstones: survives simulated restart with append-only integrity', () => {
    resetTestHistory()

    // 1. Initial rule
    classificationHistoryService.recordRuleChange(
      'app',
      'TestApp',
      'Productive',
      false,
      '2026-11-22T08:00:00.000Z'
    )

    // 2. Modify rule
    classificationHistoryService.recordRuleChange(
      'app',
      'TestApp',
      'Unproductive',
      false,
      '2026-11-22T10:00:00.000Z'
    )

    // 3. Delete rule
    classificationHistoryService.recordRuleDeletion(
      'app',
      'TestApp',
      '2026-11-22T12:00:00.000Z'
    )

    // Simulate app restart by clearing in-memory cache
    ;(classificationHistoryService as any).cachedHistory = null

    // Query across timelines
    const ruleAt0900 = classificationHistoryService.getEffectiveRule(
      'app',
      'TestApp',
      new Date('2026-11-22T09:00:00.000Z').getTime()
    )
    assert.ok(ruleAt0900)
    assert.strictEqual(ruleAt0900.classification, 'Productive')

    const ruleAt1100 = classificationHistoryService.getEffectiveRule(
      'app',
      'TestApp',
      new Date('2026-11-22T11:00:00.000Z').getTime()
    )
    assert.ok(ruleAt1100)
    assert.strictEqual(ruleAt1100.classification, 'Unproductive')

    const ruleAt1300 = classificationHistoryService.getEffectiveRule(
      'app',
      'TestApp',
      new Date('2026-11-22T13:00:00.000Z').getTime()
    )
    assert.ok(ruleAt1300)
    assert.strictEqual(ruleAt1300.isDeleted, true, 'Tombstone returned for post-deletion query')

    // History log length must be exactly 3 entries (append-only)
    const history = classificationHistoryService.getHistory()
    assert.strictEqual(history.length, 3, 'Zero destructive overwrites in history table')
  })

  await t.test('8. Live Notification: rule change triggers subscriber notification without app restart', () => {
    resetTestHistory()
    classificationHistoryService.initializeMigrationBaseline()

    let notifiedCount = 0
    const unsub = classificationHistoryService.subscribe(() => {
      notifiedCount++
    })

    classificationHistoryService.recordRuleChange('app', 'LiveApp', 'Productive', false)
    assert.strictEqual(notifiedCount, 1, 'First change notified')

    classificationHistoryService.recordRuleDeletion('app', 'LiveApp')
    assert.strictEqual(notifiedCount, 2, 'Tombstone deletion notified')

    unsub()
    classificationHistoryService.recordRuleChange('app', 'LiveApp', 'Unproductive', false)
    assert.strictEqual(notifiedCount, 2, 'Unsubscribed listener receives no further calls')
  })

  await t.test('9. Study Designation Toggling: prospectively marks study without altering historical active sessions', () => {
    resetTestHistory()

    // 10:00 - 11:00 Notion is Productive
    classificationHistoryService.recordRuleChange('app', 'Notion', 'Productive', false, '2026-11-22T08:00:00.000Z')

    // Session 1: 10:00 - 11:00 (60m)
    const sess1: ActivitySession = {
      id: 'n-1',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Notion',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Productive',
      category: 'Productivity',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-22T11:00:00.000Z',
      deletedAt: null,
    }

    // At 12:00, user designates Notion as Study
    classificationHistoryService.recordRuleChange('study', 'Notion', 'Productive', true, '2026-11-22T12:00:00.000Z')

    // Session 2: 13:00 - 14:00 (60m)
    const sess2: ActivitySession = {
      id: 'n-2',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Notion',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T13:00:00.000Z',
      endTime: '2026-11-22T14:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Productive',
      category: 'Productivity',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T13:00:00.000Z',
      updatedAt: '2026-11-22T14:00:00.000Z',
      deletedAt: null,
    }

    const res = calculateProductivityDistribution({
      sessions: [sess1, sess2],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(res.totalMinutes, 120)
    assert.strictEqual(res.productiveMinutes, 60, 'Historical session remains Productive')
    assert.strictEqual(res.studyMinutes, 60, 'Prospective session becomes Study')
  })

  await t.test('10. Cross-Browser Website Attribution with Prospective Changes: no double-counting', () => {
    resetTestHistory()

    // 08:00: ChatGPT is Productive
    classificationHistoryService.recordRuleChange('website', 'chatgpt.com', 'Productive', false, '2026-11-22T08:00:00.000Z')

    // Brave (10:00 - 11:00) with chatgpt.com (10:00 - 10:30) (30m)
    const braveApp: ActivitySession = {
      id: 'brave-app',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Brave',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Productive',
      category: 'Browsing',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-22T11:00:00.000Z',
      deletedAt: null,
    }

    const braveWeb: ActivitySession = {
      id: 'brave-web',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Brave',
      sourceType: 'website',
      source: 'browser_extension',
      domain: 'chatgpt.com',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T10:30:00.000Z',
      durationSeconds: 1800,
      classification: 'Productive',
      category: 'Productivity',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-22T10:30:00.000Z',
      deletedAt: null,
    }

    // Chrome (11:00 - 12:00) with chatgpt.com (11:00 - 11:30) (30m)
    const chromeApp: ActivitySession = {
      id: 'chrome-app',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Chrome',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-22T11:00:00.000Z',
      endTime: '2026-11-22T12:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Productive',
      category: 'Browsing',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:00:00.000Z',
      updatedAt: '2026-11-22T12:00:00.000Z',
      deletedAt: null,
    }

    const chromeWeb: ActivitySession = {
      id: 'chrome-web',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Chrome',
      sourceType: 'website',
      source: 'browser_extension',
      domain: 'chatgpt.com',
      startTime: '2026-11-22T11:00:00.000Z',
      endTime: '2026-11-22T11:30:00.000Z',
      durationSeconds: 1800,
      classification: 'Productive',
      category: 'Productivity',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:00:00.000Z',
      updatedAt: '2026-11-22T11:30:00.000Z',
      deletedAt: null,
    }

    const res = calculateProductivityDistribution({
      sessions: [braveApp, braveWeb, chromeApp, chromeWeb],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Total: Brave 60m + Chrome 60m = 120m (never 180m!)
    assert.strictEqual(res.totalMinutes, 120, 'Zero double counting across Brave and Chrome')
    assert.strictEqual(res.productiveMinutes, 120)

    // Now reclassify chatgpt.com to Study at 13:00 (after these sessions)
    classificationHistoryService.recordRuleChange('study', 'chatgpt.com', 'Productive', true, '2026-11-22T13:00:00.000Z')

    const resAfter = calculateProductivityDistribution({
      sessions: [braveApp, braveWeb, chromeApp, chromeWeb],
      selectedDate: testDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    // Historical sessions MUST remain Productive!
    assert.strictEqual(resAfter.totalMinutes, 120)
    assert.strictEqual(resAfter.productiveMinutes, 120, 'Past cross-browser sessions do NOT retroactively turn into Study')
    assert.strictEqual(resAfter.studyMinutes, 0)
  })

  await t.test('11. Historical Report Stability: past days do NOT alter simply because today was edited', () => {
    resetTestHistory()

    const yesterdayDate = new Date('2026-11-21T12:00:00.000Z')
    const yesterdaySession: ActivitySession = {
      id: 'y-1',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Editor',
      sourceType: 'app',
      source: 'desktop_agent',
      startTime: '2026-11-21T10:00:00.000Z',
      endTime: '2026-11-21T11:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Productive',
      category: 'Development',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-21T10:00:00.000Z',
      updatedAt: '2026-11-21T11:00:00.000Z',
      deletedAt: null,
    }

    const baselineYesterday = calculateProductivityDistribution({
      sessions: [yesterdaySession],
      selectedDate: yesterdayDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(baselineYesterday.productiveMinutes, 60)
    assert.strictEqual(baselineYesterday.unproductiveMinutes, 0)

    // User makes multiple edits TODAY (2026-11-22)
    classificationHistoryService.recordRuleChange('app', 'Editor', 'Unproductive', false, '2026-11-22T09:00:00.000Z')
    classificationHistoryService.recordRuleChange('study', 'Editor', 'Productive', true, '2026-11-22T11:00:00.000Z')
    classificationHistoryService.recordRuleDeletion('app', 'Editor', '2026-11-22T14:00:00.000Z')

    // Re-evaluate yesterday
    const afterEditsYesterday = calculateProductivityDistribution({
      sessions: [yesterdaySession],
      selectedDate: yesterdayDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(afterEditsYesterday.totalMinutes, baselineYesterday.totalMinutes)
    assert.strictEqual(afterEditsYesterday.productiveMinutes, baselineYesterday.productiveMinutes)
    assert.strictEqual(afterEditsYesterday.studyMinutes, baselineYesterday.studyMinutes)
    assert.strictEqual(afterEditsYesterday.unproductiveMinutes, baselineYesterday.unproductiveMinutes)
    assert.strictEqual(afterEditsYesterday.otherMinutes, baselineYesterday.otherMinutes)
  })
})
