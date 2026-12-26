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
  formatCycleHourLabel,
  generateFullCycleDailyPoints,
  type ExtendedHourlyTrendPoint,
} from '../../src/core/utils/cycleGraph'
import {
  getCycleBounds,
  getCycleDateForTimestamp,
  type CycleConfig,
} from '../../src/core/utils/cycle'
import type { ActivitySession } from '../../src/core/models/activity.model'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'

test('1. formatCycleHourLabel: correctly formats 24h hours into 12h AM/PM strings', () => {
  assert.equal(formatCycleHourLabel(0), '12 AM')
  assert.equal(formatCycleHourLabel(2), '2 AM')
  assert.equal(formatCycleHourLabel(4), '4 AM')
  assert.equal(formatCycleHourLabel(11), '11 AM')
  assert.equal(formatCycleHourLabel(12), '12 PM')
  assert.equal(formatCycleHourLabel(14), '2 PM')
  assert.equal(formatCycleHourLabel(18), '6 PM')
  assert.equal(formatCycleHourLabel(22), '10 PM')
  assert.equal(formatCycleHourLabel(23), '11 PM')
  assert.equal(formatCycleHourLabel(24), '12 AM')

  // With custom minute offset
  assert.equal(formatCycleHourLabel(4, 30), '4:30 AM')
  assert.equal(formatCycleHourLabel(14, 15), '2:15 PM')
})

test('2. Full-Day Default View (Midnight Reset): Generates complete 24h cycle with 2-hour major ticks', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    authority: 'UTC',
  }
  const selectedDate = new Date('2026-03-18T12:00:00Z')

  const points = generateFullCycleDailyPoints({
    selectedDate,
    cycleConfig,
    sessions: [],
  })

  // 24 hourly intervals + 1 closing boundary point = 25 points
  assert.equal(points.length, 25)
  assert.equal(points[0].time, '12 AM')
  assert.equal(points[points.length - 1].time, '12 AM')

  // Check 2-hour major tick labels
  const majorTicks = points.filter((p) => p.isMajorTick).map((p) => p.time)
  const expectedMajorTicks = [
    '12 AM',
    '2 AM',
    '4 AM',
    '6 AM',
    '8 AM',
    '10 AM',
    '12 PM',
    '2 PM',
    '4 PM',
    '6 PM',
    '8 PM',
    '10 PM',
    '12 AM',
  ]
  assert.deepEqual(majorTicks, expectedMajorTicks)
  assert.equal(majorTicks.length, 13)
})

test('3. Full-Day Default View (04:00 AM Reset): Dynamically aligns start and 2-hour ticks to 4 AM', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '04:00',
    authority: 'UTC',
  }
  const selectedDate = new Date('2026-03-18T12:00:00Z')

  const points = generateFullCycleDailyPoints({
    selectedDate,
    cycleConfig,
    sessions: [],
  })

  assert.equal(points.length, 25)
  assert.equal(points[0].time, '4 AM')
  assert.equal(points[points.length - 1].time, '4 AM')

  const majorTicks = points.filter((p) => p.isMajorTick).map((p) => p.time)
  const expectedMajorTicks = [
    '4 AM',
    '6 AM',
    '8 AM',
    '10 AM',
    '12 PM',
    '2 PM',
    '4 PM',
    '6 PM',
    '8 PM',
    '10 PM',
    '12 AM',
    '2 AM',
    '4 AM',
  ]
  assert.deepEqual(majorTicks, expectedMajorTicks)
  assert.equal(majorTicks.length, 13)
})

test('4. Full-Day Default View (Evening 22:00 Reset): Dynamically aligns start and 2-hour ticks to 10 PM', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '22:00',
    authority: 'UTC',
  }
  const selectedDate = new Date('2026-03-18T12:00:00Z')

  const points = generateFullCycleDailyPoints({
    selectedDate,
    cycleConfig,
    sessions: [],
  })

  assert.equal(points.length, 25)
  assert.equal(points[0].time, '10 PM')
  assert.equal(points[points.length - 1].time, '10 PM')

  const majorTicks = points.filter((p) => p.isMajorTick).map((p) => p.time)
  const expectedMajorTicks = [
    '10 PM',
    '12 AM',
    '2 AM',
    '4 AM',
    '6 AM',
    '8 AM',
    '10 AM',
    '12 PM',
    '2 PM',
    '4 PM',
    '6 PM',
    '8 PM',
    '10 PM',
  ]
  assert.deepEqual(majorTicks, expectedMajorTicks)
})

