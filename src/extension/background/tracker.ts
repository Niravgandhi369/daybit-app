/**
 * Extension Activity Tracker Engine
 *
 * Adheres strictly to Phase 2.6 Section 4, NIRAV-LEGAL-001 v2.0 & NUPSF v0.1.
 *
 * BROWSER OBSERVABILITY vs HUMAN ATTENTION INVARIANT:
 * Browser events (tab activated, window focused, idle state query) affirm only that the
 * browser application and specific tab were in an active, focused state at the moment of observation.
 * They do NOT prove continuous human attention or active cognitive engagement during intervening unobserved intervals.
 * Therefore:
 * 1. Intervals between point-in-time checks must never be presumed active merely because the gap is under a threshold.
 * 2. Any unobserved transition, delayed event, timer stall, or lifecycle discontinuity represents an uncertainty boundary
 *    across which zero activity duration may be credited.
 * 3. After an uncertain gap, close the old interval at the last verified boundary and begin a new one only at a fresh affirmative boundary.
 * 4. Stale verified boundaries must never be advanced across gaps without fresh affirmative verification.
 * 5. Monotonic clocks (performance.now) verify live execution continuity within a single context; clock jumps/drift are rejected.
 * 6. System fails closed and chooses conservative undercounting over fabricated activity.
 *
 * Capabilities:
 * 1. Active tab and window focus detection with multi-monitor double-counting prevention.
 * 2. Strict privacy enforcement: URL query/fragment stripping, incognito exclusion, domain exclusion.
 * 3. 3-timestamp separation: browserEventTimestamp, lastVerifiedActiveTimestamp, checkpointTimestamp.
 * 4. Immediate blur finalization on browser focus loss (WINDOW_ID_NONE).
 * 5. Non-invasive idle transitions (idle/locked finalizes at lastVerifiedActiveTimestamp).
 * 6. 10-minute unattended session safety ceiling.
 * 7. Basic Mode (aggregates only) vs Detailed Mode (session intervals) invariants.
 */

import {
  browserTabs,
  browserWindows,
  browserIdle,
  browserAction,
  browserStorage,
  getBrowserGlobal,
  WINDOW_ID_NONE,
  type ExtensionTab,
  type ExtensionWindow,
  type ExtensionIdleState,
} from '../common/browserApi.ts'
import { sanitizeDomain, isDomainExcluded, isStudyDomain } from '../common/url.ts'
import { parseYouTubeUrl } from '../../core/utils/youtubeParser.ts'
import {
  extensionStorageManager,
  registerImmediateRevocationHook,
  registerImmediateLatchResetHook,
  setRevocationLatch,
  isRevocationActive,
  clearInvalidatedSessionIds,
  DEFAULT_SESSION_LEASE_DURATION_MS,
  serializePersistenceOperation,
  ACTIVE_SESSION_V4_KEY,
  splitIntervalByUtcDay,
  type InFlightSessionState,
} from './storage.ts'
import type { ClassificationType, ActivityCategory } from '../../core/models/classification.model.ts'
import { AccumulatorValidator } from './accumulatorValidator.ts'
import {
  EligibilityStateMachine,
  TrackingEligibilityState,
  MAX_CONTINUOUS_WINDOW_MS,
} from './eligibilityStateMachine.ts'
import { nativeMessagingClient } from './nativeClient.ts'
import type { TrackingStateReason } from '../common/types.ts'

export interface ActiveSession {
  id: string
  tabId: number
  windowId: number
  domain: string
  startTime: string
  lastVerifiedActive: string
  accumulatedActiveSeconds: number
  activeSecondsByDate: Record<string, number>
  committedSeconds: number
  committedSecondsByDate: Record<string, number>
  browserInstallationId: string
  leaseExpiresAtMs: number
  category: ActivityCategory
  classification: ClassificationType
  isStudy: boolean
  url?: string
  videoId?: string
  playlistId?: string
  channelId?: string
  channelHandle?: string
}

export interface DetachedSessionRecord {
  id: string
  tabId: number
  windowId: number
  domain: string
  startTime: string
  lastVerifiedActive: string
  accumulatedActiveSeconds: number
  activeSecondsByDate: Record<string, number>
  committedSeconds: number
  committedSecondsByDate: Record<string, number>
  leaseExpiresAtMs: number
  category: ActivityCategory
  classification: ClassificationType
  isStudy: boolean
  detachedAtMs: number
  effectiveEndMs: number
  finalizationReason: string
  browserInstallationId: string
}

