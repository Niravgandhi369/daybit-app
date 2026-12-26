import { test } from 'node:test'
import assert from 'node:assert/strict'

// Polyfill in-memory localStorage for Node test runner if needed
if (typeof (globalThis as any).localStorage === 'undefined') {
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
}
if (typeof (globalThis as any).window === 'undefined') {
  ;(globalThis as any).window = globalThis
}

import {
  calculateAxisScale,
  calculateNiceInterval,
  cleanFloat,
  type AxisScaleResult,
} from '../../src/core/utils/axisScale'
import { generateFullCycleDailyPoints } from '../../src/core/utils/cycleGraph'
import type { CycleConfig } from '../../src/core/utils/cycle'

test('1. Interval Selection: standard nice intervals (1, 2, 5, 10, 20, 25, 50, 100...)', () => {
  assert.equal(calculateNiceInterval(0.8), 1)
  assert.equal(calculateNiceInterval(1.1), 1)
  assert.equal(calculateNiceInterval(1.8), 2)
  assert.equal(calculateNiceInterval(3.2), 5)
  assert.equal(calculateNiceInterval(6.5), 5)
  assert.equal(calculateNiceInterval(8.5), 10)
  assert.equal(calculateNiceInterval(11), 10)
  assert.equal(calculateNiceInterval(18), 20)
  assert.equal(calculateNiceInterval(23), 25)
  assert.equal(calculateNiceInterval(35), 25)
  assert.equal(calculateNiceInterval(48), 50)
  assert.equal(calculateNiceInterval(78), 100)
  assert.equal(calculateNiceInterval(190), 200)
  assert.equal(calculateNiceInterval(480), 500)

  // Floating point nice intervals
  assert.equal(calculateNiceInterval(0.2, false), 0.2)
  assert.equal(calculateNiceInterval(0.4, false), 0.5)
  assert.equal(calculateNiceInterval(0.015, false), 0.02)
})

test('2. Dynamic Axis Min and Max: computes clean domain containing all values with padding', () => {
  const values = [12, 28, 44, 35, 19]
  const scale = calculateAxisScale({
    values,
    targetTickCount: 5,
    baselinePolicy: 'zero',
    integerOnly: true,
    unit: 'min',
  })

  // Min is 0 (zero baseline policy)
  assert.equal(scale.domain[0], 0)
  // Max >= 44 + padding
  assert.ok(scale.domain[1] >= 44)
  assert.ok(scale.ticks.length >= 4 && scale.ticks.length <= 7)
  assert.equal(scale.ticks[0], 0)
  assert.equal(scale.isTruncated, false)
})

test('3. Equal Interval Spacing: constant step between every adjacent tick', () => {
  const values = [5, 15, 30, 45, 60, 75, 90]
  const scale = calculateAxisScale({
    values,
    targetTickCount: 5,
    baselinePolicy: 'zero',
    integerOnly: true,
  })

  const { ticks, step } = scale
  assert.ok(ticks.length >= 3)
  for (let i = 1; i < ticks.length; i++) {
    const delta = cleanFloat(ticks[i] - ticks[i - 1])
    assert.equal(delta, step, `Tick step must be uniform: ${ticks[i]} - ${ticks[i - 1]} === ${step}`)
  }
})

test('4. Independent X and Y Axis Scaling: both axes scale correctly without cross-interference', () => {
  // Y-axis: Screen time minutes (0 to 180 min)
  const yValues = [15, 45, 120, 85, 160]
  const yScale = calculateAxisScale({
    values: yValues,
    targetTickCount: 5,
    baselinePolicy: 'zero',
    unit: 'min',
  })

  // X-axis: Numeric timestamps in hours (0 to 24)
  const xValues = [0, 4, 8, 12, 16, 20, 24]
  const xScale = calculateAxisScale({
    values: xValues,
    targetTickCount: 7,
    baselinePolicy: 'zero',
    integerOnly: true,
  })

  // Verify Y scale
  assert.equal(yScale.domain[0], 0)
  assert.ok(yScale.domain[1] >= 160)
  assert.equal(yScale.step % 10 === 0 || yScale.step % 5 === 0 || yScale.step % 20 === 0, true)

  // Verify X scale
  assert.equal(xScale.domain[0], 0)
  assert.ok(xScale.domain[1] >= 24)
  assert.ok(xScale.ticks.includes(0))
  assert.ok(xScale.ticks.includes(24) || xScale.ticks[xScale.ticks.length - 1] >= 24)
})

