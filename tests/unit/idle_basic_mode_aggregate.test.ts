import test from 'node:test'
import assert from 'node:assert/strict'
import type { IdleSession, DailyIdleAggregate } from '../../src/core/models'
import {
  getCycleBounds,
  getCycleDateForTimestamp,
  clipSessionToPeriod,
  isSyntheticAggregate,
  type CycleConfig,
} from '../../src/core/utils/cycle'
import { formatMinutes } from '../../src/core/utils/formatters'

test('Idle Detection Basic Mode Aggregate & Presentation Suite', async (t) => {
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'UTC',
    weekStartDay: 'monday',
  }

  // Filter helper matching IdleDetectionPage.tsx implementation
  function filterIdleSessions(
    rawSessions: IdleSession[],
    selectedDate: Date,
    config: CycleConfig
  ) {
    const targetCycleDate = getCycleDateForTimestamp(selectedDate.getTime(), config)
    const bounds = getCycleBounds(targetCycleDate, config)

    const detailedClipped = rawSessions
      .filter((s) => !isSyntheticAggregate(s))
      .map((s) => clipSessionToPeriod(s, bounds))
      .filter((s): s is typeof s & { durationSeconds: number } => s !== null && (s.durationSeconds || 0) > 0)

    const hasDetailedForDate = detailedClipped.length > 0
    const syntheticMatching = hasDetailedForDate
      ? []
      : rawSessions.filter((s) => {
          if (!isSyntheticAggregate(s)) return false
          const sDate = s.aggregateCycleDate || (s.startTime ? s.startTime.slice(0, 10) : '')
          return sDate === targetCycleDate && (s.durationSeconds || 0) > 0
        })

    return [...detailedClipped, ...syntheticMatching]
  }

  function formatIdleSessionItems(filtered: IdleSession[]) {
    return filtered.map((s) => {
      const isSynthetic = isSyntheticAggregate(s)
      return {
        id: s.id,
        start: isSynthetic ? 'All-day' : (s.startTime ? new Date(s.startTime).toISOString() : ''),
        end: isSynthetic ? 'Daily summary' : (s.endTime ? new Date(s.endTime).toISOString() : ''),
        duration: formatMinutes(Math.max(1, Math.round(s.durationSeconds / 60))),
        durationMinutes: Math.round(s.durationSeconds / 60),
        context: s.context || (isSynthetic ? 'Away from desk (Daily aggregate)' : 'Away from desk'),
        status: s.status,
        isSynthetic,
      }
    })
  }

  await t.test('1. Basic Mode aggregate for selected date is preserved and matched', () => {
    const aggregateSession: IdleSession = {
      id: 'agg_synth_idle_101',
      userId: 'usr-local-demo',
      deviceId: 'dev-desktop-local',
      startTime: '2026-11-18T00:00:00.000Z',
      endTime: '2026-11-18T23:59:59.000Z',
      durationSeconds: 2700, // 45 minutes
      thresholdMinutes: 5,
      status: 'Auto-detected',
      context: 'Away from desk (Daily aggregate)',
      source: 'desktop_agent',
      isSynthetic: true,
      aggregateCycleDate: '2026-11-18',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-18T00:00:00.000Z',
      updatedAt: '2026-11-18T23:59:59.000Z',
      deletedAt: null,
    }

    const selectedDate = new Date('2026-11-18T12:00:00Z')
    const results = filterIdleSessions([aggregateSession], selectedDate, cycleConfig)

    assert.strictEqual(results.length, 1, 'Aggregate session must match selected date')
    assert.strictEqual(results[0].durationSeconds, 2700, 'Preserves genuine aggregate duration (45 mins)')
    assert.strictEqual(results[0].isSynthetic, true)

    const items = formatIdleSessionItems(results)
    assert.strictEqual(items[0].start, 'All-day', 'Must not fabricate start time')
    assert.strictEqual(items[0].end, 'Daily summary', 'Must not fabricate end time')
    assert.strictEqual(items[0].duration, '45 min')
    assert.strictEqual(items[0].isSynthetic, true)
  })

  await t.test('2. Different selected date excludes aggregate cleanly', () => {
    const aggregateSession: IdleSession = {
      id: 'agg_synth_idle_101',
      userId: 'usr-local-demo',
      deviceId: 'dev-desktop-local',
      startTime: '2026-11-18T00:00:00.000Z',
      endTime: '2026-11-18T23:59:59.000Z',
      durationSeconds: 2700,
      thresholdMinutes: 5,
      status: 'Auto-detected',
      context: 'Away from desk (Daily aggregate)',
      source: 'desktop_agent',
      isSynthetic: true,
      aggregateCycleDate: '2026-11-18',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-18T00:00:00.000Z',
      updatedAt: '2026-11-18T23:59:59.000Z',
      deletedAt: null,
    }

    const nextDate = new Date('2026-11-19T12:00:00Z')
    const results = filterIdleSessions([aggregateSession], nextDate, cycleConfig)
    assert.strictEqual(results.length, 0, 'Aggregate for 2026-11-18 must not display on 2026-11-19')
  })

  await t.test('3. Daily cycle-boundary handling with configured reset time', () => {
    const customConfig: CycleConfig = {
      resetTime: '04:00',
      timezone: 'UTC',
      weekStartDay: 'monday',
    }

    // A synthetic aggregate attributed to cycle date 2026-11-18
    const aggregateSession: IdleSession = {
      id: 'agg_synth_idle_cycle',
      userId: 'usr-local-demo',
      deviceId: 'dev-desktop-local',
      startTime: '2026-11-18T04:00:00.000Z',
      endTime: '2026-11-19T03:59:59.000Z',
      durationSeconds: 3600, // 60 minutes
      thresholdMinutes: 5,
      status: 'Auto-detected',
      source: 'desktop_agent',
      isSynthetic: true,
      aggregateCycleDate: '2026-11-18',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-18T04:00:00.000Z',
      updatedAt: '2026-11-19T03:59:59.000Z',
      deletedAt: null,
    }

    // Selected date at 03:00 UTC on 2026-11-19 (before 04:00 reset time) maps to cycle date 2026-11-18
    const earlyMorningDate = new Date('2026-11-19T03:00:00.000Z')
    const results = filterIdleSessions([aggregateSession], earlyMorningDate, customConfig)
    assert.strictEqual(results.length, 1, 'Before 04:00 reset, timestamp belongs to previous cycle date')

    // Selected date at 05:00 UTC on 2026-11-19 (after 04:00 reset time) maps to cycle date 2026-11-19
    const afterResetDate = new Date('2026-11-19T05:00:00.000Z')
    const resultsAfter = filterIdleSessions([aggregateSession], afterResetDate, customConfig)
    assert.strictEqual(resultsAfter.length, 0, 'After 04:00 reset, timestamp belongs to new cycle date')
  })

  await t.test('4. Detailed sessions retain correct clipping behavior', () => {
    // Real timestamped idle session from 10:00 to 10:30 UTC (1800s)
    const detailedSession: IdleSession = {
      id: 'idle_det_001',
      userId: 'usr-local-demo',
      deviceId: 'dev-desktop-local',
      startTime: '2026-11-18T10:00:00.000Z',
      endTime: '2026-11-18T10:30:00.000Z',
      durationSeconds: 1800,
      thresholdMinutes: 5,
      status: 'Auto-detected',
      context: 'Coffee break',
      source: 'desktop_agent',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-18T10:30:00.000Z',
      updatedAt: '2026-11-18T10:30:00.000Z',
      deletedAt: null,
    }

    const selectedDate = new Date('2026-11-18T12:00:00Z')
    const results = filterIdleSessions([detailedSession], selectedDate, cycleConfig)
    assert.strictEqual(results.length, 1)
    assert.strictEqual(results[0].id, 'idle_det_001')
    assert.strictEqual(results[0].durationSeconds, 1800)
    assert.strictEqual(isSyntheticAggregate(results[0]), false)

    const items = formatIdleSessionItems(results)
    assert.strictEqual(items[0].isSynthetic, false)
    assert.strictEqual(items[0].duration, '30 min')
    assert.strictEqual(items[0].context, 'Coffee break')
  })

  await t.test('5. No double-counting when detailed sessions exist for same date', () => {
    const detailedSession: IdleSession = {
      id: 'idle_det_002',
      userId: 'usr-local-demo',
      deviceId: 'dev-desktop-local',
      startTime: '2026-11-18T14:00:00.000Z',
      endTime: '2026-11-18T14:20:00.000Z',
      durationSeconds: 1200, // 20 mins
      thresholdMinutes: 5,
      status: 'Auto-detected',
      context: 'Team standup',
      source: 'desktop_agent',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-18T14:20:00.000Z',
      updatedAt: '2026-11-18T14:20:00.000Z',
      deletedAt: null,
    }

    const aggregateSession: IdleSession = {
      id: 'agg_synth_idle_duplicate',
      userId: 'usr-local-demo',
      deviceId: 'dev-desktop-local',
      startTime: '2026-11-18T00:00:00.000Z',
      endTime: '2026-11-18T23:59:59.000Z',
      durationSeconds: 1200,
      thresholdMinutes: 5,
      status: 'Auto-detected',
      source: 'desktop_agent',
      isSynthetic: true,
      aggregateCycleDate: '2026-11-18',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-18T00:00:00.000Z',
      updatedAt: '2026-11-18T23:59:59.000Z',
      deletedAt: null,
    }

    const selectedDate = new Date('2026-11-18T12:00:00Z')
    const results = filterIdleSessions([detailedSession, aggregateSession], selectedDate, cycleConfig)

    assert.strictEqual(results.length, 1, 'Must contain only detailed session, suppressing duplicate aggregate')
    assert.strictEqual(results[0].id, 'idle_det_002')
    assert.strictEqual(results[0].durationSeconds, 1200)
  })

  await t.test('6. Missing or zero aggregate data handles gracefully', () => {
    const zeroAggregateSession: IdleSession = {
      id: 'agg_synth_idle_zero',
      userId: 'usr-local-demo',
      deviceId: 'dev-desktop-local',
      startTime: '2026-11-18T00:00:00.000Z',
      endTime: '2026-11-18T23:59:59.000Z',
      durationSeconds: 0, // Zero idle time
      thresholdMinutes: 5,
      status: 'Auto-detected',
      source: 'desktop_agent',
      isSynthetic: true,
      aggregateCycleDate: '2026-11-18',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-18T00:00:00.000Z',
      updatedAt: '2026-11-18T23:59:59.000Z',
      deletedAt: null,
    }

    const selectedDate = new Date('2026-11-18T12:00:00Z')
    const results = filterIdleSessions([zeroAggregateSession], selectedDate, cycleConfig)
    assert.strictEqual(results.length, 0, 'Zero duration aggregate must not produce false idle session')
  })

  await t.test('7. Aggregate summary read-only presentation guards', () => {
    const aggregateSession: IdleSession = {
      id: 'agg_synth_idle_readonly',
      userId: 'usr-local-demo',
      deviceId: 'dev-desktop-local',
      startTime: '2026-11-18T00:00:00.000Z',
      endTime: '2026-11-18T23:59:59.000Z',
      durationSeconds: 1500, // 25 mins
      thresholdMinutes: 5,
      status: 'Auto-detected',
      context: 'Away from desk (Daily aggregate)',
      source: 'desktop_agent',
      isSynthetic: true,
      aggregateCycleDate: '2026-11-18',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-18T00:00:00.000Z',
      updatedAt: '2026-11-18T23:59:59.000Z',
      deletedAt: null,
    }

    const results = filterIdleSessions([aggregateSession], new Date('2026-11-18T12:00:00Z'), cycleConfig)
    const items = formatIdleSessionItems(results)

    assert.strictEqual(items[0].isSynthetic, true)
    // Verify read-only guard conditions:
    // 1. Synthetic sessions have startsWith('agg_synth_') which blocks mutation handlers
    assert.ok(items[0].id.startsWith('agg_synth_'))
    // 2. Start and End are clean daily summaries without arbitrary timestamps
    assert.strictEqual(items[0].start, 'All-day')
    assert.strictEqual(items[0].end, 'Daily summary')
    assert.strictEqual(items[0].duration, '25 min')
  })
})
