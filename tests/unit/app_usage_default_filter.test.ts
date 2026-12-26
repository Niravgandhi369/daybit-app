import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getPeriodCycleBounds, getCycleBounds, type CycleConfig } from '../../src/core/utils/cycle'
import { trackingService } from '../../src/core/services'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

test('DAYBIT — App Usage Default Filter to Today Suite', async (t) => {
  const pagePath = path.resolve(__dirname, '../../src/pages/dashboard/AppUsagePage.tsx')
  const content = fs.readFileSync(pagePath, 'utf8')

  await t.test('1. AppUsagePage initializes range state to Today by default', () => {
    // Assert the initial useState default is 'Today'
    assert.match(
      content,
      /useState<'Today' \| 'Last 7 days' \| 'Last 30 days'>\('Today'\)/,
      'AppUsagePage must default range to "Today"'
    )
  })

  await t.test('2. Range Period maps Today to Daily for tracking queries', () => {
    // Verify mapping logic in component
    assert.ok(
      content.includes("const rangePeriod = range === 'Today' ? 'Daily' : range === 'Last 7 days' ? 'Weekly' : 'Last 30 days'"),
      'rangePeriod correctly maps Today to Daily'
    )
  })

  await t.test('3. Daily range queries follow local day and custom cycle boundaries', () => {
    const customConfig: CycleConfig = {
      resetTime: '04:00',
      timezone: 'UTC',
      weekStartDay: 'monday',
    }
    const testDate = new Date('2026-11-22T10:00:00.000Z')
    const dailyBounds = getPeriodCycleBounds('Daily', testDate, customConfig)

    assert.equal(dailyBounds.cycleDates.length, 1)
    assert.equal(dailyBounds.cycleDates[0], '2026-11-22')
    // 04:00 UTC start
    assert.equal(new Date(dailyBounds.startEpochMs).toISOString(), '2026-11-22T04:00:00.000Z')
    assert.equal(new Date(dailyBounds.endEpochMs).toISOString(), '2026-11-23T04:00:00.000Z')
  })

  await t.test('4. cycleRange helper supports cycling from Today to Last 7 days and beyond', () => {
    // Verify cycleRange handles: Today -> Last 7 days -> Last 30 days -> Today
    assert.match(content, /if \(range === 'Today'\) setRange\('Last 7 days'\)/)
    assert.match(content, /else if \(range === 'Last 7 days'\) setRange\('Last 30 days'\)/)
    assert.match(content, /else setRange\('Today'\)/)
  })

  await t.test('5. Service boundaries for Daily vs Weekly vs Last 30 days remain fully functional', () => {
    const date = new Date('2026-11-22T12:00:00.000Z')
    const dailySum = trackingService.getSummary(date, 'Daily')
    const weeklySum = trackingService.getSummary(date, 'Weekly')
    const monthlySum = trackingService.getSummary(date, 'Last 30 days')

    assert.ok(typeof dailySum.totalMinutes === 'number')
    assert.ok(typeof weeklySum.totalMinutes === 'number')
    assert.ok(typeof monthlySum.totalMinutes === 'number')

    const dailyTop = trackingService.getTopApps('Daily', date)
    const weeklyTop = trackingService.getTopApps('Weekly', date)
    assert.ok(Array.isArray(dailyTop))
    assert.ok(Array.isArray(weeklyTop))
  })
})