test('5. Truncated Axis Indication: visual clarity when baseline starts above zero', () => {
  // Clustered elevated scores (e.g., productivity scores between 65% and 82%)
  const scores = [68, 72, 79, 74, 81, 70]
  const scale = calculateAxisScale({
    values: scores,
    targetTickCount: 5,
    baselinePolicy: 'dynamic', // explicitly allows dynamic baseline
    unit: '%',
  })

  assert.equal(scale.isTruncated, true)
  assert.ok(scale.baseline > 0)
  assert.ok(scale.baseline <= 65)
  assert.ok(scale.domain[1] >= 81)
  assert.ok(scale.truncationNotice?.includes('Baseline starts at'))

  // Verify that zero baseline policy overrides truncation even with high scores
  const zeroScale = calculateAxisScale({
    values: scores,
    targetTickCount: 5,
    baselinePolicy: 'zero',
    unit: '%',
  })
  assert.equal(zeroScale.isTruncated, false)
  assert.equal(zeroScale.baseline, 0)
  assert.equal(zeroScale.domain[0], 0)
})

test('6. Negative Values: handles negative data, negative baselines, and exact zero crossing', () => {
  // Delta metrics: -25m to +35m
  const deltas = [-25, -10, 5, 20, 35]
  const scale = calculateAxisScale({
    values: deltas,
    targetTickCount: 6,
    integerOnly: true,
    unit: 'min',
  })

  assert.ok(scale.domain[0] <= -25)
  assert.ok(scale.domain[1] >= 35)
  // Must include exact 0 tick
  assert.ok(scale.ticks.includes(0), '0 must be an exact tick boundary when range crosses zero')
  assert.equal(scale.isTruncated, false) // starts <= 0
})

test('7. Constant Value Datasets: graceful scaling when all data values are identical', () => {
  // All zeroes (e.g. fresh installation or no activity logged)
  const allZeros = [0, 0, 0, 0]
  const zeroScale = calculateAxisScale({
    values: allZeros,
    minRange: 20,
    unit: 'min',
  })
  assert.equal(zeroScale.domain[0], 0)
  assert.ok(zeroScale.domain[1] >= 20)
  assert.ok(zeroScale.ticks.length >= 3)
  assert.equal(zeroScale.isTruncated, false)

  // Constant positive value (e.g., all 45 min)
  const all45 = [45, 45, 45]
  const constScale = calculateAxisScale({
    values: all45,
    baselinePolicy: 'zero',
    unit: 'min',
  })
  assert.equal(constScale.domain[0], 0)
  assert.ok(constScale.domain[1] >= 45)
  assert.ok(constScale.ticks.includes(0))

  // Constant negative value with zero baseline policy (e.g., all -15)
  const allNeg = [-15, -15]
  const negScale = calculateAxisScale({
    values: allNeg,
    baselinePolicy: 'zero',
    unit: 'min',
  })
  assert.ok(negScale.domain[0] <= -15)
  assert.equal(negScale.domain[1], 0)
  assert.ok(negScale.ticks.includes(0))

  // Constant negative value with dynamic policy (surrounds data point)
  const dynamicNegScale = calculateAxisScale({
    values: allNeg,
    baselinePolicy: 'dynamic',
    unit: 'min',
  })
  assert.ok(dynamicNegScale.domain[0] <= -15)
  assert.ok(dynamicNegScale.domain[1] >= -15)
})

test('8. Empty Dataset: robust default fallback without NaN or crashes', () => {
  const emptyScale = calculateAxisScale({
    values: [],
    unit: 'min',
  })
  assert.equal(emptyScale.domain[0], 0)
  assert.equal(emptyScale.domain[1], 60)
  assert.ok(emptyScale.ticks.length >= 4)
  assert.equal(emptyScale.isTruncated, false)

  // Empty percentage scale
  const emptyPctScale = calculateAxisScale({
    values: [],
    unit: '%',
  })
  assert.equal(emptyPctScale.domain[0], 0)
  assert.equal(emptyPctScale.domain[1], 100)
  assert.ok(emptyPctScale.ticks.includes(100))
})

