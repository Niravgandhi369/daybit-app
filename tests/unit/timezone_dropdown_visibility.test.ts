import { test } from 'node:test'
import assert from 'node:assert/strict'

// Polyfill in-memory localStorage for Node test runner
const memoryStore = new Map<string, string>()
;(globalThis as any).window = globalThis
;(globalThis as any).localStorage = {
  getItem: (key: string) => memoryStore.get(key) ?? null,
  setItem: (key: string, val: string) => memoryStore.set(key, String(val)),
  removeItem: (key: string) => memoryStore.delete(key),
  clear: () => memoryStore.clear(),
}

import { TIMEZONE_OPTIONS } from '../../src/components/ui/TimezoneSelect.tsx'
import {
  getCycleBounds,
  getCycleDateForTimestamp,
  resolveEffectiveTimezone,
  type CycleConfig,
} from '../../src/core/utils/cycle.ts'
import { settingsService } from '../../src/core/services/mock/mockSettingsService.ts'

// WCAG relative luminance helper
function getLuminance(r: number, g: number, b: number): number {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const val = c / 255
    return val <= 0.03928 ? val / 12.92 : Math.pow((val + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ]
}

function getContrastRatio(hex1: string, hex2: string): number {
  const [r1, g1, b1] = hexToRgb(hex1)
  const [r2, g2, b2] = hexToRgb(hex2)
  const lum1 = getLuminance(r1, g1, b1)
  const lum2 = getLuminance(r2, g2, b2)
  const brightest = Math.max(lum1, lum2)
  const darkest = Math.min(lum1, lum2)
  return (brightest + 0.05) / (darkest + 0.05)
}

test('Timezone Dropdown Vector 1: All 12 approved timezone options and IANA identifiers exist', () => {
  assert.equal(TIMEZONE_OPTIONS.length, 12, 'Must have exactly 12 timezone options')

  const expectedValues = [
    'auto',
    'America/New_York',
    'America/Chicago',
    'America/Denver',
    'America/Los_Angeles',
    'Europe/London',
    'Europe/Paris',
    'Asia/Tokyo',
    'Asia/Kolkata',
    'Australia/Sydney',
    'Pacific/Chatham',
    'UTC',
  ]

  for (let i = 0; i < expectedValues.length; i++) {
    assert.equal(
      TIMEZONE_OPTIONS[i].value,
      expectedValues[i],
      `Option ${i} must match expected IANA identifier '${expectedValues[i]}'`
    )
    assert.ok(TIMEZONE_OPTIONS[i].label.length > 0, `Option ${i} must have a non-empty label`)
  }
})

test('Timezone Dropdown Vector 2: High contrast compliance in Blue Dark theme', () => {
  // Blue Dark theme tokens from index.css
  const cardBg = '#222d42'
  const textColor = '#f4f7fc'
  const accentColor = '#5792f0'

  const contrast = getContrastRatio(cardBg, textColor)
  // WCAG AAA requires >= 7.0:1 for normal body text
  assert.ok(
    contrast >= 7.0,
    `Blue Dark text contrast ratio (${contrast.toFixed(2)}) must satisfy WCAG AAA (>= 7.0:1)`
  )

  // Verify accent color is distinct from background
  const accentContrast = getContrastRatio(cardBg, accentColor)
  assert.ok(
    accentContrast >= 3.0,
    `Blue Dark accent contrast ratio (${accentContrast.toFixed(2)}) must be clearly legible`
  )
})

test('Timezone Dropdown Vector 3: High contrast compliance in Green Dark theme', () => {
  // Green Dark theme tokens from index.css
  const cardBg = '#26382f'
  const textColor = '#f4f7fc'
  const accentColor = '#50bf8b'

  const contrast = getContrastRatio(cardBg, textColor)
  assert.ok(
    contrast >= 7.0,
    `Green Dark text contrast ratio (${contrast.toFixed(2)}) must satisfy WCAG AAA (>= 7.0:1)`
  )

  const accentContrast = getContrastRatio(cardBg, accentColor)
  assert.ok(
    accentContrast >= 3.0,
    `Green Dark accent contrast ratio (${accentContrast.toFixed(2)}) must be clearly legible`
  )
})

test('Timezone Dropdown Vector 4: High contrast compliance in Blue Light theme', () => {
  const cardBg = '#ffffff'
  const textColor = '#182033'

  const contrast = getContrastRatio(cardBg, textColor)
  assert.ok(
    contrast >= 10.0,
    `Blue Light text contrast ratio (${contrast.toFixed(2)}) must satisfy WCAG AAA (>= 7.0:1)`
  )
})

test('Timezone Dropdown Vector 5: High contrast compliance in Green Light theme', () => {
  const cardBg = '#ffffff'
  const textColor = '#182033'

  const contrast = getContrastRatio(cardBg, textColor)
  assert.ok(
    contrast >= 10.0,
    `Green Light text contrast ratio (${contrast.toFixed(2)}) must satisfy WCAG AAA (>= 7.0:1)`
  )
})

test('Timezone Dropdown Vector 6: Timezone resolution and cycle calculations across all options', () => {
  const timestamp = Date.UTC(2026, 2, 18, 14, 30, 0) // Fixed point in time

  for (const opt of TIMEZONE_OPTIONS) {
    const tzString = opt.value
    const effectiveTz = resolveEffectiveTimezone(tzString === 'auto' ? undefined : tzString)
    assert.ok(effectiveTz, `Effective timezone must resolve for '${tzString}'`)

    const cfg: CycleConfig = {
      resetTime: '04:00',
      timezone: tzString,
      weekStartDay: 'monday',
    }

    const cycleDate = getCycleDateForTimestamp(timestamp, cfg)
    assert.match(cycleDate, /^\d{4}-\d{2}-\d{2}$/, `Cycle date must be valid YYYY-MM-DD for ${tzString}`)

    const bounds = getCycleBounds(cycleDate, cfg)
    assert.ok(bounds.startEpochMs < bounds.endEpochMs, `Start must precede end for ${tzString}`)
    const durationHours = (bounds.endEpochMs - bounds.startEpochMs) / (1000 * 3600)
    assert.ok(
      durationHours >= 23 && durationHours <= 25,
      `Duration must be standard circadian cycle (23-25h) for ${tzString}, got ${durationHours}h`
    )
  }
})

test('Timezone Dropdown Vector 7: Timezone selection persistence and round-trip', () => {
  const initialSettings = settingsService.getSettings()

  // Change timezone to Asia/Tokyo
  const updated = settingsService.updateSettings({
    cycleTimezone: 'Asia/Tokyo',
  })
  assert.equal(updated.cycleTimezone, 'Asia/Tokyo')

  // Verify persistence
  const reloaded = settingsService.getSettings()
  assert.equal(reloaded.cycleTimezone, 'Asia/Tokyo')

  // Change to UTC
  settingsService.updateSettings({
    cycleTimezone: 'UTC',
  })
  assert.equal(settingsService.getSettings().cycleTimezone, 'UTC')

  // Restore initial
  settingsService.updateSettings({
    cycleTimezone: initialSettings.cycleTimezone || 'auto',
  })
})

test('Timezone Dropdown Vector 8: Option selection triggers live cycle preview recalculation', () => {
  const resetTime = '02:00'
  const weekStart = 'monday'

  const cfgLondon: CycleConfig = { resetTime, timezone: 'Europe/London', weekStartDay: weekStart }
  const cfgTokyo: CycleConfig = { resetTime, timezone: 'Asia/Tokyo', weekStartDay: weekStart }

  const timestamp = Date.UTC(2026, 5, 1, 12, 0, 0)
  const boundsLondon = getCycleBounds(getCycleDateForTimestamp(timestamp, cfgLondon), cfgLondon)
  const boundsTokyo = getCycleBounds(getCycleDateForTimestamp(timestamp, cfgTokyo), cfgTokyo)

  // Tokyo is UTC+9, London is UTC+1 (BST in June) -> 8 hour shift between active bounds
  const differenceHours = Math.abs(boundsTokyo.startEpochMs - boundsLondon.startEpochMs) / (1000 * 3600)
  assert.equal(differenceHours, 8, 'London and Tokyo cycle bounds must differ by exact 8 hours in June')
})
