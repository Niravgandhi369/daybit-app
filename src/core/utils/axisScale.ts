/**
 * Daybit Universal Graph Axis Standard
 *
 * Implements a reusable, strongly-typed axis-scaling engine for all
 * numerical graphs in Daybit.
 *
 * Guarantees:
 * - Dynamic minimum and maximum values with headroom padding.
 * - Standard "nice" intervals: 1, 2, 5, 10, 20, 25, 50, 100, etc. (and 0.1, 0.2, 0.5 for floats).
 * - Consistent physical spacing between equal numerical intervals.
 * - Independent X-axis and Y-axis scaling.
 * - Graceful handling of negative, positive, empty, and constant-value datasets.
 * - Strict floating-point precision (no IEEE 754 rounding artifacts).
 * - Clear visual indication when axes are truncated above zero.
 * - Safe presentation-only scaling without altering recorded data or calculations.
 */

export type BaselinePolicy = 'zero' | 'dynamic' | 'auto'

export interface AxisScaleOptions {
  /** Array of numerical values to scale (null/undefined/NaN are automatically filtered) */
  values?: (number | null | undefined)[]
  /** Explicit minimum override */
  explicitMin?: number
  /** Explicit maximum override */
  explicitMax?: number
  /** Target number of tick intervals (default: 5, yielding 4-6 ticks) */
  targetTickCount?: number
  /**
   * Baseline policy:
   * - 'zero': Axis always starts at 0 (or lower if negative numbers exist).
   * - 'dynamic': Axis starts at a nice boundary below the minimum data value.
   * - 'auto': Dynamically starts above zero if data is elevated and clustered (e.g. scores between 60%-85%); otherwise starts at 0.
   */
  baselinePolicy?: BaselinePolicy
  /** Whether ticks must be integer values (default: true for minutes/counts) */
  integerOnly?: boolean
  /** Headroom padding ratio applied to the maximum value (default: 0.08) */
  paddingRatio?: number
  /** Minimum range to avoid tiny domains when data is flat or single-point (default: 10) */
  minRange?: number
  /** Optional unit descriptor ('min', '%', 'h', etc.) */
  unit?: string
  /** Custom tick formatter override */
  formatTick?: (val: number) => string
}

export interface AxisScaleResult {
  /** [min, max] domain tuple suitable for Recharts <YAxis domain={...} /> */
  domain: [number, number]
  /** Array of evenly spaced tick values */
  ticks: number[]
  /** Numerical step interval between adjacent ticks */
  step: number
  /** True if the axis baseline starts above zero */
  isTruncated: boolean
  /** Exact baseline tick value */
  baseline: number
  /** Human-readable label formatter for tick values */
  formatTick: (val: number) => string
  /** Text description of truncation state when isTruncated is true */
  truncationNotice?: string
}

/**
 * Cleans floating-point rounding errors (e.g. 0.30000000000000004 -> 0.3).
 */
export function cleanFloat(val: number): number {
  if (!Number.isFinite(val)) return 0
  return Math.round(val * 1e8) / 1e8
}

/**
 * Calculates a standard "nice" numerical step interval approximately equal to rawStep.
 * Supported intervals: 1, 2, 2.5 (floats), 5, 10, 20, 25, 50, 100, etc.
 */
export function calculateNiceInterval(rawStep: number, integerOnly = true): number {
  if (rawStep <= 0 || !Number.isFinite(rawStep)) {
    return 1
  }

  const exponent = Math.floor(Math.log10(rawStep))
  const fraction = rawStep / Math.pow(10, exponent)
  let niceFraction: number

  if (integerOnly && exponent < 0) {
    return 1
  }

  if (fraction <= 1.25) {
    niceFraction = 1
  } else if (fraction <= 2.25) {
    niceFraction = 2
  } else if (fraction <= 3.75) {
    niceFraction = integerOnly && exponent === 0 ? 5 : 2.5
  } else if (fraction <= 7.5) {
    niceFraction = 5
  } else {
    niceFraction = 10
  }

  const result = niceFraction * Math.pow(10, exponent)
  return integerOnly ? Math.max(1, Math.round(result)) : cleanFloat(result)
}

/**
 * Calculates authoritative domain boundaries, standard tick steps, and clean tick arrays
 * for any numerical graph axis.
 */
