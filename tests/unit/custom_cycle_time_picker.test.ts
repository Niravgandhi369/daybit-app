import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parse24To12,
  format12To24,
  format12Display,
  getCycleBounds,
  getCycleDateForTimestamp,
  resolveEffectiveTimezone,
  resolveLocalWallTimeToUtc,
} from '../../src/core/utils/cycle.ts'

test('Custom Reset Time Vector 1: 12:34 AM -> 00:34', () => {
  const time24 = format12To24(12, 34, 'AM')
  assert.equal(time24, '00:34')

  const parsed = parse24To12('00:34')
  assert.equal(parsed.hour12, 12)
  assert.equal(parsed.minute, 34)
  assert.equal(parsed.period, 'AM')

  const display = format12Display(parsed.hour12, parsed.minute, parsed.period)
  assert.equal(display, '12:34 AM')
})

test('Custom Reset Time Vector 2: 2:33 PM -> 14:33', () => {
  const time24 = format12To24(2, 33, 'PM')
  assert.equal(time24, '14:33')

  const parsed = parse24To12('14:33')
  assert.equal(parsed.hour12, 2)
  assert.equal(parsed.minute, 33)
  assert.equal(parsed.period, 'PM')

  const display = format12Display(parsed.hour12, parsed.minute, parsed.period)
  assert.equal(display, '2:33 PM')
})

test('Custom Reset Time Vector 3: 6:47 AM -> 06:47', () => {
  const time24 = format12To24(6, 47, 'AM')
  assert.equal(time24, '06:47')

  const parsed = parse24To12('06:47')
  assert.equal(parsed.hour12, 6)
  assert.equal(parsed.minute, 47)
  assert.equal(parsed.period, 'AM')

  const display = format12Display(parsed.hour12, parsed.minute, parsed.period)
  assert.equal(display, '6:47 AM')
})

test('Custom Reset Time Vector 4: 11:59 PM -> 23:59', () => {
  const time24 = format12To24(11, 59, 'PM')
  assert.equal(time24, '23:59')

  const parsed = parse24To12('23:59')
  assert.equal(parsed.hour12, 11)
  assert.equal(parsed.minute, 59)
  assert.equal(parsed.period, 'PM')

  const display = format12Display(parsed.hour12, parsed.minute, parsed.period)
  assert.equal(display, '11:59 PM')
})

test('Custom Reset Time Vector 5: Switching between presets and custom values', () => {
  const presets = [
    { label: '12:00 AM', val: '00:00', h: 12, m: 0, p: 'AM' as const },
    { label: '3:00 AM (Night)', val: '03:00', h: 3, m: 0, p: 'AM' as const },
    { label: '4:00 AM', val: '04:00', h: 4, m: 0, p: 'AM' as const },
    { label: '5:00 AM', val: '05:00', h: 5, m: 0, p: 'AM' as const },
  ]

  // Presets update 12h picker state accurately
  for (const preset of presets) {
    const parsed = parse24To12(preset.val)
    assert.equal(parsed.hour12, preset.h)
    assert.equal(parsed.minute, preset.m)
    assert.equal(parsed.period, preset.p)
    assert.equal(format12To24(parsed.hour12, parsed.minute, parsed.period), preset.val)
  }

  // Editing custom minutes deviates from preset
  const customTime = format12To24(3, 34, 'AM') // from 3:00 AM -> 3:34 AM
  assert.equal(customTime, '03:34')
  assert.equal(presets.some((p) => p.val === customTime), false)
})

test('Custom Reset Time Vector 6: Persistence simulation after application restart', () => {
  const testStorage = new Map<string, string>()

  // 1. User saves custom reset time 14:33
  testStorage.set('cycleResetTime', '14:33')

  // 2. Restart / re-read from storage
  const restoredTime24 = testStorage.get('cycleResetTime') || '00:00'
  assert.equal(restoredTime24, '14:33')

  // 3. Picker reconstructs accurate 12-hour values
  const { hour12, minute, period } = parse24To12(restoredTime24)
  assert.equal(hour12, 2)
  assert.equal(minute, 33)
  assert.equal(period, 'PM')
  assert.equal(format12Display(hour12, minute, period), '2:33 PM')
})