test('5. Graph Accuracy: Accurately maps recorded session durations without interpolation', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    authority: 'UTC',
  }
  const selectedDate = new Date('2026-03-18T12:00:00Z')
  const cycleDate = getCycleDateForTimestamp(selectedDate.getTime(), cycleConfig)
  const bounds = getCycleBounds(cycleDate, cycleConfig)

  // Seed two distinct activity sessions:
  // Session 1: 09:15 to 09:45 (30 minutes in 9 AM slot)
  // Session 2: 14:00 to 15:30 (60 minutes in 2 PM slot, 30 minutes in 3 PM slot)
  const s1Start = new Date(bounds.startEpochMs + 9 * 3600 * 1000 + 15 * 60 * 1000).toISOString()
  const s1End = new Date(bounds.startEpochMs + 9 * 3600 * 1000 + 45 * 60 * 1000).toISOString()
  const s2Start = new Date(bounds.startEpochMs + 14 * 3600 * 1000).toISOString()
  const s2End = new Date(bounds.startEpochMs + 15 * 3600 * 1000 + 30 * 60 * 1000).toISOString()

  const sessions: ActivitySession[] = [
    {
      id: 'sess-1',
      appName: 'VS Code',
      category: 'Development',
      startTime: s1Start,
      endTime: s1End,
      durationSeconds: 1800,
      classificationType: 'Productive',
    },
    {
      id: 'sess-2',
      appName: 'Chrome',
      category: 'Research',
      startTime: s2Start,
      endTime: s2End,
      durationSeconds: 5400,
      classificationType: 'Productive',
    },
  ]

  const points = generateFullCycleDailyPoints({
    selectedDate,
    cycleConfig,
    sessions,
  })

  // 9 AM slot is index 9
  const p9am = points.find((p) => p.time === '9 AM')
  assert.ok(p9am)
  assert.equal(p9am.value, 30)

  // 2 PM slot is index 14
  const p2pm = points.find((p) => p.time === '2 PM')
  assert.ok(p2pm)
  assert.equal(p2pm.value, 60)

  // 3 PM slot is index 15
  const p3pm = points.find((p) => p.time === '3 PM')
  assert.ok(p3pm)
  assert.equal(p3pm.value, 30)

  // Empty nighttime period (e.g., 2 AM) is strictly 0
  const p2am = points.find((p) => p.time === '2 AM')
  assert.ok(p2am)
  assert.equal(p2am.value, 0)
})

test('6. Daylight Saving Time: Adapts to non-24h cycle lengths', () => {
  // DST Spring-Forward in America/New_York (March 8, 2026: 2 AM -> 3 AM, 23 hours)
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'America/New_York',
  }
  const march8 = new Date('2026-03-08T15:00:00Z')
  const pointsSpring = generateFullCycleDailyPoints({
    selectedDate: march8,
    cycleConfig,
    sessions: [],
  })
  // 23 hourly intervals + 1 closing point = 24 points
  assert.equal(pointsSpring.length, 24)

  // DST Fall-Back in America/New_York (November 1, 2026: 2 AM repeated, 25 hours)
  const nov1 = new Date('2026-11-01T15:00:00Z')
  const pointsFall = generateFullCycleDailyPoints({
    selectedDate: nov1,
    cycleConfig,
    sessions: [],
  })
  // 25 hourly intervals + 1 closing point = 26 points
  assert.equal(pointsFall.length, 26)
})

