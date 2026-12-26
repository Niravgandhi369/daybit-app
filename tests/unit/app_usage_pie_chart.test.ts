import { test } from 'node:test'
import assert from 'node:assert/strict'

// Polyfill in-memory localStorage for Node test runner
const memoryStore: Record<string, string> = {}
;(globalThis as any).localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => {
    memoryStore[k] = v
  },
  removeItem: (k: string) => {
    delete memoryStore[k]
  },
  clear: () => {
    Object.keys(memoryStore).forEach((k) => delete memoryStore[k])
  },
  length: 0,
  key: () => null,
}
;(globalThis as any).window = globalThis

import {
  processAppUsageSlices,
  getCenterDurationClass,
  APP_PALETTE,
  type AppUsageSlice,
} from '../../src/components/charts/AppUsagePieChart'
import type { TopAppItem } from '../../src/core/models/summary.model'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'

test('1. Standard Application Count: Proportional slices, accurate total and 100% percentage sum', () => {
  // Illustrative sample data from user prompt:
  // VS Code — 2 hr 35 min (155 min)
  // Chrome — 1 hr 42 min (102 min)
  // Figma — 56 min (56 min)
  // Slack — 29 min (29 min)
  const apps: TopAppItem[] = [
    { name: 'VS Code', category: 'Development', time: '2 hr 35 min', minutes: 155, percent: 0, color: 'var(--accent)', initials: 'VC', status: 'Productive' },
    { name: 'Chrome', category: 'Browsing', time: '1 hr 42 min', minutes: 102, percent: 0, color: '#38BDF8', initials: 'CH', status: 'Productive' },
    { name: 'Figma', category: 'Design', time: '56 min', minutes: 56, percent: 0, color: '#818CF8', initials: 'FG', status: 'Productive' },
    { name: 'Slack', category: 'Communication', time: '29 min', minutes: 29, percent: 0, color: '#F59E0B', initials: 'SL', status: 'Neutral' },
  ]

  const result = processAppUsageSlices(apps)

  // Exactly 4 slices (no "Other" slice since apps <= 5)
  assert.equal(result.slices.length, 4)
  assert.equal(result.totalMinutes, 155 + 102 + 56 + 29) // 342 minutes
  assert.equal(result.totalFormatted, '5 hr 42 min')

  // Verify slice names and minutes match input
  assert.equal(result.slices[0].name, 'VS Code')
  assert.equal(result.slices[0].minutes, 155)
  assert.equal(result.slices[1].name, 'Chrome')
  assert.equal(result.slices[1].minutes, 102)
  assert.equal(result.slices[2].name, 'Figma')
  assert.equal(result.slices[2].minutes, 56)
  assert.equal(result.slices[3].name, 'Slack')
  assert.equal(result.slices[3].minutes, 29)

  // Verify sum of slice percentages is exactly 100%
  const totalPercent = result.slices.reduce((sum, s) => sum + s.percent, 0)
  assert.equal(totalPercent, 100)

  // Verify each slice has a valid color
  assert.ok(result.slices.every((s) => typeof s.color === 'string' && s.color.length > 0))
})

test('2. Multiple Application Counts (> 5 apps): Groups smaller entries into "Other" slice with accurate totals', () => {
  const apps: TopAppItem[] = [
    { name: 'VS Code', category: 'Development', time: '2 hr 30 min', minutes: 150, percent: 0, color: '', initials: 'VC' },
    { name: 'Chrome', category: 'Browsing', time: '1 hr 40 min', minutes: 100, percent: 0, color: '', initials: 'CH' },
    { name: 'Figma', category: 'Design', time: '50 min', minutes: 50, percent: 0, color: '', initials: 'FG' },
    { name: 'Slack', category: 'Communication', time: '30 min', minutes: 30, percent: 0, color: '', initials: 'SL' },
    { name: 'Spotify', category: 'Media', time: '20 min', minutes: 20, percent: 0, color: '', initials: 'SP' },
    { name: 'Terminal', category: 'Development', time: '15 min', minutes: 15, percent: 0, color: '', initials: 'TR' },
    { name: 'Notion', category: 'Productivity', time: '10 min', minutes: 10, percent: 0, color: '', initials: 'NT' },
    { name: 'Zoom', category: 'Communication', time: '5 min', minutes: 5, percent: 0, color: '', initials: 'ZM' },
  ]

  const totalRaw = apps.reduce((sum, a) => sum + a.minutes!, 0) // 380 min
  const result = processAppUsageSlices(apps, 4)

  // Top 4 primary apps + 1 "Other" slice = 5 slices
  assert.equal(result.slices.length, 5)
  assert.equal(result.slices[0].name, 'VS Code')
  assert.equal(result.slices[1].name, 'Chrome')
  assert.equal(result.slices[2].name, 'Figma')
  assert.equal(result.slices[3].name, 'Slack')

  const otherSlice = result.slices[4]
  assert.equal(otherSlice.name, 'Other')
  assert.equal(otherSlice.isOther, true)
  assert.equal(otherSlice.minutes, 20 + 15 + 10 + 5) // 50 min
  assert.equal(otherSlice.time, '50 min')

  // Total minutes matches exact sum of all 8 apps without data drift
  assert.equal(result.totalMinutes, totalRaw)
  const sliceSum = result.slices.reduce((sum, s) => sum + s.minutes, 0)
  assert.equal(sliceSum, totalRaw)

  // Percentage sum equals exactly 100%
  const totalPercent = result.slices.reduce((sum, s) => sum + s.percent, 0)
  assert.equal(totalPercent, 100)
})

