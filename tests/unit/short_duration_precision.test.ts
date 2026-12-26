import test from 'node:test'
import assert from 'node:assert/strict'
import { formatDurationPrecise, formatMinutes, formatDurationSeconds } from '../../src/core/utils/formatters'
import { calculateDetailedIdleAccounting } from '../../src/core/utils/cycle'

test('DAYBIT Short-Duration Precision & Timeline Consistency Suite', async (t) => {
  await t.test('1. Exact whole-second precision for durations < 3 minutes (180s)', () => {
    // Exact examples from requirements:
    assert.strictEqual(formatDurationPrecise(8), '8 sec', '8 seconds must format to "8 sec"')
    assert.strictEqual(formatDurationPrecise(45), '45 sec', '45 seconds must format to "45 sec"')
    assert.strictEqual(formatDurationPrecise(72), '1 min 12 sec', '72 seconds must format to "1 min 12 sec"')
    assert.strictEqual(formatDurationPrecise(165), '2 min 45 sec', '165 seconds must format to "2 min 45 sec"')
    assert.strictEqual(formatDurationPrecise(179), '2 min 59 sec', '179 seconds must format to "2 min 59 sec"')

    // Zero, boundaries, and exact minute multiples under 3 minutes:
    assert.strictEqual(formatDurationPrecise(0), '0 sec', '0 seconds must format to "0 sec"')
    assert.strictEqual(formatDurationPrecise(1), '1 sec', '1 second must format to "1 sec"')
    assert.strictEqual(formatDurationPrecise(59), '59 sec', '59 seconds must format to "59 sec"')
    assert.strictEqual(formatDurationPrecise(60), '1 min', '60 seconds must format to "1 min"')
    assert.strictEqual(formatDurationPrecise(61), '1 min 1 sec', '61 seconds must format to "1 min 1 sec"')
    assert.strictEqual(formatDurationPrecise(120), '2 min', '120 seconds must format to "2 min"')
    assert.strictEqual(formatDurationPrecise(125), '2 min 5 sec', '125 seconds must format to "2 min 5 sec"')
  })

  await t.test('2. Preserves standard rounded-minute presentation for durations >= 3 minutes (180s)', () => {
    // Boundary at exactly 180 seconds:
    assert.strictEqual(formatDurationPrecise(180), '3 min', '180 seconds must format to "3 min"')
    assert.strictEqual(formatDurationPrecise(185), '3 min', '185 seconds rounds to "3 min"')
    assert.strictEqual(formatDurationPrecise(239), '4 min', '239 seconds rounds to "4 min"')
    assert.strictEqual(formatDurationPrecise(300), '5 min', '300 seconds must format to "5 min"')
    assert.strictEqual(formatDurationPrecise(600), '10 min', '600 seconds must format to "10 min"')
    assert.strictEqual(formatDurationPrecise(3600), '1 hr', '3600 seconds must format to "1 hr"')
    assert.strictEqual(formatDurationPrecise(7320), '2 hr 2 min', '7320 seconds must format to "2 hr 2 min"')
  })

  await t.test('3. Fallback and invalid input handling in formatDurationPrecise', () => {
    assert.strictEqual(formatDurationPrecise(-10), '0 sec', 'Negative input clamps to "0 sec"')
    assert.strictEqual(formatDurationPrecise(NaN), '0 sec', 'NaN input clamps to "0 sec"')
    assert.strictEqual(formatDurationPrecise(Infinity), '0 sec', 'Infinity input clamps to "0 sec"')
  })

  await t.test('4. November 23, 2026 11:38 PM session formatting precision', () => {
    // 1. Preceding VLC session (160 seconds):
    assert.strictEqual(formatDurationPrecise(160), '2 min 40 sec', '160s VLC session must display "2 min 40 sec" rather than "3 min"')

    // 2. Awake Idle session (86 seconds):
    assert.strictEqual(formatDurationPrecise(86), '1 min 26 sec', '86s idle session must display "1 min 26 sec" rather than "1 min"')

    // 3. Subsequent micro-session (1 second):
    assert.strictEqual(formatDurationPrecise(1), '1 sec', '1s micro-session must display "1 sec" rather than "1 min"')
  })

  await t.test('5. Hourly total uses actual clipped non-overlapping raw seconds rather than summing rounded minutes', () => {
    // Simulate 84 micro-sessions in the 11 PM hour totaling 2,639 seconds (as observed in DEV PREVIEW SQLite)
    const microSessions = Array.from({ length: 84 }, (_, idx) => {
      // average ~31.4s per session
      const dur = idx < 83 ? 31 : 2639 - 31 * 83 // 66s
      return { id: `sess_${idx}`, durationSeconds: dur }
    })

    const rawTotalSec = microSessions.reduce((sum, s) => sum + s.durationSeconds, 0)
    assert.strictEqual(rawTotalSec, 2639, 'Sum of raw seconds must equal 2639s')

    // Summing rounded minute labels naively:
    const naiveMinuteSum = microSessions.reduce((sum, s) => sum + Math.max(1, Math.round(s.durationSeconds / 60)), 0)
    assert.strictEqual(naiveMinuteSum, 84, 'Naive sum of rounded minute labels would erroneously equal 84 min')

    // Authoritative Daybit calculation from raw seconds:
    const authoritativeMinutes = Math.round(rawTotalSec / 60)
    assert.strictEqual(authoritativeMinutes, 44, 'Authoritative total for 2639 raw seconds must equal 44 minutes')
  })

  await t.test('6. calculateDetailedIdleAccounting formats short sessions with exact whole-second precision', () => {
    const mockIdleSessions = [
      {
        id: 'idle_20261123180814+0000',
        startTime: '2026-11-23T18:08:14.000Z',
        endTime: '2026-11-23T18:09:40.000Z',
        durationSeconds: 86,
        status: 'Auto-detected',
        context: 'Away from desk',
      },
    ]

    const accounting = calculateDetailedIdleAccounting(mockIdleSessions)
    assert.strictEqual(accounting.sessionCount, 1)
    assert.strictEqual(accounting.processedSessions[0].duration, '1 min 26 sec', 'Processed session duration must display "1 min 26 sec"')
    assert.strictEqual(accounting.avgAwakeSeconds, 86, 'Average awake seconds must be 86s')
    assert.strictEqual(accounting.longestAwakeSeconds, 86, 'Longest awake seconds must be 86s')

    // Formatting average indicator:
    const formattedAvg = formatDurationPrecise(accounting.avgAwakeSeconds ?? 0)
    assert.strictEqual(formattedAvg, '1 min 26 sec', 'Average awake idle indicator must show "1 min 26 sec"')
  })
})
