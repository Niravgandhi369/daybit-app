import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveClassificationType } from '../../src/core/models/classification.model'
import { getPeriodCycleBounds } from '../../src/core/utils/cycle'

const cycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday' as const,
}

test('Group C report and website periods use canonical cycle boundaries', () => {
  const selectedDate = new Date('2026-11-11T12:00:00.000Z')

  assert.equal(getPeriodCycleBounds('Daily', selectedDate, cycleConfig).cycleDates.length, 1)
  assert.equal(getPeriodCycleBounds('Weekly', selectedDate, cycleConfig).cycleDates.length, 7)
  assert.equal(getPeriodCycleBounds('Last 30 days', selectedDate, cycleConfig).cycleDates.length, 30)
})

test('Group C website classification preserves explicit overrides and leaves unknown domains Undefined', () => {
  const entries = [
    { name: 'github.com', category: 'Productive' as const },
    { name: 'youtube.com', category: 'Unproductive' as const },
  ]

  assert.equal(resolveClassificationType(' GITHUB.COM ', entries), 'Productive')
  assert.equal(resolveClassificationType('youtube.com', entries), 'Unproductive')
  assert.equal(resolveClassificationType('unknown.example', entries), 'Undefined')
})