/** Stable canonical identity for the v4 recovery slot. Missing metadata is invalid. */
function canonicalRecoveryIdentity(value: any): string | null {
  if (!value || typeof value !== 'object' || value.recoverySchemaVersion !== 1) return null
  const allowedKeys = new Set([
    'recoverySchemaVersion', 'id', 'domain', 'startTime', 'lastVerifiedActive',
    'accumulatedActiveSeconds', 'activeSecondsByDate', 'committedSeconds',
    'committedSecondsByDate', 'browserInstallationId', 'category', 'classification',
    'isStudy', 'leaseExpiresAtMs', 'detachedAtMs', 'effectiveEndMs', 'isDetached', 'finalizationReason',
  ])
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return null
  const startMs = Date.parse(value.startTime)
  const lastMs = Date.parse(value.lastVerifiedActive)
  const validDateMap = (map: any): map is Record<string, number> =>
    !!map && typeof map === 'object' && !Array.isArray(map) &&
    Object.entries(map).every(([date, seconds]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isSafeInteger(seconds) && (seconds as number) >= 0)
  if (
    typeof value.id !== 'string' || !value.id || typeof value.domain !== 'string' || !value.domain ||
    !Number.isFinite(startMs) || new Date(startMs).toISOString() !== value.startTime ||
    !Number.isFinite(lastMs) || new Date(lastMs).toISOString() !== value.lastVerifiedActive ||
    !RECOVERY_CATEGORIES.has(value.category) || !RECOVERY_CLASSIFICATIONS.has(value.classification) ||
    typeof value.isStudy !== 'boolean' || typeof value.browserInstallationId !== 'string' || !value.browserInstallationId ||
    !Number.isSafeInteger(value.leaseExpiresAtMs) || value.leaseExpiresAtMs <= startMs ||
    !Number.isSafeInteger(value.accumulatedActiveSeconds) || value.accumulatedActiveSeconds < 0 ||
    !validDateMap(value.activeSecondsByDate) ||
    !Number.isSafeInteger(value.committedSeconds) || value.committedSeconds < 0 ||
    !validDateMap(value.committedSecondsByDate) ||
    !Number.isSafeInteger(value.detachedAtMs) || value.detachedAtMs < lastMs ||
    !Number.isSafeInteger(value.effectiveEndMs) || value.effectiveEndMs !== lastMs ||
    typeof value.isDetached !== 'boolean' || typeof value.finalizationReason !== 'string' || !value.finalizationReason
  ) return null
  const activeSum = (Object.values(value.activeSecondsByDate) as number[]).reduce((a, b) => a + b, 0)
  const committedSum = (Object.values(value.committedSecondsByDate) as number[]).reduce((a, b) => a + b, 0)
  if (activeSum !== value.accumulatedActiveSeconds || committedSum !== value.committedSeconds) return null
  const sortedMap = (map: Record<string, number>) => Object.fromEntries(Object.keys(map).sort().map((key) => [key, map[key]]))
  return JSON.stringify([
    1, value.id, value.domain, value.startTime, value.category, value.classification, value.isStudy,
    value.leaseExpiresAtMs, value.browserInstallationId, value.accumulatedActiveSeconds,
    sortedMap(value.activeSecondsByDate), value.committedSeconds, sortedMap(value.committedSecondsByDate),
    value.lastVerifiedActive, value.detachedAtMs, value.effectiveEndMs, value.isDetached, value.finalizationReason,
  ])
}

// 10-minute maximum unattended session ceiling (in milliseconds)
const UNATTENDED_SESSION_CEILING_MS = 10 * 60 * 1000
const RECOVERY_CATEGORIES = new Set(['Development', 'Browsing', 'Design', 'Communication', 'Entertainment', 'Productivity', 'Utilities', 'Ambiguous', 'Other'])
const RECOVERY_CLASSIFICATIONS = new Set(['Productive', 'Unproductive', 'Neutral', 'Undefined', 'Ambiguous'])


export class ExtensionTracker {
  private static instance: ExtensionTracker | null = null
  private stateMachine = new EligibilityStateMachine()
  private _activeSession: ActiveSession | null = null
  private pendingDetachedSession: DetachedSessionRecord | null = null
  private detachingSessionId: string | null = null
  private currentIdleState: ExtensionIdleState = 'active'
  private focusedWindowId: number = WINDOW_ID_NONE
  private currentTrackingReason: TrackingStateReason = 'browser_inactive'
  private currentIsIncognito: boolean = false
  private isRunning = false
  private isRevocationLatched = false
  private evaluationEpoch = 0
  private transitionGeneration = 0
  private sessionMonotonicContext: { sessionId: string; monotonicMs: number } | null = null
  private activeCheckpointTimer: any = null

  public get activeSession(): ActiveSession | null {
    return this._activeSession
  }

  public set activeSession(session: ActiveSession | null) {
    this._activeSession = session
    if (typeof globalThis !== 'undefined') {
      ;(globalThis as any).__activeSession = session
    }
    if (!session) {
      this.sessionMonotonicContext = null
      this.stopActiveCheckpointTimer()
    } else {
      this.startActiveCheckpointTimer()
    }
  }

  public startActiveCheckpointTimer(): void {
    if (this.activeCheckpointTimer) return
    this.activeCheckpointTimer = setInterval(() => {
      if (this.activeSession && !this.isRevocationLatched && !isRevocationActive()) {
        this.handlePeriodicCheckpoint().then(async () => {
          const session = this.activeSession
          if ((!session && !this.pendingDetachedSession) ||
              (session?.videoId && (!session.channelId || (this.verifiedYouTubeIdentityByTab.get(session.tabId)?.listContext && !session.playlistId)))) {
            await this.inspectCurrentState()
          }
        }).catch((err) => {
          console.debug('[Daybit Extension] In-session periodic checkpoint failed:', err)
        })
      }
    }, 10_000)
    if (typeof this.activeCheckpointTimer === 'object' && typeof this.activeCheckpointTimer?.unref === 'function') {
      this.activeCheckpointTimer.unref()
    }
  }

  private stopActiveCheckpointTimer(): void {
    if (this.activeCheckpointTimer) {
      clearInterval(this.activeCheckpointTimer)
      this.activeCheckpointTimer = null
    }
  }

  private verifiedYouTubeIdentityByTab = new Map<
    number,
    { videoId: string; listContext?: string | null; channelId?: string; channelHandle?: string; playlistId?: string }
  >()

  constructor() {
    registerImmediateRevocationHook(() => this.stopTrackingImmediate())
    registerImmediateLatchResetHook(() => this.resetRevocationLatch())
    if (typeof globalThis !== 'undefined') {
      (globalThis as any).__currentActiveSessionGetter = () => this.activeSession
    }
  }

  private async serializePersistence<T>(operation: () => Promise<T>): Promise<T> {
    return serializePersistenceOperation(operation)
  }

  public static getInstance(): ExtensionTracker {
    if (!ExtensionTracker.instance) {
      ExtensionTracker.instance = new ExtensionTracker()
    }
    return ExtensionTracker.instance
  }

  public isTrackingActive(): boolean {
    return this.activeSession !== null && this.detachingSessionId !== this.activeSession.id
  }

  public getCurrentEligibilityState(): TrackingEligibilityState {
    return this.stateMachine.getCurrentState()
  }

  public getCurrentDomain(): string | null {
    return this.isTrackingActive() ? this.activeSession?.domain || null : null
  }

  public getCurrentTrackingReason(): TrackingStateReason {
    if (this.isTrackingActive()) {
      return 'tracking_active'
    }
    return this.currentTrackingReason
  }

  public isCurrentWindowIncognito(): boolean {
    return this.currentIsIncognito
  }

  public getCurrentIdleState(): ExtensionIdleState {
    return this.currentIdleState
  }

  public getEvaluationEpoch(): number {
    return this.evaluationEpoch
  }

  public getTransitionGeneration(): number {
    return this.transitionGeneration
  }

  /**
   * Advances the monotonic transition generation and evaluation epoch guard.
   * Cancels in-flight asynchronous evaluations and enforces transition ordering (Finding 3).
   */
  public advanceTransitionGeneration(): number {
    this.evaluationEpoch++
    return ++this.transitionGeneration
  }

  /**
   * Immediately stops tracking in memory and drops active session (F-08 fail-closed).
   * Monotonically advances the evaluationEpoch to cancel any in-flight tab evaluations.
   * Defines exact revocation cutoff and preserves retryable detached session (Findings 1 & 3).
   */
  public stopTrackingImmediate(): void {
    this.advanceTransitionGeneration()
    this.stopActiveCheckpointTimer()
    this.verifiedYouTubeIdentityByTab.clear()
    this.isRevocationLatched = true
    this.sessionMonotonicContext = null
    this.pendingDetachedSession = null
    this.detachingSessionId = null
    this.activeSession = null
    this.updateBadge()
    browserStorage.local.remove(ACTIVE_SESSION_V4_KEY).catch(() => {})
  }

  /**
   * Resets the synchronous in-memory revocation latch.
   * Monotonically advances epoch to discard stale prior evaluations.
   */
  public resetRevocationLatch(): void {
    this.advanceTransitionGeneration()
    this.isRevocationLatched = false
    this.currentIdleState = 'active'
    this.sessionMonotonicContext = null
    setRevocationLatch(false)
    clearInvalidatedSessionIds()
  }

  /**
   * Verifies that website tracking is authorized, unpaused, not latched, and has a valid 12h session lease.
   * If unauthorized or latched, immediately finalizes active session and fails closed.
   */
  public async verifySessionAuthorizationActive(context: string): Promise<boolean> {
    if (this.isRevocationLatched || isRevocationActive()) {
      if (this.activeSession) {
        await this.finalizeActiveSession(new Date().toISOString(), 'permission_revoked').catch(() => {})
      }
      this.updateBadge()
      return false
    }

    const settings = await extensionStorageManager.getSettings().catch(() => null)
    if (this.isRevocationLatched || isRevocationActive()) {
      return false
    }
    if (!settings || !settings.websiteTrackingEnabled || settings.isPaused || settings.websiteConsent !== 'granted') {
      if (this.activeSession) {
        await this.finalizeActiveSession(new Date().toISOString(), 'permission_revoked').catch(() => {})
      }
      this.updateBadge()
      return false
    }

    const sessionEval = await extensionStorageManager.evaluateSessionAuthorization()
    if (this.isRevocationLatched || isRevocationActive()) {
      return false
    }
    if (!sessionEval.isAuthorized) {
      if (this.activeSession) {
        const finalReason = sessionEval.reason === 'lease_expired'
          ? 'session_expired'
          : sessionEval.reason === 'clock_rollback_detected'
          ? 'clock_rollback'
          : 'session_not_authorized'
        const effectiveEnd = sessionEval.expiresAt
          ? new Date(Math.min(Date.now(), sessionEval.expiresAt)).toISOString()
          : new Date().toISOString()
        await this.finalizeActiveSession(effectiveEnd, finalReason)
      }
      this.updateBadge()
      return false
    }

    await this.syncHostYouTubeConsentIfNeeded(settings)
    if (this.isRevocationLatched || isRevocationActive()) {
      return false
    }

    return true
  }

  public async refreshWatchIdentity(tabId: number): Promise<void> {
    this.verifiedYouTubeIdentityByTab.delete(tabId)
    if (this.activeSession?.tabId === tabId && this.activeSession.domain === 'youtube.com') {
      await this.inspectCurrentState()
    }
  }

  public invalidateYouTubeObservation(): void {
    this.advanceTransitionGeneration()
    this.verifiedYouTubeIdentityByTab.clear()
  }

  private lastHostConsentSyncMs = 0
  private hostConsentSyncPromise: Promise<void> | null = null

  private async syncHostYouTubeConsentIfNeeded(settings: any): Promise<void> {
    if (this.hostConsentSyncPromise) return this.hostConsentSyncPromise
    const now = Date.now()
    if (settings.youtubeConsent === 'granted' && now - this.lastHostConsentSyncMs < 30_000) {
      return
    }
    if (now - this.lastHostConsentSyncMs < 5_000) {
      return
    }
    this.hostConsentSyncPromise = (async () => {
      try {
        this.lastHostConsentSyncMs = Date.now()
        const version = extensionStorageManager.getYouTubePreferenceVersion()
        const pong = await nativeMessagingClient.pingHost().catch(() => null)
        if (pong?.status !== 'pong') return
        if (this.isRevocationLatched || isRevocationActive()) return
        const hostStatus = pong
        if (hostStatus.youtubeConsent !== undefined) {
          const latest = await extensionStorageManager.getSettings().catch(() => null)
          if (!latest || this.isRevocationLatched || isRevocationActive() || latest.websiteConsent !== 'granted') {
            return
          }
          const expectedYtConsent = hostStatus.youtubeConsent
          const expectedYtEnabled = expectedYtConsent === 'granted' && Boolean(hostStatus.youtubeTrackingEnabled)
          const isLocalRevoked = (latest as any).youtubeConsent === 'revoked' || (latest as any).youtubeConsent === 'denied'
          if (isLocalRevoked) {
            // Never let a stale/in-flight 'granted' host response override a newer local YouTube revocation
            return
          }
          if ((latest as any).youtubeConsent !== expectedYtConsent || (latest as any).youtubeTrackingEnabled !== expectedYtEnabled) {
            await extensionStorageManager.setYouTubePreference(expectedYtConsent, expectedYtEnabled, version)
          }
        }
      } finally {
        this.hostConsentSyncPromise = null
      }
    })()
    return this.hostConsentSyncPromise
  }

  /**
   * Start listening to browser events
   */
  public async start(): Promise<void> {
    if (this.isRunning) return
    this.isRunning = true

    // Attach listeners before awaiting IndexedDB. MV3 may dispatch events as
    // soon as the service worker starts, and those events must not be missed.
    browserTabs.onActivated.addListener(this.handleTabActivated.bind(this))
    browserTabs.onUpdated.addListener(this.handleTabUpdated.bind(this))
    browserTabs.onRemoved.addListener(this.handleTabRemoved.bind(this))
    browserTabs.onReplaced?.addListener(this.handleTabReplaced.bind(this))

    // Attach Window listeners
    browserWindows.onFocusChanged.addListener(this.handleWindowFocusChanged.bind(this))

    // Attach Idle listener
    browserIdle.onStateChanged.addListener(this.handleIdleStateChanged.bind(this))

    await extensionStorageManager.initialize()

    // Initialize current focus & tab state
    await this.inspectCurrentState()
    this.updateBadge()
  }

  /**
   * Stop tracker and finalize active session immediately
   */
  public async stop(): Promise<void> {
    this.isRunning = false
    this.stopActiveCheckpointTimer()
    await this.finalizeActiveSession(new Date().toISOString(), 'tracker_stopped')
    this.updateBadge()
  }

  /**
   * Check current active tab in focused window
   * Guarded by monotonic transitionGeneration. Fails closed safely if state cannot be established.
   */
  public async inspectCurrentState(): Promise<void> {
    const gen = this.advanceTransitionGeneration()
    if (!(await this.verifySessionAuthorizationActive('inspectCurrentState'))) {
      return
    }
    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    try {
      // Finding 2: Re-query affirmative idle state before opening or maintaining eligibility
      const idleState = await browserIdle.queryState(60).catch(() => 'unknown' as ExtensionIdleState)
      this.currentIdleState = idleState
      if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
        return
      }

      if (idleState !== 'active') {
        if (this.activeSession) {
          await this.finalizeActiveSession(this.activeSession.lastVerifiedActive, `idle_${idleState}`)
        }
        this.updateBadge()
        return
      }

      let windowId = this.focusedWindowId
      if (!browserWindows?.getLastFocused) {
        throw new Error('Missing windows.getLastFocused API')
      }
      const focusedWin = await browserWindows.getLastFocused({ populate: true })
      if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
        return
      }

      if (!focusedWin || !focusedWin.focused || focusedWin.id === undefined || focusedWin.id === WINDOW_ID_NONE) {
        // Browser is not focused
        this.focusedWindowId = WINDOW_ID_NONE
        this.currentTrackingReason = 'browser_inactive'
        if (this.activeSession) {
          await this.finalizeActiveSession(new Date().toISOString(), 'window_blurred')
        }
        this.updateBadge()
        return
      }

      this.focusedWindowId = focusedWin.id
      windowId = focusedWin.id

      // Check incognito window strictly and safely (only true if explicitly true)
      const isWinIncognito = Boolean(focusedWin.incognito === true)
      if (isWinIncognito) {
        this.currentIsIncognito = true
        this.currentTrackingReason = 'private_window_excluded'
        if (this.activeSession) {
          await this.finalizeActiveSession(new Date().toISOString(), 'incognito_window')
        }
        this.updateBadge()
        return
      }
      this.currentIsIncognito = false

      // Find active tab in this window
      if (!browserTabs?.query) {
        throw new Error('Missing tabs.query API')
      }
      const activeTabs = await browserTabs.query(windowId !== WINDOW_ID_NONE ? { active: true, windowId } : { active: true, currentWindow: true })
      if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
        return
      }

      const candidateTab = (activeTabs && activeTabs.length > 0 && activeTabs[0].id !== undefined && activeTabs[0].active)
        ? activeTabs[0]
        : focusedWin.tabs?.find((t) => t.active && t.id !== undefined)

      if (candidateTab) {
        await this.evaluateTab(candidateTab, windowId !== WINDOW_ID_NONE ? windowId : 1)
      } else {
        this.currentTrackingReason = 'browser_inactive'
        if (this.activeSession) {
          await this.finalizeActiveSession(new Date().toISOString(), 'no_active_tab')
        }
      }
    } catch (err) {
      console.warn('[Daybit Extension] Failed to inspect current state:', err)
      this.focusedWindowId = WINDOW_ID_NONE
      if (this.activeSession) {
        await this.finalizeActiveSession(new Date().toISOString(), 'inspect_state_error')
      }
    }

    this.updateBadge()
  }

  /**
   * Evaluate a tab for eligibility and transition active session
   */
  public async evaluateTab(tab: ExtensionTab, windowId: number, targetEpoch?: number): Promise<void> {
    const epoch = targetEpoch ?? this.evaluationEpoch
    if (this.evaluationEpoch !== epoch || this.isRevocationLatched || isRevocationActive()) {
      return
    }
    // If an in-memory detached record is pending, retry and clear it before evaluating another session.
    // Ensures in-memory detached state is finalized cleanly without persisting legacy recovery data.
    if (this.pendingDetachedSession) {
      try {
        await this.retryPendingDetachedSession()
      } catch {
        return
      }
      if (this.pendingDetachedSession) {
        return
      }
      if (this.evaluationEpoch !== epoch || this.isRevocationLatched || isRevocationActive()) return
    }
    if (!this.activeSession) {
      // Ensure legacy v4 pointer is removed directly without reading; fail closed if removal fails.
      try {
        const cleanupResult = await extensionStorageManager.recoverAbandonedSessions()
        if (cleanupResult === 0) {
          // If cleanup failed (operation rejected), fail closed safely and do not start tracking
          return
        }
      } catch {
        return
      }
      if (this.evaluationEpoch !== epoch || this.isRevocationLatched || isRevocationActive()) return
    }
    const eventTimestamp = new Date().toISOString()
    const nowMs = Date.now()

    // 1. Invariant: Session authorization, consent, pause & latch evaluation
    if (!(await this.verifySessionAuthorizationActive('evaluateTab'))) {
      return
    }
    if (this.evaluationEpoch !== epoch || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    const settings = await extensionStorageManager.getSettings()
    if (this.evaluationEpoch !== epoch || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    const sessionEval = await extensionStorageManager.evaluateSessionAuthorization()
    if (this.evaluationEpoch !== epoch || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    // Safe explicit tab incognito check (only true if explicitly true)
    const isTabIncognito = Boolean(tab.incognito === true)
    if (isTabIncognito) {
      this.currentIsIncognito = true
      this.currentTrackingReason = 'private_window_excluded'
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'incognito_tab')
      }
      return
    }
    this.currentIsIncognito = false

    const domain = sanitizeDomain(tab.url)
    const isDomainExcl = domain ? isDomainExcluded(domain, settings.excludedDomains) : false

    // Explicit Eligibility State Machine Evaluation
    const evalResult = this.stateMachine.evaluate({
      isRunning: this.isRunning,
      isRevocationLatched: this.isRevocationLatched,
      isRevocationActive: isRevocationActive(),
      settings,
      sessionAuth: sessionEval,
      focusedWindowId: this.focusedWindowId,
      isIncognitoWindow: false,
      tab,
      domain,
      isDomainExcluded: isDomainExcl,
      idleState: this.currentIdleState,
      lastVerifiedActiveMs: this.activeSession ? new Date(this.activeSession.lastVerifiedActive).getTime() : null,
      nowMs,
    })

    if (!evalResult.isEligible) {
      if (evalResult.reason === 'incognito_window' || evalResult.reason === 'incognito_tab') {
        this.currentTrackingReason = 'private_window_excluded'
      } else if (evalResult.reason === 'excluded_domain') {
        this.currentTrackingReason = 'domain_excluded'
      } else if (evalResult.reason === 'internal_or_invalid_scheme') {
        this.currentTrackingReason = 'internal_page'
      } else if (evalResult.reason === 'window_blurred' || evalResult.reason === 'no_active_tab') {
        this.currentTrackingReason = 'browser_inactive'
      } else if (evalResult.reason === 'tracking_paused') {
        this.currentTrackingReason = 'tracking_paused'
      } else if (
        evalResult.reason === 'permission_revoked' ||
        evalResult.reason === 'persistent_consent_prompt' ||
        evalResult.reason === 'consent_not_granted' ||
        evalResult.reason === 'website_tracking_disabled' ||
        evalResult.reason === 'session_not_authorized'
      ) {
        this.currentTrackingReason = 'consent_required'
      } else if (evalResult.reason === 'session_expired' || evalResult.reason === 'lease_expired') {
        this.currentTrackingReason = 'consent_required'
      } else {
        this.currentTrackingReason = 'browser_inactive'
      }
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, evalResult.reason)
      }
      return
    }

    // YouTube Smart Classification extraction with strict privacy boundary
    const isYouTubeDomain = domain === 'youtube.com' || domain === 'youtu.be'
    let ytMeta: {
      videoId?: string
      playlistId?: string
      channelId?: string
      channelHandle?: string
      canonicalUrl?: string
    } | null = null

    if (isYouTubeDomain && !isTabIncognito) {
      const isYtConsentGranted = (settings as any).youtubeConsent === 'granted'
      const isYtTrackingEnabled = settings.youtubeTrackingEnabled === true && settings.websiteTrackingEnabled
      if (isYtConsentGranted && isYtTrackingEnabled) {
        const parsed = parseYouTubeUrl(tab.url)
        if (parsed) {
          let verified =
            typeof tab.id === 'number' ? this.verifiedYouTubeIdentityByTab.get(tab.id) : undefined
          if (parsed.videoId && typeof tab.id === 'number' && (!verified ||
              verified.videoId !== parsed.videoId || verified.listContext !== parsed.playlistId ||
              (!verified.channelId && !verified.channelHandle) || (parsed.playlistId && !verified.playlistId))) {
            const observed = await browserTabs.readWatchIdentity(tab.id)
            if (epoch !== this.evaluationEpoch || isRevocationActive() || this.isRevocationLatched) return
            const current = await extensionStorageManager.getSettings()
            if (epoch !== this.evaluationEpoch || isRevocationActive() || this.isRevocationLatched ||
                current.youtubeConsent !== 'granted' || !current.youtubeTrackingEnabled ||
                current.websiteConsent !== 'granted' || !current.websiteTrackingEnabled || current.isPaused) return
            if (observed && observed.videoId === parsed.videoId) {
              verified = { videoId: parsed.videoId, listContext: parsed.playlistId,
                channelId: observed.channelId ?? undefined, channelHandle: observed.channelHandle ?? undefined,
                playlistId: observed.playlistId === parsed.playlistId ? observed.playlistId ?? undefined : undefined }
              this.verifiedYouTubeIdentityByTab.set(tab.id, verified)
            } else if (verified?.videoId !== parsed.videoId || verified.listContext !== parsed.playlistId) {
              this.verifiedYouTubeIdentityByTab.delete(tab.id)
              verified = undefined
            }
          }
          const verifiedMatchesVideo =
            Boolean(verified && parsed.videoId && verified.videoId === parsed.videoId)
          if (typeof tab.id === 'number' && verified && !verifiedMatchesVideo) {
            this.verifiedYouTubeIdentityByTab.delete(tab.id)
          }
          // Playlist ID in a watch URL (?list=...) alone is not proof of membership;
          // only accept playlistId on a watch page when verified by the rendered playlist panel
          // AND corroborated by the current navigation's list= parameter (never reuse stale playlist from prior watch).
          const verifiedPlaylistId = parsed.videoId
            ? (verifiedMatchesVideo && parsed.playlistId && verified?.playlistId === parsed.playlistId
                ? verified.playlistId
                : undefined)
            : (parsed.playlistId || undefined)
          const resolvedChannelId =
            parsed.channelId ||
            (verifiedMatchesVideo ? (verified?.channelId || verified?.channelHandle) : undefined)
          ytMeta = {
            videoId: parsed.videoId || undefined,
            playlistId: verifiedPlaylistId,
            channelId: resolvedChannelId,
            channelHandle: verifiedMatchesVideo ? verified?.channelHandle : undefined,
            canonicalUrl: parsed.canonicalUrl,
          }
        }
      } else if (typeof tab.id === 'number') {
        this.verifiedYouTubeIdentityByTab.delete(tab.id)
      }
    } else if (typeof tab.id === 'number') {
      this.verifiedYouTubeIdentityByTab.delete(tab.id)
    }

    this.currentTrackingReason = 'tracking_active'

    if (this.evaluationEpoch !== epoch || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    // Stage 1 Simplified Browser Integration (Phase 4):
    // Asynchronously notify native messaging host of affirmative domain observation (eTLD+1).
    if (domain) {
      nativeMessagingClient.observeDomain(domain, undefined, ytMeta ? {
        url: ytMeta.canonicalUrl,
        videoId: ytMeta.videoId,
        playlistId: ytMeta.playlistId,
        channelId: ytMeta.channelId,
        channelHandle: ytMeta.channelHandle,
      } : undefined).catch((err) => {
        console.debug('[Daybit Extension] Native observation skipped/deferred:', err)
      })
    }

    // 5. Check if same domain is already actively tracked
    if (this.activeSession && this.activeSession.domain === domain && this.activeSession.windowId === windowId && this.activeSession.tabId === tab.id) {
      // YouTube Video / Playlist / Channel / Homepage SPA Transition Guard
      const nextUrl = ytMeta?.canonicalUrl || undefined
      const nextVideoId = ytMeta?.videoId || undefined
      const nextPlaylistId = ytMeta?.playlistId || undefined
      const nextChannelId = ytMeta?.channelId || undefined
      const hasYouTubeIdentityChanged =
        isYouTubeDomain &&
        (
          (this.activeSession.videoId || undefined) !== nextVideoId ||
          (this.activeSession.playlistId || undefined) !== nextPlaylistId ||
          (this.activeSession.channelId || undefined) !== nextChannelId ||
          this.activeSession.channelHandle !== ytMeta?.channelHandle ||
          (this.activeSession.url || undefined) !== nextUrl
        )

      if (hasYouTubeIdentityChanged) {
        await this.finalizeActiveSession(eventTimestamp, 'youtube_video_transition')
      } else {
        let shouldAbortEvaluation = false
        await this.serializePersistence(async () => {
          if (
            !this.activeSession ||
            this.activeSession.domain !== domain ||
            this.activeSession.windowId !== windowId ||
            this.evaluationEpoch !== epoch ||
            this.isRevocationLatched ||
            isRevocationActive()
          ) {
            return
          }
          const sessionRef = this.activeSession
          const currentSessionId = sessionRef.id
          const lastActiveMs = new Date(sessionRef.lastVerifiedActive).getTime()
          const eventMs = new Date(eventTimestamp).getTime()
          const deltaSec = Math.max(0, Math.round((eventMs - lastActiveMs) / 1000))
          if (deltaSec > 0) {
            try {
              const res = await nativeMessagingClient.recordWebsiteDuration({
                domain: sessionRef.domain,
                durationDeltaSeconds: deltaSec,
                sessionId: currentSessionId,
                startTime: sessionRef.lastVerifiedActive,
                endTime: eventTimestamp,
                detailLevel: 'detailed',
                url: sessionRef.url,
                videoId: sessionRef.videoId,
                playlistId: sessionRef.playlistId,
                channelId: sessionRef.channelId,
                channelHandle: sessionRef.channelHandle,
              })
              if (this.activeSession && this.activeSession.id === currentSessionId) {
                if (res && (res.status === 'recorded' || res.status === 'already_recorded')) {
                  this.activeSession.lastVerifiedActive = eventTimestamp
                  this.sessionMonotonicContext = { sessionId: currentSessionId, monotonicMs: performance.now() }
                } else if (res && res.status === 'partially_capped') {
                  const recDelta = typeof res.recordedDelta === 'number' ? res.recordedDelta : 0
                  if (recDelta > 0) {
                    const advancedMs = new Date(this.activeSession.lastVerifiedActive).getTime() + recDelta * 1000
                    this.activeSession.lastVerifiedActive = new Date(advancedMs).toISOString()
                    const baseMono = (this.sessionMonotonicContext?.sessionId === currentSessionId && typeof this.sessionMonotonicContext.monotonicMs === 'number')
                      ? this.sessionMonotonicContext.monotonicMs
                      : performance.now() - (nowMs - advancedMs)
                    this.sessionMonotonicContext = { sessionId: currentSessionId, monotonicMs: baseMono + recDelta * 1000 }
                  }
                } else if (res && res.status === 'rejected_consent') {
                  shouldAbortEvaluation = true
                }
              }
            } catch {}
          }
          if (!shouldAbortEvaluation && this.activeSession && this.activeSession.id === currentSessionId) {
            this.activeSession.tabId = tab.id ?? this.activeSession.tabId
          }
        })
        if (shouldAbortEvaluation && this.activeSession) {
          await this.finalizeActiveSession(eventTimestamp, 'permission_revoked').catch(() => {})
        }
        return
      }
    }

    // 6. Transition: Finalize previous domain session
    if (this.activeSession) {
      await this.finalizeActiveSession(eventTimestamp, 'domain_switch')
    }
    if (this.evaluationEpoch !== epoch || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    // 7. Determine Study and Classification
    const rules = await extensionStorageManager.getClassificationRules()
    if (this.evaluationEpoch !== epoch || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    let isStudy = isStudyDomain(domain!, rules)
    let category: ActivityCategory = isStudy ? 'Productivity' : 'Browsing'
    let classification: ClassificationType = 'Productive'

    // Check if custom rule overrides category/classification
    const matchingRule = rules.find(
      (r) => r.targetType === 'domain' && r.isEnabled && (
        domain === r.matchPattern.toLowerCase().replace(/^www\./, '') ||
        domain!.endsWith(`.${r.matchPattern.toLowerCase().replace(/^www\./, '')}`)
      )
    )
    if (matchingRule) {
      category = matchingRule.category
      classification = matchingRule.classification
    }

    // Check if YouTube rule overrides category/classification/study in exact tier order:
    // Video > Verified Playlist > Verified Channel
    if (isYouTubeDomain && ytMeta) {
      const findExactYtRule = (patterns: string[]) =>
        rules.find(
          (r) =>
            r.targetType === 'url_pattern' &&
            r.isEnabled &&
            !r.deletedAt &&
            patterns.includes(r.matchPattern)
        )
      const videoPatterns = ytMeta.videoId ? [`youtube:${ytMeta.videoId}`, `youtube:video:${ytMeta.videoId}`] : []
      const playlistPatterns = ytMeta.playlistId ? [`youtube:playlist:${ytMeta.playlistId}`] : []
      const channelPatterns = [
        ytMeta.channelHandle ? `youtube:channel:${ytMeta.channelHandle.toLowerCase()}` : '',
        ytMeta.channelId ? `youtube:channel:${ytMeta.channelId}` : '',
      ].filter(Boolean)

      const matchedYtRule =
        (videoPatterns.length > 0 ? findExactYtRule(videoPatterns) : undefined) ||
        (playlistPatterns.length > 0 ? findExactYtRule(playlistPatterns) : undefined) ||
        (channelPatterns.length > 0 ? findExactYtRule(channelPatterns) : undefined)

      if (matchedYtRule) {
        category = matchedYtRule.category
        classification = matchedYtRule.classification
        isStudy = matchedYtRule.classification === 'Study' || Boolean(matchedYtRule.isStudy) || String(matchedYtRule.category) === 'Study'
      }
    }

    const leaseExpiresAtMs = evalResult.leaseExpiresAtMs || Number.MAX_SAFE_INTEGER

    // Fail-closed guard: fresh explicit authorization must never overwrite or bypass a pending detached record
    if (this.pendingDetachedSession) {
      return
    }

    // 8. Start new domain session with zero duration accumulation
    const sessionId = `sess_${nowMs}_${Math.random().toString(36).slice(2, 9)}`
    const initialDate = eventTimestamp.split('T')[0]
    this.activeSession = {
      id: sessionId,
      tabId: tab.id ?? 0,
      windowId,
      domain: domain!,
      startTime: eventTimestamp,
      lastVerifiedActive: eventTimestamp,
      accumulatedActiveSeconds: 0,
      activeSecondsByDate: { [initialDate]: 0 },
      committedSeconds: 0,
      committedSecondsByDate: {},
      browserInstallationId: extensionStorageManager.getInstallationId(),
      leaseExpiresAtMs,
      category,
      classification,
      isStudy,
      url: ytMeta?.canonicalUrl,
      videoId: ytMeta?.videoId,
      playlistId: ytMeta?.playlistId,
      channelId: ytMeta?.channelId,
      channelHandle: ytMeta?.channelHandle,
    }
    this.sessionMonotonicContext = { sessionId, monotonicMs: performance.now() }

    this.updateBadge()
  }

  // ==========================================
  // EVENT LISTENERS
  // ==========================================

  private async handleTabActivated(activeInfo: { tabId: number; windowId: number }): Promise<void> {
    const gen = this.advanceTransitionGeneration()
    const epoch = this.evaluationEpoch
    const eventTimestamp = new Date().toISOString()

    // 1. Session authorization check
    if (!(await this.verifySessionAuthorizationActive('handleTabActivated'))) {
      return
    }
    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    // 2. Affirmative idle check (Finding 2: never rely on cached idle state)
    const idleState = await browserIdle.queryState(60).catch(() => 'unknown' as ExtensionIdleState)
    this.currentIdleState = idleState
    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }
    if (idleState !== 'active') {
      if (this.activeSession) {
        await this.finalizeActiveSession(this.activeSession.lastVerifiedActive, `idle_${idleState}`)
      }
      return
    }

    // 3. Affirmative window focus check (Finding 2: fail closed if missing API, null, unfocused, or mismatched)
    let focusedWin: ExtensionWindow | null = null
    try {
      if (!browserWindows?.getLastFocused) {
        throw new Error('Missing windows.getLastFocused API')
      }
      focusedWin = await browserWindows.getLastFocused({ populate: false })
    } catch (err) {
      console.warn('[Daybit Extension] Failed to query focused window on tab activation:', err)
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'window_focus_query_error')
      }
      this.focusedWindowId = WINDOW_ID_NONE
      return
    }

    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    if (!focusedWin || !focusedWin.focused || focusedWin.id === undefined || focusedWin.id === WINDOW_ID_NONE) {
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'window_not_focused')
      }
      this.focusedWindowId = WINDOW_ID_NONE
      return
    }

    this.focusedWindowId = focusedWin.id

    // Confirm the current focused window matches the event's window ID rather than trusting the event
    if (focusedWin.id !== activeInfo.windowId) {
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'window_mismatch')
      }
      return
    }

    // 4. Affirmative active tab check (Finding 2: query currently active tab, confirm still matches event tab, fail closed on missing/empty/inactive)
    let activeTabs: ExtensionTab[] = []
    try {
      if (!browserTabs?.query) {
        throw new Error('Missing tabs.query API')
      }
      activeTabs = await browserTabs.query({ active: true, windowId: focusedWin.id })
    } catch (err) {
      console.warn('[Daybit Extension] Failed to query active tabs on tab activation:', err)
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'tab_query_error')
      }
      return
    }

    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    if (!activeTabs || activeTabs.length === 0) {
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'tab_activated_empty')
      }
      return
    }

    const currentActiveTab = activeTabs[0]
    // Confirm currently active tab matches the event tab and is affirmative active
    if (currentActiveTab.id !== activeInfo.tabId || currentActiveTab.active === false) {
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'inactive_event_tab')
      }
      return
    }

    await this.evaluateTab(currentActiveTab, focusedWin.id, epoch)
  }

  private async handleTabUpdated(
    tabId: number,
    changeInfo: { url?: string; status?: string },
    tab: ExtensionTab
  ): Promise<void> {
    if (changeInfo.status === 'loading' && this.activeSession?.tabId === tabId) this.advanceTransitionGeneration()
    if (changeInfo.url || changeInfo.status === 'loading') this.verifiedYouTubeIdentityByTab.delete(tabId)
    // Only evaluate if URL changed or page completed loading
    if (!changeInfo.url && changeInfo.status !== 'complete') {
      return
    }

    const gen = this.advanceTransitionGeneration()
    const epoch = this.evaluationEpoch

    // 1. Session authorization check
    if (!(await this.verifySessionAuthorizationActive('handleTabUpdated'))) {
      return
    }
    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    // 2. Affirmative idle check
    const idleState = await browserIdle.queryState(60).catch(() => 'unknown' as ExtensionIdleState)
    this.currentIdleState = idleState
    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }
    if (idleState !== 'active') {
      if (this.activeSession) {
        await this.finalizeActiveSession(this.activeSession.lastVerifiedActive, `idle_${idleState}`)
      }
      return
    }

    // 3. Affirmative window check
    let focusedWin: ExtensionWindow | null = null
    try {
      if (!browserWindows?.getLastFocused) {
        throw new Error('Missing windows.getLastFocused API')
      }
      focusedWin = await browserWindows.getLastFocused({ populate: false })
    } catch {
      this.focusedWindowId = WINDOW_ID_NONE
      return
    }

    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    if (!focusedWin || !focusedWin.focused || focusedWin.id === undefined || focusedWin.id === WINDOW_ID_NONE || (tab.windowId !== undefined && focusedWin.id !== tab.windowId)) {
      return
    }
    this.focusedWindowId = focusedWin.id

    // Affirmative active tab check
    let activeTabs: ExtensionTab[] = []
    try {
      if (!browserTabs?.query) {
        throw new Error('Missing tabs.query API')
      }
      activeTabs = await browserTabs.query({ active: true, windowId: focusedWin.id })
    } catch {
      return
    }

    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    if (!activeTabs || activeTabs.length === 0 || activeTabs[0].id !== tab.id || !activeTabs[0].active) {
      return
    }

    await this.evaluateTab(activeTabs[0], focusedWin.id, epoch)
  }

  private async handleTabRemoved(tabId: number, _removeInfo: { windowId: number; isWindowClosing: boolean }): Promise<void> {
    this.verifiedYouTubeIdentityByTab.delete(tabId)
    this.advanceTransitionGeneration()
    const nowIso = new Date().toISOString()
    if (this.activeSession && this.activeSession.tabId === tabId) {
      await this.finalizeActiveSession(nowIso, 'tab_closed')
      this.updateBadge()
    }
  }

  private async handleTabReplaced(addedTabId: number, removedTabId: number): Promise<void> {
    this.verifiedYouTubeIdentityByTab.delete(removedTabId)
    const gen = this.advanceTransitionGeneration()
    const epoch = this.evaluationEpoch
    const nowIso = new Date().toISOString()

    // Finalize old session at its last verified boundary
    if (this.activeSession && this.activeSession.tabId === removedTabId) {
      await this.finalizeActiveSession(nowIso, 'tab_replaced')
      this.updateBadge()
    }

    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    // Re-query current authorization
    if (!(await this.verifySessionAuthorizationActive('handleTabReplaced'))) {
      return
    }
    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    // Re-query current idle state
    const idleState = await browserIdle.queryState(60).catch(() => 'unknown' as ExtensionIdleState)
    this.currentIdleState = idleState
    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }
    if (idleState !== 'active') {
      return
    }

    // Re-query current focus
    let focusedWin: ExtensionWindow | null = null
    try {
      if (!browserWindows?.getLastFocused) {
        throw new Error('Missing windows.getLastFocused API')
      }
      focusedWin = await browserWindows.getLastFocused({ populate: false })
    } catch {
      this.focusedWindowId = WINDOW_ID_NONE
      return
    }

    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    if (!focusedWin || !focusedWin.focused || focusedWin.id === undefined || focusedWin.id === WINDOW_ID_NONE) {
      this.focusedWindowId = WINDOW_ID_NONE
      return
    }

    this.focusedWindowId = focusedWin.id

    // Re-query active tab in this focused window
    let activeTabs: ExtensionTab[] = []
    try {
      if (!browserTabs?.query) {
        throw new Error('Missing tabs.query API')
      }
      activeTabs = await browserTabs.query({ active: true, windowId: focusedWin.id })
    } catch {
      return
    }

    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    let activeTab: ExtensionTab | null = null
    if (activeTabs && activeTabs.length > 0 && activeTabs[0].id === addedTabId && activeTabs[0].active) {
      activeTab = activeTabs[0]
    } else if (browserTabs.get) {
      const tab = await browserTabs.get(addedTabId).catch(() => null)
      if (tab && tab.active && (tab.windowId === undefined || tab.windowId === focusedWin.id)) {
        activeTab = tab
      }
    }

    if (!activeTab) {
      return
    }

    // Only then open a new session
    await this.evaluateTab(activeTab, focusedWin.id, epoch)
  }

  private async handleWindowFocusChanged(windowId: number): Promise<void> {
    const gen = this.advanceTransitionGeneration()
    const epoch = this.evaluationEpoch
    const eventTimestamp = new Date().toISOString()

    if (windowId === WINDOW_ID_NONE) {
      // Entire browser blurred (user switched to another application or desktop)
      this.focusedWindowId = WINDOW_ID_NONE
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'browser_blurred')
      }
      this.updateBadge()
      return
    }

    if (!(await this.verifySessionAuthorizationActive('handleWindowFocusChanged'))) {
      return
    }
    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    // Affirmative idle check
    const idleState = await browserIdle.queryState(60).catch(() => 'unknown' as ExtensionIdleState)
    this.currentIdleState = idleState
    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }
    if (idleState !== 'active') {
      if (this.activeSession) {
        await this.finalizeActiveSession(this.activeSession.lastVerifiedActive, `idle_${idleState}`)
      }
      return
    }

    // Finding 2: Re-query currently focused window; do not reopen based solely on callback windowId
    let focusedWin: ExtensionWindow | null = null
    try {
      if (!browserWindows?.getLastFocused) {
        throw new Error('Missing windows.getLastFocused API')
      }
      focusedWin = await browserWindows.getLastFocused({ populate: false })
    } catch (err) {
      console.warn('[Daybit Extension] Failed to query focused window on focus change:', err)
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'window_focus_query_error')
      }
      this.focusedWindowId = WINDOW_ID_NONE
      return
    }

    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    if (!focusedWin || !focusedWin.focused || focusedWin.id === undefined || focusedWin.id === WINDOW_ID_NONE) {
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'window_not_focused')
      }
      this.focusedWindowId = WINDOW_ID_NONE
      return
    }

    // Confirm re-queried window matches the callback windowId
    if (focusedWin.id !== windowId) {
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'window_mismatch')
      }
      this.focusedWindowId = focusedWin.id
      return
    }

    this.focusedWindowId = focusedWin.id

    // Inspect active tab in the newly focused window
    let activeTabs: ExtensionTab[] = []
    try {
      if (!browserTabs?.query) {
        throw new Error('Missing tabs.query API')
      }
      activeTabs = await browserTabs.query({ active: true, windowId: focusedWin.id })
    } catch {
      if (this.transitionGeneration === gen && this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'new_window_error')
      }
      return
    }

    if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
      return
    }

    if (!activeTabs || activeTabs.length === 0) {
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'new_window_no_tab')
      }
      return
    }

    const currentTab = activeTabs[0]
    if (!currentTab.active) {
      if (this.activeSession) {
        await this.finalizeActiveSession(eventTimestamp, 'inactive_event_tab')
      }
      return
    }

    await this.evaluateTab(currentTab, focusedWin.id, epoch)
    this.updateBadge()
  }

  private async handleIdleStateChanged(newState: ExtensionIdleState): Promise<void> {
    const gen = this.advanceTransitionGeneration()

    if (newState === 'idle' || newState === 'locked' || newState === 'unknown') {
      this.currentIdleState = newState
      // Finalize session with endTime = lastVerifiedActiveTimestamp
      if (this.activeSession) {
        await this.finalizeActiveSession(this.activeSession.lastVerifiedActive, `idle_${newState}`)
      }
      this.updateBadge()
    } else if (newState === 'active') {
      // Finding 2: Do NOT blindly trust delayed onStateChanged('active') events!
      // Re-query browserIdle.queryState(60) affirmatively before reopening eligibility.
      const actualState = await browserIdle.queryState(60).catch(() => 'unknown' as ExtensionIdleState)
      if (this.transitionGeneration !== gen || this.isRevocationLatched || isRevocationActive()) {
        return
      }

      this.currentIdleState = actualState
      if (actualState !== 'active') {
        // Drop / defer transition fail closed if affirmative check does not confirm active state
        if (this.activeSession) {
          await this.finalizeActiveSession(this.activeSession.lastVerifiedActive, `idle_${actualState}`)
        }
        this.updateBadge()
        return
      }

      // Confirmed active: re-evaluate current state with fresh transition generation guard
      await this.inspectCurrentState()
      this.updateBadge()
    }
  }

  // ==========================================
  // CHECKPOINTING & FINALIZATION
  // ==========================================

  /**
   * Periodic Checkpoint Handler (called via chrome.alarms every 1 minute)
   *
   * Invariants (Phase 2.6 Section 4.2 & Codex Remediation):
   * 1. Alarms are NOT proof of user activity! Does NOT set lastVerifiedActive!
   * 2. Checks chrome.idle.queryState(60) affirmatively before extending activity.
   * 3. Flushes delta seconds into daily aggregates.
   * 4. Enforces 10-minute unattended session ceiling.
   * 5. Serialized via shared FIFO mutex with re-validation at every async boundary (Findings 1 & 2).
   */
  public async handlePeriodicCheckpoint(options?: { hasUnobservedGap?: boolean }): Promise<void> {
    if (!this.activeSession) return
    if (this.detachingSessionId === this.activeSession.id || this.pendingDetachedSession) return
    if (this.isRevocationLatched || isRevocationActive()) return

    const checkpointGen = this.advanceTransitionGeneration()
    const checkpointEpoch = this.evaluationEpoch

    // Fix C-01: Continuous invariant - verify active session authorization & lease before recording or extending activity
    if (!(await this.verifySessionAuthorizationActive('periodicCheckpoint'))) {
      return
    }

    // Re-check after async authorization boundary (Finding 1 & 3)
    if (this.isRevocationLatched || isRevocationActive() || this.transitionGeneration !== checkpointGen || !this.activeSession) {
      return
    }

    return this.serializePersistence(async () => {
      // Re-check inside serialized persistence queue immediately upon turn (Finding 1 & 3)
      if (this.isRevocationLatched || isRevocationActive() || this.transitionGeneration !== checkpointGen || !this.activeSession) {
        return
      }

      AccumulatorValidator.assertValid(this.activeSession, 'checkpoint entry')

      const checkpointTimestamp = new Date().toISOString()
      const nowMs = Date.now()
      const nowMonoMs = performance.now()
      const lastActiveMs = new Date(this.activeSession.lastVerifiedActive).getTime()
      const elapsedMs = nowMs - lastActiveMs

      // 0. Check lease expiry (if finite lease explicitly configured)
      if (
        this.activeSession.leaseExpiresAtMs &&
        this.activeSession.leaseExpiresAtMs < Number.MAX_SAFE_INTEGER &&
        nowMs >= this.activeSession.leaseExpiresAtMs
      ) {
        console.info('[Daybit Extension] Checkpoint detected expired lease. Finalizing at lease ceiling.')
        const effectiveEndMs = Math.min(lastActiveMs, this.activeSession.leaseExpiresAtMs)
        const session = this.activeSession
        this.activeSession = null
        this.sessionMonotonicContext = null
        this.updateBadge()
        const detachedRecord: DetachedSessionRecord = {
          ...session,
          detachedAtMs: nowMs,
          effectiveEndMs,
          finalizationReason: 'session_expired',
        }
        this.pendingDetachedSession = detachedRecord
        await this.persistDetachedRecord(detachedRecord)
        return
      }

      // 1. Check 10-minute unattended ceiling (Finding 2: only closes/rejects stale state)
      if (elapsedMs > UNATTENDED_SESSION_CEILING_MS) {
        console.info('[Daybit Extension] 10-minute unattended session ceiling exceeded. Finalizing session.')
        const session = this.activeSession
        this.activeSession = null
        this.sessionMonotonicContext = null
        this.updateBadge()
        const detachedRecord: DetachedSessionRecord = {
          ...session,
          detachedAtMs: nowMs,
          effectiveEndMs: lastActiveMs,
          finalizationReason: 'unattended_ceiling',
        }
        this.pendingDetachedSession = detachedRecord
        await this.persistDetachedRecord(detachedRecord)
        return
      }

      // 2. Finding 1 & 4: Check continuity. If elapsedMs > MAX_CONTINUOUS_SAMPLE_MS, hasUnobservedGap,
      // or monotonic clock jump/drift detected, an unobserved gap/discontinuity occurred!
      // NEVER credit trailing 60s or unobserved gap based on idle.queryState(60)!
      // After an uncertain gap, close previous interval at last verified boundary, and start a fresh session at now only after fresh current-state validation.
      let lastMonoMs: number | null = null
      if (this.sessionMonotonicContext?.sessionId === this.activeSession.id) {
        lastMonoMs = this.sessionMonotonicContext.monotonicMs
      }

      const continuity = EligibilityStateMachine.checkContinuity(lastActiveMs, nowMs, {
        hasUnobservedGap: options?.hasUnobservedGap,
        lastVerifiedMonotonicMs: lastMonoMs,
        nowMonotonicMs: nowMonoMs,
      })
      if (!continuity.isContinuous) {
        console.info('[Daybit Extension] Unobserved gap or clock discontinuity detected during checkpoint. Finalizing previous session at last verified boundary.')
        const session = this.activeSession
        this.activeSession = null
        this.sessionMonotonicContext = null
        this.updateBadge()
        const detachedRecord: DetachedSessionRecord = {
          ...session,
          detachedAtMs: nowMs,
          effectiveEndMs: lastActiveMs,
          finalizationReason: continuity.reason === 'clock_discontinuity' ? 'clock_discontinuity' : 'uncertain_lifecycle_gap',
        }
        this.pendingDetachedSession = detachedRecord
        await this.persistDetachedRecord(detachedRecord)
        return
      }

      // 3. Affirmative verification of current browser state:
      // a) Window focus
      if (this.focusedWindowId !== WINDOW_ID_NONE && this.focusedWindowId !== this.activeSession.windowId) {
        console.info('[Daybit Extension] Checkpoint detected window no longer focused. Finalizing at last verified active.')
        const session = this.activeSession
        this.activeSession = null
        this.sessionMonotonicContext = null
        this.updateBadge()
        const detachedRecord: DetachedSessionRecord = {
          ...session,
          detachedAtMs: nowMs,
          effectiveEndMs: lastActiveMs,
          finalizationReason: 'window_blur',
        }
        this.pendingDetachedSession = detachedRecord
        await this.persistDetachedRecord(detachedRecord)
        return
      }

      // Affirmative window state check
      let focusedWin: ExtensionWindow | null = null
      try {
        if (!browserWindows?.getLastFocused) {
          throw new Error('Missing windows.getLastFocused API')
        }
        focusedWin = await browserWindows.getLastFocused({ populate: false })
      } catch (err) {
        console.warn('[Daybit Extension] Failed affirmative window check at checkpoint:', err)
        const session = this.activeSession
        this.activeSession = null
        this.sessionMonotonicContext = null
        this.updateBadge()
        const detachedRecord: DetachedSessionRecord = {
          ...session,
          detachedAtMs: nowMs,
          effectiveEndMs: lastActiveMs,
          finalizationReason: 'window_blur',
        }
        this.pendingDetachedSession = detachedRecord
        await this.persistDetachedRecord(detachedRecord)
        return
      }

      if (this.isRevocationLatched || isRevocationActive() || this.transitionGeneration !== checkpointGen || !this.activeSession) {
        return
      }

      if (!focusedWin || !focusedWin.focused || focusedWin.id === undefined || focusedWin.id === WINDOW_ID_NONE || focusedWin.id !== this.activeSession.windowId) {
        console.info('[Daybit Extension] Affirmative window check failed at checkpoint. Finalizing session.')
        const session = this.activeSession
        this.activeSession = null
        this.sessionMonotonicContext = null
        this.updateBadge()
        const detachedRecord: DetachedSessionRecord = {
          ...session,
          detachedAtMs: nowMs,
          effectiveEndMs: lastActiveMs,
          finalizationReason: 'window_blur',
        }
        this.pendingDetachedSession = detachedRecord
        await this.persistDetachedRecord(detachedRecord)
        return
      }

      // b) Query affirmative idle state
      const idleState = await browserIdle.queryState(60)
      this.currentIdleState = idleState
      if (this.isRevocationLatched || isRevocationActive() || this.transitionGeneration !== checkpointGen || !this.activeSession) {
        return
      }

      if (idleState !== 'active') {
        console.info(`[Daybit Extension] Affirmative idle query returned ${idleState}. Finalizing session.`)
        const session = this.activeSession
        this.activeSession = null
        this.sessionMonotonicContext = null
        this.updateBadge()
        const detachedRecord: DetachedSessionRecord = {
          ...session,
          detachedAtMs: nowMs,
          effectiveEndMs: lastActiveMs,
          finalizationReason: 'alarm_detected_idle',
        }
        this.pendingDetachedSession = detachedRecord
        await this.persistDetachedRecord(detachedRecord)
        return
      }

      // c) Query active tab in the focused window
      let activeTabs: ExtensionTab[] = []
      try {
        if (!browserTabs?.query) {
          throw new Error('Missing tabs.query API')
        }
        activeTabs = await browserTabs.query({ active: true, windowId: this.activeSession.windowId })
      } catch (err) {
        console.warn('[Daybit Extension] Failed affirmative tabs query at checkpoint:', err)
        const session = this.activeSession
        this.activeSession = null
        this.sessionMonotonicContext = null
        this.updateBadge()
        const detachedRecord: DetachedSessionRecord = {
          ...session,
          detachedAtMs: nowMs,
          effectiveEndMs: lastActiveMs,
          finalizationReason: 'tab_changed',
        }
        this.pendingDetachedSession = detachedRecord
        await this.persistDetachedRecord(detachedRecord)
        return
      }

      if (this.isRevocationLatched || isRevocationActive() || this.transitionGeneration !== checkpointGen || !this.activeSession) {
        return
      }

      if (!activeTabs || activeTabs.length === 0) {
        console.info('[Daybit Extension] Affirmative active tab check returned empty. Finalizing session.')
        const session = this.activeSession
        this.activeSession = null
        this.sessionMonotonicContext = null
        this.updateBadge()
        const detachedRecord: DetachedSessionRecord = {
          ...session,
          detachedAtMs: nowMs,
          effectiveEndMs: lastActiveMs,
          finalizationReason: 'tab_changed',
        }
        this.pendingDetachedSession = detachedRecord
        await this.persistDetachedRecord(detachedRecord)
        return
      }

      const nowIso = new Date().toISOString()
      const currentTab = activeTabs[0]
      const currentDomain = sanitizeDomain(currentTab.url)
      const previousUrl = this.activeSession.url
      const changedWatch = previousUrl && parseYouTubeUrl(currentTab.url)?.canonicalUrl !== previousUrl
      if (currentTab.incognito || currentTab.id !== this.activeSession.tabId || currentDomain !== this.activeSession.domain || currentTab.active === false || changedWatch) {
        console.info('[Daybit Extension] Checkpoint detected active tab changed or inactive. Finalizing session.')
        await this.finalizeActiveSessionUnsafe(this.activeSession.lastVerifiedActive, 'tab_changed')
        return
      }

      // Check lease expiration (if finite lease explicitly configured)
      if (
        this.activeSession.leaseExpiresAtMs &&
        this.activeSession.leaseExpiresAtMs < Number.MAX_SAFE_INTEGER &&
        nowMs >= this.activeSession.leaseExpiresAtMs
      ) {
        console.info('[Daybit Extension] Lease ceiling exceeded during periodic checkpoint. Finalizing session.')
        await this.finalizeActiveSessionUnsafe(nowIso, 'session_expired')
        return
      }

      // Transmit affirmative website dwell duration delta to Daybit native host via native messaging
      const deltaSec = Math.max(0, Math.round((nowMs - lastActiveMs) / 1000))
      if (deltaSec > 0) {
        const sessionRef = this.activeSession
        const currentSessionId = sessionRef.id
        try {
          const res = await nativeMessagingClient.recordWebsiteDuration({
            domain: sessionRef.domain,
            durationDeltaSeconds: deltaSec,
            sessionId: currentSessionId,
            startTime: sessionRef.lastVerifiedActive,
            endTime: nowIso,
            detailLevel: 'detailed',
            url: sessionRef.url,
            videoId: sessionRef.videoId,
            playlistId: sessionRef.playlistId,
            channelId: sessionRef.channelId,
            channelHandle: sessionRef.channelHandle,
          })
          if (this.activeSession && this.activeSession.id === currentSessionId) {
            if (res && (res.status === 'recorded' || res.status === 'already_recorded')) {
              this.activeSession.lastVerifiedActive = nowIso
              this.sessionMonotonicContext = { sessionId: currentSessionId, monotonicMs: performance.now() }
            } else if (res && res.status === 'partially_capped') {
              const recDelta = typeof res.recordedDelta === 'number' ? res.recordedDelta : 0
              if (recDelta > 0) {
                const advancedMs = new Date(this.activeSession.lastVerifiedActive).getTime() + recDelta * 1000
                this.activeSession.lastVerifiedActive = new Date(advancedMs).toISOString()
                const baseMono = (this.sessionMonotonicContext?.sessionId === currentSessionId && typeof this.sessionMonotonicContext.monotonicMs === 'number')
                  ? this.sessionMonotonicContext.monotonicMs
                  : performance.now() - (nowMs - advancedMs)
                this.sessionMonotonicContext = { sessionId: currentSessionId, monotonicMs: baseMono + recDelta * 1000 }
              }
            } else if (res && res.status === 'rejected_consent') {
              await this.finalizeActiveSessionUnsafe(nowIso, 'permission_revoked')
              return
            }
          }
        } catch {}
      }

      if (this.activeSession && !this.activeCheckpointTimer && !this.isRevocationLatched && !isRevocationActive()) {
        this.startActiveCheckpointTimer()
      }

      this.updateBadge()
    })
  }

  private async finalizeActiveSessionUnsafe(finalEndTime: string, reason?: string): Promise<void> {
    const sessionToFinalize = this.activeSession
    this.activeSession = null
    this.pendingDetachedSession = null
    this.detachingSessionId = null
    this.sessionMonotonicContext = null
    if (sessionToFinalize) {
      const lastActiveMs = new Date(sessionToFinalize.lastVerifiedActive).getTime()
      const endMs = new Date(finalEndTime).getTime()
      const deltaSec = Math.max(0, Math.round((endMs - lastActiveMs) / 1000))
      if (deltaSec > 0 && !this.isRevocationLatched && !isRevocationActive()) {
        try {
          await nativeMessagingClient.recordWebsiteDuration({
            domain: sessionToFinalize.domain,
            durationDeltaSeconds: deltaSec,
            sessionId: sessionToFinalize.id,
            startTime: sessionToFinalize.lastVerifiedActive,
            endTime: finalEndTime,
            detailLevel: 'detailed',
            url: sessionToFinalize.url,
            videoId: sessionToFinalize.videoId,
            playlistId: sessionToFinalize.playlistId,
            channelId: sessionToFinalize.channelId,
            channelHandle: sessionToFinalize.channelHandle,
          })
        } catch {}
      }
    }
    await browserStorage.local.remove(ACTIVE_SESSION_V4_KEY).catch(() => {})
    this.updateBadge()
  }

  /**
   * Finalize active domain session, transmitting any uncommitted dwell delta to native host,
   * then cleanly tearing down in-memory state without legacy IndexedDB persistence.
   */
  public async finalizeActiveSession(finalEndTime: string, reason?: string): Promise<void> {
    await this.serializePersistence(() => this.finalizeActiveSessionUnsafe(finalEndTime, reason))
  }

  /**
   * Returns current pending detached session, if any (deprecated).
   */
  public getPendingDetachedSession(): DetachedSessionRecord | null {
    return this.pendingDetachedSession
  }

  /**
   * Retries persisting any pending detached session (deprecated).
   */
  public async retryPendingDetachedSession(): Promise<void> {
    this.pendingDetachedSession = null
    this.detachingSessionId = null
    await browserStorage.local.remove(ACTIVE_SESSION_V4_KEY).catch(() => {})
    this.updateBadge()
  }

  private async persistDetachedRecord(record: DetachedSessionRecord): Promise<void> {
    // Privacy Invariant: NEVER persist domain, session ID, visit timestamps, or timing metadata.
    // Interrupted website sessions fail safely in memory and are abandoned.
    if (this.pendingDetachedSession === record) {
      this.pendingDetachedSession = null
    }
    this.detachingSessionId = null
    await browserStorage.local.remove(ACTIVE_SESSION_V4_KEY).catch(() => {})
    this.updateBadge()
  }

  private async persistActiveSessionCache(): Promise<void> {
    await browserStorage.local.remove(ACTIVE_SESSION_V4_KEY).catch(() => {})
  }

  /**
   * Update extension badge indicator
   */
  public updateBadge(): void {
    if (!this.isRunning) {
      browserAction.setBadgeText({ text: '' })
      return
    }

    if (this.isTrackingActive()) {
      browserAction.setBadgeText({ text: 'ON' })
      browserAction.setBadgeBackgroundColor({ color: '#22c55e' }) // Emerald
      browserAction.setTitle({ title: `Daybit: Tracking ${this.activeSession?.domain || 'website'}` })
      return
    }

    // Query settings asynchronously to update paused / off / ready badges
    extensionStorageManager
      .getSettings()
      .then((settings) => {
        if (this.isTrackingActive()) return // Guard against race conditions
        if (settings.isPaused) {
          browserAction.setBadgeText({ text: 'PAUS' })
          browserAction.setBadgeBackgroundColor({ color: '#f59e0b' }) // Amber
          browserAction.setTitle({ title: 'Daybit: Website tracking paused' })
        } else if (settings.websiteConsent !== 'granted' || !settings.websiteTrackingEnabled) {
          browserAction.setBadgeText({ text: 'OFF' })
          browserAction.setBadgeBackgroundColor({ color: '#71717a' }) // Zinc
          browserAction.setTitle({ title: 'Daybit: Website tracking authorization required' })
        } else {
          browserAction.setBadgeText({ text: '' })
          browserAction.setTitle({ title: 'Daybit: Ready / Monitoring' })
        }
      })
      .catch(() => {
        browserAction.setBadgeText({ text: '' })
        browserAction.setTitle({ title: 'Daybit: Browser Screen Time' })
      })
  }
}

export const extensionTracker = ExtensionTracker.getInstance()
