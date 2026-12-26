import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DESIGN_TOKENS,
  DAYBIT_BRAND_COLORS,
  TYPOGRAPHY_SCALE,
  ELEVATION_TOKENS,
  CARD_SPACING_TOKENS,
  NUMERIC_TOKENS,
} from '../../src/core/theme/tokens'
import {
  DaybitChartTooltip,
  type DaybitChartTooltipProps,
} from '../../src/components/charts/DaybitChartTooltip'
import { THEME_CHART_PALETTES } from '../../src/core/theme/chartPalette'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Helper to compute WCAG 2.1 relative luminance and contrast ratio
function getLuminance(r: number, g: number, b: number): number {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs
}

function hexToRgb(hex: string): [number, number, number] {
  const cleanHex = hex.replace('#', '')
  const num = parseInt(cleanHex, 16)
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255]
}

function getContrastRatio(hex1: string, hex2: string): number {
  const [r1, g1, b1] = hexToRgb(hex1)
  const [r2, g2, b2] = hexToRgb(hex2)
  const l1 = getLuminance(r1, g1, b1)
  const l2 = getLuminance(r2, g2, b2)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

test('Daybit Stage A: Shared Design System & Foundations Test Suite', async (t) => {
  const cssPath = path.resolve(__dirname, '../../src/index.css')
  const cssContent = fs.readFileSync(cssPath, 'utf8')

  // =========================================================================
  // REQUIREMENT 1: PRESERVE BRAND IDENTITY & CORE REPOSITORY STANDARDS
  // =========================================================================
  await t.test('1. Core Brand Colors & Visual Standards are Preserved', () => {
    assert.equal(DAYBIT_BRAND_COLORS.obsidian, '#151b2b', 'Obsidian dark background must be #151b2b')
    assert.equal(DAYBIT_BRAND_COLORS.cardDark, '#222d42', 'Dark card surface must be #222d42')
    assert.equal(DAYBIT_BRAND_COLORS.accentBlue, '#5792f0', 'Primary Ocean Blue accent must be #5792f0')
    assert.equal(DAYBIT_BRAND_COLORS.accentGreen, '#50bf8b', 'Primary Emerald Green accent must be #50bf8b')

    // Confirm presence in CSS definitions
    assert.match(cssContent, /--bg:\s*#151b2b;/, 'Dark bg must remain #151b2b in CSS')
    assert.match(cssContent, /--card:\s*#222d42;/, 'Dark card must remain #222d42 in CSS')
    assert.match(cssContent, /--accent:\s*#5792f0;/, 'Blue accent must remain #5792f0 in CSS')
    assert.match(cssContent, /--accent:\s*#50bf8b;/, 'Green accent must remain #50bf8b in CSS')

    // Confirm chart palette standard is preserved without generic rainbow pollution
    assert.ok(THEME_CHART_PALETTES['blue-dark'], 'Blue dark chart palette must exist')
    assert.ok(THEME_CHART_PALETTES['green-dark'], 'Green dark chart palette must exist')
    assert.equal(THEME_CHART_PALETTES['blue-dark'].accent, 'blue')
    assert.equal(THEME_CHART_PALETTES['green-dark'].accent, 'green')
  })

  // =========================================================================
  // REQUIREMENT 2: SHARED TYPOGRAPHY FOUNDATIONS & TABULAR NUMBERS
  // =========================================================================
  await t.test('2. Semantic Typography Scale & Tabular Numerals CSS Utilities', () => {
    // Check typography scale tokens in TS
    assert.ok(TYPOGRAPHY_SCALE.display.className.includes('text-3xl'))
    assert.ok(TYPOGRAPHY_SCALE.h1.className.includes('text-2xl'))
    assert.ok(TYPOGRAPHY_SCALE.h2.className.includes('text-xl'))
    assert.ok(TYPOGRAPHY_SCALE.h3.className.includes('text-base'))
    assert.ok(TYPOGRAPHY_SCALE.body.className.includes('text-sm'))
    assert.ok(TYPOGRAPHY_SCALE.caption.className.includes('text-xs'))
    assert.ok(TYPOGRAPHY_SCALE.micro.className.includes('uppercase'))

    // Check CSS class declarations in src/index.css
    assert.match(cssContent, /\.text-display\s*\{[^}]*font-weight:\s*700;/, 'CSS must declare .text-display')
    assert.match(cssContent, /\.text-h1\s*\{[^}]*font-weight:\s*700;/, 'CSS must declare .text-h1')
    assert.match(cssContent, /\.text-h2\s*\{[^}]*font-weight:\s*700;/, 'CSS must declare .text-h2')
    assert.match(cssContent, /\.text-h3\s*\{[^}]*font-weight:\s*600;/, 'CSS must declare .text-h3')
    assert.match(cssContent, /\.text-body\s*\{[^}]*font-weight:\s*400;/, 'CSS must declare .text-body')
    assert.match(cssContent, /\.text-caption\s*\{[^}]*font-weight:\s*500;/, 'CSS must declare .text-caption')
    assert.match(cssContent, /\.text-micro\s*\{[^}]*text-transform:\s*uppercase;/, 'CSS must declare .text-micro')

    // Tabular numbers
    assert.match(
      cssContent,
      /\.tabular-nums\s*\{[^}]*font-variant-numeric:\s*tabular-nums;[^}]*\}/,
      '.tabular-nums class must be declared in index.css'
    )
    assert.equal(NUMERIC_TOKENS.tabular, 'tabular-nums')
  })

  // =========================================================================
  // REQUIREMENT 3: 3-TIER ELEVATION & RESPONSIVE CARD SPACING TOKENS
  // =========================================================================
  await t.test('3. 3-Tier Elevation System & Card Padding Tokens', () => {
    // Check TS Elevation Tokens
    assert.equal(ELEVATION_TOKENS.flat.className, 'elevation-flat')
    assert.equal(ELEVATION_TOKENS.raised.className, 'elevation-raised')
    assert.equal(ELEVATION_TOKENS.overlay.className, 'elevation-overlay')

    // Check CSS implementations
    assert.match(cssContent, /\.elevation-flat\s*\{[^}]*box-shadow:\s*none;/, '.elevation-flat must have box-shadow: none')
    assert.match(cssContent, /\.elevation-raised\s*\{[^}]*box-shadow:\s*0 8px 24px/, '.elevation-raised must provide raised depth')
    assert.match(cssContent, /\.elevation-overlay\s*\{[^}]*box-shadow:\s*0 20px 48px/, '.elevation-overlay must provide floating depth')

    // Check Responsive Card Padding token
    assert.match(cssContent, /\.card-padding-adaptive\s*\{[^}]*padding:\s*0\.875rem;/, 'Mobile padding must be 0.875rem (p-3.5)')
    assert.match(cssContent, /@media\s*\(min-width:\s*640px\)\s*\{[^}]*\.card-padding-adaptive\s*\{[^}]*padding:\s*1\.25rem;/, 'Tablet padding must be 1.25rem (p-5)')
    assert.match(cssContent, /@media\s*\(min-width:\s*1024px\)\s*\{[^}]*\.card-padding-adaptive\s*\{[^}]*padding:\s*1\.5rem;/, 'Desktop padding must be 1.5rem (p-6)')
  })

  // =========================================================================
  // REQUIREMENT 4: LIGHT THEME CONTRAST & WCAG AA COMPLIANCE (>= 4.5:1)
  // =========================================================================
  await t.test('4. Light Theme Contrast Sharpening & Strict WCAG AA Compliance', () => {
    // Border contrast sharpened to 0.16
    assert.match(cssContent, /--border:\s*rgba\(44,\s*61,\s*89,\s*0\.16\);/, 'Light mode border must be sharpened to 0.16')
    assert.match(cssContent, /--chart-grid:\s*rgba\(61,\s*78,\s*105,\s*0\.14\);/, 'Light mode chart-grid must be 0.14')

    // Muted text contrast check
    const mutedLightHex = DAYBIT_BRAND_COLORS.mutedLight // #5e6c84
    const whiteCardHex = DAYBIT_BRAND_COLORS.cardLight   // #ffffff
    const lightBgHex = DAYBIT_BRAND_COLORS.bgLight       // #f3f6fc

    const ratioOnWhite = getContrastRatio(mutedLightHex, whiteCardHex)
    const ratioOnLightBg = getContrastRatio(mutedLightHex, lightBgHex)

    assert.ok(
      ratioOnWhite >= 4.5,
      `Muted text on white card must achieve WCAG AA >= 4.5:1 (actual: ${ratioOnWhite.toFixed(2)}:1)`
    )
    assert.ok(
      ratioOnLightBg >= 4.5,
      `Muted text on light bg must achieve WCAG AA >= 4.5:1 (actual: ${ratioOnLightBg.toFixed(2)}:1)`
    )

    // Primary text contrast check
    const textLightHex = DAYBIT_BRAND_COLORS.textLight // #182033
    const primaryRatio = getContrastRatio(textLightHex, whiteCardHex)
    assert.ok(
      primaryRatio >= 7.0,
      `Primary dark text on white card must achieve WCAG AAA >= 7.0:1 (actual: ${primaryRatio.toFixed(2)}:1)`
    )
  })

  // =========================================================================
  // REQUIREMENT 5: SHARED CHART TOOLTIP FOUNDATION (DaybitChartTooltip)
  // =========================================================================
  await t.test('5. DaybitChartTooltip Renders Accurately & Preserves Tabular Standards', () => {
    // 5.1 Inactive state returns null
    const inactiveHtml = renderToStaticMarkup(
      React.createElement(DaybitChartTooltip, { active: false })
    )
    assert.equal(inactiveHtml, '', 'Inactive tooltip must render null')

    // 5.2 Active state renders elevation-overlay and formatted value with tabular-nums
    const activeProps: DaybitChartTooltipProps = {
      active: true,
      label: 'Monday',
      period: 'Daily',
      payload: [
        { name: 'Development', value: 135, color: '#5792F0' },
        { name: 'Browsing', value: 45, color: '#06B6D4' },
      ],
    }

    const html = renderToStaticMarkup(React.createElement(DaybitChartTooltip, activeProps))

    assert.ok(html.includes('elevation-overlay'), 'Must include elevation-overlay class')
    assert.ok(html.includes('Monday'), 'Must display label')
    assert.ok(html.includes('Development'), 'Must display series name')
    assert.ok(html.includes('2 hr 15 min'), 'Must format 135 minutes as 2 hr 15 min')
    assert.ok(html.includes('45 min'), 'Must format 45 minutes as 45 min')
    assert.ok(html.includes('tabular-nums'), 'Must apply tabular-nums to numerical values')
    assert.ok(html.includes('Active screen time'), 'Must include period description')

    // 5.3 Percentage tooltip rendering
    const percentProps: DaybitChartTooltipProps = {
      active: true,
      label: 'Overall Productivity',
      valueType: 'percentage',
      payload: [{ name: 'Productivity Score', value: 84 }],
    }
    const percentHtml = renderToStaticMarkup(React.createElement(DaybitChartTooltip, percentProps))
    assert.ok(percentHtml.includes('84%'), 'Must format percentage correctly')
    assert.ok(percentHtml.includes('tabular-nums'), 'Must apply tabular-nums to percentage')
  })

  // =========================================================================
  // REQUIREMENT 6: COMPREHENSIVE DESIGN TOKEN BUNDLE EXPORT
  // =========================================================================
  await t.test('6. Complete DESIGN_TOKENS Namespace is Available', () => {
    assert.ok(DESIGN_TOKENS.brand, 'DESIGN_TOKENS.brand must be populated')
    assert.ok(DESIGN_TOKENS.typography, 'DESIGN_TOKENS.typography must be populated')
    assert.ok(DESIGN_TOKENS.elevation, 'DESIGN_TOKENS.elevation must be populated')
    assert.ok(DESIGN_TOKENS.spacing, 'DESIGN_TOKENS.spacing must be populated')
    assert.ok(DESIGN_TOKENS.numeric, 'DESIGN_TOKENS.numeric must be populated')
  })
})
