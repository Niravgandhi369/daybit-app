/**
 * Browser Website-Tracking Eligibility State Machine
 *
 * Adheres strictly to Daybit Stage 1 Phase 1 Invariants:
 * 1. BROWSER OBSERVABILITY vs HUMAN ATTENTION INVARIANT:
 *    Browser events (tab activated, window focused, idle state query) affirm only that the
 *    browser application and specific tab were in an active, focused state at the moment of observation.
 *    They do NOT prove continuous human attention or active cognitive engagement during intervening unobserved intervals.
 *    Therefore:
 *    - Never credit an interval merely because its duration is below 65 seconds.
 *    - Never infer continuous focus, tab eligibility, or user activity from two point-in-time observations.
 *    - Treat missed, delayed, ambiguous, or unobserved transitions as uncertainty boundaries.
 *    - After an uncertain gap, close the old interval at the last verified boundary and begin a new one only at a fresh affirmative eligibility boundary.
 *    - Never advance a stale verified boundary across an unobserved gap.
 *    - Prefer conservative undercount over fabricated activity.
 * 2. Eligibility requires all 8 conditions:
 *    - Explicit authorization for the current browser session
 *    - Valid, unexpired lease
 *    - Tracking consent and settings enabled
 *    - Focused eligible browser window
 *    - Eligible active tab and domain
 *    - Fresh affirmative idle-state evidence
 *    - No revocation latch
 *    - No uncertain lifecycle gap
 * 3. Open intervals ONLY after fresh checks succeed.
 * 4. Close intervals conservatively when eligibility is lost or becomes uncertain.
 * 5. Do not backdate intervals using delayed event timestamps.
 * 6. Do not credit time across worker suspension, browser restart, system sleep, or ambiguous gaps.
 * 7. A current idle-active result must NOT independently prove historical activity.
 */

import { WINDOW_ID_NONE, type ExtensionIdleState } from '../common/browserApi.ts'
import type { TrackingSettings } from '../../core/models/settings.model.ts'
import type { SessionAuthEvaluation } from './storage.ts'

export const TrackingEligibilityState = {
  STOPPED: 'STOPPED',
  LATCHED_REVOKED: 'LATCHED_REVOKED',
  UNAUTHORIZED_SESSION: 'UNAUTHORIZED_SESSION',
  LEASE_EXPIRED: 'LEASE_EXPIRED',
  WINDOW_BLURRED: 'WINDOW_BLURRED',
  TAB_INELIGIBLE: 'TAB_INELIGIBLE',
  IDLE_OR_LOCKED: 'IDLE_OR_LOCKED',
  UNCERTAIN_LIFECYCLE_GAP: 'UNCERTAIN_LIFECYCLE_GAP',
  ELIGIBLE_ACTIVE: 'ELIGIBLE_ACTIVE',
} as const

export type TrackingEligibilityState = (typeof TrackingEligibilityState)[keyof typeof TrackingEligibilityState]

export interface EligibilityInputs {
  isRunning: boolean
  isRevocationLatched: boolean
  isRevocationActive: boolean
  settings: TrackingSettings | null
  sessionAuth: SessionAuthEvaluation | null
  focusedWindowId: number
  isIncognitoWindow: boolean
  tab: { id?: number; incognito?: boolean; url?: string } | null
  domain: string | null
  isDomainExcluded: boolean
  idleState: ExtensionIdleState
  lastVerifiedActiveMs: number | null
  nowMs: number
  lastVerifiedMonotonicMs?: number | null
  nowMonotonicMs?: number | null
}

export interface EligibilityEvaluationResult {
  state: TrackingEligibilityState
  isEligible: boolean
  reason: string
  leaseExpiresAtMs: number | null
}

/**
 * Maximum continuous sample interval without verified continuity (65 seconds).
 * Checkpoint alarms fire every 60s; with normal scheduling jitter (up to 5s),
 * an interval <= 65s represents continuous, affirmative observation.
 * Any interval exceeding 65s represents an unobserved transition or ambiguous gap
 * (worker suspension, system sleep, delayed alarm, or unmonitored window)
 * across which wall-clock elapsed time must NEVER be credited.
 */
export const MAX_CONTINUOUS_SAMPLE_MS = 65_000
export const MAX_CONTINUOUS_WINDOW_MS = MAX_CONTINUOUS_SAMPLE_MS

/**
 * 10-minute unattended session ceiling (in milliseconds).
 * Used STRICTLY to close, finalize, or reject stale sessions.
 * Must NEVER be used to authorize or credit elapsed activity duration.
 */
export const UNATTENDED_SESSION_CEILING_MS = 10 * 60 * 1000

export class EligibilityStateMachine {
  private currentState: TrackingEligibilityState = TrackingEligibilityState.STOPPED
  private lastEvaluationTimeMs: number = 0
  private lastVerifiedBoundaryMs: number = 0

  public getCurrentState(): TrackingEligibilityState {
    return this.currentState
  }

  public getLastVerifiedBoundaryMs(): number {
    return this.lastVerifiedBoundaryMs
  }

  public setLastVerifiedBoundary(ms: number): void {
    this.lastVerifiedBoundaryMs = ms
  }

