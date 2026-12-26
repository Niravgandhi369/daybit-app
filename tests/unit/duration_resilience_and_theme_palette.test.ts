import test from 'node:test'
import assert from 'node:assert/strict'
import { formatMinutes, formatDurationSeconds } from '../../src/core/utils/formatters'
import {
  getThemeChartPalette,
  getCategoryThemeColor,
  getAppSlicePalette,
  THEME_CHART_PALETTES,
} from '../../src/core/theme/chartPalette'
import { getCenterDurationClass } from '../../src/components/charts/AppUsagePieChart'
import { getCategoryCenterDurationClass } from '../../src/components/charts/AppCategoriesDonutChart'
import { getStatCardValueClass } from '../../src/components/ui/StatCard'
import { getMiniMetricValueClass } from '../../src/components/layout/MiniMetric'

test('Global Duration Resilience & Universal Chart Colour Standard Suite', async (t) => {
  // ==========================================
  // PART A: LARGE DURATION UI/UX RESILIENCE
  // ==========================================

  await t.test('1. Mandatory Stress-Test Duration Values: Exact representation without truncation or 24h cap', () => {
    const testCases: [number, string][] = [
      [(20 * 60) + 45, '20 hr 45 min'],
      [(99 * 60) + 59, '99 hr 59 min'],
      [(100 * 60) + 45, '100 hr 45 min'],
      [(999 * 60) + 59, '999 hr 59 min'],
      [(1000 * 60) + 25, '1000 hr 25 min'],
      [(10000 * 60) + 30, '10000 hr 30 min'],
    ]

    for (const [minutes, expected] of testCases) {
      const formatted = formatMinutes(minutes)
      assert.equal(formatted, expected, `formatMinutes(${minutes}) must equal "${expected}"`)
      assert.equal(formatted.includes('...'), false, 'Must never contain ellipsis')
      assert.equal(formatted.includes('h...'), false, 'Must never contain truncated "h..."')

      // Also verify seconds formatter produces identical result
      const fromSeconds = formatDurationSeconds(minutes * 60)
      assert.equal(fromSeconds, expected, `formatDurationSeconds(${minutes * 60}) must equal "${expected}"`)
    }
  })

  await t.test('2. Standard Short and Zero Durations', () => {
    assert.equal(formatMinutes(0), '0 min')
    assert.equal(formatMinutes(45), '45 min')
    assert.equal(formatMinutes(60), '1 hr')
    assert.equal(formatMinutes(83), '1 hr 23 min')
    assert.equal(formatMinutes(240), '4 hr')
    assert.equal(formatMinutes(-10), '0 min', 'Negative inputs must safely clamp to 0 min')
    assert.equal(formatMinutes(NaN), '0 min', 'NaN must safely fallback to 0 min')
  })

  await t.test('3. Donut Center Duration Responsive Scaling (AppUsagePieChart & AppCategoriesDonutChart)', () => {
    const stressValues = [
      '20 hr 45 min',
      '99 hr 59 min',
      '100 hr 45 min',
      '999 hr 59 min',
      '1000 hr 25 min',
      '10000 hr 30 min',
    ]

    for (const val of stressValues) {
      const pieClass = getCenterDurationClass(val)
      const donutClass = getCategoryCenterDurationClass(val)

      assert.ok(pieClass.includes('text-'), `Pie chart font class must be defined for "${val}"`)
      assert.ok(donutClass.includes('text-'), `Donut chart font class must be defined for "${val}"`)
    }

    // For 10000 hr 30 min (16 chars), classes must be compact enough for inner diameter clearance
    const maxVal = '10000 hr 30 min'
    assert.equal(getCenterDurationClass(maxVal), 'text-[11px] sm:text-xs')
    assert.equal(getCategoryCenterDurationClass(maxVal), 'text-[10px] sm:text-[11px]')

    // For short durations (e.g. 45 min), classes must be bold and prominent
    assert.equal(getCenterDurationClass('45 min'), 'text-xl sm:text-2xl')
    assert.equal(getCategoryCenterDurationClass('45 min'), 'text-lg sm:text-xl')
  })

  await t.test('4. StatCard and MiniMetric Value Font Scaling', () => {
    // Normal length (<= 10 chars)
    assert.equal(getStatCardValueClass('5 hr 42 min'), 'text-[25px]')
    assert.equal(getMiniMetricValueClass('5 hr 42 min'), 'text-xl sm:text-2xl')

    // Medium length (11-13 chars)
    assert.equal(getStatCardValueClass('100 hr 45 min'), 'text-[20px] sm:text-[23px]')
    assert.equal(getMiniMetricValueClass('100 hr 45 min'), 'text-lg sm:text-xl')

    // Very large length (15+ chars)
    assert.equal(getStatCardValueClass('10000 hr 30 min'), 'text-[15px] sm:text-[17px]')
    assert.equal(getMiniMetricValueClass('10000 hr 30 min'), 'text-base sm:text-lg')
  })

  // ==========================================
  // PART B: THEME-AWARE CHART COLOUR STANDARD
  // ==========================================

  await t.test('5. Theme Palette Completeness across All 4 Combinations', () => {
    const themes = ['blue-dark', 'blue-light', 'green-dark', 'green-light'] as const

    for (const key of themes) {
      const palette = THEME_CHART_PALETTES[key]
      assert.ok(palette, `Palette must exist for ${key}`)
      assert.ok(palette.categories.Development, `Development color must exist in ${key}`)
      assert.ok(palette.categories.Design, `Design color must exist in ${key}`)
      assert.ok(palette.categories.Productivity, `Productivity color must exist in ${key}`)
      assert.ok(palette.categories.Communication, `Communication color must exist in ${key}`)
      assert.ok(palette.categories.Study, `Study color must exist in ${key}`)
      assert.ok(palette.categories.Entertainment, `Entertainment color must exist in ${key}`)
      assert.ok(palette.categories.Ambiguous, `Ambiguous color must exist in ${key}`)
      assert.ok(palette.categories.Other, `Other color must exist in ${key}`)
      assert.ok(Array.isArray(palette.slices) && palette.slices.length >= 6, `Slices must have >= 6 items in ${key}`)
    }
  })

  await t.test('6. Blue Theme Palette: Cool-Blue family conformity (No Rainbows)', () => {
    const blueDark = getThemeChartPalette('blue', 'dark')
    const blueLight = getThemeChartPalette('blue', 'light')

    // Must not contain rainbow/fluorescent hot magenta or neon red
    const rainbowHexes = ['#EF4444', '#EC4899', '#A879F7', '#D259A8', '#F59E0B']
    for (const hex of rainbowHexes) {
      assert.equal(
        blueDark.slices.includes(hex),
        false,
        `Blue Dark slices must not contain rainbow color ${hex}`
      )
      assert.equal(
        blueLight.slices.includes(hex),
        false,
        `Blue Light slices must not contain rainbow color ${hex}`
      )
    }

    // Verify Blue Light uses rich deep shades for contrast against white
    assert.equal(blueLight.categories.Development, '#2563EB')
    assert.equal(blueLight.categories.Design, '#0284C7')
    assert.equal(blueLight.categories.Productivity, '#0D9488')
    assert.equal(blueLight.categories.Communication, '#3B82F6')
  })

  await t.test('7. Green Theme Palette: Nature-Green family conformity (No Rainbows)', () => {
    const greenDark = getThemeChartPalette('green', 'dark')
    const greenLight = getThemeChartPalette('green', 'light')

    // Must not contain hot pink or electric red
    const rainbowHexes = ['#EF4444', '#EC4899', '#A879F7', '#D259A8']
    for (const hex of rainbowHexes) {
      assert.equal(
        greenDark.slices.includes(hex),
        false,
        `Green Dark slices must not contain rainbow color ${hex}`
      )
      assert.equal(
        greenLight.slices.includes(hex),
        false,
        `Green Light slices must not contain rainbow color ${hex}`
      )
    }

    // Verify Green Light uses rich forest/pine shades for contrast against white
    assert.equal(greenLight.categories.Development, '#047857')
    assert.equal(greenLight.categories.Design, '#059669')
    assert.equal(greenLight.categories.Productivity, '#047857')
    assert.equal(greenLight.categories.Communication, '#0D9488')
    assert.equal(greenLight.categories.Study, '#15803D')
  })

  await t.test('8. Semantic Category Consistency Across Themes', () => {
    // Development should be primary accent in blue and green
    assert.equal(getCategoryThemeColor('Development', 'blue', 'dark'), '#5792F0')
    assert.equal(getCategoryThemeColor('Development', 'green', 'dark'), '#50BF8B')
    assert.equal(getCategoryThemeColor('Development', 'blue', 'light'), '#2563EB')
    assert.equal(getCategoryThemeColor('Development', 'green', 'light'), '#047857')

    // Design
    assert.equal(getCategoryThemeColor('Design', 'blue', 'dark'), '#60A5FA')
    assert.equal(getCategoryThemeColor('Design', 'green', 'dark'), '#34D399')

    // Unknown category falls back to Other (Theme Accent Fallback, never drab grey)
    const fallbackBlue = getCategoryThemeColor('UnknownCustomCategory', 'blue', 'dark')
    assert.equal(fallbackBlue, '#60A5FA')
    const fallbackGreen = getCategoryThemeColor('UnknownCustomCategory', 'green', 'dark')
    assert.equal(fallbackGreen, '#34D399')
  })

  await t.test('9. Adjacent Chart Slices Distinction (Zero Duplicates)', () => {
    const themes = ['blue-dark', 'blue-light', 'green-dark', 'green-light'] as const

    for (const key of themes) {
      const slices = THEME_CHART_PALETTES[key].slices
      // Check that no two adjacent slices are identical
      for (let i = 0; i < slices.length - 1; i++) {
        assert.notEqual(
          slices[i],
          slices[i + 1],
          `Adjacent slices ${i} and ${i + 1} in theme ${key} must not be identical`
        )
      }
      // Check overall uniqueness of slice colors
      const unique = new Set(slices)
      assert.equal(unique.size, slices.length, `All slices in theme ${key} must be unique`)
    }
  })
})
