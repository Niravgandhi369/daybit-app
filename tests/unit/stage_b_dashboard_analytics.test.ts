import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

test('Daybit Stage B: Dashboard & Analytics Evolution Test Suite', async (t) => {
  const overviewPath = path.resolve(__dirname, '../../src/pages/dashboard/OverviewPage.tsx')
  const appUsagePath = path.resolve(__dirname, '../../src/pages/dashboard/AppUsagePage.tsx')
  const webUsagePath = path.resolve(__dirname, '../../src/pages/dashboard/WebsiteUsagePage.tsx')
  const reportsPath = path.resolve(__dirname, '../../src/pages/dashboard/ReportsPage.tsx')

  const overviewContent = fs.readFileSync(overviewPath, 'utf8')
  const appUsageContent = fs.readFileSync(appUsagePath, 'utf8')
  const webUsageContent = fs.readFileSync(webUsagePath, 'utf8')
  const reportsContent = fs.readFileSync(reportsPath, 'utf8')

  // =========================================================================
  // REQUIREMENT 1: OVERVIEW DASHBOARD (OverviewPage.tsx)
  // =========================================================================
  await t.test('1. Overview Dashboard: Leaderboard Spacing, Web Activity Redundancy Removal, & Invariants', () => {
    // 1.1 Leaderboard rank spacing: columns and gaps widened to prevent rank/icon collision
    assert.match(
      overviewContent,
      /grid-cols-\[28px_36px_1fr_auto\]\s+sm:grid-cols-\[32px_40px_1fr_auto\]\s+items-center\s+gap-3\s+sm:gap-4/,
      'TopApps leaderboard must have ample rank column width and gap separation'
    )

    // 1.2 Rank numbers and durations use tabular-nums
    assert.match(overviewContent, /text-white shadow-xs tabular-nums/, 'Rank 1 must have tabular-nums')
    assert.match(overviewContent, /text-\[var\(--text\)\] tabular-nums/, 'Rank 2-3 must have tabular-nums')
    assert.match(overviewContent, /text-\[var\(--muted\)\] tabular-nums/, 'Rank >3 must have tabular-nums')
    assert.match(
      overviewContent,
      /text-xs font-bold text-\[var\(--text\)\] whitespace-nowrap tabular-nums/,
      'TopApps duration must have tabular-nums'
    )

    // 1.3 Redundant Total Browser Focus removed from ObservedWebActivityCard
    assert.ok(
      !overviewContent.includes('Total Browser Focus'),
      'Redundant Total Browser Focus tile must be removed from ObservedWebActivityCard'
    )
    assert.ok(
      overviewContent.includes('Domains Observed'),
      'Domains Observed stat must remain in ObservedWebActivityCard'
    )
    assert.ok(
      overviewContent.includes('Zero Website Duration'),
      'Zero Website Duration privacy guarantee must remain'
    )

    // 1.4 Preserved core dashboard identity: EvolvingFlame, KPI StatCards, etc.
    assert.ok(overviewContent.includes('StudyStreakCard'), 'StudyStreakCard must be preserved')
    assert.ok(overviewContent.includes('UsageChart'), 'UsageChart must be preserved')
    assert.ok(overviewContent.includes('ProductivityChart'), 'ProductivityChart must be preserved')
    assert.ok(overviewContent.includes('SemiCircularGauge'), 'SemiCircularGauge must be preserved')
  })

  // =========================================================================
  // REQUIREMENT 2: APP USAGE PAGE (AppUsagePage.tsx)
  // =========================================================================
  await t.test('2. App Usage: Shared DaybitChartTooltip Adoption & Invariants', () => {
    // 2.1 Adopts shared DaybitChartTooltip
    assert.ok(
      appUsageContent.includes('DaybitChartTooltip'),
      'AppUsagePage must import DaybitChartTooltip'
    )
    assert.match(
      appUsageContent,
      /<Tooltip content=\{<DaybitChartTooltip valueType="minutes" \/>\} \/>/,
      'AppUsage trend chart must use DaybitChartTooltip with valueType="minutes"'
    )

    // 2.2 Static animation invariant preserved
    assert.match(
      appUsageContent,
      /<Area[^>]*isAnimationActive=\{false\}/,
      'Area element must retain isAnimationActive={false}'
    )

    // 2.3 Tabular numbers on rank, durations, sessions
    assert.match(
      appUsageContent,
      /font-bold text-\[var\(--muted\)\] tabular-nums/,
      'App ranking index must have tabular-nums'
    )
    assert.match(
      appUsageContent,
      /text-xs font-bold text-\[var\(--text\)\] shrink-0 tabular-nums/,
      'App list row duration must have tabular-nums'
    )
    assert.match(
      appUsageContent,
      /text-lg font-bold tabular-nums/,
      'Selected app duration must have tabular-nums'
    )
  })

  // =========================================================================
  // REQUIREMENT 3: WEBSITE USAGE PAGE (WebsiteUsagePage.tsx)
  // =========================================================================
  await t.test('3. Website Usage: Category Indicators & Privacy Boundaries', () => {
    // 3.1 Domain presentation uses semantic category indicators
    assert.match(
      webUsageContent,
      /inline-flex items-center gap-1 rounded-md px-1\.5 py-0\.5 text-\[10px\] font-semibold/,
      'Must render category indicator badge'
    )
    assert.match(
      webUsageContent,
      /size-1\.5 rounded-full/,
      'Must render category swatch dot'
    )

    // 3.2 Tabular numerals on metrics
    assert.match(
      webUsageContent,
      /text-2xl sm:text-3xl font-bold text-\[var\(--text\)\] tabular-nums/,
      'Browser focus metrics must have tabular-nums'
    )

    // 3.3 Strict privacy boundaries preserved (Privacy Guarantee & no full URL/history collection)
    assert.ok(
      webUsageContent.includes('Privacy Guarantee') && webUsageContent.includes('never collected'),
      'Must maintain explicit Privacy Guarantee against collecting URLs or browsing history'
    )
    assert.ok(
      !webUsageContent.includes('websiteMinutes') && !webUsageContent.includes('domainMinutes'),
      'Must NEVER introduce individual website duration variables'
    )
  })

  // =========================================================================
  // REQUIREMENT 4: REPORTS PAGE (ReportsPage.tsx)
  // =========================================================================
  await t.test('4. Reports Page: Shared Tooltip, Visual Grouping & Invariants', () => {
    // 4.1 Adopts shared DaybitChartTooltip
    assert.ok(
      reportsContent.includes('DaybitChartTooltip'),
      'ReportsPage must import DaybitChartTooltip'
    )
    assert.match(
      reportsContent,
      /<Tooltip\s+content=\{<DaybitChartTooltip valueType="percentage" \/>\}/,
      'ReportsPage trend chart must use DaybitChartTooltip with valueType="percentage"'
    )

    // 4.2 Category summary cards have category swatch indicators
    assert.match(
      reportsContent,
      /size-2 rounded-full shrink-0/,
      'Category summary cards must have swatch indicators'
    )

    // 4.3 Invariant 1: Two-column grid on desktop
    assert.ok(
      reportsContent.includes('grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:gap-5'),
      'Main summary cards must be in a clean two-column grid on desktop'
    )
    assert.ok(
      !reportsContent.includes('xl:grid-cols-4'),
      'Main summary cards must not be forced into cramped 4-column row'
    )

    // 4.4 Invariant 2: 5-column responsive layout
    assert.ok(
      reportsContent.includes('mt-4 sm:mt-5 lg:mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5'),
      'Classification cards must have 5-column wide layout on desktop'
    )

    // 4.5 Invariant 3: Equal height & 2-column mobile span
    assert.ok(
      reportsContent.includes('last:col-span-2 sm:last:col-span-1'),
      'Classification cards must span 2 columns on mobile for 5th card'
    )
    assert.ok(
      reportsContent.includes('flex flex-col justify-between h-full min-w-0'),
      'Classification cards must have equal height and flex column layout'
    )

    // 4.6 Invariant 4: Productivity Comparison Chart full width
    assert.ok(
      reportsContent.includes('section className="card mt-4 sm:mt-5 lg:mt-6 p-4 sm:p-6 w-full min-w-0"'),
      'Chart section must have clear margin separation, generous padding, and full width'
    )

    // 4.7 Invariant 5: Header flex column on mobile
    assert.ok(
      reportsContent.includes('flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3'),
      'Chart header must wrap into flex-col on mobile'
    )

    // 4.8 Static animation invariant preserved
    assert.match(
      reportsContent,
      /<Line[^>]*isAnimationActive=\{false\}/,
      'Line element must retain isAnimationActive={false}'
    )
  })
})
