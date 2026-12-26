import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveLocalWallTimeToUtc,
  getCycleDateForTimestamp,
  getCycleBounds,
  getAlignedWeekBounds,
  partitionIntervalAcrossCycles,
  getDstPhase,
  getMinuteSlot,
  resolveEffectiveTimezone,
  parseResetTime,
} from '../../src/core/utils/cycle.ts'

test('Vector 1: US Eastern 1-Hour Spring-Forward Gap (America/New_York, 2026-03-08 02:30:00)', () => {
  const utcMs = resolveLocalWallTimeToUtc(2026, 3, 8, 2, 30, 0, 'America/New_York')
  const actualIso = new Date(utcMs).toISOString()
  assert.equal(actualIso, '2026-03-08T07:00:00.000Z')
})

test('Vector 2: US Eastern 1-Hour Fall-Back Overlap (America/New_York, 2026-11-01 01:30:00)', () => {
  const utcMs = resolveLocalWallTimeToUtc(2026, 11, 1, 1, 30, 0, 'America/New_York')
  const actualIso = new Date(utcMs).toISOString()
  assert.equal(actualIso, '2026-11-01T05:30:00.000Z')
})

test('Vector 3: Lord Howe 30-Minute Spring-Forward Gap (Australia/Lord_Howe, 2026-10-04 02:15:00)', () => {
  const utcMs = resolveLocalWallTimeToUtc(2026, 10, 4, 2, 15, 0, 'Australia/Lord_Howe')
  const actualIso = new Date(utcMs).toISOString()
  assert.equal(actualIso, '2026-10-03T15:30:00.000Z')
})

test('Vector 4: Chatham Islands 45-Minute Fall-Back Overlap (Pacific/Chatham, 2026-04-05 03:00:00)', () => {
  const utcMs = resolveLocalWallTimeToUtc(2026, 4, 5, 3, 0, 0, 'Pacific/Chatham')
  const actualIso = new Date(utcMs).toISOString()
  assert.equal(actualIso, '2026-04-04T13:15:00.000Z')
})

test('Vector 5: 12:00 PM Noon Reset Anchor Tiebreak (UTC, 2026-06-15)', () => {
  const config = { resetTime: '12:00', timezone: 'UTC', weekStartDay: 'monday' as const }
  const tBefore = Date.UTC(2026, 5, 15, 11, 59, 59)
  const tAt = Date.UTC(2026, 5, 15, 12, 0, 0)
  assert.equal(getCycleDateForTimestamp(tBefore, config), '2026-06-14')
  assert.equal(getCycleDateForTimestamp(tAt, config), '2026-06-15')
})

test('Vector 6: Basic Mode Repeated Minute Phase Disambiguation (America/New_York, 2026-11-01 01:30:00)', () => {
  const occ1 = Date.UTC(2026, 10, 1, 5, 30, 0)
  const occ2 = Date.UTC(2026, 10, 1, 6, 30, 0)
  assert.equal(getDstPhase(occ1, 'America/New_York'), 0)
  assert.equal(getDstPhase(occ2, 'America/New_York'), 1)
})

test('Safeguard 1: Manual Timezone Precedence over OS Detection', () => {
  const manualTz = 'Asia/Tokyo'
  const resolved = resolveEffectiveTimezone(manualTz)
  assert.equal(resolved, 'Asia/Tokyo')
})

test('INV-01: Circadian Midpoint Rule for Evening Reset (10:00 PM Friday -> Saturday)', () => {
  const config = { resetTime: '22:00', timezone: 'UTC', weekStartDay: 'monday' as const }
  // Friday 2026-10-16 at 22:00 UTC
  const fridayEveningMs = Date.UTC(2026, 9, 16, 22, 0, 0)
  const cycleDate = getCycleDateForTimestamp(fridayEveningMs, config)
  assert.equal(cycleDate, '2026-10-17') // Saturday cycle

  const bounds = getCycleBounds('2026-10-17', config)
  assert.equal(bounds.startUtc, '2026-10-16T22:00:00.000Z')
  assert.equal(bounds.endUtc, '2026-10-17T22:00:00.000Z')
})

test('INV-05: Weekly Boundary Alignment across 7 contiguous cycles', () => {
  const config = { resetTime: '03:00', timezone: 'UTC', weekStartDay: 'monday' as const }
  const week = getAlignedWeekBounds('2026-06-17', config) // Wednesday
  assert.equal(week.weekStartDate, '2026-06-15') // Monday
  assert.equal(week.cycleDates.length, 7)
  assert.equal(week.cycleDates[0], '2026-06-15')
  assert.equal(week.cycleDates[6], '2026-06-21')
  assert.equal(week.startUtc, '2026-06-15T03:00:00.000Z')
  assert.equal(week.endUtc, '2026-06-22T03:00:00.000Z')
})

test('INV-14: Sub-hour partitioning across cycle reset boundary (12:39 AM reset)', () => {
  const config = { resetTime: '00:39', timezone: 'UTC', weekStartDay: 'monday' as const }
  // Session from 00:20:00 to 01:00:00 UTC (40 minutes, 2400 seconds)
  const start = '2026-06-15T00:20:00.000Z'
  const end = '2026-06-15T01:00:00.000Z'
  const slices = partitionIntervalAcrossCycles(start, end, config)

  assert.equal(slices.length, 2)
  // First slice belongs to 2026-06-14 (19 minutes: 00:20:00 to 00:39:00 = 1140s)
  assert.equal(slices[0].cycleDate, '2026-06-14')
  assert.equal(slices[0].durationSeconds, 1140)
  // Second slice belongs to 2026-06-15 (21 minutes: 00:39:00 to 01:00:00 = 1260s)
  assert.equal(slices[1].cycleDate, '2026-06-15')
  assert.equal(slices[1].durationSeconds, 1260)
  // Exact integer conservation: 1140 + 1260 = 2400
  assert.equal(slices[0].durationSeconds + slices[1].durationSeconds, 2400)
})
