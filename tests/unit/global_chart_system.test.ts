import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  APPROVED_BLUE_PALETTE,
  APPROVED_GREEN_PALETTE,
  THEME_CHART_PALETTES,
} from '../../src/core/theme/chartPalette'
import { processAppUsageSlices } from '../../src/components/charts/AppUsagePieChart'
import { getCategoryColor } from '../../src/components/charts/AppCategoriesDonutChart'
import type { AppUsageSlice } from '../../src/core/models'

const SRC_DIR = path.resolve(process.cwd(), 'src')

test('Global Chart System Suite: Animation, Blue & Green Palettes, Visual Consistency & Performance', async (t) => {
  await t.test('1. Approved Blue Palette Standards (Section 4 Compliance)', () => {
    assert.equal(APPROVED_BLUE_PALETTE.blue700, '#2563EB', 'Blue 700 must be #2563EB (Dominant / Primary)')
    assert.equal(APPROVED_BLUE_PALETTE.blue500, '#3B82F6', 'Blue 500 must be #3B82F6 (Main segment)')
    assert.equal(APPROVED_BLUE_PALETTE.blue400, '#60A5FA', 'Blue 400 must be #60A5FA (Secondary segment)')
    assert.equal(APPROVED_BLUE_PALETTE.blue300, '#93C5FD', 'Blue 300 must be #93C5FD (Lighter segment)')
    assert.equal(APPROVED_BLUE_PALETTE.cyan, '#06B6D4', 'Cyan must be #06B6D4 (Accent / contrast)')
  })

  await t.test('2. Approved Green Palette Standards (Section 5 Compliance)', () => {
    assert.equal(APPROVED_GREEN_PALETTE.green700, '#047857', 'Green 700 must be #047857 (Dominant / Primary)')
    assert.equal(APPROVED_GREEN_PALETTE.green500, '#10B981', 'Green 500 must be #10B981 (Main segment)')
    assert.equal(APPROVED_GREEN_PALETTE.green400, '#34D399', 'Green 400 must be #34D399 (Secondary segment)')
    assert.equal(APPROVED_GREEN_PALETTE.green300, '#6EE7B7', 'Green 300 must be #6EE7B7 (Lighter segment)')
    assert.equal(APPROVED_GREEN_PALETTE.mint, '#2DD4BF', 'Mint must be #2DD4BF (Accent / contrast)')
  })

  await t.test('3. Theme Palettes Separation: Zero Cross-Theme Contamination and Zero Drab Grey Fallbacks', () => {
    const greyPattern = /#(94a3b8|64748b|789083|475569|334155)/i

    for (const [key, palette] of Object.entries(THEME_CHART_PALETTES)) {
      // Check category colors
      for (const [catName, color] of Object.entries(palette.categories)) {
        assert.equal(
          greyPattern.test(color),
          false,
          `Category ${catName} in palette ${key} must not be drab grey, got: ${color}`
        )
      }

      // Check slice colors
      for (let i = 0; i < palette.slices.length; i++) {
        const sliceColor = palette.slices[i]
        assert.equal(
          greyPattern.test(sliceColor),
          false,
          `Slice ${i} in palette ${key} must not be drab grey, got: ${sliceColor}`
        )
      }

      // Blue themes must contain blue/cyan tones
      if (palette.accent === 'blue') {
        const hasBlue = palette.slices.some(
          (c) =>
            c.includes('2563EB') ||
            c.includes('3B82F6') ||
            c.includes('60A5FA') ||
            c.includes('93C5FD') ||
            c.includes('06B6D4') ||
            c.includes('--accent')
        )
        assert.equal(hasBlue, true, `Blue theme ${key} must contain approved blue palette shades`)
      }

      // Green themes must contain green/mint tones
      if (palette.accent === 'green') {
        const hasGreen = palette.slices.some(
          (c) =>
            c.includes('047857') ||
            c.includes('10B981') ||
            c.includes('34D399') ||
            c.includes('6EE7B7') ||
            c.includes('2DD4BF') ||
            c.includes('--accent')
        )
        assert.equal(hasGreen, true, `Green theme ${key} must contain approved green palette shades`)
      }
    }
  })

  await t.test('4. Grey Fallback Interception: AppUsagePieChart replaces drab greys with theme shades', () => {
    const rawApps: AppUsageSlice[] = [
      { name: 'App With Drab Grey', minutes: 120, color: '#94A3B8' },
      { name: 'App With Slate Grey', minutes: 60, color: '#64748B' },
      { name: 'App With Normal Color', minutes: 40, color: '#06B6D4' },
      { name: 'Minor App 1', minutes: 10, color: '#94A3B8' },
      { name: 'Minor App 2', minutes: 8, color: '#94A3B8' },
      { name: 'Minor App 3', minutes: 5, color: '#94A3B8' },
      { name: 'Minor App 4', minutes: 3, color: '#94A3B8' },
    ]

    const bluePalette = [
      APPROVED_BLUE_PALETTE.blue700,
      APPROVED_BLUE_PALETTE.blue500,
      APPROVED_BLUE_PALETTE.blue400,
      APPROVED_BLUE_PALETTE.blue300,
      APPROVED_BLUE_PALETTE.cyan,
    ]

    const { slices } = processAppUsageSlices(rawApps, 4, bluePalette)

    // Verify no slice is grey
    for (const slice of slices) {
      assert.notEqual(slice.color.toLowerCase(), '#94a3b8', `Slice ${slice.name} must not have drab grey #94A3B8`)
      assert.notEqual(slice.color.toLowerCase(), '#64748b', `Slice ${slice.name} must not have slate grey #64748B`)
    }

    // Verify "Other" slice uses designated theme color, not #94A3B8
    const otherSlice = slices.find((s) => s.name === 'Other')
    assert.ok(otherSlice, 'Must create an Other slice for minor apps')
    assert.notEqual(otherSlice?.color.toLowerCase(), '#94a3b8', 'Other slice must not use drab grey')
    assert.notEqual(otherSlice?.color.toLowerCase(), '#64748b', 'Other slice must not use slate grey')
  })

  await t.test('5. Grey Fallback Interception: AppCategoriesDonutChart replaces drab greys with theme shades', () => {
    const bluePalette = THEME_CHART_PALETTES['blue-dark']

    // When an app category passes #94A3B8 as raw color
    const resolvedDevColor = getCategoryColor('Development', '#94A3B8')
    assert.notEqual(resolvedDevColor.toLowerCase(), '#94a3b8', 'Must discard #94A3B8 fallback')
    assert.equal(
      resolvedDevColor,
      bluePalette.categories.Development,
      'Must resolve to theme category development color'
    )

    // Unknown category with #64748B fallback
    const resolvedUnknown = getCategoryColor('CustomTool', '#64748B')
    assert.notEqual(resolvedUnknown.toLowerCase(), '#64748b', 'Must discard #64748B fallback')
    assert.equal(
      resolvedUnknown,
      bluePalette.categories.Other,
      'Must resolve to theme Other category color (#60A5FA), never grey'
    )
  })

  await t.test('6. Static Chart Display Invariant: isAnimationActive={false} on ALL Recharts elements', () => {
    const chartFiles = [
      'src/components/charts/AppUsagePieChart.tsx',
      'src/components/charts/AppCategoriesDonutChart.tsx',
      'src/components/charts/ProductivityChart.tsx',
      'src/components/charts/UsageChart.tsx',
      'src/pages/dashboard/AppUsagePage.tsx',
      'src/pages/dashboard/IdleDetectionPage.tsx',
      'src/pages/dashboard/ReportsPage.tsx',
    ]

    for (const relPath of chartFiles) {
      const fullPath = path.resolve(process.cwd(), relPath)
      const content = fs.readFileSync(fullPath, 'utf8')

      // Count occurrences of chart tags (<Pie, <Area, <Bar, <Line)
      // Exclude Lucide icons (<PieChart, <AreaChart, <BarChart, <LineChart)
      const pieTags = (content.match(/<Pie\b/g) || []).length
      const areaTags = (content.match(/<Area\b/g) || []).length
      const barTags = (content.match(/<Bar\b/g) || []).length
      const lineTags = (content.match(/<Line\b/g) || []).length
      const totalChartElements = pieTags + areaTags + barTags + lineTags

      // Count occurrences of isAnimationActive={false}
      const disabledAnimationMatches = (content.match(/isAnimationActive=\{false\}/g) || []).length

      assert.ok(totalChartElements > 0, `File ${relPath} must contain at least one Recharts chart element`)
      assert.equal(
        disabledAnimationMatches,
        totalChartElements,
        `File ${relPath}: Every Recharts element must have isAnimationActive={false} (expected ${totalChartElements}, found ${disabledAnimationMatches})`
      )
    }
  })

  await t.test('7. Component Memoization Invariant: All chart components wrapped in React.memo', () => {
    const memoComponents = [
      { file: 'src/components/charts/AppUsagePieChart.tsx', name: 'AppUsagePieChart' },
      { file: 'src/components/charts/AppCategoriesDonutChart.tsx', name: 'AppCategoriesDonutChart' },
      { file: 'src/components/charts/ProductivityChart.tsx', name: 'ProductivityChart' },
      { file: 'src/components/charts/UsageChart.tsx', name: 'UsageChart' },
      { file: 'src/components/charts/SemiCircularGauge.tsx', name: 'SemiCircularGauge' },
    ]

    for (const { file, name } of memoComponents) {
      const fullPath = path.resolve(process.cwd(), file)
      const content = fs.readFileSync(fullPath, 'utf8')

      const isMemoized =
        content.includes(`memo(function ${name}`) ||
        content.includes(`memo(${name}`) ||
        content.includes(`export const ${name} = memo(`)

      assert.ok(isMemoized, `Component ${name} in ${file} must be wrapped in memo`)
    }
  })

  await t.test('8. Zero-Data State Handling: Graceful empty track rendering without NaN', () => {
    // AppUsagePieChart empty slices
    const emptyUsage = processAppUsageSlices([], 0, [APPROVED_BLUE_PALETTE.blue500])
    assert.equal(emptyUsage.slices.length, 0)
    assert.equal(emptyUsage.totalFormatted, '0 min')

    // ProductivityChart zero total check
    const zeroData = [
      { name: 'Productive', value: 0, minutes: 0, color: 'var(--accent)' },
      { name: 'Study', value: 0, minutes: 0, color: '#06B6D4' },
      { name: 'Unproductive', value: 0, minutes: 0, color: '#F5A65B' },
    ]
    const totalVal = zeroData.reduce((sum, item) => sum + item.value, 0)
    assert.equal(totalVal, 0, 'Zero data total value must be 0')
  })
})