  /**
   * Static evaluator helper.
   */
  public static evaluate(inputs: EligibilityInputs): EligibilityEvaluationResult {
    const sm = new EligibilityStateMachine()
    return sm.evaluate(inputs)
  }

  /**
   * Evaluates all 8 eligibility conditions simultaneously with fresh evidence.
   */
  public evaluate(inputs: EligibilityInputs): EligibilityEvaluationResult {
    this.lastEvaluationTimeMs = inputs.nowMs

    // 1. Engine stopped check
    if (!inputs.isRunning) {
      this.currentState = TrackingEligibilityState.STOPPED
      return {
        state: TrackingEligibilityState.STOPPED,
        isEligible: false,
        reason: 'tracker_not_running',
        leaseExpiresAtMs: null,
      }
    }

    // 2. Revocation latch check (fail-closed)
    if (inputs.isRevocationLatched || inputs.isRevocationActive) {
      this.currentState = TrackingEligibilityState.LATCHED_REVOKED
      return {
        state: TrackingEligibilityState.LATCHED_REVOKED,
        isEligible: false,
        reason: 'revocation_latched',
        leaseExpiresAtMs: null,
      }
    }

    // 3. Persistent tracking settings and consent check
    if (
      !inputs.settings ||
      inputs.settings.websiteConsent !== 'granted' ||
      !inputs.settings.websiteTrackingEnabled ||
      inputs.settings.isPaused
    ) {
      this.currentState = TrackingEligibilityState.LATCHED_REVOKED
      return {
        state: TrackingEligibilityState.LATCHED_REVOKED,
        isEligible: false,
        reason: !inputs.settings
          ? 'settings_unavailable'
          : inputs.settings.isPaused
          ? 'tracking_paused'
          : inputs.settings.websiteConsent !== 'granted'
          ? 'consent_not_granted'
          : 'website_tracking_disabled',
        leaseExpiresAtMs: null,
      }
    }

    // 4. Session authorization and 12-hour lease check (Option A process RAM token)
    if (!inputs.sessionAuth || !inputs.sessionAuth.isAuthorized) {
      const reason = inputs.sessionAuth?.reason || 'unauthorized'
      const state =
        reason === 'lease_expired'
          ? TrackingEligibilityState.LEASE_EXPIRED
          : TrackingEligibilityState.UNAUTHORIZED_SESSION
      this.currentState = state
      return {
        state,
        isEligible: false,
        reason,
        leaseExpiresAtMs: inputs.sessionAuth?.expiresAt || null,
      }
    }

    const leaseExpiresAtMs = inputs.sessionAuth.expiresAt || null
    if (leaseExpiresAtMs !== null && inputs.nowMs >= leaseExpiresAtMs) {
      this.currentState = TrackingEligibilityState.LEASE_EXPIRED
      return {
        state: TrackingEligibilityState.LEASE_EXPIRED,
        isEligible: false,
        reason: 'lease_expired',
        leaseExpiresAtMs,
      }
    }

    // 5. Window focus check
    if (
      inputs.focusedWindowId === WINDOW_ID_NONE ||
      inputs.isIncognitoWindow
    ) {
      this.currentState = TrackingEligibilityState.WINDOW_BLURRED
      return {
        state: TrackingEligibilityState.WINDOW_BLURRED,
        isEligible: false,
        reason: inputs.isIncognitoWindow ? 'incognito_window' : 'window_blurred',
        leaseExpiresAtMs,
      }
    }

    // 6. Active tab and domain eligibility check
    if (
      !inputs.tab ||
      inputs.tab.incognito ||
      !inputs.domain ||
      inputs.isDomainExcluded
    ) {
      this.currentState = TrackingEligibilityState.TAB_INELIGIBLE
      return {
        state: TrackingEligibilityState.TAB_INELIGIBLE,
        isEligible: false,
        reason: !inputs.tab
          ? 'no_active_tab'
          : inputs.tab.incognito
          ? 'incognito_tab'
          : !inputs.domain
          ? 'internal_or_invalid_scheme'
          : 'excluded_domain',
        leaseExpiresAtMs,
      }
    }

    // 7. Fresh affirmative idle state check
    if (inputs.idleState !== 'active') {
      this.currentState = TrackingEligibilityState.IDLE_OR_LOCKED
      return {
        state: TrackingEligibilityState.IDLE_OR_LOCKED,
        isEligible: false,
        reason: `idle_state_${inputs.idleState}`,
        leaseExpiresAtMs,
      }
    }

    // 8. Lifecycle continuity check (when extending an existing interval)
    if (inputs.lastVerifiedActiveMs !== null) {
      if (inputs.nowMs < inputs.lastVerifiedActiveMs) {
        // Clock rollback detected!
        this.currentState = TrackingEligibilityState.UNCERTAIN_LIFECYCLE_GAP
        return {
          state: TrackingEligibilityState.UNCERTAIN_LIFECYCLE_GAP,
          isEligible: false,
          reason: 'clock_rollback_detected',
          leaseExpiresAtMs,
        }
      }

      // Monotonic clock jump / discontinuity check within single live execution context
      if (
        inputs.lastVerifiedMonotonicMs != null &&
        inputs.nowMonotonicMs != null
      ) {
        const monoElapsedMs = inputs.nowMonotonicMs - inputs.lastVerifiedMonotonicMs
        const wallElapsedMs = inputs.nowMs - inputs.lastVerifiedActiveMs
        if (monoElapsedMs < 0 || Math.abs(wallElapsedMs - monoElapsedMs) > 2000) {
          this.currentState = TrackingEligibilityState.UNCERTAIN_LIFECYCLE_GAP
          return {
            state: TrackingEligibilityState.UNCERTAIN_LIFECYCLE_GAP,
            isEligible: false,
            reason: 'clock_discontinuity_detected',
            leaseExpiresAtMs,
          }
        }
      }

      if (inputs.nowMs - inputs.lastVerifiedActiveMs > MAX_CONTINUOUS_WINDOW_MS) {
        // Ambiguous lifecycle gap (worker suspension, system sleep, or timer lag)
        this.currentState = TrackingEligibilityState.UNCERTAIN_LIFECYCLE_GAP
        return {
          state: TrackingEligibilityState.UNCERTAIN_LIFECYCLE_GAP,
          isEligible: false,
          reason: 'unmonitored_lifecycle_gap',
          leaseExpiresAtMs,
        }
      }
    }

    // All 8 conditions verified fresh!
    this.currentState = TrackingEligibilityState.ELIGIBLE_ACTIVE
    return {
      state: TrackingEligibilityState.ELIGIBLE_ACTIVE,
      isEligible: true,
      reason: 'eligible_active',
      leaseExpiresAtMs,
    }
  }