test('7. Zoom & Navigation Windowing Math: Accurately slices viewport and clamps bounds', () => {
  const totalPoints = 25 // standard 24h cycle + 1 end point

  // Helper simulating UsageChart zoom and viewport calculation
  function calculateViewport(zoomLevel: number, viewOffset: number) {
    const windowSize =
      zoomLevel <= 1 ? totalPoints : Math.max(4, Math.round(totalPoints / zoomLevel))
    const maxOffset = Math.max(0, totalPoints - windowSize)
    const clampedOffset = Math.max(0, Math.min(maxOffset, viewOffset))
    return { windowSize, maxOffset, clampedOffset }
  }

  // 1x Full Day: shows all points
  const z1 = calculateViewport(1, 0)
  assert.equal(z1.windowSize, 25)
  assert.equal(z1.maxOffset, 0)
  assert.equal(z1.clampedOffset, 0)

  // 2x Medium (~12 hours)
  const z2 = calculateViewport(2, 5)
  assert.equal(z2.windowSize, 13)
  assert.equal(z2.maxOffset, 12)
  assert.equal(z2.clampedOffset, 5)

  // 4x Detailed (~6 hours)
  const z4 = calculateViewport(4, 10)
  assert.equal(z4.windowSize, 6)
  assert.equal(z4.maxOffset, 19)
  assert.equal(z4.clampedOffset, 10)

  // 6x Focus (~4 hours)
  const z6 = calculateViewport(6, 15)
  assert.equal(z6.windowSize, 4)
  assert.equal(z6.maxOffset, 21)
  assert.equal(z6.clampedOffset, 15)

  // Clamping: drag beyond maxOffset is clamped to maxOffset
  const clampedRight = calculateViewport(4, 999)
  assert.equal(clampedRight.clampedOffset, 19)

  // Clamping: drag before 0 is clamped to 0
  const clampedLeft = calculateViewport(4, -50)
  assert.equal(clampedLeft.clampedOffset, 0)
})

test('8. TrackingService Integration: Daily summary returns full cycle usage', () => {
  const targetDate = new Date()
  const summary = trackingService.getSummary(targetDate, 'Daily')

  assert.ok(summary.usage.length >= 24)
  assert.equal(typeof summary.totalMinutes, 'number')
  assert.ok(summary.totalMinutes > 0)

  // First point should be a cycle boundary label
  const firstPoint = summary.usage[0]
  assert.ok(firstPoint.time.includes('AM') || firstPoint.time.includes('PM'))

  // Weekly summary preserves 7 days
  const weeklySummary = trackingService.getSummary(targetDate, 'Weekly')
  assert.equal(weeklySummary.usage.length, 7)
})

test('9. Fixed Outer Card Dimensions & Layout Stability: verifies card size never scales or enlarges', () => {
  // Read component source to verify structural stability invariants
  import('fs').then(async (fs) => {
    const path = await import('path')
    const usageChartSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/charts/UsageChart.tsx'),
      'utf-8'
    )

    // Invariant 1: Outer card container has completely fixed height
    assert.ok(
      usageChartSource.includes('h-[370px] min-h-[370px] max-h-[370px]'),
      'Card container must have fixed 370px dimensions'
    )

    // Invariant 2: Header has fixed height and prevents text wrap shifts
    assert.ok(
      usageChartSource.includes('h-10 shrink-0'),
      'Header must have fixed height and never resize'
    )

    // Invariant 3: Reset/Full Day button has fixed width to prevent layout jump
    assert.ok(
      usageChartSource.includes('w-[58px]'),
      'Reset button must have fixed width so adjacent stats never shift'
    )

    // Invariant 4: Chart canvas area has fixed 274px height
    assert.ok(
      usageChartSource.includes('h-[274px] w-full shrink-0'),
      'Canvas area must have fixed 274px height'
    )

    // Invariant 5: No CSS transform or scale is applied to container or SVG
    assert.ok(
      !usageChartSource.includes('style={{ transform:'),
      'Chart container must never use CSS transforms to zoom'
    )
    assert.ok(
      !usageChartSource.includes('scale('),
      'Chart container must never use scale transforms'
    )
  })
})