test('Custom Reset Time Vector 7: Correct Active Cycle Bounds preview with custom times', () => {
  // Test with 12:34 AM custom reset time in UTC
  const configA = { resetTime: '00:34', timezone: 'UTC', weekStartDay: 'monday' as const }
  const cycleDateA = '2026-06-15'
  const boundsA = getCycleBounds(cycleDateA, configA)

  assert.equal(boundsA.startUtc, '2026-06-15T00:34:00.000Z')
  assert.equal(boundsA.endUtc, '2026-06-16T00:34:00.000Z')
  assert.equal(boundsA.endEpochMs - boundsA.startEpochMs, 86400000) // Exactly 24 hours

  // Test with 2:33 PM custom reset time in UTC (afternoon reset, D-01)
  const configB = { resetTime: '14:33', timezone: 'UTC', weekStartDay: 'monday' as const }
  const cycleDateB = '2026-06-15'
  const boundsB = getCycleBounds(cycleDateB, configB)

  // 14:33 is afternoon (> 12:00 PM), per D-01 cycle midpoint rule anchors to 2026-06-15
  assert.equal(boundsB.startUtc, '2026-06-14T14:33:00.000Z')
  assert.equal(boundsB.endUtc, '2026-06-15T14:33:00.000Z')
  assert.equal(boundsB.endEpochMs - boundsB.startEpochMs, 86400000)
})

test('Custom Reset Time Vector 8: Manual timezone override with custom reset time', () => {
  // User sets manual timezone America/New_York with custom reset time 14:33 (2:33 PM)
  const config = { resetTime: '14:33', timezone: 'America/New_York', weekStartDay: 'monday' as const }
  const resolvedTz = resolveEffectiveTimezone(config.timezone)
  assert.equal(resolvedTz, 'America/New_York')

  const bounds = getCycleBounds('2026-06-15', config)
  // In June, New York is EDT (UTC-4). 14:33 EDT = 18:33 UTC
  assert.equal(bounds.startUtc, '2026-06-14T18:33:00.000Z')
  assert.equal(bounds.endUtc, '2026-06-15T18:33:00.000Z')
})

test('Custom Reset Time Vector 9: DST transitions with custom reset time', () => {
  // 1-hour Spring-Forward Gap in New York with custom reset time 02:30 (in the gap)
  const configGap = { resetTime: '02:30', timezone: 'America/New_York', weekStartDay: 'monday' as const }
  const boundsGap = getCycleBounds('2026-03-08', configGap)
  // Deterministic D-06 POSIX gap resolution shifts non-existent 02:30 EDT to 03:00 EDT (07:00 UTC)
  assert.equal(boundsGap.startUtc, '2026-03-08T07:00:00.000Z')

  // 1-hour Fall-Back Overlap in New York with custom reset time 01:30 (ambiguous overlap)
  const configOverlap = { resetTime: '01:30', timezone: 'America/New_York', weekStartDay: 'monday' as const }
  const boundsOverlap = getCycleBounds('2026-11-01', configOverlap)
  // Deterministic D-06 POSIX overlap picks first occurrence (EDT, 05:30 UTC)
  assert.equal(boundsOverlap.startUtc, '2026-11-01T05:30:00.000Z')
})

test('Custom Reset Time Vector 10: Save, dirty tracking, and Cancel behaviour', () => {
  const savedConfig = { resetTime: '00:00', timezone: 'auto', weekStartDay: 'monday' }
  let inputResetTime = savedConfig.resetTime

  // Initially pristine
  let isDirty = inputResetTime !== savedConfig.resetTime
  assert.equal(isDirty, false)

  // User edits to 12:34 AM (00:34)
  inputResetTime = format12To24(12, 34, 'AM')
  assert.equal(inputResetTime, '00:34')
  isDirty = inputResetTime !== savedConfig.resetTime
  assert.equal(isDirty, true)

  // User cancels -> reverts to savedConfig.resetTime
  inputResetTime = savedConfig.resetTime
  isDirty = inputResetTime !== savedConfig.resetTime
  assert.equal(isDirty, false)
  assert.equal(inputResetTime, '00:00')
})

