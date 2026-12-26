import { test } from 'node:test'
import assert from 'node:assert/strict'
import { timelineDurationWidth } from '../../src/core/utils/timelineDuration.ts'

test('timeline uses proportional seconds on a fixed hour scale', () => {
  for (const seconds of [2, 15, 67, 98, 300, 1800, 3600]) {
    assert.equal(parseFloat(timelineDurationWidth(seconds)), seconds / 3600 * 100)
  }
  assert.ok(Math.abs(parseFloat(timelineDurationWidth(300)) / parseFloat(timelineDurationWidth(15)) - 20) < 1e-10)
})

test('long sessions cap at an hour and invalid durations have zero width', () => {
  assert.equal(timelineDurationWidth(86400), '100%')
  for (const seconds of [0, -1, NaN, Infinity]) assert.equal(timelineDurationWidth(seconds), '0%')
})
