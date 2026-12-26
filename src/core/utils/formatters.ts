/**
 * Formats a duration in minutes into Daybit's standard human-readable format.
 * Invariants:
 * - Never truncates with ellipses.
 * - Does not cap accumulated durations at 24 hours.
 * - Handles short (e.g. "45 min"), medium (e.g. "20 hr 45 min"), and large durations (e.g. "10000 hr 30 min").
 * - Returns "0 min" for zero or invalid inputs.
 */
export function formatMinutes(minutes: number): string {
  const safeMins = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0))
  const hours = Math.floor(safeMins / 60)
  const remainder = safeMins % 60
  if (!hours) return `${remainder} min`
  return `${hours} hr${remainder ? ` ${remainder} min` : ''}`
}

/**
 * Formats a duration with exact whole-second precision for short durations (< 3 minutes / 180s),
 * while preserving standard rounded-minute formatting for durations of 3 minutes or more.
 *
 * Examples:
 * - 8 seconds -> "8 sec"
 * - 45 seconds -> "45 sec"
 * - 72 seconds -> "1 min 12 sec"
 * - 165 seconds -> "2 min 45 sec"
 * - 179 seconds -> "2 min 59 sec"
 * - 180 seconds -> "3 min"
 * - 300 seconds -> "5 min"
 */
export function formatDurationPrecise(seconds: number): string {
  const safeSec = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0))
  if (safeSec < 180) {
    if (safeSec < 60) {
      return `${safeSec} sec`
    }
    const mins = Math.floor(safeSec / 60)
    const remSec = safeSec % 60
    return remSec > 0 ? `${mins} min ${remSec} sec` : `${mins} min`
  }
  return formatMinutes(Math.round(safeSec / 60))
}

/**
 * Formats a duration in seconds into Daybit's standard human-readable format.
 */
export function formatDurationSeconds(seconds: number): string {
  const safeSeconds = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  return formatMinutes(Math.round(safeSeconds / 60))
}

export function formatPercentage(value: number): string {
  const safeVal = Number.isFinite(value) ? value : 0
  return `${Math.round(safeVal)}%`
}