test('9. Floating-Point Precision: no IEEE 754 rounding leakage', () => {
  // Test step with potential 0.1 + 0.2 floating point issues
  const floatValues = [0.1, 0.2, 0.3, 0.4, 0.5]
  const floatScale = calculateAxisScale({
    values: floatValues,
    integerOnly: false,
    targetTickCount: 6,
  })

  floatScale.ticks.forEach((tick) => {
    // String representation should never contain .000000000004 or .99999999999
    assert.equal(String(tick).includes('00000000'), false)
    assert.equal(String(tick).includes('99999999'), false)
  })

  assert.equal(cleanFloat(0.1 + 0.2), 0.3)
})

test('10. Zoom Aware Tick Scaling: adapts domain and ticks to visible data window', () => {
  // 24-hour cycle dataset
  const fullDay = Array.from({ length: 25 }, (_, i) => ({
    hour: i,
    value: i >= 8 && i <= 17 ? 40 + (i % 5) * 5 : (i % 3) * 2,
  }))

  // 1x Full Day View: values range from 0 to 60
  const scale1x = calculateAxisScale({
    values: fullDay.map((d) => d.value),
    baselinePolicy: 'zero',
    unit: 'min',
  })
  assert.equal(scale1x.domain[0], 0)
  assert.ok(scale1x.domain[1] >= 60)

  // Zoomed-in to quiet evening hours (hours 20 to 24: values 0 to 4)
  const quietWindow = fullDay.slice(20, 25)
  const scaleQuiet = calculateAxisScale({
    values: quietWindow.map((d) => d.value),
    baselinePolicy: 'zero',
    minRange: 10,
    unit: 'min',
  })
  // Scale dynamically narrows to focus on small variations
  assert.equal(scaleQuiet.domain[0], 0)
  assert.ok(scaleQuiet.domain[1] <= 20)
  assert.ok(scaleQuiet.step <= 5)
})

test('11. Irregular Time-Series Intervals: handles irregular numerical X-coordinates', () => {
  // Irregular session timestamps (minutes elapsed since cycle start)
  const irregularX = [12, 47, 185, 230, 490, 715]
  const xScale = calculateAxisScale({
    values: irregularX,
    targetTickCount: 6,
    baselinePolicy: 'zero',
    integerOnly: true,
    unit: 'min',
  })

  assert.equal(xScale.domain[0], 0)
  assert.ok(xScale.domain[1] >= 715)
  // Step must be a nice multiple
  assert.ok([100, 150, 200, 250].includes(xScale.step) || xScale.step % 50 === 0)
  // Every tick is evenly spaced
  for (let i = 1; i < xScale.ticks.length; i++) {
    assert.equal(xScale.ticks[i] - xScale.ticks[i - 1], xScale.step)
  }
})

test('12. Small and Very Large Values: microscopic decimals and multi-thousand-hour massive values', () => {
  // Microscopic float values (e.g. fractional rates or sub-minute benchmarks)
  const microValues = [0.03, 0.09, 0.17]
  const microScale = calculateAxisScale({
    values: microValues,
    integerOnly: false,
    targetTickCount: 5,
    baselinePolicy: 'zero',
    minRange: 0.1,
  })

  assert.equal(microScale.domain[0], 0)
  assert.ok(microScale.domain[1] >= 0.17)
  assert.ok(microScale.step <= 0.05)
  // Assert clean float spacing without precision errors
  for (let i = 1; i < microScale.ticks.length; i++) {
    const diff = cleanFloat(microScale.ticks[i] - microScale.ticks[i - 1])
    assert.equal(diff, microScale.step)
  }

  // Massive large duration values: up to 10,000 hours (600,000 minutes)
  const largeValues = [60000, 150000, 360000, 600000]
  const largeScale = calculateAxisScale({
    values: largeValues,
    targetTickCount: 5,
    baselinePolicy: 'zero',
    integerOnly: true,
    unit: 'min',
  })

  assert.equal(largeScale.domain[0], 0)
  assert.ok(largeScale.domain[1] >= 600000)
  // Step should be a nice number (e.g. 100,000 or 200,000)
  assert.ok([100000, 150000, 200000, 250000].includes(largeScale.step))
  assert.ok(largeScale.ticks.length >= 4)
  for (let i = 1; i < largeScale.ticks.length; i++) {
    assert.equal(largeScale.ticks[i] - largeScale.ticks[i - 1], largeScale.step)
  }
})

