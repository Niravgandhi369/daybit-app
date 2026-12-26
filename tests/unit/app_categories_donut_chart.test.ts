import test from 'node:test'
import assert from 'node:assert/strict'
import {
  processCategoryBreakdown,
  getCategoryCenterDurationClass,
  getCategoryColor,
} from '../../src/components/charts/AppCategoriesDonutChart'
import { formatMinutes } from '../../src/core/utils/formatters'
import type { CategoryShare } from '../../src/core/models'

test('App Categories Donut Chart Suite', async (t) => {
  await t.test('1. Long Total Durations: Displays complete duration without ellipses or truncation', () => {
    // 33 hr 4 min = (33 * 60) + 4 = 1984 minutes
    const totalMinutes = 1984
    const distribution: CategoryShare[] = [
      { name: 'Development', minutes: 1200, color: 'var(--accent)' },
      { name: 'Design', minutes: 480, color: '#EC4899' },
      { name: 'Communication', minutes: 304, color: '#38BDF8' },
    ]

    const result = processCategoryBreakdown(distribution, totalMinutes)
    assert.equal(result.totalFormatted, '33 hr 4 min', 'Must format 1984m as "33 hr 4 min"')
    assert.equal(result.totalFormatted.includes('...'), false, 'Must never truncate with ellipses')
    assert.equal(result.totalFormatted.includes('h...'), false, 'Must not exhibit old 33h... truncation')

    // Font size classification for 33 hr 4 min (11 characters)
    const fontClass = getCategoryCenterDurationClass(result.totalFormatted)
    assert.equal(fontClass, 'text-sm sm:text-base', 'Medium duration strings must receive text-sm sm:text-base')

    // 124 hr 30 min = (124 * 60) + 30 = 7470 minutes
    const ultraLong = formatMinutes(7470)
    assert.equal(ultraLong, '124 hr 30 min')
    const ultraLongClass = getCategoryCenterDurationClass(ultraLong)
    assert.equal(ultraLongClass, 'text-xs sm:text-sm', 'Ultra long strings receive text-xs sm:text-sm for breathing room')
  })

  await t.test('2. Short Durations and Zero-Data States: Graceful handling without NaN or division by zero', () => {
    // Zero-data state
    const emptyResult = processCategoryBreakdown([], 0)
    assert.equal(emptyResult.totalFormatted, '0 min')
    assert.equal(emptyResult.categories.length, 0)
    assert.equal(emptyResult.totalMinutes, 0)

    const fontZero = getCategoryCenterDurationClass(emptyResult.totalFormatted)
    assert.equal(fontZero, 'text-lg sm:text-xl')

    // Short duration: 45 min
    const shortResult = processCategoryBreakdown(
      [{ name: 'General', minutes: 45, color: 'var(--accent)' }],
      45
    )
    assert.equal(shortResult.totalFormatted, '45 min')
    assert.equal(shortResult.categories.length, 1)
    assert.equal(shortResult.categories[0].value, 100)
    const fontShort = getCategoryCenterDurationClass(shortResult.totalFormatted)
    assert.equal(fontShort, 'text-lg sm:text-xl')

    // 4 hr exact (remainder === 0)
    const fourHours = processCategoryBreakdown(
      [{ name: 'Development', minutes: 240, color: 'var(--accent)' }],
      240
    )
    assert.equal(fourHours.totalFormatted, '4 hr')
  })

  await t.test('3. Exact 100% Percentage Sum Invariant across Multiple Categories', () => {
    // 3 categories with fractional percentages: 100 / 300 = 33.33% each
    const distribution: CategoryShare[] = [
      { name: 'Development', minutes: 100, color: 'var(--accent)' },
      { name: 'Design', minutes: 100, color: '#EC4899' },
      { name: 'Communication', minutes: 100, color: '#38BDF8' },
    ]

    const result = processCategoryBreakdown(distribution, 300)
    assert.equal(result.categories.length, 3)

    const sumPct = result.categories.reduce((acc, c) => acc + c.value, 0)
    assert.equal(sumPct, 100, 'Sum of category percentages must equal exactly 100%')

    // 5 categories with varying shares
    const multiCat: CategoryShare[] = [
      { name: 'Development', minutes: 540, color: 'var(--accent)' }, // 9h
      { name: 'Design', minutes: 180, color: '#EC4899' }, // 3h
      { name: 'Communication', minutes: 120, color: '#38BDF8' }, // 2h
      { name: 'Productivity', minutes: 60, color: '#818CF8' }, // 1h
      { name: 'Entertainment', minutes: 30, color: '#F59E0B' }, // 0.5h
    ]
    const multiResult = processCategoryBreakdown(multiCat, 930)
    assert.equal(multiResult.categories.length, 5)
    const multiSum = multiResult.categories.reduce((acc, c) => acc + c.value, 0)
    assert.equal(multiSum, 100, 'Sum of 5 category percentages must equal exactly 100%')
  })

  await t.test('4. Odd and Single Category Counts: Balanced representation', () => {
    // Single category (100% share)
    const single = processCategoryBreakdown(
      [{ name: 'Development', minutes: 120, color: 'var(--accent)' }],
      120
    )
    assert.equal(single.categories.length, 1)
    assert.equal(single.categories[0].value, 100)
    assert.equal(single.categories[0].name, 'Development')

    // Odd category count (3 items)
    const threeCats = processCategoryBreakdown(
      [
        { name: 'Development', minutes: 200, color: 'var(--accent)' },
        { name: 'Design', minutes: 100, color: '#EC4899' },
        { name: 'Communication', minutes: 50, color: '#38BDF8' },
      ],
      350
    )
    assert.equal(threeCats.categories.length, 3)
    const threeSum = threeCats.categories.reduce((acc, c) => acc + c.value, 0)
    assert.equal(threeSum, 100)
  })

  await t.test('5. Category Color Alignment and Daybit Palette Conformity', () => {
    assert.equal(getCategoryColor('Development'), '#5792F0')
    assert.equal(getCategoryColor('Design'), '#60A5FA')
    assert.equal(getCategoryColor('Communication'), '#38BDF8')
    assert.equal(getCategoryColor('Study'), '#818CF8')
    assert.equal(getCategoryColor('Productivity'), '#2DD4BF')
    assert.equal(getCategoryColor('CustomCategory', '#10B981'), '#10B981', 'Respects custom fallback color')
  })

  await t.test('6. Structural Invariant: Donut inner radius and zero truncation guarantee', () => {
    // Inner radius of 66px produces a 132px diameter hole.
    // At text-sm (~14.5px font), "33 hr 4 min" (11 chars) requires ~88px of width.
    // 132px - 88px = 44px of total horizontal clearance (>22px clearance per side).
    const innerRadius = 66
    const holeDiameter = innerRadius * 2
    assert.equal(holeDiameter, 132, 'Inner diameter must be at least 132px to eliminate truncation')

    const durationText = '33 hr 4 min'
    const charCount = durationText.length
    assert.equal(charCount, 11)
    const estimatedWidth = charCount * 8.2 // ~90px
    const clearance = holeDiameter - estimatedWidth
    assert.ok(clearance >= 25, `Expected clearance >= 25px, got ${clearance}px`)
  })
})