  /**
   * Assesses continuity across an interval.
   * If elapsed time > MAX_CONTINUOUS_WINDOW_MS, hasUnobservedGap is flagged,
   * or monotonic clock diverges from wall clock by > 2000ms,
   * flags an ambiguous lifecycle gap.
   * Never credits an interval merely because its duration is below 65 seconds when an unobserved gap occurred.
   */
  public static checkContinuity(
    lastVerifiedActiveMs: number,
    nowMs: number,
    options?: {
      hasUnobservedGap?: boolean
      lastVerifiedMonotonicMs?: number | null
      nowMonotonicMs?: number | null
    }
  ): { isContinuous: boolean; elapsedMs: number; gapDetected: boolean; reason?: string } {
    if (nowMs < lastVerifiedActiveMs) {
      // Clock rollback
      return { isContinuous: false, elapsedMs: 0, gapDetected: true, reason: 'clock_rollback' }
    }

    const elapsedMs = nowMs - lastVerifiedActiveMs

    // Monotonic clock jump / discontinuity check within single live execution context
    if (options?.lastVerifiedMonotonicMs != null && options?.nowMonotonicMs != null) {
      const monoElapsedMs = options.nowMonotonicMs - options.lastVerifiedMonotonicMs
      if (monoElapsedMs < 0) {
        return { isContinuous: false, elapsedMs: 0, gapDetected: true, reason: 'monotonic_clock_rollback' }
      }
      if (Math.abs(elapsedMs - monoElapsedMs) > 2000) {
        return { isContinuous: false, elapsedMs, gapDetected: true, reason: 'clock_discontinuity' }
      }
      if (monoElapsedMs > MAX_CONTINUOUS_WINDOW_MS) {
        return { isContinuous: false, elapsedMs, gapDetected: true, reason: 'monotonic_window_exceeded' }
      }
    }

    const gapDetected = Boolean(options?.hasUnobservedGap) || elapsedMs > MAX_CONTINUOUS_WINDOW_MS

    return {
      isContinuous: !gapDetected,
      elapsedMs,
      gapDetected,
      reason: gapDetected ? 'unmonitored_gap' : undefined,
    }
  }

  /**
   * Computes strictly verifiable duration delta without reconstructing across gaps or sleep.
   * Never credits time across worker suspension, system sleep, or ambiguous gaps.
   */
  public static computeVerifiableDelta(
    lastVerifiedActiveMs: number,
    nowMs: number,
    leaseExpiresAtMs: number | null,
    isContinuous: boolean,
    isIdleTransition: boolean
  ): { deltaSec: number; verifiedBoundaryMs: number } {
    if (!isContinuous || isIdleTransition) {
      // Unmonitored gap or idle transition: credit ZERO duration for the gap/idle period
      return {
        deltaSec: 0,
        verifiedBoundaryMs: lastVerifiedActiveMs,
      }
    }

    const effectiveEndMs = leaseExpiresAtMs !== null
      ? Math.min(nowMs, leaseExpiresAtMs)
      : nowMs

    if (effectiveEndMs <= lastVerifiedActiveMs) {
      return {
        deltaSec: 0,
        verifiedBoundaryMs: lastVerifiedActiveMs,
      }
    }

    const deltaSec = Math.floor((effectiveEndMs - lastVerifiedActiveMs) / 1000)
    return {
      deltaSec: Math.max(0, deltaSec),
      verifiedBoundaryMs: effectiveEndMs,
    }
  }
}