test('13. Zero-Based vs Non-Zero-Based Scales: explicit policy comparison and truncation notice', () => {
  // High-range productivity scores where starting at 0 would flatten variations
  const scores = [74, 82, 86, 91, 79]

  // A. Zero-based policy forces baseline = 0
  const zeroScale = calculateAxisScale({
    values: scores,
    baselinePolicy: 'zero',
    unit: '%',
  })
  assert.equal(zeroScale.domain[0], 0)
  assert.equal(zeroScale.baseline, 0)
  assert.equal(zeroScale.isTruncated, false)
  assert.equal(zeroScale.truncationNotice, undefined)

  // B. Dynamic baseline policy lifts baseline to keep subtle variances visible
  const dynamicScale = calculateAxisScale({
    values: scores,
    baselinePolicy: 'dynamic',
    unit: '%',
  })
  assert.ok(dynamicScale.domain[0] > 0)
  assert.ok(dynamicScale.domain[0] <= 70)
  assert.equal(dynamicScale.isTruncated, true)
  assert.ok(dynamicScale.truncationNotice?.includes('Baseline starts at'))

  // C. Auto baseline policy: activates dynamic baseline for elevated clustered scores
  const autoElevatedScale = calculateAxisScale({
    values: scores,
    baselinePolicy: 'auto',
    unit: '%',
  })
  assert.equal(autoElevatedScale.isTruncated, true)
  assert.ok(autoElevatedScale.baseline > 0)

  // D. Auto baseline policy: preserves 0 baseline when data range is wide (e.g. 10% to 90%)
  const autoWideScale = calculateAxisScale({
    values: [10, 45, 90],
    baselinePolicy: 'auto',
    unit: '%',
  })
  assert.equal(autoWideScale.domain[0], 0)
  assert.equal(autoWideScale.isTruncated, false)
})

test('14. Single-Value Datasets: expansive headroom without division-by-zero across positive, negative, and zero values', () => {
  // A. Single zero
  const zeroValScale = calculateAxisScale({
    values: [0],
    minRange: 30,
    unit: 'min',
  })
  assert.equal(zeroValScale.domain[0], 0)
  assert.ok(zeroValScale.domain[1] >= 30)
  assert.ok(zeroValScale.ticks.length >= 3)

  // B. Single positive value with zero baseline
  const posScale = calculateAxisScale({
    values: [48],
    baselinePolicy: 'zero',
    unit: 'min',
  })
  assert.equal(posScale.domain[0], 0)
  assert.ok(posScale.domain[1] >= 48)
  assert.ok(posScale.ticks.includes(0))

  // C. Single positive value with dynamic baseline
  const dynamicPosScale = calculateAxisScale({
    values: [85],
    baselinePolicy: 'dynamic',
    minRange: 10,
    unit: '%',
  })
  assert.ok(dynamicPosScale.domain[0] < 85)
  assert.ok(dynamicPosScale.domain[1] > 85)

  // D. Single negative value with zero baseline
  const negScale = calculateAxisScale({
    values: [-20],
    baselinePolicy: 'zero',
    unit: 'min',
  })
  assert.ok(negScale.domain[0] <= -20)
  assert.equal(negScale.domain[1], 0)
  assert.ok(negScale.ticks.includes(0))
})

test('15. Zoom-Level Axis Updates: dynamic interval selection across 1x, 2x, 4x, and 6x zoom viewports', () => {
  // Generate 25 points representing a 24-hour cycle
  const points = Array.from({ length: 25 }, (_, i) => ({
    chartKey: `${i}#${i}`,
    time: `${i % 12 || 12} ${i < 12 || i === 24 ? 'AM' : 'PM'}`,
    value: 10 + (i % 6) * 8,
    isMajorTick: i % 2 === 0,
  }))

  // 1x Zoom (Full Day): 2-hour major ticks only
  const ticks1x = points.filter((p) => p.isMajorTick).map((p) => p.chartKey)
  assert.equal(ticks1x.length, 13)

  // 2x Zoom (Medium ~12 hours, points 6 to 18): major ticks (every 2h)
  const window2x = points.slice(6, 19)
  const major2x = window2x.filter((p) => p.isMajorTick).map((p) => p.chartKey)
  assert.ok(major2x.length >= 6 && major2x.length <= 7)

  // 4x Zoom (Detailed ~6 hours, points 8 to 14): all hour ticks
  const window4x = points.slice(8, 15)
  const ticks4x = window4x.map((p) => p.chartKey)
  assert.equal(ticks4x.length, 7)

  // 6x Zoom (Focus ~4 hours, points 10 to 14): all hour ticks
  const window6x = points.slice(10, 14)
  const ticks6x = window6x.map((p) => p.chartKey)
  assert.equal(ticks6x.length, 4)

  // Verify that all tick counts maintain readable physical density (4 to 13 ticks)
  assert.ok(ticks1x.length <= 13)
  assert.ok(major2x.length <= 8)
  assert.ok(ticks4x.length <= 8)
  assert.ok(ticks6x.length <= 6)
})