test('10. Viewport-Only Data Range Projection: only horizontal time window changes during zoom', () => {
  const points = Array.from({ length: 25 }, (_, i) => ({
    time: `${i}:00`,
    value: 10 + (i % 6) * 5,
    chartKey: `${i}:00#${i}`,
  }))

  const totalPoints = points.length

  function getVisibleSlice(zoomLevel: number, offset = 0) {
    const windowSize =
      zoomLevel <= 1 ? totalPoints : Math.max(4, Math.round(totalPoints / zoomLevel))
    const maxOffset = Math.max(0, totalPoints - windowSize)
    const clampedOffset = Math.max(0, Math.min(maxOffset, offset))
    return {
      visibleData: points.slice(clampedOffset, clampedOffset + windowSize),
      timeRange: [
        points[clampedOffset].time,
        points[clampedOffset + windowSize - 1].time,
      ],
      pointCount: windowSize,
    }
  }

  // 1x: Full 24-hour cycle
  const v1 = getVisibleSlice(1)
  assert.equal(v1.pointCount, 25)
  assert.equal(v1.timeRange[0], '0:00')
  assert.equal(v1.timeRange[1], '24:00')

  // 2x: 12-hour window
  const v2 = getVisibleSlice(2, 6)
  assert.equal(v2.pointCount, 13)
  assert.equal(v2.timeRange[0], '6:00')
  assert.equal(v2.timeRange[1], '18:00')

  // 4x: 6-hour window
  const v4 = getVisibleSlice(4, 10)
  assert.equal(v4.pointCount, 6)
  assert.equal(v4.timeRange[0], '10:00')
  assert.equal(v4.timeRange[1], '15:00')

  // 6x: 4-hour window
  const v6 = getVisibleSlice(6, 12)
  assert.equal(v6.pointCount, 4)
  assert.equal(v6.timeRange[0], '12:00')
  assert.equal(v6.timeRange[1], '15:00')
})

test('11. Non-Passive Event Registration Safeguard: verifies browser-level page zoom prevention', () => {
  import('fs').then((fs) => {
    const usageChartSource = fs.readFileSync(
      'P:/Downloads/Project/tempo-figma-make-source/src/components/charts/UsageChart.tsx',
      'utf-8'
    )

    // Must attach wheel listener directly with { passive: false }
    assert.ok(
      usageChartSource.includes("addEventListener('wheel', onWheel, { passive: false })"),
      'Wheel listener must be non-passive to allow e.preventDefault()'
    )

    // Must attach touchmove listener with { passive: false }
    assert.ok(
      usageChartSource.includes("addEventListener('touchmove', onTouchMove, { passive: false })"),
      'Touchmove listener must be non-passive to prevent mobile page pinch zoom'
    )
  })
})

test('12. DST Graph-Label Correction: 23-hour spring-forward skips local hour and ends at 12 AM', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'America/New_York',
  }
  const march8 = new Date('2026-03-08T15:00:00Z')
  const points = generateFullCycleDailyPoints({
    selectedDate: march8,
    cycleConfig,
    sessions: [],
  })

  // 23 intervals + 1 closing boundary = 24 points
  assert.equal(points.length, 24)

  // Starts at 12 AM
  assert.equal(points[0].time, '12 AM')

  // Slot 1 is 1 AM
  assert.equal(points[1].time, '1 AM')

  // In New York on March 8, 2026, 2:00 AM jumped to 3:00 AM (2 AM is skipped)
  assert.equal(points[2].time, '3 AM')
  assert.equal(points[3].time, '4 AM')

  // Last interval before closing is 11 PM
  assert.equal(points[22].time, '11 PM')

  // Closing boundary point connects to exact cycle end (12 AM next day)
  assert.equal(points[23].time, '12 AM')
})

test('13. DST Graph-Label Correction: 25-hour fall-back repeats local hour and ends at 12 AM', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'America/New_York',
  }
  const nov1 = new Date('2026-11-01T15:00:00Z')
  const points = generateFullCycleDailyPoints({
    selectedDate: nov1,
    cycleConfig,
    sessions: [],
  })

  // 25 intervals + 1 closing boundary = 26 points
  assert.equal(points.length, 26)

  // Starts at 12 AM
  assert.equal(points[0].time, '12 AM')

  // Slot 1 is 1 AM (EDT)
  assert.equal(points[1].time, '1 AM')

  // Slot 2 is 1 AM (EST, clock fell back from 2:00 AM EDT to 1:00 AM EST)
  assert.equal(points[2].time, '1 AM')

  // Slot 3 is 2 AM
  assert.equal(points[3].time, '2 AM')

  // Last interval before closing is 11 PM
  assert.equal(points[24].time, '11 PM')

  // Closing boundary point connects to exact cycle end (12 AM next day)
  assert.equal(points[25].time, '12 AM')
})