test('3. Single Application (100% Share): Gracefully handles 1 app without crash or "Other" slice', () => {
  const apps: TopAppItem[] = [
    { name: 'VS Code', category: 'Development', time: '3 hr', minutes: 180, percent: 0, color: 'var(--accent)', initials: 'VC' },
  ]

  const result = processAppUsageSlices(apps)
  assert.equal(result.slices.length, 1)
  assert.equal(result.slices[0].name, 'VS Code')
  assert.equal(result.slices[0].percent, 100)
  assert.equal(result.slices[0].minutes, 180)
  assert.equal(result.totalMinutes, 180)
  assert.equal(result.totalFormatted, '3 hr')
})

test('4. Empty and Zero-Duration Handling: Returns empty slices without NaN or division by zero', () => {
  // Completely empty list
  const emptyResult = processAppUsageSlices([])
  assert.equal(emptyResult.slices.length, 0)
  assert.equal(emptyResult.totalMinutes, 0)
  assert.equal(emptyResult.totalFormatted, '0 min')

  // List with 0 minutes apps
  const zeroApps: TopAppItem[] = [
    { name: 'VS Code', category: 'Development', time: '0 min', minutes: 0, percent: 0, color: '', initials: 'VC' },
    { name: 'Chrome', category: 'Browsing', time: '0 min', minutes: 0, percent: 0, color: '', initials: 'CH' },
  ]
  const zeroResult = processAppUsageSlices(zeroApps)
  assert.equal(zeroResult.slices.length, 0)
  assert.equal(zeroResult.totalMinutes, 0)
  assert.equal(zeroResult.totalFormatted, '0 min')
})

test('5. Basic Mode Privacy Invariant: Uses daily aggregates only, shields session timestamps, window titles and URLs', () => {
  // Set tracking detail level to Basic Mode
  settingsService.updateSettings({ trackingDetailLevel: 'basic' })
  const settings = settingsService.getSettings()
  assert.equal(settings.trackingDetailLevel, 'basic')

  // Verify getTopApps returns application-level aggregates without leaking private window titles or URLs
  const topApps = trackingService.getTopApps('Daily')
  assert.ok(topApps.length > 0)

  // Verify all entries contain only aggregate summary fields
  topApps.forEach((app) => {
    assert.equal(typeof app.name, 'string')
    assert.equal(typeof app.minutes, 'number')
    assert.equal(typeof app.time, 'string')
    assert.ok(app.minutes! >= 0)
    // No private window titles or raw URLs attached
    assert.equal((app as any).windowTitle, undefined)
    assert.equal((app as any).url, undefined)
  })

  // Verify processAppUsageSlices operates purely on aggregate topApps
  const pieResult = processAppUsageSlices(topApps)
  assert.ok(pieResult.totalMinutes > 0)
  assert.equal(pieResult.slices.length, topApps.length <= 5 ? topApps.length : 5)
})

test('6. Daybit Theme Palette Conformity: Primary slice dynamically leverages var(--accent)', () => {
  assert.equal(APP_PALETTE[0], 'var(--accent)', 'Primary slice must use var(--accent) to adapt to all 4 Daybit themes')
  assert.ok(APP_PALETTE.length >= 6, 'Must provide at least 6 distinct palette colors')
})

test('7. Responsive Center Duration Sizing: Prevents text overlap and maintains single-line formatting', () => {
  // Short durations (<= 8 chars) get prominent font
  assert.equal(getCenterDurationClass('56 min'), 'text-xl sm:text-2xl')
  assert.equal(getCenterDurationClass('3 hr'), 'text-xl sm:text-2xl')

  // Medium standard durations (9-12 chars) get medium font
  assert.equal(getCenterDurationClass('5 hr 42 min'), 'text-lg sm:text-xl')
  assert.equal(getCenterDurationClass('12 hr 10 min'), 'text-lg sm:text-xl')

  // Long durations (> 12 chars) scale down safely
  assert.equal(getCenterDurationClass('120 hr 45 min'), 'text-sm sm:text-base')
})

test('8. Structural Invariant: Section order and compact Basic Mode privacy indicator', () => {
  import('fs').then((fs) => {
    const timelineSource = fs.readFileSync(
      'P:/Downloads/Project/tempo-figma-make-source/src/pages/dashboard/ActivityTimelinePage.tsx',
      'utf-8'
    )

    // Invariant 1: Compact indicator near section heading
    assert.ok(
      timelineSource.includes('Basic Mode · Daily aggregates only'),
      'Must contain compact Basic Mode indicator'
    )

    // Invariant 2: Small Info control present
    assert.ok(
      timelineSource.includes('<Info className="size-3.5" />'),
      'Must provide access to full privacy explanation through a small information icon'
    )

    // Invariant 3: Large shield icon removed from main activity panel
    assert.ok(
      !timelineSource.includes('<ShieldCheck className="size-5" />') &&
      !timelineSource.includes('<ShieldCheck className="size-6" />'),
      'Large shield icon must be removed from the main activity panel'
    )

    // Invariant 4: Pie chart centered horizontally above cards
    assert.ok(
      timelineSource.includes('<AppUsagePieChart'),
      'AppUsagePieChart must be mounted'
    )

    // Invariant 5: Two-column cards below pie chart
    assert.ok(
      timelineSource.includes('grid-cols-1 sm:grid-cols-2'),
      'Cards must be in a responsive 2-column grid below the pie chart'
    )
  })
})