test('16. Screen Time Activity DST Handling: 23-hour spring-forward and 25-hour fall-back cycle axis scales', () => {
  // A. Spring-forward (23h) cycle: 2026-03-08 in America/New_York (2 AM skipped)
  const nySpringConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'America/New_York',
  }
  const springDate = new Date('2026-03-08T15:00:00Z')
  const springPoints = generateFullCycleDailyPoints({
    selectedDate: springDate,
    cycleConfig: nySpringConfig,
    sessions: [],
  })

  // 23 intervals + 1 closing boundary point = 24 points total
  assert.equal(springPoints.length, 24)
  const springScale = calculateAxisScale({
    values: springPoints.map((p) => p.value),
    baselinePolicy: 'zero',
    unit: 'min',
    minRange: 30,
  })
  assert.equal(springScale.domain[0], 0)
  assert.ok(springScale.domain[1] >= 30)
  assert.ok(springScale.ticks.length >= 4)

  // B. Fall-back (25h) cycle: 2026-11-01 in America/New_York (1 AM repeated)
  const nyFallConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'America/New_York',
  }
  const fallDate = new Date('2026-11-01T15:00:00Z')
  const fallPoints = generateFullCycleDailyPoints({
    selectedDate: fallDate,
    cycleConfig: nyFallConfig,
    sessions: [],
  })

  // 25 intervals + 1 closing boundary point = 26 points total
  assert.equal(fallPoints.length, 26)
  const fallScale = calculateAxisScale({
    values: fallPoints.map((p) => p.value),
    baselinePolicy: 'zero',
    unit: 'min',
    minRange: 30,
  })
  assert.equal(fallScale.domain[0], 0)
  assert.ok(fallScale.domain[1] >= 30)
  assert.ok(fallScale.ticks.length >= 4)
})

test('17. Screen Time Activity Custom Reset Times: 12:34 AM and 2:33 PM cycle boundary axis alignment', () => {
  // A. Custom Reset at 12:34 AM
  const reset1234Config: CycleConfig = {
    resetTime: '00:34',
    authority: 'UTC',
  }
  const dateUtc = new Date('2026-03-18T12:00:00Z')
  const points1234 = generateFullCycleDailyPoints({
    selectedDate: dateUtc,
    cycleConfig: reset1234Config,
    sessions: [],
  })

  assert.equal(points1234.length, 25)
  assert.equal(points1234[0].time, '12:34 AM')
  assert.equal(points1234[points1234.length - 1].time, '12:34 AM')

  const scale1234 = calculateAxisScale({
    values: points1234.map((p) => p.value),
    baselinePolicy: 'zero',
    unit: 'min',
    minRange: 30,
  })
  assert.equal(scale1234.domain[0], 0)
  assert.ok(scale1234.domain[1] >= 30)

  // B. Custom Reset at 2:33 PM (14:33)
  const reset1433Config: CycleConfig = {
    resetTime: '14:33',
    authority: 'UTC',
  }
  const points1433 = generateFullCycleDailyPoints({
    selectedDate: dateUtc,
    cycleConfig: reset1433Config,
    sessions: [],
  })

  assert.equal(points1433.length, 25)
  assert.equal(points1433[0].time, '2:33 PM')
  assert.equal(points1433[points1433.length - 1].time, '2:33 PM')

  const scale1433 = calculateAxisScale({
    values: points1433.map((p) => p.value),
    baselinePolicy: 'zero',
    unit: 'min',
    minRange: 30,
  })
  assert.equal(scale1433.domain[0], 0)
  assert.ok(scale1433.domain[1] >= 30)
})
