import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { canCreateReportSnapshot } from '../../src/pages/dashboard/ReportsPage'
import { getMiniMetricValueClass } from '../../src/components/layout/MiniMetric'

test('Reports Page: canCreateReportSnapshot invariant enforcement', () => {
  assert.equal(canCreateReportSnapshot('Weekly', null), true)
  assert.equal(canCreateReportSnapshot('Monthly', null), true)
  // Daily reports cannot create snapshots
  assert.equal(canCreateReportSnapshot('Daily', null), false)
  // Historical snapshots are immutable
  assert.equal(canCreateReportSnapshot('Weekly', { id: 'hist-1' }), false)
  assert.equal(canCreateReportSnapshot('Monthly', { id: 'hist-2' }), false)
})

test('MiniMetric: value font scaling classes prevent numerical overflow', () => {
  assert.equal(getMiniMetricValueClass('85%'), 'text-xl sm:text-2xl')
  assert.equal(getMiniMetricValueClass('5 hr 42 min'), 'text-xl sm:text-2xl')
  assert.equal(getMiniMetricValueClass('100 hr 45 min'), 'text-lg sm:text-xl')
  assert.equal(getMiniMetricValueClass('10000 hr 30 min'), 'text-base sm:text-lg')
})

test('MiniMetric: structural layout guarantees consistent heights and gap separation', () => {
  const filePath = path.resolve('src/components/layout/MiniMetric.tsx')
  const content = fs.readFileSync(filePath, 'utf8')

  // Invariant 1: Equal card height through flex-col and h-full
  assert.ok(content.includes('flex flex-col justify-between h-full'), 'MiniMetric must have flex flex-col justify-between h-full')

  // Invariant 2: Explicit gap separation preventing text colliding with icon
  assert.ok(content.includes('gap-3'), 'MiniMetric must provide gap separation between text and icon')

  // Invariant 3: Truncate on label preventing awkward wraps
  assert.ok(content.includes('truncate'), 'MiniMetric label must truncate safely')
})

test('ReportsPage: layout and spacing architecture invariants', () => {
  const filePath = path.resolve('src/pages/dashboard/ReportsPage.tsx')
  const content = fs.readFileSync(filePath, 'utf8')

  // Invariant 1: Main cards arranged in clean two-column grid on desktop without cramped 4-column compression
  assert.ok(
    content.includes('grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:gap-5'),
    'Main summary cards must be in a clean two-column grid on desktop with ample gap'
  )
  assert.ok(
    !content.includes('xl:grid-cols-4'),
    'Main summary cards must not be forced into a cramped 4-column row on desktop'
  )

  // Invariant 2: Classification summary cards have positive top margin separating them from main cards
  assert.ok(
    content.includes('mt-4 sm:mt-5 lg:mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5'),
    'Classification cards must have proper top margin and responsive 5-column wide desktop layout'
  )

  // Invariant 3: Classification cards have equal height and balanced mobile column span
  assert.ok(
    content.includes('last:col-span-2 sm:last:col-span-1'),
    'Classification cards must span 2 columns on mobile for the 5th card'
  )
  assert.ok(
    content.includes('flex flex-col justify-between h-full min-w-0'),
    'Classification cards must have equal height and flex column layout'
  )

  // Invariant 4: Productivity Comparison Chart has clear separation and full content width
  assert.ok(
    content.includes('section className="card mt-4 sm:mt-5 lg:mt-6 p-4 sm:p-6 w-full min-w-0"'),
    'Chart section must have clear margin separation, generous padding, and full content width'
  )

  // Invariant 5: Chart header flex column on mobile to prevent label collision
  assert.ok(
    content.includes('flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3'),
    'Chart header must wrap into flex-col on mobile to prevent badge collision'
  )
})