export function calculateAxisScale(options: AxisScaleOptions): AxisScaleResult {
  const {
    values = [],
    explicitMin,
    explicitMax,
    targetTickCount = 5,
    baselinePolicy = 'auto',
    integerOnly = true,
    paddingRatio = 0.08,
    minRange = 10,
    unit,
    formatTick: customFormatTick,
  } = options

  // 1. Filter out invalid/non-numeric values
  const validValues = values.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  )

  // Default tick formatter
  const formatTick = (val: number): string => {
    if (customFormatTick) return customFormatTick(val)
    if (unit === '%') return `${cleanFloat(val)}%`
    if (unit === 'min') return val === 0 ? '0' : `${cleanFloat(val)}m`
    if (unit === 'h') return `${cleanFloat(val)}h`
    return String(cleanFloat(val))
  }

  // 2. Handle empty dataset
  if (validValues.length === 0 && explicitMin === undefined && explicitMax === undefined) {
    const defaultMax = unit === '%' ? 100 : 60
    const step = calculateNiceInterval(defaultMax / (targetTickCount - 1), integerOnly)
    const ticks: number[] = []
    for (let t = 0; t <= defaultMax; t += step) {
      ticks.push(cleanFloat(t))
    }
    return {
      domain: [0, defaultMax],
      ticks,
      step,
      isTruncated: false,
      baseline: 0,
      formatTick,
    }
  }

  // 3. Determine data min and max
  let dataMin = explicitMin !== undefined ? explicitMin : Math.min(...validValues)
  let dataMax = explicitMax !== undefined ? explicitMax : Math.max(...validValues)

  if (!Number.isFinite(dataMin)) dataMin = 0
  if (!Number.isFinite(dataMax)) dataMax = minRange

  // 4. Handle constant-value datasets (dataMin === dataMax)
  if (dataMin === dataMax) {
    if (dataMin === 0) {
      const step = calculateNiceInterval(minRange / (targetTickCount - 1), integerOnly)
      const ticks: number[] = []
      for (let t = 0; t <= minRange; t += step) {
        ticks.push(cleanFloat(t))
      }
      return {
        domain: [0, minRange],
        ticks,
        step,
        isTruncated: false,
        baseline: 0,
        formatTick,
      }
    } else if (dataMin > 0 && baselinePolicy === 'zero') {
      const ceiling = Math.ceil(dataMin * 1.3)
      const step = calculateNiceInterval(ceiling / (targetTickCount - 1), integerOnly)
      const end = Math.ceil(ceiling / step) * step
      const ticks: number[] = []
      for (let t = 0; t <= end; t += step) {
        ticks.push(cleanFloat(t))
      }
      return {
        domain: [0, end],
        ticks,
        step,
        isTruncated: false,
        baseline: 0,
        formatTick,
      }
    } else if (dataMin < 0 && baselinePolicy === 'zero') {
      const floor = Math.floor(dataMin * 1.3)
      const step = calculateNiceInterval(Math.abs(floor) / (targetTickCount - 1), integerOnly)
      const start = Math.floor(floor / step) * step
      const ticks: number[] = []
      for (let t = start; t <= 0; t += step) {
        ticks.push(cleanFloat(t))
      }
      return {
        domain: [start, 0],
        ticks,
        step,
        isTruncated: false,
        baseline: start,
        formatTick,
      }
    } else {
      // Dynamic expansion around single non-zero point
      const halfSpan = Math.max(minRange / 2, Math.abs(dataMin) * 0.2)
      dataMin = cleanFloat(dataMin - halfSpan)
      dataMax = cleanFloat(dataMax + halfSpan)
    }
  }

  // 5. Evaluate baseline policy
  let allowDynamicBaseline = false
  if (dataMin < 0) {
    // Negative data requires negative baseline
    allowDynamicBaseline = true
  } else if (baselinePolicy === 'dynamic') {
    allowDynamicBaseline = true
  } else if (baselinePolicy === 'auto') {
    // Auto enables dynamic baseline when data is elevated and range is compact
    if (unit === '%' && dataMin >= 35 && dataMax - dataMin <= 40) {
      allowDynamicBaseline = true
    } else if (unit !== '%' && dataMin > 0 && dataMin / dataMax >= 0.55 && dataMax - dataMin >= 10) {
      allowDynamicBaseline = true
    }
  }

  // 6. Apply headroom padding
  const rawRange = Math.max(minRange, dataMax - (allowDynamicBaseline ? dataMin : 0))
  let targetMin = allowDynamicBaseline ? dataMin - paddingRatio * rawRange : 0
  let targetMax = dataMax + paddingRatio * rawRange

  if (unit === '%' && dataMax <= 100 && targetMax > 100) {
    targetMax = 100
  }

  if (targetMin > 0 && !allowDynamicBaseline) {
    targetMin = 0
  }

  // 7. Calculate standard step interval
  const effectiveRange = Math.max(minRange, targetMax - targetMin)
  const rawStep = effectiveRange / Math.max(1, targetTickCount - 1)
  const step = calculateNiceInterval(rawStep, integerOnly)

  // 8. Snap baseline and ceiling to step multiples
  let startTick: number
  if (targetMin <= 0 && dataMin >= 0) {
    startTick = 0
  } else if (targetMin < 0) {
    startTick = Math.floor(targetMin / step) * step
  } else {
    // Dynamic baseline above zero
    startTick = Math.max(0, Math.floor(targetMin / step) * step)
    // Guarantee startTick is strictly less than dataMin
    if (startTick >= dataMin) {
      startTick = Math.max(0, startTick - step)
    }
  }

  let endTick = Math.ceil(targetMax / step) * step
  if (unit === '%' && dataMax <= 100 && endTick > 100) {
    // If endTick slightly exceeded 100% due to step, cap at 100 if data fits
    if (100 - startTick >= step) {
      endTick = 100
    }
  }

  // Guarantee endTick >= dataMax
  if (endTick < dataMax) {
    endTick = cleanFloat(endTick + step)
  }

  // 9. Generate evenly spaced ticks
  const ticks: number[] = []
  for (let t = startTick; t <= endTick + step * 0.001; t += step) {
    ticks.push(cleanFloat(t))
  }

  // Ensure 0 is explicitly included if the range crosses zero
  if (startTick < 0 && endTick > 0 && !ticks.includes(0)) {
    // Re-align ticks so zero is an exact tick boundary
    ticks.length = 0
    for (let t = 0; t >= startTick - step * 0.001; t -= step) {
      ticks.unshift(cleanFloat(t))
    }
    for (let t = step; t <= endTick + step * 0.001; t += step) {
      ticks.push(cleanFloat(t))
    }
  }

  const isTruncated = startTick > 0
  const actualDomain: [number, number] = [ticks[0] ?? startTick, ticks[ticks.length - 1] ?? endTick]

  return {
    domain: actualDomain,
    ticks,
    step,
    isTruncated,
    baseline: actualDomain[0],
    formatTick,
    truncationNotice: isTruncated
      ? `Baseline starts at ${formatTick(actualDomain[0])}`
      : undefined,
  }
}
