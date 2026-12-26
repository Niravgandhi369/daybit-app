import '../setup-mock-idb.mjs'
import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateIntervalIntersection,
  clipSessionToPeriod,
  isSyntheticAggregate,
  isValidGregorianCalendarDate,
  getEligibleFocusSession,
  calculateLongestContinuousProductiveMinutes,
  getCycleBounds,
  getPeriodCycleBounds,
  getCycleDateForTimestamp,
  type CycleConfig,
} from '../../src/core/utils/cycle'
import {
  trackingService,
  getAttributionDiagnostics,
  resetAttributionDiagnostics,
  getDiagnosticRegistryStats,
  setDiagnosticCapacityForTesting,
  emitAttributionDiagnostic,
  getEmittedWarningCount,
} from '../../src/core/services/mock/mockTrackingService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'
import { canCreateReportSnapshot } from '../../src/pages/dashboard/ReportsPage'
import type { ActivitySession, IdleSession } from '../../src/core/models'

describe('Final Dashboard Data Integrity Remediation Test Suite', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'UTC',
    weekStartDay: 'monday',
  }

  // Reference daily period: 2026-03-18 00:00:00 UTC to 2026-03-19 00:00:00 UTC
  const testDate = new Date('2026-03-18T12:00:00.000Z')
  const dailyBounds = getPeriodCycleBounds('Daily', testDate, cycleConfig)

  beforeEach(() => {
    resetAttributionDiagnostics()
    ;(trackingService as any).cachedSessions = null
    dataModeService.setMode('demo')
    DemoDataRegistry.resetToDefaults(testDate)
  })

  describe('1. Direct Interval-Helper Tests (calculateIntervalIntersection & Boundary Semantics)', () => {
    it('Consistent duration and timestamps return actual observed wall-clock overlap', () => {
      // 1-hour session from 09:00 to 10:00 (duration 3600s).
      // Daily bounds cover 00:00 to 24:00 (full overlap = 3600s).
      const resFull = calculateIntervalIntersection(
        '2026-03-18T09:00:00.000Z',
        '2026-03-18T10:00:00.000Z',
        3600,
        dailyBounds
      )
      assert.equal(resFull.intersects, true)
      assert.equal(resFull.effectiveDurationSeconds, 3600)
      assert.equal(resFull.effectiveStartMs, new Date('2026-03-18T09:00:00.000Z').getTime())
      assert.equal(resFull.effectiveEndMs, new Date('2026-03-18T10:00:00.000Z').getTime())

      // Sub-period bounds covering 09:15 to 09:45 (30m overlap = 1800s)
      const subBounds = {
        startEpochMs: new Date('2026-03-18T09:15:00.000Z').getTime(),
        endEpochMs: new Date('2026-03-18T09:45:00.000Z').getTime(),
      }
      const resSub = calculateIntervalIntersection(
        '2026-03-18T09:00:00.000Z',
        '2026-03-18T10:00:00.000Z',
        3600,
        subBounds
      )
      assert.equal(resSub.intersects, true)
      assert.equal(resSub.effectiveDurationSeconds, 1800, 'Actual observed wall-clock overlap is 1800s')
    })

    it('Shorter stored duration than elapsed timestamp interval is rejected for temporal attribution', () => {
      // 2-hour elapsed interval (7200s), but stored duration is only 100s.
      // Owner policy: helper must reject inconsistent records for temporal attribution (no proportional allocation).
      const res = calculateIntervalIntersection(
        '2026-03-18T10:00:00.000Z',
        '2026-03-18T12:00:00.000Z',
        100,
        dailyBounds
      )
      assert.equal(res.intersects, false, 'Mismatched shorter duration must be rejected for temporal attribution')
      assert.equal(res.effectiveDurationSeconds, 0)
    })

    it('Longer stored duration than elapsed timestamp interval is rejected for temporal attribution', () => {
      // 30-minute elapsed interval (1800s), but stored duration is 3600s.
      const res = calculateIntervalIntersection(
        '2026-03-18T10:00:00.000Z',
        '2026-03-18T10:30:00.000Z',
        3600,
        dailyBounds
      )
      assert.equal(res.intersects, false, 'Mismatched longer duration must be rejected for temporal attribution')
      assert.equal(res.effectiveDurationSeconds, 0)
    })

    it('Adjacent half-open boundary behavior remains correct', () => {
      // Event ending exactly at boundary start (00:00) has zero intersection
      const endingAtStart = calculateIntervalIntersection(
        '2026-03-17T23:00:00.000Z',
        '2026-03-18T00:00:00.000Z',
        3600,
        dailyBounds
      )
      assert.equal(endingAtStart.intersects, false, 'Event ending at boundary start has zero intersection')

      // Event starting exactly at boundary end (24:00) has zero intersection
      const startingAtEnd = calculateIntervalIntersection(
        '2026-03-19T00:00:00.000Z',
        '2026-03-19T01:00:00.000Z',
        3600,
        dailyBounds
      )
      assert.equal(startingAtEnd.intersects, false, 'Event starting at boundary end has zero intersection')

      // Event spanning across boundary: 23:30 (Day 1) to 00:30 (Day 2) -> 3600s consistent
      const day1Date = new Date('2026-03-17T12:00:00.000Z')
      const day2Date = new Date('2026-03-18T12:00:00.000Z')
      const day1Bounds = getPeriodCycleBounds('Daily', day1Date, cycleConfig)
      const day2Bounds = getPeriodCycleBounds('Daily', day2Date, cycleConfig)

      const p1 = calculateIntervalIntersection('2026-03-17T23:30:00.000Z', '2026-03-18T00:30:00.000Z', 3600, day1Bounds)
      const p2 = calculateIntervalIntersection('2026-03-17T23:30:00.000Z', '2026-03-18T00:30:00.000Z', 3600, day2Bounds)

      assert.equal(p1.intersects, true)
      assert.equal(p2.intersects, true)
      assert.equal(p1.effectiveDurationSeconds, 1800)
      assert.equal(p2.effectiveDurationSeconds, 1800)
      assert.equal(p1.effectiveDurationSeconds + p2.effectiveDurationSeconds, 3600)
    })

    it('Invalid, inverted, or missing intervals are rejected without generating temporal activity', () => {
      const invalidCases = [
        { start: 'invalid', end: 'invalid', dur: 100 },
        { start: null as any, end: '2026-03-18T10:00:00.000Z', dur: 100 },
        { start: '2026-03-18T10:00:00.000Z', end: null as any, dur: 100 },
        { start: '2026-03-18T10:00:00.000Z', end: '2026-03-18T09:00:00.000Z', dur: 3600 }, // Inverted
        { start: '2026-03-18T10:00:00.000Z', end: '2026-03-18T10:00:00.000Z', dur: 0 },    // Zero span
      ]

      for (const item of invalidCases) {
        const res = calculateIntervalIntersection(item.start, item.end, item.dur, dailyBounds)
        assert.equal(res.intersects, false, 'Invalid interval must return intersects: false')
        assert.equal(res.effectiveDurationSeconds, 0, 'Invalid interval must return 0 duration')
      }
    })

    it('Zero-duration records do not produce temporal activity', () => {
      const res = calculateIntervalIntersection(
        '2026-03-18T10:00:00.000Z',
        '2026-03-18T11:00:00.000Z',
        0,
        dailyBounds
      )
      assert.equal(res.intersects, false)
      assert.equal(res.effectiveDurationSeconds, 0)
    })

    it('No proportional allocation remains at helper boundary', () => {
      // 100s over 7200s elapsed span must NOT allocate 50s; it must be rejected
      const day1Bounds = getPeriodCycleBounds('Daily', new Date('2026-03-17T12:00:00.000Z'), cycleConfig)
      const res = calculateIntervalIntersection(
        '2026-03-17T23:00:00.000Z',
        '2026-03-18T01:00:00.000Z',
        100,
        day1Bounds
      )
      assert.equal(res.intersects, false, 'Proportional allocation must not occur')
      assert.equal(res.effectiveDurationSeconds, 0)
    })
  })

  describe('2. App Usage — Independent Range Selection & Granularity', () => {
    it('Today produces 24 hourly points with cycle hour labels', () => {
      const dailyTrend = trackingService.getTrendData('Daily', testDate)
      assert.equal(dailyTrend.length, 24, 'Daily trend must produce 24 hourly points for a standard day')
      assert.ok(dailyTrend[0].day.includes('AM') || dailyTrend[0].day.includes('PM') || dailyTrend[0].day.includes(':'))
      for (const p of dailyTrend) {
        assert.ok(typeof p.apps === 'number')
        assert.ok(typeof p.web === 'number')
        assert.ok(typeof p.idle === 'number')
      }
    })

    it('Weekly produces the correct 7 daily points', () => {
      const weeklyTrend = trackingService.getTrendData('Weekly', testDate)
      assert.equal(weeklyTrend.length, 7, 'Weekly trend must produce 7 daily points')
      for (const p of weeklyTrend) {
        assert.ok(typeof p.day === 'string' && p.day.length > 0)
        assert.ok(typeof p.apps === 'number' && p.apps >= 0)
        assert.ok(typeof p.web === 'number' && p.web >= 0)
        assert.ok(typeof p.idle === 'number' && p.idle >= 0)
      }
    })

    it('Last 30 Days produces the correct 30 daily points', () => {
      const monthlyTrend = trackingService.getTrendData('Last 30 days', testDate)
      assert.equal(monthlyTrend.length, 30, 'Last 30 Days trend must produce 30 daily points')
      for (const p of monthlyTrend) {
        assert.ok(typeof p.day === 'string' && p.day.length > 0)
        assert.ok(typeof p.apps === 'number' && p.apps >= 0)
      }
    })

    it('returns all zeros for empty dates without synthetic fallback data', () => {
      const emptyDate = new Date('2024-01-01T12:00:00.000Z')
      const emptyDaily = trackingService.getTrendData('Daily', emptyDate)
      assert.equal(emptyDaily.length, 24)
      assert.ok(emptyDaily.every((p) => p.apps === 0 && p.web === 0 && p.idle === 0))

      const emptyWeekly = trackingService.getTrendData('Weekly', emptyDate)
      assert.equal(emptyWeekly.length, 7)
      assert.ok(emptyWeekly.every((p) => p.apps === 0 && p.web === 0 && p.idle === 0))

      const empty30 = trackingService.getTrendData('Last 30 days', emptyDate)
      assert.equal(empty30.length, 30)
      assert.ok(empty30.every((p) => p.apps === 0 && p.web === 0 && p.idle === 0))
    })
  })

  describe('3. Diagnostics for Invalid or Missing Start Timestamps & Deduplication Integrity', () => {
    beforeEach(() => {
      dataModeService.setMode('real')
      resetAttributionDiagnostics()
    })

    afterEach(() => {
      dataModeService.setMode('demo')
      ;(trackingService as any).cachedSessions = null
      resetAttributionDiagnostics()
    })

    it('emits a diagnostic for missing start timestamps and excludes them from date-based totals', () => {
      const missingStartSession: ActivitySession = {
        id: 'bad_missing_start',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '' as any, // missing
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [missingStartSession]

      const summary = trackingService.getSummary(testDate, 'Daily')
      assert.equal(summary.totalMinutes, 0, 'Excluded from date-based totals')

      const diags = getAttributionDiagnostics()
      const found = diags.find((d) => d.recordId === 'bad_missing_start')
      assert.ok(found, 'Diagnostic must be emitted for missing start timestamp')
      assert.equal(found.reason, 'missing_start_timestamp')
      assert.equal(found.category, 'Development')

      // Safeguard: diagnostic message must NEVER contain sensitive details
      assert.equal(found.message.includes('http'), false, 'Diagnostic must not contain URLs')
      assert.equal(found.message.includes('chrome'), false, 'Diagnostic must not contain browser specifics')
    })

    it('emits a diagnostic for invalid start timestamps and excludes them from date-based totals', () => {
      const invalidStartSession: ActivitySession = {
        id: 'bad_invalid_start',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Figma',
        startTime: 'not-a-valid-date-string',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Design',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [invalidStartSession]

      const summary = trackingService.getSummary(testDate, 'Daily')
      assert.equal(summary.totalMinutes, 0, 'Excluded from date-based totals')

      const diags = getAttributionDiagnostics()
      const found = diags.find((d) => d.recordId === 'bad_invalid_start')
      assert.ok(found, 'Diagnostic must be emitted for invalid start timestamp')
      assert.equal(found.reason, 'invalid_start_timestamp')
      assert.equal(found.category, 'Design')
    })

    it('avoids logging repeatedly on every query via diagnostic deduplication', () => {
      const invalidSession: ActivitySession = {
        id: 'bad_dedup_check',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Docker',
        startTime: 'bad-date',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [invalidSession]

      // Multiple queries
      trackingService.getSummary(testDate, 'Daily')
      trackingService.getSummary(testDate, 'Daily')
      trackingService.getSummary(testDate, 'Weekly')

      const diags = getAttributionDiagnostics().filter((d) => d.recordId === 'bad_dedup_check')
      assert.equal(diags.length, 1, 'Diagnostic must be logged exactly once across repeated queries')
    })

    it('collision resistance: distinct record IDs sharing the first 32 characters do not suppress each other', () => {
      // 32-character common prefix: "session_long_prefix_123456789012"
      const prefix = 'session_long_prefix_123456789012'
      const sessionA: ActivitySession = {
        id: `${prefix}_SUFFIX_ALPHA`,
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: 'invalid-start-a',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }
      const sessionB: ActivitySession = {
        id: `${prefix}_SUFFIX_BETA`,
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Figma',
        startTime: 'invalid-start-b',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Design',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [sessionA, sessionB]
      trackingService.getSummary(testDate, 'Daily')

      const diags = getAttributionDiagnostics()
      const foundA = diags.find((d) => d.recordId.includes('ALPHA'))
      const foundB = diags.find((d) => d.recordId.includes('BETA'))
      assert.ok(foundA, 'Diagnostic for record A must be emitted')
      assert.ok(foundB, 'Diagnostic for record B must NOT be suppressed by record A')
    })

    it('collision resistance: distinct records with missing IDs are not suppressed', () => {
      const missingIdSession1: ActivitySession = {
        id: '' as any, // missing ID
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: 'not-a-valid-date-alpha',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }
      const missingIdSession2: ActivitySession = {
        id: undefined as any, // undefined ID
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Figma',
        startTime: 'not-a-valid-date-beta',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Design',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [missingIdSession1, missingIdSession2]
      trackingService.getSummary(testDate, 'Daily')

      const diags = getAttributionDiagnostics()
      const invalidDiags = diags.filter((d) => d.reason === 'invalid_start_timestamp')
      assert.equal(invalidDiags.length, 2, 'Both distinct records with missing IDs must emit diagnostics')

      // Repeated query should not log additional diagnostics
      trackingService.getSummary(testDate, 'Daily')
      const diagsAfterRepeat = getAttributionDiagnostics().filter((d) => d.reason === 'invalid_start_timestamp')
      assert.equal(diagsAfterRepeat.length, 2, 'Repeated queries do not duplicate diagnostics for missing-ID records')
    })

    it('collision resistance: distinct records with duplicate IDs are handled safely without suppression', () => {
      const dupSession1: ActivitySession = {
        id: 'duplicate_shared_id',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'App One',
        startTime: 'not-a-valid-date-dup-a',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }
      const dupSession2: ActivitySession = {
        id: 'duplicate_shared_id', // Duplicate ID
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'App Two',
        startTime: 'not-a-valid-date-dup-b',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Design',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [dupSession1, dupSession2]
      trackingService.getSummary(testDate, 'Daily')

      const diags = getAttributionDiagnostics()
      const invalidDiags = diags.filter((d) => d.reason === 'invalid_start_timestamp')
      assert.equal(invalidDiags.length, 2, 'Both distinct records with duplicate IDs must emit diagnostics')

      // Repeated query should not log additional diagnostics
      trackingService.getSummary(testDate, 'Daily')
      const diagsAfterRepeat = getAttributionDiagnostics().filter((d) => d.reason === 'invalid_start_timestamp')
      assert.equal(diagsAfterRepeat.length, 2, 'Repeated query preserves deduplication')
    })

    it('preserves the original stored records without deletion or mutation', () => {
      const rawSession: ActivitySession = {
        id: 'unaltered_bad_record',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: 'invalid',
        endTime: 'invalid',
        durationSeconds: 1234,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [rawSession]
      trackingService.getSummary(testDate, 'Daily')

      // Record in cachedSessions remains bit-for-bit identical
      const stored = (trackingService as any).cachedSessions.find((s: any) => s.id === 'unaltered_bad_record')
      assert.equal(stored.startTime, 'invalid')
      assert.equal(stored.durationSeconds, 1234)
      assert.equal(stored.deletedAt, null, 'Record was not marked deleted or altered')
    })

    it('maintains diagnostic deduplication across fresh-object storage reloads', () => {
      const originalRecord: ActivitySession = {
        id: 'rec_reload_test',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: 'bad-date-reload',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [originalRecord]
      trackingService.getSummary(testDate, 'Daily')

      const initialDiags = getAttributionDiagnostics().filter((d) => d.recordId === 'rec_reload_test')
      assert.equal(initialDiags.length, 1, 'Initial query emits diagnostic')

      // Simulate storage reload: fresh object instance created in memory (e.g. JSON.parse / DB read)
      const freshRecord: ActivitySession = JSON.parse(JSON.stringify(originalRecord))
      assert.notEqual(freshRecord, originalRecord, 'Must be distinct object reference in memory')
      assert.equal(freshRecord.id, originalRecord.id, 'Must represent the same logical record ID')

      ;(trackingService as any).cachedSessions = [freshRecord]
      trackingService.getSummary(testDate, 'Daily')

      const afterReloadDiags = getAttributionDiagnostics().filter((d) => d.recordId === 'rec_reload_test')
      assert.equal(afterReloadDiags.length, 1, 'Diagnostic remains deduplicated across fresh-object reload')
    })

    it('distinguishes fresh reload of same record from a genuinely distinct new record', () => {
      const recordA: ActivitySession = {
        id: 'rec_reload_a',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: 'bad-date-a',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [recordA]
      trackingService.getSummary(testDate, 'Daily')

      // Reload record A as fresh object AND add a new distinct record B
      const freshRecordA: ActivitySession = JSON.parse(JSON.stringify(recordA))
      const recordB: ActivitySession = {
        id: 'rec_reload_b',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Figma',
        startTime: 'bad-date-b',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 3600,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Design',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [freshRecordA, recordB]
      trackingService.getSummary(testDate, 'Daily')

      const diagsA = getAttributionDiagnostics().filter((d) => d.recordId === 'rec_reload_a')
      const diagsB = getAttributionDiagnostics().filter((d) => d.recordId === 'rec_reload_b')
      assert.equal(diagsA.length, 1, 'Record A was not re-emitted on reload')
      assert.equal(diagsB.length, 1, 'Genuinely distinct record B successfully emitted its own diagnostic')
    })

    it('deduplicates duplicate-ID and missing-ID records across fresh-object reloads', () => {
      // Two distinct records sharing duplicate ID 'shared_dup_id'
      const dup1: ActivitySession = {
        id: 'shared_dup_id',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: 'bad-start-1',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }
      const dup2: ActivitySession = {
        id: 'shared_dup_id',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Figma',
        startTime: 'bad-start-2',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 3600,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Design',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T11:00:00.000Z',
        updatedAt: '2026-03-18T11:00:00.000Z',
        deletedAt: null,
      }

      // Two distinct records with missing IDs
      const missing1: ActivitySession = {
        id: '',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Terminal',
        startTime: 'bad-missing-1',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 600,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Utilities',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }
      const missing2: ActivitySession = {
        id: undefined as any,
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Spotify',
        startTime: 'bad-missing-2',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1200,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Entertainment',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T12:00:00.000Z',
        updatedAt: '2026-03-18T12:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [dup1, dup2, missing1, missing2]
      trackingService.getSummary(testDate, 'Daily')

      const initialCount = getAttributionDiagnostics().length
      assert.equal(initialCount, 4, 'All 4 distinct records emitted diagnostics on first read')

      // Reload fresh object instances
      const freshBatch: ActivitySession[] = JSON.parse(JSON.stringify([dup1, dup2, missing1, missing2]))
      ;(trackingService as any).cachedSessions = freshBatch
      trackingService.getSummary(testDate, 'Daily')

      const afterReloadCount = getAttributionDiagnostics().length
      assert.equal(afterReloadCount, 4, 'No duplicate diagnostics emitted across storage reload for duplicate-ID and missing-ID records')
    })

    it('distinguishes distinct missing-ID records that match on app/category/duration/createdAt but differ in timestamps', () => {
      // Two distinct malformed records with no ID
      // Matching on appName, category, durationSeconds, createdAt, sourceType
      // But differing in legitimate start and end timestamps
      const missingA: ActivitySession = {
        id: '',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T08:00:00.000Z',
        endTime: '2026-03-18T09:00:00.000Z',
        durationSeconds: 1800, // 30m stored duration vs 60m interval (inconsistent)
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      const missingB: ActivitySession = {
        id: '',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T14:00:00.000Z', // Different timestamps!
        endTime: '2026-03-18T15:00:00.000Z',
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [missingA, missingB]
      trackingService.getSummary(testDate, 'Daily')

      const diags = getAttributionDiagnostics()
      // Both records must receive diagnostics (count must be 2, not merged to 1)
      assert.equal(diags.length, 2, 'Both distinct missing-ID records must receive diagnostics without key collision')

      // Across storage reload with fresh object instances, neither should re-emit
      const freshA = JSON.parse(JSON.stringify(missingA))
      const freshB = JSON.parse(JSON.stringify(missingB))
      ;(trackingService as any).cachedSessions = [freshA, freshB]
      trackingService.getSummary(testDate, 'Daily')

      assert.equal(getAttributionDiagnostics().length, 2, 'No duplicate diagnostics emitted on fresh reload of missing-ID records')
    })

    it('bounds all diagnostic structures under capacity limits and evicts oldest without flooding warnings', () => {
      // Set test capacity to 10 keys and 10 logs
      setDiagnosticCapacityForTesting(10, 10)

      // Generate 25 unique invalid records
      const records: ActivitySession[] = []
      for (let i = 1; i <= 25; i++) {
        records.push({
          id: `capacity_record_${i}`,
          userId: 'u1',
          deviceId: 'd1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: `App_${i}`,
          startTime: `bad-date-${i}`,
          endTime: '2026-03-18T10:00:00.000Z',
          durationSeconds: 60 * i,
          detailLevel: 'detailed',
          classification: 'Productive',
          category: 'Development',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-18T10:00:00.000Z',
          updatedAt: '2026-03-18T10:00:00.000Z',
          deletedAt: null,
        })
      }

      ;(trackingService as any).cachedSessions = records
      // 1st query: processes the 25 records
      trackingService.getSummary(testDate, 'Daily')

      const stats = getDiagnosticRegistryStats()
      assert.ok(stats.dedupKeysCount <= 10, `dedupKeysCount must not exceed 10 (actual: ${stats.dedupKeysCount})`)
      assert.ok(stats.recordedLogsCount <= 10, `recordedLogsCount must not exceed 10 (actual: ${stats.recordedLogsCount})`)
      const warningsAfterQuery1 = getEmittedWarningCount()
      assert.ok(warningsAfterQuery1 > 0, 'First query emits warnings for initial records')

      // 2nd query (repeated processing of the exact same 25-record dataset):
      // Must NOT re-emit diagnostics or flood warnings
      trackingService.getSummary(testDate, 'Daily')
      const statsAfterRepeat = getDiagnosticRegistryStats()
      assert.ok(statsAfterRepeat.dedupKeysCount <= 10, 'Registry remains bounded after repeated query')
      assert.ok(statsAfterRepeat.recordedLogsCount <= 10, 'Logs remain bounded after repeated query')

      const warningsAfterQuery2 = getEmittedWarningCount()
      assert.equal(
        warningsAfterQuery2,
        warningsAfterQuery1,
        'Repeated query over the same over-capacity dataset must emit ZERO new warnings (no warning flood)'
      )

      // 3rd query: verify stability over consecutive queries
      trackingService.getSummary(testDate, 'Daily')
      const warningsAfterQuery3 = getEmittedWarningCount()
      assert.equal(
        warningsAfterQuery3,
        warningsAfterQuery1,
        'Third consecutive query over the same dataset emits zero additional warnings'
      )

      // 4th query with a genuinely NEW 26th record:
      // Verifies new records remain diagnosable even when registry capacity is full
      const newRecord: ActivitySession = {
        id: 'capacity_record_26',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'NewApp_26',
        startTime: 'bad-date-26',
        endTime: '2026-03-18T10:00:00.000Z',
        durationSeconds: 1560,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T10:00:00.000Z',
        updatedAt: '2026-03-18T10:00:00.000Z',
        deletedAt: null,
      }
      ;(trackingService as any).cachedSessions = [...records, newRecord]
      trackingService.getSummary(testDate, 'Daily')

      const warningsAfterQuery4 = getEmittedWarningCount()
      assert.equal(
        warningsAfterQuery4,
        warningsAfterQuery1 + 1,
        'Genuinely new record 26 successfully emits exactly one diagnostic despite capacity limit'
      )
      const diags26 = getAttributionDiagnostics().filter((d) => d.recordId === 'capacity_record_26')
      assert.equal(diags26.length, 1, 'Record 26 appears in diagnostic logs')

      // Verify explicit reset clears state completely
      resetAttributionDiagnostics()
      const resetStats = getDiagnosticRegistryStats()
      assert.equal(resetStats.dedupKeysCount, 0, 'Reset clears deduplication keys')
      assert.equal(resetStats.recordedLogsCount, 0, 'Reset clears recorded logs')
      assert.equal(resetStats.emittedWarningCount, 0, 'Reset clears emitted warning count')
    })

    it('hardens diagnostic display against control characters, URL injection, and browsing details', () => {
      // 1. ESC and NUL characters
      emitAttributionDiagnostic('record\x1b[31minjection\x00nul', 'Development', 'missing_start_timestamp')

      // 2. DEL and newlines
      emitAttributionDiagnostic('record\x7fdel\nnewline', 'Development', 'missing_start_timestamp')

      // 3. Unicode control / zero-width space
      emitAttributionDiagnostic('record\u200bunicode', 'Development', 'missing_start_timestamp')

      // 4. Full URLs with sensitive tokens
      emitAttributionDiagnostic('https://secure.example.com/login?token=secret123', 'Development', 'missing_start_timestamp')

      // 5. Domain names
      emitAttributionDiagnostic('confidential-internal.com', 'Development', 'missing_start_timestamp')

      // 6. Arbitrary strings with browsing-related text
      emitAttributionDiagnostic('Visited Chrome Web Store for extension', 'Development', 'missing_start_timestamp')

      // 7. Very long identifiers (>64 chars)
      const longId = 'a'.repeat(300)
      emitAttributionDiagnostic(longId, 'Development', 'missing_start_timestamp')

      const diags = getAttributionDiagnostics()

      for (const diag of diags) {
        // Must never contain ESC, NUL, DEL, or newlines in recordId or message
        assert.equal(/[\x00-\x1f\x7f-\x9f\u2000-\u200f\u2028-\u202f\ufeff]/.test(diag.recordId), false, 'Record ID must not contain control characters')
        assert.equal(/[\x00-\x1f\x7f-\x9f\u2000-\u200f\u2028-\u202f\ufeff]/.test(diag.message), false, 'Message must not contain control characters')

        // Must never expose full URLs, tokens, or browsing text
        assert.equal(diag.recordId.includes('https://'), false, 'Record ID must not contain https://')
        assert.equal(diag.recordId.includes('token=secret123'), false, 'Record ID must not contain query tokens')
        assert.equal(diag.recordId.includes('confidential-internal.com'), false, 'Record ID must not contain domains')
        assert.equal(diag.recordId.includes('Visited Chrome Web Store'), false, 'Record ID must not contain browsing text')
        assert.ok(diag.recordId.length <= 64, 'Record ID display length must not exceed 64 chars')

        // Non-allowlisted or sensitive inputs are safely transformed to deterministic opaque IDs
        assert.ok(diag.recordId.startsWith('opaque_') || /^[a-zA-Z0-9_-]+$/.test(diag.recordId))
      }

      // Verify repeated call produces exact same deterministic safe display identity
      resetAttributionDiagnostics()
      emitAttributionDiagnostic('https://secure.example.com/login?token=secret123', 'Development', 'missing_start_timestamp')
      const firstOpaque = getAttributionDiagnostics()[0].recordId

      resetAttributionDiagnostics()
      emitAttributionDiagnostic('https://secure.example.com/login?token=secret123', 'Development', 'missing_start_timestamp')
      const secondOpaque = getAttributionDiagnostics()[0].recordId

      assert.equal(firstOpaque, secondOpaque, 'Repeated logical record produces identical deterministic safe display identity')
    })
  })

  describe('4. Canonical Attribution Invariants (Synthetic Aggregates & Inconsistent Records)', () => {
    beforeEach(() => {
      dataModeService.setMode('real')
      resetAttributionDiagnostics()
    })

    afterEach(() => {
      dataModeService.setMode('demo')
      ;(trackingService as any).cachedSessions = null
      resetAttributionDiagnostics()
    })

    it('synthetic aggregate duration is included exactly once on its aggregateCycleDate and excluded from adjacent dates', () => {
      const aggSession: ActivitySession = {
        id: 'agg_synth_day18',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T00:00:00.000Z',
        endTime: '2026-03-18T23:59:59.000Z',
        durationSeconds: 3600, // 60 mins
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '2026-03-18',
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [aggSession]

      // Date March 18 (matching aggregateCycleDate)
      const sum18 = trackingService.getSummary(new Date('2026-03-18T12:00:00.000Z'), 'Daily')
      assert.equal(sum18.totalMinutes, 60, 'Included on its source cycle date')

      // Adjacent Date March 19 (should NOT include March 18 aggregate)
      const sum19 = trackingService.getSummary(new Date('2026-03-19T12:00:00.000Z'), 'Daily')
      assert.equal(sum19.totalMinutes, 0, 'Excluded from adjacent date')

      // Weekly summary including March 18: included exactly once
      const sumWeek = trackingService.getSummary(new Date('2026-03-18T12:00:00.000Z'), 'Weekly')
      assert.equal(sumWeek.totalMinutes, 60, 'Weekly summary includes it exactly once')

      // 30-day summary including March 18: included exactly once
      const sum30 = trackingService.getSummary(new Date('2026-03-18T12:00:00.000Z'), 'Last 30 days')
      assert.equal(sum30.totalMinutes, 60, '30-day summary includes it exactly once')

      // Hourly trend: synthetic aggregate NEVER enters hourly trend slots
      const hourlyTrend = trackingService.getTrendData('Daily', new Date('2026-03-18T12:00:00.000Z'))
      assert.ok(hourlyTrend.every((slot) => slot.apps === 0), 'Synthetic aggregate never enters hourly trend slots')
    })

    it('synthetic aggregate missing aggregateCycleDate is excluded and diagnosed without timestamp fallback', () => {
      // Fabricated timestamps exist (March 18), but aggregateCycleDate is missing
      const missingDateAgg: ActivitySession = {
        id: 'agg_synth_missing_date',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T00:00:00.000Z',
        endTime: '2026-03-18T23:59:59.000Z',
        durationSeconds: 3600,
        detailLevel: 'basic',
        isSynthetic: true,
        // aggregateCycleDate is missing!
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [missingDateAgg]

      // Excluded from date totals: MUST NOT infer from startTime
      const sum = trackingService.getSummary(new Date('2026-03-18T12:00:00.000Z'), 'Daily')
      assert.equal(sum.totalMinutes, 0, 'Synthetic aggregate with missing aggregateCycleDate must be excluded from totals')

      const diags = getAttributionDiagnostics()
      const found = diags.find((d) => d.recordId === 'agg_synth_missing_date')
      assert.ok(found, 'Diagnostic must be emitted for missing aggregateCycleDate')
      assert.equal(found.reason, 'missing_aggregate_cycle_date')
    })

    it('synthetic aggregate with invalid aggregateCycleDate is excluded and diagnosed', () => {
      const invalidDateAgg: ActivitySession = {
        id: 'agg_synth_invalid_date',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T00:00:00.000Z',
        endTime: '2026-03-18T23:59:59.000Z',
        durationSeconds: 3600,
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: 'not-a-date',
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [invalidDateAgg]

      const sum = trackingService.getSummary(new Date('2026-03-18T12:00:00.000Z'), 'Daily')
      assert.equal(sum.totalMinutes, 0, 'Synthetic aggregate with invalid aggregateCycleDate must be excluded')

      const diags = getAttributionDiagnostics()
      const found = diags.find((d) => d.recordId === 'agg_synth_invalid_date')
      assert.ok(found, 'Diagnostic must be emitted for invalid aggregateCycleDate')
      assert.equal(found.reason, 'invalid_aggregate_cycle_date')
    })

    it('strict Gregorian calendar date validation accepts real dates and rejects impossible or non-canonical dates', () => {
      // Leap year checks
      assert.equal(isValidGregorianCalendarDate('2024-02-29'), true, '2024 is a leap year (divisible by 4)')
      assert.equal(isValidGregorianCalendarDate('2000-02-29'), true, '2000 is a leap year (divisible by 400)')
      assert.equal(isValidGregorianCalendarDate('2025-02-29'), false, '2025 is not a leap year')
      assert.equal(isValidGregorianCalendarDate('1900-02-29'), false, '1900 is not a leap year (divisible by 100 but not 400)')

      // Month length boundaries
      assert.equal(isValidGregorianCalendarDate('2026-01-31'), true, 'January 31 is valid')
      assert.equal(isValidGregorianCalendarDate('2026-02-28'), true, 'February 28 in common year is valid')
      assert.equal(isValidGregorianCalendarDate('2026-02-30'), false, 'February 30 is impossible')
      assert.equal(isValidGregorianCalendarDate('2026-03-31'), true, 'March 31 is valid')
      assert.equal(isValidGregorianCalendarDate('2026-04-30'), true, 'April 30 is valid')
      assert.equal(isValidGregorianCalendarDate('2026-04-31'), false, 'April 31 is impossible (April has 30 days)')
      assert.equal(isValidGregorianCalendarDate('2026-12-31'), true, 'December 31 is valid')

      // Invalid months and days out of bounds
      assert.equal(isValidGregorianCalendarDate('2026-13-01'), false, 'Month 13 is invalid')
      assert.equal(isValidGregorianCalendarDate('2026-00-10'), false, 'Month 00 is invalid')
      assert.equal(isValidGregorianCalendarDate('2026-05-00'), false, 'Day 00 is invalid')
      assert.equal(isValidGregorianCalendarDate('2026-05-32'), false, 'Day 32 is invalid')

      // Year zero checks (Gregorian calendar has no year zero)
      assert.equal(isValidGregorianCalendarDate('0000-01-01'), false, 'Year zero is impossible under Gregorian calendar')
      assert.equal(isValidGregorianCalendarDate('0000-12-31'), false, 'Year zero December 31 is impossible under Gregorian calendar')
      assert.equal(isValidGregorianCalendarDate('0001-01-01'), true, 'Year 1 January 1 is valid positive year')

      // Malformed formats and non-canonical representations
      assert.equal(isValidGregorianCalendarDate('2026-2-28'), false, 'Non-padded month is invalid')
      assert.equal(isValidGregorianCalendarDate('2026/02/28'), false, 'Slash separators are invalid')
      assert.equal(isValidGregorianCalendarDate('2026-02-28T00:00:00Z'), false, 'Timestamp with time component is invalid')
      assert.equal(isValidGregorianCalendarDate(' 2026-02-28'), false, 'Leading whitespace is invalid')
      assert.equal(isValidGregorianCalendarDate('2026-02-28 '), false, 'Trailing whitespace is invalid')
      assert.equal(isValidGregorianCalendarDate(''), false, 'Empty string is invalid')
      assert.equal(isValidGregorianCalendarDate(null), false, 'null is invalid')
      assert.equal(isValidGregorianCalendarDate(undefined), false, 'undefined is invalid')
      assert.equal(isValidGregorianCalendarDate(12345), false, 'number is invalid')
    })

    it('rejects impossible aggregateCycleDate 2026-02-30 and emits invalid_aggregate_cycle_date without timestamp fallback', () => {
      // Fabricated timestamps exist (Feb 28), but aggregateCycleDate is impossible '2026-02-30'
      const impossibleDateAgg: ActivitySession = {
        id: 'agg_synth_feb_30',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-02-28T10:00:00.000Z',
        endTime: '2026-02-28T11:00:00.000Z',
        durationSeconds: 3600,
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '2026-02-30', // Impossible calendar date!
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-02-28T10:00:00.000Z',
        updatedAt: '2026-02-28T11:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [impossibleDateAgg]

      // Query Feb 28: MUST NOT fall back to startTime
      const sumFeb28 = trackingService.getSummary(new Date('2026-02-28T12:00:00.000Z'), 'Daily')
      assert.equal(sumFeb28.totalMinutes, 0, 'Must not count impossible aggregate on startTime cycle date')

      // Query March 01 & March 02: JS Date normalization must NOT cause attribution to March
      const sumMar01 = trackingService.getSummary(new Date('2026-03-01T12:00:00.000Z'), 'Daily')
      assert.equal(sumMar01.totalMinutes, 0, 'Must not count impossible Feb 30 on normalized March 01')
      const sumMar02 = trackingService.getSummary(new Date('2026-03-02T12:00:00.000Z'), 'Daily')
      assert.equal(sumMar02.totalMinutes, 0, 'Must not count impossible Feb 30 on normalized March 02')

      const diags = getAttributionDiagnostics()
      const found = diags.find((d) => d.recordId === 'agg_synth_feb_30')
      assert.ok(found, 'Diagnostic must be emitted for impossible aggregateCycleDate')
      assert.equal(found.reason, 'invalid_aggregate_cycle_date')
    })

    it('rejects impossible aggregateCycleDates with month out of bounds (2026-13-01 and 2026-00-10)', () => {
      const month13Agg: ActivitySession = {
        id: 'agg_synth_month_13',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-01-01T00:00:00.000Z',
        endTime: '2026-01-01T01:00:00.000Z',
        durationSeconds: 3600,
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '2026-13-01', // Month 13
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        deletedAt: null,
      }
      const month00Agg: ActivitySession = {
        id: 'agg_synth_month_00',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-01-01T00:00:00.000Z',
        endTime: '2026-01-01T01:00:00.000Z',
        durationSeconds: 3600,
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '2026-00-10', // Month 00
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [month13Agg, month00Agg]

      const sum = trackingService.getSummary(new Date('2026-01-01T12:00:00.000Z'), 'Daily')
      assert.equal(sum.totalMinutes, 0, 'Aggregates with invalid month must be excluded from totals')

      const diags = getAttributionDiagnostics()
      const d13 = diags.find((d) => d.recordId === 'agg_synth_month_13')
      const d00 = diags.find((d) => d.recordId === 'agg_synth_month_00')
      assert.ok(d13 && d13.reason === 'invalid_aggregate_cycle_date', 'Month 13 diagnostic emitted')
      assert.ok(d00 && d00.reason === 'invalid_aggregate_cycle_date', 'Month 00 diagnostic emitted')
    })

    it('rejects aggregateCycleDate with year zero (0000-01-01) and emits invalid_aggregate_cycle_date', () => {
      const yearZeroAgg: ActivitySession = {
        id: 'agg_synth_year_zero',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T00:00:00.000Z',
        endTime: '2026-03-18T23:59:59.000Z',
        durationSeconds: 3600,
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '0000-01-01', // Year zero is invalid
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [yearZeroAgg]

      const sum = trackingService.getSummary(new Date('2026-03-18T12:00:00.000Z'), 'Daily')
      assert.equal(sum.totalMinutes, 0, 'Year zero aggregate must be excluded from totals')

      const diags = getAttributionDiagnostics()
      const found = diags.find((d) => d.recordId === 'agg_synth_year_zero')
      assert.ok(found, 'Diagnostic must be emitted for year-zero aggregateCycleDate')
      assert.equal(found.reason, 'invalid_aggregate_cycle_date')
    })

    it('accepts leap-year aggregate 2024-02-29 and standard 2025-02-28, rejecting non-leap 2025-02-29', () => {
      // Leap year 2024 aggregate
      const leapAgg: ActivitySession = {
        id: 'agg_synth_leap_2024',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2024-02-29T00:00:00.000Z',
        endTime: '2024-02-29T23:59:59.000Z',
        durationSeconds: 3600, // 60 mins
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '2024-02-29', // Valid leap day
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2024-02-29T00:00:00.000Z',
        updatedAt: '2024-02-29T00:00:00.000Z',
        deletedAt: null,
      }

      // Valid standard Feb 28 aggregate
      const validStdAgg: ActivitySession = {
        id: 'agg_synth_std_2025',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2025-02-28T00:00:00.000Z',
        endTime: '2025-02-28T23:59:59.000Z',
        durationSeconds: 2700, // 45 mins
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '2025-02-28', // Valid
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2025-02-28T00:00:00.000Z',
        updatedAt: '2025-02-28T00:00:00.000Z',
        deletedAt: null,
      }

      // Non-leap year 2025 Feb 29 aggregate (impossible!)
      const nonLeapAgg: ActivitySession = {
        id: 'agg_synth_nonleap_2025',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2025-02-28T00:00:00.000Z',
        endTime: '2025-02-28T23:59:59.000Z',
        durationSeconds: 3600, // 60 mins
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '2025-02-29', // Impossible in 2025
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2025-02-28T00:00:00.000Z',
        updatedAt: '2025-02-28T00:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [leapAgg, validStdAgg, nonLeapAgg]

      // 1. Verify 2024-02-29 includes the leap aggregate
      const sum2024 = trackingService.getSummary(new Date('2024-02-29T12:00:00.000Z'), 'Daily')
      assert.equal(sum2024.totalMinutes, 60, 'Leap-year Feb 29 aggregate is included in 2024-02-29 totals')

      // 2. Verify 2025-02-28 includes only the valid 45-min aggregate, excluding the non-leap Feb 29 aggregate
      const sum2025 = trackingService.getSummary(new Date('2025-02-28T12:00:00.000Z'), 'Daily')
      assert.equal(sum2025.totalMinutes, 45, '2025-02-28 summary includes only the valid standard aggregate')

      // 3. Verify non-leap Feb 29 emitted diagnostic
      const diags = getAttributionDiagnostics()
      const nonLeapDiag = diags.find((d) => d.recordId === 'agg_synth_nonleap_2025')
      assert.ok(nonLeapDiag, 'Diagnostic emitted for impossible non-leap Feb 29')
      assert.equal(nonLeapDiag.reason, 'invalid_aggregate_cycle_date')
    })

    it('correctly attributes valid aggregateCycleDate under custom cycle boundary (e.g. 04:00 reset)', () => {
      const customConfig: CycleConfig = {
        resetTime: '04:00',
        timezone: 'UTC',
        weekStartDay: 'monday',
      }

      // Query instant on 2026-03-18 at 10:00 UTC (after 04:00 reset)
      const afterReset = new Date('2026-03-18T10:00:00.000Z')
      const cycleDateAfter = getCycleDateForTimestamp(afterReset.getTime(), customConfig)
      assert.equal(cycleDateAfter, '2026-03-18', 'Timestamp after 04:00 reset belongs to 2026-03-18 cycle')

      const boundsAfter = getPeriodCycleBounds('Daily', afterReset, customConfig)
      assert.deepEqual(boundsAfter.cycleDates, ['2026-03-18'])

      // Query instant on 2026-03-18 at 02:00 UTC (before 04:00 reset)
      const beforeReset = new Date('2026-03-18T02:00:00.000Z')
      const cycleDateBefore = getCycleDateForTimestamp(beforeReset.getTime(), customConfig)
      assert.equal(cycleDateBefore, '2026-03-17', 'Timestamp before 04:00 reset belongs to 2026-03-17 cycle')

      const boundsBefore = getPeriodCycleBounds('Daily', beforeReset, customConfig)
      assert.deepEqual(boundsBefore.cycleDates, ['2026-03-17'])

      // Synthetic aggregate for 2026-03-18 matches the 2026-03-18 cycle, but not the 2026-03-17 cycle
      const agg18: ActivitySession = {
        id: 'agg_synth_custom_cycle_18',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T00:00:00.000Z',
        endTime: '2026-03-18T23:59:59.000Z',
        durationSeconds: 3600,
        detailLevel: 'basic',
        isSynthetic: true,
        aggregateCycleDate: '2026-03-18',
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
        deletedAt: null,
      }

      // Check inclusion against bounds
      assert.equal(boundsAfter.cycleDates.includes(agg18.aggregateCycleDate!), true, 'Included in 2026-03-18 cycle bounds')
      assert.equal(boundsBefore.cycleDates.includes(agg18.aggregateCycleDate!), false, 'Excluded from 2026-03-17 cycle bounds')
    })

    it('inconsistent historical record with valid start is counted once using stored duration on start cycle date', () => {
      // Valid start at 2026-03-18 10:00, but endTime spans 2 hours with duration of only 45 minutes (2700s)
      const inconsistentSession: ActivitySession = {
        id: 'hist_inconsistent_1',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Figma',
        startTime: '2026-03-18T10:00:00.000Z',
        endTime: '2026-03-18T12:00:00.000Z',
        durationSeconds: 2700, // 45 min stored duration
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Design',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T12:00:00.000Z',
        updatedAt: '2026-03-18T12:00:00.000Z',
        deletedAt: null,
      }

      ;(trackingService as any).cachedSessions = [inconsistentSession]

      // Counted on start cycle date (March 18) using stored duration (45m)
      const sum18 = trackingService.getSummary(new Date('2026-03-18T12:00:00.000Z'), 'Daily')
      assert.equal(sum18.totalMinutes, 45, 'Inconsistent record counted using stored duration on start cycle date')

      // Excluded from adjacent date
      const sum19 = trackingService.getSummary(new Date('2026-03-19T12:00:00.000Z'), 'Daily')
      assert.equal(sum19.totalMinutes, 0, 'Not duplicated to adjacent date')

      // Excluded from hourly trends (clipSessionToPeriod rejects inconsistent timing)
      const hourly = trackingService.getTrendData('Daily', new Date('2026-03-18T12:00:00.000Z'))
      assert.ok(hourly.every((slot) => slot.apps === 0), 'Inconsistent record excluded from hourly trend data')

      // Excluded from uninterrupted focus
      const focusMins = calculateLongestContinuousProductiveMinutes([inconsistentSession], dailyBounds)
      assert.equal(focusMins, 0, 'Inconsistent record excluded from uninterrupted focus calculation')
    })
  })

  describe('5. Genuine Basic Mode Manual Sessions & Focus Selector Tests (Production Helper)', () => {
    it('genuine manually recorded Basic Mode sessions with valid timestamps and duration remain eligible', () => {
      // User in Basic Mode manually logs a 90-minute productive study session from 10:00 to 11:30
      const genuineBasicSession: ActivitySession = {
        id: 'genuine_manual_basic',
        userId: 'u1',
        deviceId: 'd1',
        source: 'manual',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T10:00:00.000Z',
        endTime: '2026-03-18T11:30:00.000Z',
        durationSeconds: 5400, // 90 min consistent
        detailLevel: 'basic',  // Basic Mode
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-03-18T11:30:00.000Z',
        updatedAt: '2026-03-18T11:30:00.000Z',
        deletedAt: null,
      }

      // Verify production helper getEligibleFocusSession
      const eligible = getEligibleFocusSession(genuineBasicSession, dailyBounds)
      assert.ok(eligible !== null, 'Genuine Basic Mode session must be eligible')
      assert.equal(eligible.durationSeconds, 5400)

      // Verify calculateLongestContinuousProductiveMinutes (used by Overview)
      const focusMins = calculateLongestContinuousProductiveMinutes([genuineBasicSession], dailyBounds)
      assert.equal(focusMins, 90, 'Genuine Basic Mode session achieves 90 minutes uninterrupted focus')
    })

    it('explicitly synthetic aggregates remain excluded in production helper', () => {
      const syntheticSession: ActivitySession = {
        id: 'agg_synth_daily_vs_code',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T00:00:00.000Z',
        endTime: '2026-03-18T23:59:59.000Z',
        durationSeconds: 5400,
        detailLevel: 'basic',
        isSynthetic: true,
        windowTitle: 'VS Code (Daily aggregate)',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
        deletedAt: null,
      }

      const eligible = getEligibleFocusSession(syntheticSession, dailyBounds)
      assert.equal(eligible, null, 'Synthetic aggregate must return null from getEligibleFocusSession')

      const focusMins = calculateLongestContinuousProductiveMinutes([syntheticSession], dailyBounds)
      assert.equal(focusMins, 0, 'Synthetic aggregate must yield 0 continuous minutes')
    })

    it('inconsistent or invalid records remain excluded in production helper', () => {
      const inconsistentSession: ActivitySession = {
        id: 'bad_timing_session',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'VS Code',
        startTime: '2026-03-18T10:00:00.000Z',
        endTime: '2026-03-18T12:00:00.000Z',
        durationSeconds: 300, // Inconsistent (300s vs 7200s elapsed)
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T12:00:00.000Z',
        updatedAt: '2026-03-18T12:00:00.000Z',
        deletedAt: null,
      }

      assert.equal(getEligibleFocusSession(inconsistentSession, dailyBounds), null)
      assert.equal(calculateLongestContinuousProductiveMinutes([inconsistentSession], dailyBounds), 0)
    })

    it('separate genuine sessions are not combined to manufacture continuity', () => {
      const separate: ActivitySession[] = [
        {
          id: 's1',
          userId: 'u1',
          deviceId: 'd1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'VS Code',
          startTime: '2026-03-18T09:00:00.000Z',
          endTime: '2026-03-18T09:30:00.000Z',
          durationSeconds: 1800,
          detailLevel: 'detailed',
          classification: 'Productive',
          category: 'Development',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-18T09:30:00.000Z',
          updatedAt: '2026-03-18T09:30:00.000Z',
          deletedAt: null,
        },
        {
          id: 's2',
          userId: 'u1',
          deviceId: 'd1',
          source: 'desktop_agent',
          sourceType: 'app',
          appName: 'VS Code',
          startTime: '2026-03-18T12:00:00.000Z',
          endTime: '2026-03-18T12:30:00.000Z',
          durationSeconds: 1800,
          detailLevel: 'detailed',
          classification: 'Productive',
          category: 'Development',
          syncStatus: 'synced',
          version: 1,
          createdAt: '2026-03-18T12:30:00.000Z',
          updatedAt: '2026-03-18T12:30:00.000Z',
          deletedAt: null,
        },
      ]

      const focusMins = calculateLongestContinuousProductiveMinutes(separate, dailyBounds)
      assert.equal(focusMins, 30, 'Separate 30m sessions must yield 30m uninterrupted focus, NOT 60m')
    })
  })

  describe('6. Reports Consistency & Production Snapshot Guard', () => {
    it('exercises actual production canCreateReportSnapshot export from ReportsPage', () => {
      assert.equal(typeof canCreateReportSnapshot, 'function')
      assert.equal(canCreateReportSnapshot('Weekly', null), true, 'Allowed on live Weekly view')
      assert.equal(canCreateReportSnapshot('Monthly', null), true, 'Allowed on live Monthly view')
      assert.equal(canCreateReportSnapshot('Daily', null), false, 'Disallowed on Daily view')
      assert.equal(
        canCreateReportSnapshot('Weekly', { id: 'rep-historical-1', type: 'Weekly', title: 'Saved Report' }),
        false,
        'Disallowed while viewing historical report snapshot'
      )
    })

    it('reports aggregation agrees with tracking-service source-cycle attribution', () => {
      // Daily, Weekly, and Last 30 Days summaries follow identical canonical source-cycle totals
      const dailySum = trackingService.getSummary(testDate, 'Daily')
      const weeklySum = trackingService.getSummary(testDate, 'Weekly')
      const monthlySum = trackingService.getSummary(testDate, 'Last 30 days')

      assert.ok(dailySum.totalMinutes > 0)
      assert.ok(weeklySum.totalMinutes >= dailySum.totalMinutes)
      assert.ok(monthlySum.totalMinutes >= weeklySum.totalMinutes)
    })
  })

  describe('7. Privacy Boundary: Qualitative Domain Observation Model & Service Boundary Neutralization', () => {
    it('neutralizes per-domain duration derivation and exposure through summary and context', () => {
      const summary = trackingService.getSummary(testDate, 'Daily')
      assert.deepEqual(summary.topDomains, [], 'Summary topDomains is empty')
    })

    it('getTopDomains returns empty array directly at the service boundary even with domain-linked sessions', async () => {
      const topDomainsDaily = trackingService.getTopDomains('Daily', testDate)
      assert.deepEqual(topDomainsDaily, [], 'Daily getTopDomains must return [] at service boundary')

      const topDomainsWeekly = trackingService.getTopDomains('Weekly', testDate)
      assert.deepEqual(topDomainsWeekly, [], 'Weekly getTopDomains must return [] at service boundary')

      await trackingService.addManualSession({
        appName: 'Chrome',
        sourceType: 'website',
        domain: 'docs.github.com',
        startTime: '2026-03-18T16:00:00.000Z',
        endTime: '2026-03-18T16:30:00.000Z',
        durationSeconds: 1800,
        classification: 'Productive',
        category: 'Development',
      })

      const topDomainsAfter = trackingService.getTopDomains('Daily', testDate)
      assert.deepEqual(topDomainsAfter, [], 'getTopDomains remains strictly empty')
    })
  })
})
