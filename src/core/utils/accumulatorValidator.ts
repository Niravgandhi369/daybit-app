/**
 * Shared Fail-Closed Accumulator Validator
 *
 * Adheres to Daybit Stage 1 Phase 1 Invariants:
 * 1. Single shared validator used across session creation, checkpointing,
 *    focus/tab/idle transitions, finalization, revocation, detached persistence,
 *    startup recovery, and retry paths.
 * 2. Rejects missing, malformed, inconsistent, negative, non-finite, or unsafe duration values.
 * 3. Never reconstructs activity from startTime, lastVerifiedActive, or wall-clock elapsed time.
 * 4. Preserves uncertain records and recovery metadata without silent repair.
 */

export interface ValidAccumulator {
  accumulatedActiveSeconds: number
  activeSecondsByDate: Record<string, number>
  committedSeconds: number
}

export interface AccumulatorValidationResult {
  isValid: boolean
  error?: string
}

export interface PriorWatermarkBaseline {
  committedSeconds: number
  committedByDate?: Readonly<Record<string, number>>
}

// 1 year ceiling to guard against memory corruption or arithmetic overflow
export const MAX_SAFE_SESSION_SECONDS = 365 * 24 * 60 * 60

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/

export class AccumulatorValidator {
  /**
   * Validates accumulator state according to Stage 1 Phase 1 invariants.
   * Returns a validation result with an explicit error description if invalid.
   */
  public static validate(
    state: unknown,
    priorWatermark?: PriorWatermarkBaseline
  ): AccumulatorValidationResult {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      return {
        isValid: false,
        error: 'Accumulator state must be a non-null object',
      }
    }

    const s = state as Record<string, unknown>

    // 1. Validate accumulatedActiveSeconds
    if (s.accumulatedActiveSeconds === undefined || s.accumulatedActiveSeconds === null) {
      return {
        isValid: false,
        error: 'Missing required field: accumulatedActiveSeconds',
      }
    }

    const total = s.accumulatedActiveSeconds
    if (typeof total !== 'number' || !Number.isFinite(total) || isNaN(total)) {
      return {
        isValid: false,
        error: `accumulatedActiveSeconds must be a finite number; got ${String(total)}`,
      }
    }

    if (!Number.isInteger(total)) {
      return {
        isValid: false,
        error: `accumulatedActiveSeconds must be an integer; got ${total}`,
      }
    }

    if (total < 0) {
      return {
        isValid: false,
        error: `accumulatedActiveSeconds cannot be negative; got ${total}`,
      }
    }

    if (total > MAX_SAFE_SESSION_SECONDS) {
      return {
        isValid: false,
        error: `accumulatedActiveSeconds exceeds safe maximum (${MAX_SAFE_SESSION_SECONDS}); got ${total}`,
      }
    }

    // 2. Validate committedSeconds
    if (s.committedSeconds !== undefined && s.committedSeconds !== null) {
      const committed = s.committedSeconds
      if (typeof committed !== 'number' || !Number.isFinite(committed) || isNaN(committed)) {
        return {
          isValid: false,
          error: `committedSeconds must be a finite number; got ${String(committed)}`,
        }
      }

      if (!Number.isInteger(committed)) {
        return {
          isValid: false,
          error: `committedSeconds must be an integer; got ${committed}`,
        }
      }

      if (committed < 0) {
        return {
          isValid: false,
          error: `committedSeconds cannot be negative; got ${committed}`,
        }
      }

      if (committed > total) {
        return {
          isValid: false,
          error: `committedSeconds (${committed}) cannot exceed accumulatedActiveSeconds (${total})`,
        }
      }
    }

    // 3. Validate activeSecondsByDate
    if (s.activeSecondsByDate === undefined || s.activeSecondsByDate === null) {
      return {
        isValid: false,
        error: 'Missing required field: activeSecondsByDate',
      }
    }

    const byDate = s.activeSecondsByDate
    if (typeof byDate !== 'object' || Array.isArray(byDate)) {
      return {
        isValid: false,
        error: 'activeSecondsByDate must be a plain object record',
      }
    }

    let calculatedSum = 0
    const record = byDate as Record<string, unknown>

    for (const [dateKey, val] of Object.entries(record)) {
      if (!DATE_REGEX.test(dateKey)) {
        return {
          isValid: false,
          error: `Invalid date key format in activeSecondsByDate: "${dateKey}" (expected YYYY-MM-DD)`,
        }
      }

      if (typeof val !== 'number' || !Number.isFinite(val) || isNaN(val)) {
        return {
          isValid: false,
          error: `Duration for date ${dateKey} must be a finite number; got ${String(val)}`,
        }
      }

      if (!Number.isInteger(val)) {
        return {
          isValid: false,
          error: `Duration for date ${dateKey} must be an integer; got ${val}`,
        }
      }

      if (val < 0) {
        return {
          isValid: false,
          error: `Invalid or negative cumulative duration target for date ${dateKey}: ${val}`,
        }
      }

      calculatedSum += val
    }

    // 4. Strict per-date total consistency check
    if (calculatedSum !== total) {
      return {
        isValid: false,
        error: `Target duration sum (${calculatedSum}) does not match totalSessionDuration (${total})`,
      }
    }

    // 5. Monotonicity validation against prior watermark baseline
    if (priorWatermark) {
      if (total < priorWatermark.committedSeconds) {
        return {
          isValid: false,
          error: `Decreasing cumulative session duration: new total ${total} < prior watermark ${priorWatermark.committedSeconds}`,
        }
      }

      if (priorWatermark.committedByDate) {
        for (const [dateKey, prevCommitted] of Object.entries(priorWatermark.committedByDate)) {
          const currentTarget = (record[dateKey] as number) ?? 0
          if (currentTarget < prevCommitted) {
            return {
              isValid: false,
              error: `Decreasing cumulative duration target for date ${dateKey}: current ${currentTarget} < prior committed ${prevCommitted}`,
            }
          }
        }
      }
    }

    return { isValid: true }
  }

  /**
   * Asserts that an accumulator state is valid.
   * Throws a fail-closed Error with full context if invalid.
   */
  public static assertValid(
    state: unknown,
    context: string,
    priorWatermark?: PriorWatermarkBaseline
  ): asserts state is ValidAccumulator {
    const res = AccumulatorValidator.validate(state, priorWatermark)
    if (!res.isValid) {
      throw new Error(`[Daybit Accumulator Error in ${context}] ${res.error}`)
    }
  }
}