test('14. Custom Reset at 12:34 AM: Labels reflect exact minute offset across cycle', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '00:34',
    timezone: 'UTC',
  }
  const date = new Date('2026-03-18T12:00:00Z')
  const points = generateFullCycleDailyPoints({
    selectedDate: date,
    cycleConfig,
    sessions: [],
  })

  assert.equal(points.length, 25)
  assert.equal(points[0].time, '12:34 AM')
  assert.equal(points[1].time, '1:34 AM')
  assert.equal(points[2].time, '2:34 AM')
  assert.equal(points[points.length - 1].time, '12:34 AM')

  const majorTicks = points.filter((p) => p.isMajorTick).map((p) => p.time)
  assert.equal(majorTicks[0], '12:34 AM')
  assert.equal(majorTicks[1], '2:34 AM')
  assert.equal(majorTicks[majorTicks.length - 1], '12:34 AM')
})

test('15. Custom Reset at 2:33 PM: Labels reflect afternoon start and 2-hour major ticks', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '14:33',
    timezone: 'UTC',
  }
  const date = new Date('2026-03-18T12:00:00Z')
  const points = generateFullCycleDailyPoints({
    selectedDate: date,
    cycleConfig,
    sessions: [],
  })

  assert.equal(points.length, 25)
  assert.equal(points[0].time, '2:33 PM')
  assert.equal(points[1].time, '3:33 PM')
  assert.equal(points[2].time, '4:33 PM')
  assert.equal(points[points.length - 1].time, '2:33 PM')

  const majorTicks = points.filter((p) => p.isMajorTick).map((p) => p.time)
  assert.equal(majorTicks[0], '2:33 PM')
  assert.equal(majorTicks[1], '4:33 PM')
  assert.equal(majorTicks[majorTicks.length - 1], '2:33 PM')
})

test('16. Non-Hour DST Transition: Australia/Lord_Howe 30-minute transition shifts minute labels', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'Australia/Lord_Howe',
  }
  const oct4 = new Date('2026-10-04T12:00:00Z')
  const points = generateFullCycleDailyPoints({
    selectedDate: oct4,
    cycleConfig,
    sessions: [],
  })

  // Starts at 12 AM
  assert.equal(points[0].time, '12 AM')
  assert.equal(points[1].time, '1 AM')

  // At 2:00 AM, Lord Howe jumps 30 minutes to 2:30 AM
  assert.equal(points[2].time, '2:30 AM')
  assert.equal(points[3].time, '3:30 AM')

  // Cycle closing connects cleanly to 12 AM
  assert.equal(points[points.length - 1].time, '12 AM')
})

test('17. 24-Hour & 12-Hour Display Conventions: formatTimestampToCycleHourLabel preserves formats', () => {
  import('../../src/core/utils/cycleGraph').then(({ formatTimestampToCycleHourLabel }) => {
    const epochMidnight = new Date('2026-03-18T00:00:00Z').getTime()
    const epochCustom = new Date('2026-03-18T00:34:00Z').getTime()
    const epochAfternoon = new Date('2026-03-18T14:33:00Z').getTime()

    // 12-hour format (Daybit default)
    assert.equal(formatTimestampToCycleHourLabel(epochMidnight, 'UTC'), '12 AM')
    assert.equal(formatTimestampToCycleHourLabel(epochCustom, 'UTC'), '12:34 AM')
    assert.equal(formatTimestampToCycleHourLabel(epochAfternoon, 'UTC'), '2:33 PM')

    // 24-hour format
    assert.equal(
      formatTimestampToCycleHourLabel(epochMidnight, { timeZone: 'UTC', hour12: false }),
      '00:00'
    )
    assert.equal(
      formatTimestampToCycleHourLabel(epochCustom, { timeZone: 'UTC', hour12: false }),
      '00:34'
    )
    assert.equal(
      formatTimestampToCycleHourLabel(epochAfternoon, { timeZone: 'UTC', hour12: false }),
      '14:33'
    )
  })
})
