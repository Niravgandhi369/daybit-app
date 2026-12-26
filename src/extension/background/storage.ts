/**
 * Extension Storage Bridge & In-Flight Durable Session Persistence
 *
 * Adheres to NUPSF v0.1, NIRAV-LEGAL-001 v2.0, and Phase 2.6 Section 4.
 *
 * Implements:
 * 1. ACID-compliant IndexedDB persistence via `IndexedDbStorageAdapter`.
 * 2. Multi-browser installation identity management.
 * 3. Daily domain aggregate incrementation with sync queue integration.
 * 4. Detailed Mode session recording vs Basic Mode aggregate-only invariants.
 * 5. Startup recovery for abandoned in-flight sessions using `lastVerifiedActiveTimestamp`.
 */

import { indexedDbStorageAdapter } from '../../core/services/storage/IndexedDbStorageAdapter.ts'
import { SyncService } from '../../core/services/sync/SyncService.ts'
import type { BrowserInstallation, BrowserType } from '../../core/models/device.model.ts'
import type { TrackingSettings } from '../../core/models/settings.model.ts'
import type { DailyDomainAggregate } from '../../core/models/aggregate.model.ts'
import type { ActivitySession } from '../../core/models/activity.model.ts'
import type { ClassificationRule, ActivityCategory, ClassificationType } from '../../core/models/classification.model.ts'
import type {
  CommitSessionActivityParams,
  CommitSessionActivityResult,
  SessionWatermark,
  UtcDateDelta,
} from '../../core/services/contracts/IStorageAdapter.ts'
import type { WebsiteSessionStatus } from '../common/types.ts'
import { browserStorage, resolveBrowserType, isSessionStorageSupported } from '../common/browserApi.ts'
import { isStudyDomain } from '../common/url.ts'
import { AccumulatorValidator } from './accumulatorValidator.ts'

export const DEFAULT_USER_ID = 'user_default'
export const DEFAULT_DEVICE_ID = 'device_browser_local'
export const EXTENSION_VERSION = '1.0.0'

/**
 * Legacy v3 active session cache key.
 * MUST be preserved completely untouched: never overwritten, never deleted,
 * never replayed, and never interpreted as a v4 pointer.
 */
export const ACTIVE_SESSION_LEGACY_KEY = 'daybit_active_session'

/**
 * Authoritative v4 active session cache key.
 * Used exclusively for crash recovery metadata.
 * Authoritative progress is stored in IndexedDB `session_watermarks`.
 */
export const ACTIVE_SESSION_V4_KEY = 'daybit_active_session_v4'

/**
 * Key used in chrome.storage.local for recording durable revocation intent.
 * Guaranteed to survive MV3 service worker suspension, browser restart, and extension reload.
 */
export const REVOCATION_INTENT_KEY = 'daybit_extension_revocation_intent'

/**
 * Key used in chrome.storage.session (RAM) for storing active session authorization.
 * Survives MV3 service worker idle shutdown, but is physically obliterated upon browser exit.
 */
export const SESSION_AUTH_KEY = 'daybit_website_session_auth'

/**
 * Default work-shift session lease duration ceiling (12 hours).
 * In-memory defense-in-depth against unattended, never-closed browser sessions.
 */
export const DEFAULT_SESSION_LEASE_DURATION_MS = 12 * 60 * 60 * 1000

export interface ExtensionSessionAuth {
  active: boolean
  sessionId: string
  authorizedAt: number       // Unix timestamp in ms
  leaseExpiresAt: number     // Unix timestamp in ms
  lastVerifiedAt: number     // Unix timestamp in ms (for anti-rollback verification)
  source: 'user_action'
  invalidatedReason?: string
}

export type SessionAuthReason =
  | 'active'
  | 'no_session_token'
  | 'explicitly_inactive'
  | 'lease_expired'
  | 'clock_rollback_detected'
  | 'session_storage_unavailable'
  | 'session_storage_corrupt'
  | 'persistent_consent_revoked'
  | 'persistent_consent_prompt'
  | 'unsupported_browser_version'
  | 'revocation_latched'

export interface SessionAuthEvaluation {
  isAuthorized: boolean
  reason: SessionAuthReason
  sessionAuth: ExtensionSessionAuth | null
  expiresAt: number | null
  remainingMs: number | null
}

/**
 * Synchronous in-memory revocation latch.
 * Prevents concurrent incoming browser events from collecting or re-authorizing tracking
 * while revocation is in progress or after revocation has halted the engine.
 * Note: An in-memory latch cannot survive service-worker termination; durable denial
 * across restarts relies on chrome.storage.local intent and IndexedDB persistent records.
 */
let isRevocationLatched = false

/**
 * In-memory registry of session IDs that have been explicitly invalidated
 * (via clock rollback, lease expiry, or revocation) in the current service worker process.
 * Guarantees that even if storage.session writes fail or the system wall-clock is moved
 * forward, the current worker will NEVER re-authorize the invalidated session token.
 */
const invalidatedSessionIds = new Set<string>()

export function setRevocationLatch(latched: boolean): void {
  if (isRevocationLatched === latched) return
  isRevocationLatched = latched
  if (latched) {
    for (const hook of immediateRevocationHooks) {
      try {
        hook()
      } catch (err) {
        console.warn('[Daybit Extension] Immediate revocation hook failed:', err)
      }
    }
  } else {
    for (const hook of immediateLatchResetHooks) {
      try {
        hook()
      } catch (err) {
        console.warn('[Daybit Extension] Immediate latch reset hook failed:', err)
      }
    }
  }
}

export function isRevocationActive(): boolean {
  return isRevocationLatched
}

export function isSessionInvalidated(sessionId: string): boolean {
  return invalidatedSessionIds.has(sessionId)
}

export function clearInvalidatedSessionIds(): void {
  invalidatedSessionIds.clear()
}

export interface ExtensionRevocationIntent {
  revokedAt: string
  unconfirmed: boolean
  source: 'user_action' | 'storage_failure' | 'corrupt_state'
  targetConsent: 'revoked' | 'prompt'
}

export type ImmediateRevocationHook = () => void
const immediateRevocationHooks = new Set<ImmediateRevocationHook>()

export function registerImmediateRevocationHook(hook: ImmediateRevocationHook): () => void {
  immediateRevocationHooks.add(hook)
  return () => {
    immediateRevocationHooks.delete(hook)
  }
}

export type ImmediateLatchResetHook = () => void
const immediateLatchResetHooks = new Set<ImmediateLatchResetHook>()

export function registerImmediateLatchResetHook(hook: ImmediateLatchResetHook): () => void {
  immediateLatchResetHooks.add(hook)
  return () => {
    immediateLatchResetHooks.delete(hook)
  }
}

let sharedPersistenceLock: Promise<void> = Promise.resolve()

export function resetPersistenceLockForTesting(): void {
  sharedPersistenceLock = Promise.resolve()
}

/**
 * Shared FIFO mutex for all extension persistence operations
 * (checkpoints, finalizations, detached session flushes, and startup recovery).
 */
export async function serializePersistenceOperation<T>(operation: () => Promise<T>): Promise<T> {
  const nextTurn = sharedPersistenceLock.then(operation, operation)
  sharedPersistenceLock = nextTurn.then(() => {}, () => {})
  return nextTurn
}

/**
 * Partitions a time interval into discrete UTC calendar day deltas.
 * Guarantees zero duplicate or lost seconds across midnight boundaries.
 */
export function splitIntervalByUtcDay(startMs: number, endMs: number): UtcDateDelta[] {
  if (endMs <= startMs) return []
  const totalSeconds = Math.max(0, Math.floor((endMs - startMs) / 1000))
  if (totalSeconds <= 0) return []

  const deltas: UtcDateDelta[] = []
  let currentMs = startMs
  let allocatedSeconds = 0

  while (currentMs < endMs) {
    const currentDate = new Date(currentMs)
    const nextMidnightMs = Date.UTC(
      currentDate.getUTCFullYear(),
      currentDate.getUTCMonth(),
      currentDate.getUTCDate() + 1
    )
    const segmentEndMs = Math.min(endMs, nextMidnightMs)
    const isLast = segmentEndMs >= endMs

    const dateStr = currentDate.toISOString().split('T')[0]
    let secondsForSegment: number

    if (isLast) {
      secondsForSegment = Math.max(0, totalSeconds - allocatedSeconds)
    } else {
      secondsForSegment = Math.floor((segmentEndMs - currentMs) / 1000)
      allocatedSeconds += secondsForSegment
    }

    if (secondsForSegment > 0) {
      deltas.push({
        date: dateStr,
        seconds: secondsForSegment,
        intervalStart: new Date(currentMs).toISOString(),
        intervalEnd: new Date(segmentEndMs).toISOString(),
      })
    }

    currentMs = segmentEndMs
  }

  return deltas
}

export interface InFlightSessionState {
  id: string
  domain: string
  startTime: string
  lastVerifiedActive: string
  browserInstallationId: string
  category: ActivityCategory
  classification: ClassificationType
  isStudy: boolean
  accumulatedActiveSeconds: number
  activeSecondsByDate: Record<string, number>
  committedSeconds: number
  leaseExpiresAtMs: number
  detachedAtMs: number
  effectiveEndMs: number
  isDetached: boolean
  finalizationReason: string
  recoverySchemaVersion: 1
  committedSecondsByDate: Record<string, number>
}

function sanitizeExtensionSettings(raw: TrackingSettings): { sanitized: TrackingSettings; modified: boolean } {
  const validConsents = ['prompt', 'granted', 'revoked'] as const
  const validYtConsents = ['prompt', 'granted', 'revoked', 'denied'] as const
  const validApp = validConsents.includes(raw.appConsent as any)
  const validWebsite = validConsents.includes(raw.websiteConsent as any)
  const validIdle = validConsents.includes(raw.idleConsent as any)
  const validYt = validYtConsents.includes((raw as any).youtubeConsent)

  const appConsent = validApp ? raw.appConsent : 'prompt'
  const websiteConsent = validWebsite ? raw.websiteConsent : 'prompt'
  const idleConsent = validIdle ? raw.idleConsent : 'prompt'
  const youtubeConsent = validYt ? (raw as any).youtubeConsent : 'prompt'

  const appTrackingEnabled = appConsent === 'granted' ? Boolean(raw.appTrackingEnabled) : false
  const websiteTrackingEnabled = websiteConsent === 'granted' ? Boolean(raw.websiteTrackingEnabled) : false
  const idleDetectionEnabled = idleConsent === 'granted' ? Boolean(raw.idleDetectionEnabled) : false
  const youtubeTrackingEnabled = youtubeConsent === 'granted' ? Boolean((raw as any).youtubeTrackingEnabled) : false

  const modified =
    !validApp ||
    !validWebsite ||
    !validIdle ||
    appTrackingEnabled !== raw.appTrackingEnabled ||
    websiteTrackingEnabled !== raw.websiteTrackingEnabled ||
    idleDetectionEnabled !== raw.idleDetectionEnabled ||
    (raw as any).youtubeConsent !== youtubeConsent ||
    Boolean((raw as any).youtubeTrackingEnabled) !== youtubeTrackingEnabled

  const sanitized: TrackingSettings = {
    ...raw,
    appConsent,
    websiteConsent,
    idleConsent,
    youtubeConsent,
    appTrackingEnabled,
    websiteTrackingEnabled,
    idleDetectionEnabled,
    youtubeTrackingEnabled,
  }

  return { sanitized, modified }
}

export class ExtensionStorageManager {
  private static instance: ExtensionStorageManager | null = null
  private isInitialized = false
  private installationId = ''
  private browserType: BrowserType = 'chrome'
  private syncService = SyncService.getInstance()

  public static getInstance(): ExtensionStorageManager {
    if (!ExtensionStorageManager.instance) {
      ExtensionStorageManager.instance = new ExtensionStorageManager()
    }
    return ExtensionStorageManager.instance
  }

  public async initialize(): Promise<void> {
    if (this.isInitialized) return

    // 1. Initialize persistent IndexedDB adapter
    await indexedDbStorageAdapter.initialize()

    // 2. Identify or generate persistent installation ID
    this.browserType = await resolveBrowserType()
    this.installationId = await this.ensureInstallationRecord()

    // 3. Ensure default tracking settings exist
    await this.ensureSettingsRecord()

    // 4. Recover any abandoned in-flight sessions from previous crash/shutdown
    await this.recoverAbandonedSessions()

    this.isInitialized = true
  }

  public getInstallationId(): string {
    return this.installationId
  }

  public getBrowserType(): BrowserType {
    return this.browserType
  }

  public async serializePersistence<T>(operation: () => Promise<T>): Promise<T> {
    return serializePersistenceOperation(operation)
  }

  /**
   * Ensure browser installation record exists and is synced
   */
  private async ensureInstallationRecord(): Promise<string> {
    // Check local storage cache first for instant retrieval
    const cached = await browserStorage.local.get('daybit_installation_id')
    let id = cached.daybit_installation_id as string | undefined

    if (!id) {
      id = `inst_${this.browserType}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
      await browserStorage.local.set({ daybit_installation_id: id })
    }

    try {
      const existing = await indexedDbStorageAdapter.getById('browser_installations', id)
      const now = new Date().toISOString()

      if (!existing) {
        const record: BrowserInstallation = {
          id,
          userId: DEFAULT_USER_ID,
          deviceId: DEFAULT_DEVICE_ID,
          browserType: this.browserType,
          extensionVersion: EXTENSION_VERSION,
          extensionInstalled: true,
          isStandalone: true,
          lastSyncAt: now,
          syncStatus: 'local_only',
          version: 1,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }
        await indexedDbStorageAdapter.insert('browser_installations', record)
      } else {
        await indexedDbStorageAdapter.update('browser_installations', id, {
          lastSyncAt: now,
          extensionInstalled: true,
          updatedAt: now,
        })
      }
    } catch (err) {
      console.warn('[Daybit Extension] Failed to upsert browser_installations:', err)
    }

    return id
  }

  /**
   * Ensure tracking settings record exists
   */
  private async ensureSettingsRecord(): Promise<TrackingSettings> {
    const existing = await indexedDbStorageAdapter.getById('tracking_settings', 'settings_local')
    if (existing) {
      const { sanitized, modified } = sanitizeExtensionSettings(existing)
      if (modified) {
        await indexedDbStorageAdapter.update('tracking_settings', existing.id, sanitized).catch(() => {})
      }
      return sanitized
    }

    const now = new Date().toISOString()
    const defaultSettings: TrackingSettings = {
      id: 'settings_local',
      userId: DEFAULT_USER_ID,
      deviceId: DEFAULT_DEVICE_ID,
      appConsent: 'prompt',
      websiteConsent: 'prompt',
      idleConsent: 'prompt',
      youtubeConsent: 'prompt',
      appTrackingEnabled: false,
      websiteTrackingEnabled: false,
      idleDetectionEnabled: false,
      youtubeTrackingEnabled: false,
      idleThresholdMinutes: 5,
      askWhenReturning: false,
      focusRemindersEnabled: false,
      trackingDetailLevel: 'basic',
      isPaused: false,
      pauseUntil: null,
      excludedApps: [],
      excludedDomains: ['bank.com', 'chase.com', 'paypal.com'],
      localRetentionDays: 90,
      tombstoneRetentionDays: 30,
      cloudSyncEnabled: false,
      encryptAtRest: true,
      cycleResetTime: '00:00',
      cycleTimezone: 'auto',
      cycleConfigurationVersion: 1,
      weekStartDay: 'monday',
      syncStatus: 'local_only',
      version: 1,
      createdAt: now,
      updatedAt: now,
    }

    await indexedDbStorageAdapter.insert('tracking_settings', defaultSettings)
    return defaultSettings
  }

  /**
   * Retrieve current tracking settings with Enhanced Option B fail-closed safeguards.
   * 1. Inspects chrome.storage.local for any durable revocation intent.
   * 2. Overrides stale IndexedDB consent if an unconfirmed revocation is detected.
   * 3. Requires explicit user re-consent (prompt) if state cannot be reliably established.
   */
  private youtubePreferenceVersion = 0
  private youtubeWrites: Promise<unknown> = Promise.resolve()
  private youtubeWritePending = false

  public getYouTubePreferenceVersion(): number {
    return this.youtubePreferenceVersion
  }

  public setYouTubePreference(consent: NonNullable<TrackingSettings['youtubeConsent']>, enabled: boolean,
      hostVersion?: number): Promise<void> {
    const fromHost = hostVersion !== undefined
    const version = fromHost ? hostVersion : ++this.youtubePreferenceVersion
    if (!fromHost) this.youtubeWritePending = true
    const write = this.youtubeWrites.then(async () => {
      const current = await this.getSettings()
      if (version !== this.youtubePreferenceVersion) return
      if (fromHost && (current.websiteConsent !== 'granted' || !current.websiteTrackingEnabled ||
          current.youtubeConsent === 'denied' || current.youtubeConsent === 'revoked' || isRevocationActive())) return
      await indexedDbStorageAdapter.update('tracking_settings', current.id, {
        youtubeConsent: consent, youtubeTrackingEnabled: consent === 'granted' && enabled,
        updatedAt: new Date().toISOString(), version: current.version + 1,
      })
      if (!fromHost && version === this.youtubePreferenceVersion) this.youtubeWritePending = false
    })
    this.youtubeWrites = write.catch(() => {})
    return write
  }

  public async getSettings(): Promise<TrackingSettings> {
    await this.initialize()

    // 1. Inspect chrome.storage.local for durable revocation intent
    let intent: ExtensionRevocationIntent | null = null
    let intentReadFailed = false
    try {
      const stored = await browserStorage.local.get(REVOCATION_INTENT_KEY)
      if (stored && stored[REVOCATION_INTENT_KEY]) {
        intent = stored[REVOCATION_INTENT_KEY] as ExtensionRevocationIntent
      }
    } catch (err) {
      console.warn('[Daybit Extension] Failed to query browserStorage.local for revocation intent:', err)
      intentReadFailed = true
    }

    // 2. Query IndexedDB for tracking settings
    let dbSettings: TrackingSettings | null = null
    let dbReadFailed = false
    try {
      dbSettings = await indexedDbStorageAdapter.getById('tracking_settings', 'settings_local')
    } catch (err) {
      console.warn('[Daybit Extension] Failed to read tracking_settings from IndexedDB:', err)
      dbReadFailed = true
    }

    // 3. Fallback when settings record does not exist
    if (!dbSettings && !dbReadFailed) {
      try {
        dbSettings = await this.ensureSettingsRecord()
      } catch (err) {
        dbReadFailed = true
      }
    }

    // 4. Critical Fail-Closed: If both stores failed or state is unreliable, require explicit re-consent (prompt)
    if (intentReadFailed && dbReadFailed) {
      console.error('[Daybit Extension] Both local storage and IndexedDB failed to read. Failing closed to prompt.')
      return {
        id: 'settings_local',
        userId: DEFAULT_USER_ID,
        deviceId: DEFAULT_DEVICE_ID,
        appConsent: 'prompt',
        websiteConsent: 'prompt',
        idleConsent: 'prompt',
        appTrackingEnabled: false,
        websiteTrackingEnabled: false,
        idleDetectionEnabled: false,
        idleThresholdMinutes: 5,
        askWhenReturning: false,
        focusRemindersEnabled: false,
        trackingDetailLevel: 'basic',
        isPaused: false,
        pauseUntil: null,
        excludedApps: [],
        excludedDomains: ['bank.com', 'chase.com', 'paypal.com'],
        localRetentionDays: 90,
        tombstoneRetentionDays: 30,
        cloudSyncEnabled: false,
        encryptAtRest: true,
        cycleResetTime: '00:00',
        cycleTimezone: 'auto',
        cycleConfigurationVersion: 1,
        weekStartDay: 'monday',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    }

    // 5. If revocation intent exists, ENFORCE IT: Never trust stale IndexedDB consent
    if (intent) {
      console.warn('[Daybit Extension] Enforcing active revocation intent from browserStorage.local:', intent)
      const forcedConsent = intent.targetConsent || 'revoked'
      const base = dbSettings || {
        id: 'settings_local',
        userId: DEFAULT_USER_ID,
        deviceId: DEFAULT_DEVICE_ID,
        appConsent: 'prompt',
        websiteConsent: forcedConsent,
        idleConsent: 'prompt',
        appTrackingEnabled: false,
        websiteTrackingEnabled: false,
        idleDetectionEnabled: false,
        idleThresholdMinutes: 5,
        askWhenReturning: false,
        focusRemindersEnabled: false,
        trackingDetailLevel: 'basic',
        isPaused: false,
        pauseUntil: null,
        excludedApps: [],
        excludedDomains: ['bank.com', 'chase.com', 'paypal.com'],
        localRetentionDays: 90,
        tombstoneRetentionDays: 30,
        cloudSyncEnabled: false,
        encryptAtRest: true,
        cycleResetTime: '00:00',
        cycleTimezone: 'auto',
        cycleConfigurationVersion: 1,
        weekStartDay: 'monday',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }

      // If IndexedDB has stale granted consent, attempt to sync the revocation to IndexedDB in background
      if (dbSettings && (dbSettings.websiteConsent === 'granted' || dbSettings.websiteTrackingEnabled)) {
        indexedDbStorageAdapter.update('tracking_settings', dbSettings.id, {
          websiteConsent: forcedConsent,
          websiteTrackingEnabled: false,
          updatedAt: new Date().toISOString(),
        }).then(async () => {
          if (!intent?.unconfirmed) {
            try {
              await browserStorage.local.remove(REVOCATION_INTENT_KEY)
            } catch {}
          }
        }).catch(() => {
          // IndexedDB write still failing; intent in local storage keeps tracking fail-closed
        })
      }

      return {
        ...base,
        websiteConsent: forcedConsent,
        websiteTrackingEnabled: false,
      }
    }

    // 6. Normal path: sanitize IndexedDB settings
    if (!dbSettings) {
      // If dbSettings is missing and intent is not set, fail closed to prompt
      return {
        id: 'settings_local',
        userId: DEFAULT_USER_ID,
        deviceId: DEFAULT_DEVICE_ID,
        appConsent: 'prompt',
        websiteConsent: 'prompt',
        idleConsent: 'prompt',
        appTrackingEnabled: false,
        websiteTrackingEnabled: false,
        idleDetectionEnabled: false,
        idleThresholdMinutes: 5,
        askWhenReturning: false,
        focusRemindersEnabled: false,
        trackingDetailLevel: 'basic',
        isPaused: false,
        pauseUntil: null,
        excludedApps: [],
        excludedDomains: ['bank.com', 'chase.com', 'paypal.com'],
        localRetentionDays: 90,
        tombstoneRetentionDays: 30,
        cloudSyncEnabled: false,
        encryptAtRest: true,
        cycleResetTime: '00:00',
        cycleTimezone: 'auto',
        cycleConfigurationVersion: 1,
        weekStartDay: 'monday',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    }

    const { sanitized, modified } = sanitizeExtensionSettings(dbSettings)
    if (modified) {
      await indexedDbStorageAdapter.update('tracking_settings', dbSettings.id, sanitized).catch(() => {})
    }
    return this.youtubeWritePending ? { ...sanitized, youtubeTrackingEnabled: false } : sanitized
  }

  /**
   * Update tracking settings with Enhanced Option B fail-closed safeguards.
   * 1. Immediately halts in-memory tracking upon revocation.
   * 2. Sets durable revocation intent in chrome.storage.local before/during write.
   * 3. Never reports success if persistence to either storage mechanism fails.
   */
  public async updateSettings(patch: Partial<TrackingSettings>): Promise<TrackingSettings> {
    const isRevoking =
      ('websiteConsent' in patch && patch.websiteConsent !== 'granted') ||
      patch.websiteTrackingEnabled === false

    const isGranting =
      patch.websiteConsent === 'granted' ||
      (patch.websiteTrackingEnabled === true && !('websiteConsent' in patch))

    if (isRevoking) {
      // 1. Immediately set in-memory revocation latch synchronously BEFORE ANY async calls (Fix C-02)
      setRevocationLatch(true)

      // 2. Immediately drop active tracking in memory and advance epoch before awaiting storage operations
      for (const hook of immediateRevocationHooks) {
        try {
          hook()
        } catch (err) {
          console.warn('[Daybit Extension] Immediate revocation hook failed:', err)
        }
      }
    }

    if (isGranting) {
      setRevocationLatch(false)
      clearInvalidatedSessionIds()
    }

    await this.initialize()
    const current = await this.getSettings()

    const targetWebsiteConsent = 'websiteConsent' in patch ? patch.websiteConsent : current.websiteConsent
    const targetWebsiteEnabled = 'websiteTrackingEnabled' in patch ? patch.websiteTrackingEnabled : current.websiteTrackingEnabled

    if (isRevoking) {
      // Wrap durable revocation operations in serializePersistenceOperation to ensure
      // shared FIFO mutex ordering with in-flight commit operations (Finding 3)
      return serializePersistenceOperation(async () => {
        // 3. Attempt session-token invalidation in RAM before removal
        let sessionInvalidationFailed = false
        let sessionInvalidationError: any = null
        try {
          await browserStorage.session.set({
            [SESSION_AUTH_KEY]: {
              active: false,
              invalidatedAt: Date.now(),
              invalidatedReason: 'revocation',
            },
          })
        } catch (err) {
          sessionInvalidationFailed = true
          sessionInvalidationError = err
          console.warn('[Daybit Extension] Failed to invalidate session token in RAM:', err)
        }

        // 4. Immediately obliterate ephemeral session authorization in RAM (browser process memory)
        let sessionRemovalFailed = false
        let sessionRemovalError: any = null
        try {
          await browserStorage.session.remove(SESSION_AUTH_KEY)
        } catch (err) {
          sessionRemovalFailed = true
          sessionRemovalError = err
          console.warn('[Daybit Extension] Failed to clear session authorization in RAM during revocation:', err)
        }

        const targetConsent: 'revoked' | 'prompt' = patch.websiteConsent === 'prompt' ? 'prompt' : 'revoked'

        // 5. Record durable revocation intent in chrome.storage.local
        let localWriteFailed = false
        let localWriteError: any = null
        try {
          await browserStorage.local.set({
            [REVOCATION_INTENT_KEY]: {
              revokedAt: new Date().toISOString(),
              unconfirmed: true,
              source: 'user_action',
              targetConsent,
            },
          })
        } catch (err) {
          localWriteFailed = true
          localWriteError = err
          console.warn('[Daybit Extension] Failed to record revocation intent in browserStorage.local:', err)
        }

        // 6. Persist to IndexedDB
        let idbWriteFailed = false
        let idbWriteError: any = null
        let updated: TrackingSettings | null = null
        try {
          updated = await indexedDbStorageAdapter.update('tracking_settings', current.id, {
            ...patch,
            websiteConsent: targetConsent,
            websiteTrackingEnabled: false,
            updatedAt: new Date().toISOString(),
            version: current.version + 1,
          })
        } catch (err) {
          idbWriteFailed = true
          idbWriteError = err
          console.warn('[Daybit Extension] Failed to update tracking_settings in IndexedDB:', err)
        }

        // 7. Persistence verification: Do NOT swallow session removal/invalidation errors (Fix C-02)
        if (sessionRemovalFailed || sessionInvalidationFailed) {
          throw new Error(
            `Revocation failure: session storage invalidation failed (${sessionRemovalError || sessionInvalidationError}). In-memory tracking halted, but session authorization could not be durably cleared.`
          )
        }

        if (localWriteFailed && idbWriteFailed) {
          throw new Error(
            `Critical storage failure: both IndexedDB and browserStorage.local failed during revocation. Local: ${localWriteError}, IDB: ${idbWriteError}`
          )
        }

        if (idbWriteFailed && !localWriteFailed) {
          throw new Error(
            `Revocation persistence to IndexedDB failed (${idbWriteError}). In-memory tracking halted and durable revocation intent recorded in chrome.storage.local.`
          )
        }

        if (localWriteFailed && !idbWriteFailed) {
          throw new Error(
            `Revocation persistence to chrome.storage.local failed (${localWriteError}). In-memory tracking halted and IndexedDB updated.`
          )
        }

        // Both succeeded: clear unconfirmed revocation marker
        try {
          await browserStorage.local.remove(REVOCATION_INTENT_KEY)
        } catch {}

        return updated!
      })
    }

    if (isGranting) {
      // User explicitly grants or re-consents to website tracking
      setRevocationLatch(false)

      // 1. Remove any prior revocation intent from chrome.storage.local
      try {
        await browserStorage.local.remove(REVOCATION_INTENT_KEY)
      } catch (err) {
        console.warn('[Daybit Extension] Failed to clear revocation intent on grant:', err)
        throw new Error(`Failed to clear revocation intent in chrome.storage.local: ${err}`)
      }

      // 2. Persist granted settings in IndexedDB
      const updated = await indexedDbStorageAdapter.update('tracking_settings', current.id, {
        ...patch,
        websiteConsent: 'granted',
        websiteTrackingEnabled: patch.websiteTrackingEnabled !== undefined ? Boolean(patch.websiteTrackingEnabled) : true,
        updatedAt: new Date().toISOString(),
        version: current.version + 1,
      })

      return updated
    }

    // Other non-consent settings updates (e.g. idleThresholdMinutes, excludedDomains, youtubeConsent)
    const finalConsent = targetWebsiteConsent === 'granted' || targetWebsiteConsent === 'revoked' ? targetWebsiteConsent : 'prompt'
    const finalEnabled = finalConsent === 'granted' ? Boolean(targetWebsiteEnabled) : false
    const rawYtConsent = 'youtubeConsent' in patch ? patch.youtubeConsent : current.youtubeConsent
    const finalYtConsent =
      rawYtConsent === 'granted' || rawYtConsent === 'revoked' || rawYtConsent === 'denied' || rawYtConsent === 'prompt'
        ? rawYtConsent
        : 'prompt'
    const rawYtEnabled = 'youtubeTrackingEnabled' in patch ? patch.youtubeTrackingEnabled : current.youtubeTrackingEnabled
    const finalYtEnabled = finalYtConsent === 'granted' ? Boolean(rawYtEnabled) : false

    const updated = await indexedDbStorageAdapter.update('tracking_settings', current.id, {
      ...patch,
      ...('websiteConsent' in patch || 'websiteTrackingEnabled' in patch ? { websiteConsent: finalConsent, websiteTrackingEnabled: finalEnabled } : {}),
      ...('youtubeConsent' in patch || 'youtubeTrackingEnabled' in patch ? { youtubeConsent: finalYtConsent, youtubeTrackingEnabled: finalYtEnabled } : {}),
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    })
    return updated
  }

  /**
   * Evaluate website tracking authorization.
   *
   * Persistent Authorization Invariant:
   * Tracking authorization is persistent and governed by persistent user consent:
   * `websiteConsent === 'granted'` AND `websiteTrackingEnabled === true`.
   * Once granted, tracking remains authorized across browser restarts, Windows reboots,
   * extension reloads, and MV3 service-worker restarts until explicitly paused, disabled,
   * or revoked by the user.
   */
  public async evaluateSessionAuthorization(): Promise<SessionAuthEvaluation> {
    // 0a. Check browser engine capability (Fix H-01: Firefox 115+ / Chromium 102+ required)
    if (!isSessionStorageSupported()) {
      return {
        isAuthorized: false,
        reason: 'unsupported_browser_version',
        sessionAuth: null,
        expiresAt: null,
        remainingMs: 0,
      }
    }

    // 1. Verify persistent consent preference
    let settings: TrackingSettings
    try {
      settings = await this.getSettings()
    } catch {
      return {
        isAuthorized: false,
        reason: 'persistent_consent_prompt',
        sessionAuth: null,
        expiresAt: null,
        remainingMs: null,
      }
    }

    if (settings.websiteConsent === 'revoked') {
      return {
        isAuthorized: false,
        reason: 'persistent_consent_revoked',
        sessionAuth: null,
        expiresAt: null,
        remainingMs: null,
      }
    }

    // 1b. Check in-memory revocation latch (fail-closed)
    if (isRevocationLatched) {
      return {
        isAuthorized: false,
        reason: 'revocation_latched',
        sessionAuth: null,
        expiresAt: null,
        remainingMs: 0,
      }
    }

    if (settings.websiteConsent !== 'granted' || !settings.websiteTrackingEnabled) {
      return {
        isAuthorized: false,
        reason: 'persistent_consent_prompt',
        sessionAuth: null,
        expiresAt: null,
        remainingMs: null,
      }
    }

    // 2. Query chrome.storage.session / browser.storage.session (Process RAM)
    let sessionData: Record<string, unknown>
    try {
      sessionData = await browserStorage.session.get(SESSION_AUTH_KEY)
    } catch (err) {
      console.warn('[Daybit Extension] Failed to read browserStorage.session:', err)
      return {
        isAuthorized: false,
        reason: 'session_storage_unavailable',
        sessionAuth: null,
        expiresAt: null,
        remainingMs: null,
      }
    }

    const rawAuth = sessionData?.[SESSION_AUTH_KEY] as Partial<ExtensionSessionAuth> | undefined
    const now = Date.now()

    // 3. If rawAuth is missing (browser reopened, extension reloaded, or process restart):
    // Persistent authorization is active and continues automatically without dormancy!
    if (!rawAuth) {
      const persistentToken: ExtensionSessionAuth = {
        active: true,
        sessionId: `sess_persistent_${now}_${Math.random().toString(36).slice(2, 9)}`,
        authorizedAt: now,
        leaseExpiresAt: Number.MAX_SAFE_INTEGER,
        lastVerifiedAt: now,
        source: 'user_action',
      }
      browserStorage.session.set({ [SESSION_AUTH_KEY]: persistentToken }).catch(() => {})
      return {
        isAuthorized: true,
        reason: 'active',
        sessionAuth: persistentToken,
        expiresAt: null,
        remainingMs: null,
      }
    }

    // 4. Schema validation
    if (
      typeof rawAuth !== 'object' ||
      typeof rawAuth.active !== 'boolean' ||
      typeof rawAuth.sessionId !== 'string' ||
      typeof rawAuth.authorizedAt !== 'number' ||
      typeof rawAuth.leaseExpiresAt !== 'number' ||
      typeof rawAuth.lastVerifiedAt !== 'number'
    ) {
      console.warn('[Daybit Extension] Corrupt session auth token in browserStorage.session:', rawAuth)
      return {
        isAuthorized: false,
        reason: 'session_storage_corrupt',
        sessionAuth: null,
        expiresAt: null,
        remainingMs: null,
      }
    }

    if (!rawAuth.active || (rawAuth.sessionId && invalidatedSessionIds.has(rawAuth.sessionId))) {
      return {
        isAuthorized: false,
        reason: 'explicitly_inactive',
        sessionAuth: {
          ...(rawAuth as ExtensionSessionAuth),
          active: false,
          invalidatedReason: rawAuth.invalidatedReason || 'invalidation_latched',
        },
        expiresAt: rawAuth.leaseExpiresAt,
        remainingMs: 0,
      }
    }

    // 5. Clock Rollback Detection (Skew > 60s backwards against lastVerifiedAt)
    if (now < rawAuth.lastVerifiedAt - 60000) {
      if (rawAuth.sessionId) {
        invalidatedSessionIds.add(rawAuth.sessionId)
      }
      const invalidatedToken: ExtensionSessionAuth = {
        ...(rawAuth as ExtensionSessionAuth),
        active: false,
        invalidatedReason: 'clock_rollback_detected',
      }
      try {
        await browserStorage.session.set({ [SESSION_AUTH_KEY]: invalidatedToken })
      } catch (err) {
        console.warn('[Daybit Extension] Failed to persist clock rollback invalidation to session storage:', err)
        try {
          await browserStorage.local.set({
            [REVOCATION_INTENT_KEY]: {
              revokedAt: new Date().toISOString(),
              unconfirmed: true,
              source: 'storage_failure',
              targetConsent: 'prompt',
            },
          })
        } catch {}
      }
      return {
        isAuthorized: false,
        reason: 'clock_rollback_detected',
        sessionAuth: invalidatedToken,
        expiresAt: rawAuth.leaseExpiresAt,
        remainingMs: 0,
      }
    }

    // 6. Explicit Lease Expiration Check (only if a finite lease is set)
    if (rawAuth.leaseExpiresAt < Number.MAX_SAFE_INTEGER && now >= rawAuth.leaseExpiresAt) {
      if (rawAuth.sessionId) {
        invalidatedSessionIds.add(rawAuth.sessionId)
      }
      const expiredToken: ExtensionSessionAuth = {
        ...(rawAuth as ExtensionSessionAuth),
        active: false,
        invalidatedReason: 'lease_expired',
      }
      try {
        await browserStorage.session.set({ [SESSION_AUTH_KEY]: expiredToken })
      } catch (err) {
        try {
          await browserStorage.local.set({
            [REVOCATION_INTENT_KEY]: {
              revokedAt: new Date().toISOString(),
              unconfirmed: true,
              source: 'storage_failure',
              targetConsent: 'prompt',
            },
          })
        } catch {}
      }
      return {
        isAuthorized: false,
        reason: 'lease_expired',
        sessionAuth: expiredToken,
        expiresAt: rawAuth.leaseExpiresAt,
        remainingMs: 0,
      }
    }

    // 7. Update lastVerifiedAt in session storage (opportunistic throttling)
    if (now - rawAuth.lastVerifiedAt > 60000) {
      rawAuth.lastVerifiedAt = now
      browserStorage.session.set({ [SESSION_AUTH_KEY]: rawAuth }).catch(() => {})
    }

    const hasFiniteLease = rawAuth.leaseExpiresAt < Number.MAX_SAFE_INTEGER
    return {
      isAuthorized: true,
      reason: 'active',
      sessionAuth: rawAuth as ExtensionSessionAuth,
      expiresAt: hasFiniteLease ? rawAuth.leaseExpiresAt : null,
      remainingMs: hasFiniteLease ? Math.max(0, rawAuth.leaseExpiresAt - now) : null,
    }
  }

  /**
   * Explicitly activate website tracking authorization for persistent tracking.
   * Unlatches any revocation latch and persists granted settings.
   */
  public async activateWebsiteTrackingSession(
    leaseDurationMs: number = DEFAULT_SESSION_LEASE_DURATION_MS
  ): Promise<ExtensionSessionAuth> {
    await this.initialize()

    // 0. Reset in-memory revocation latch on explicit user grant
    setRevocationLatch(false)
    clearInvalidatedSessionIds()

    // 1. Ensure persistent preference is recorded as granted
    await this.updateSettings({
      websiteConsent: 'granted',
      websiteTrackingEnabled: true,
      isPaused: false,
    })

    // 2. Generate active session token in browser process RAM
    const now = Date.now()
    const token: ExtensionSessionAuth = {
      active: true,
      sessionId: `sess_${now}_${Math.random().toString(36).slice(2, 9)}`,
      authorizedAt: now,
      leaseExpiresAt: Number.MAX_SAFE_INTEGER,
      lastVerifiedAt: now,
      source: 'user_action',
    }

    // 3. Write to chrome.storage.session
    try {
      await browserStorage.session.set({ [SESSION_AUTH_KEY]: token })
    } catch (err) {
      console.warn('[Daybit Extension] Failed to store session auth in browserStorage.session:', err)
    }

    return token
  }

  /**
   * Clear active website tracking session authorization from process RAM.
   */
  public async clearWebsiteTrackingSession(): Promise<void> {
    try {
      await browserStorage.session.remove(SESSION_AUTH_KEY)
    } catch (err) {
      console.warn('[Daybit Extension] Failed to clear session storage token:', err)
    }
  }

  /**
   * Get high-level website tracking session status for UI indicators.
   */
  public async getWebsiteSessionStatus(): Promise<{
    status: WebsiteSessionStatus
    expiresAt: number | null
    remainingMs: number | null
  }> {
    const evalResult = await this.evaluateSessionAuthorization()
    if (evalResult.isAuthorized) {
      return {
        status: 'active',
        expiresAt: null,
        remainingMs: null,
      }
    }

    switch (evalResult.reason) {
      case 'unsupported_browser_version':
        return { status: 'unsupported_browser', expiresAt: null, remainingMs: null }
      case 'revocation_latched':
      case 'persistent_consent_revoked':
        return { status: 'revoked', expiresAt: null, remainingMs: null }
      case 'lease_expired':
        return { status: 'session_expired', expiresAt: evalResult.expiresAt, remainingMs: 0 }
      case 'clock_rollback_detected':
        return { status: 'clock_rollback_detected', expiresAt: evalResult.expiresAt, remainingMs: 0 }
      case 'explicitly_inactive': {
        if (evalResult.sessionAuth?.invalidatedReason === 'lease_expired') {
          return { status: 'session_expired', expiresAt: evalResult.expiresAt, remainingMs: 0 }
        }
        if (
          evalResult.sessionAuth?.invalidatedReason === 'clock_rollback_detected' ||
          evalResult.sessionAuth?.invalidatedReason === 'clock_rollback'
        ) {
          return { status: 'clock_rollback_detected', expiresAt: evalResult.expiresAt, remainingMs: 0 }
        }
        return { status: 'revoked', expiresAt: null, remainingMs: null }
      }
      case 'persistent_consent_prompt':
      default: {
        const settings = await this.getSettings().catch(() => null)
        if (settings?.websiteConsent === 'revoked') {
          return { status: 'revoked', expiresAt: null, remainingMs: null }
        }
        return { status: 'not_configured', expiresAt: null, remainingMs: null }
      }
    }
  }

  /**
   * Retrieve active classification rules
   */
  public async getClassificationRules(): Promise<ClassificationRule[]> {
    await this.initialize()
    return indexedDbStorageAdapter.query('classification_rules', {})
  }

  /**
   * Record or increment domain screen time in daily aggregates.
   * Adheres to sync queue contracts and idempotency rules.
   */
  public async recordDomainAggregate(params: {
    date: string
    domain: string
    durationDeltaSeconds: number
    category: ActivityCategory
    classification: ClassificationType
    browserLabel?: string
  }): Promise<DailyDomainAggregate> {
    if (params.durationDeltaSeconds <= 0) {
      // Nothing to record
      const existing = await this.findDomainAggregate(params.date, params.domain)
      if (existing) return existing
    }

    await this.initialize()
    const now = new Date().toISOString()
    const existing = await this.findDomainAggregate(
      params.date,
      params.domain,
      params.classification,
      params.category,
    )

    if (existing) {
      const newTotal = existing.totalSeconds + params.durationDeltaSeconds
      const updated = await indexedDbStorageAdapter.update('daily_domain_aggregates', existing.id, {
        totalSeconds: newTotal,
        version: existing.version + 1,
        syncStatus: 'pending_sync',
        updatedAt: now,
      })

      // Enqueue to offline sync queue
      try {
        await this.syncService.enqueueChange({
          entity: 'daily_domain_aggregates',
          entityId: existing.id,
          operation: 'update',
          userId: DEFAULT_USER_ID,
          deviceId: DEFAULT_DEVICE_ID,
          version: updated.version,
          payload: updated,
        })
      } catch (err) {
        console.warn('[Daybit Extension] Failed to enqueue aggregate update:', err)
      }

      return updated
    } else {
      const clsSlug = String(params.classification).replace(/[^a-z0-9]/gi, '_')
      const catSlug = String(params.category).replace(/[^a-z0-9]/gi, '_')
      const id = `dda_${params.date}_${params.domain.replace(/[^a-z0-9]/gi, '_')}_${clsSlug}_${catSlug}`
      const newRecord: DailyDomainAggregate = {
        id,
        userId: DEFAULT_USER_ID,
        deviceId: DEFAULT_DEVICE_ID,
        date: params.date,
        domain: params.domain,
        appName: params.browserLabel || `Browser (${this.browserType})`,
        category: params.category,
        classification: params.classification,
        totalSeconds: params.durationDeltaSeconds,
        syncStatus: 'pending_sync',
        version: 1,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }

      await indexedDbStorageAdapter.insert('daily_domain_aggregates', newRecord)

      // Enqueue to offline sync queue
      try {
        await this.syncService.enqueueChange({
          entity: 'daily_domain_aggregates',
          entityId: newRecord.id,
          operation: 'create',
          userId: DEFAULT_USER_ID,
          deviceId: DEFAULT_DEVICE_ID,
          version: newRecord.version,
          payload: newRecord,
        })
      } catch (err) {
        console.warn('[Daybit Extension] Failed to enqueue aggregate create:', err)
      }

      return newRecord
    }
  }

  private async findDomainAggregate(
    date: string,
    domain: string,
    classification?: ClassificationType,
    category?: ActivityCategory,
  ): Promise<DailyDomainAggregate | null> {
    const results = await indexedDbStorageAdapter.query('daily_domain_aggregates', {
      filter: {
        date,
        domain,
      },
    })
    if (classification !== undefined && category !== undefined) {
      return (
        results.find((r) => r.classification === classification && r.category === category) || null
      )
    }
    return results.length > 0 ? results[0] : null
  }

  /**
   * Persist detailed session record.
   * STRICT PRIVACY INVARIANT: Only executed in Detailed Mode!
   */
  public async persistDetailedSession(params: {
    sessionId: string
    domain: string
    startTime: string
    endTime: string
    durationSeconds: number
    category: ActivityCategory
    classification: ClassificationType
    url?: string | null
  }): Promise<ActivitySession | null> {
    const settings = await this.getSettings()
    if (settings.trackingDetailLevel !== 'detailed') {
      // Basic Mode Invariant: Granular session records forbidden
      return null
    }

    if (params.durationSeconds <= 0) {
      return null
    }

    const now = new Date().toISOString()
    const sessionRecord: ActivitySession = {
      id: params.sessionId,
      userId: DEFAULT_USER_ID,
      deviceId: DEFAULT_DEVICE_ID,
      browserInstallationId: this.installationId,
      source: 'browser_extension',
      sourceType: 'website',
      appName: `Browser (${this.browserType})`,
      domain: params.domain,
      startTime: params.startTime,
      endTime: params.endTime,
      durationSeconds: params.durationSeconds,
      detailLevel: 'detailed',
      windowTitle: null, // Zero page title snooping by default
      url: params.url || null, // Sanitized canonical URL when explicitly consented
      classification: params.classification,
      category: params.category,
      syncStatus: 'pending_sync',
      version: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }

    await indexedDbStorageAdapter.insert('activity_sessions', sessionRecord)

    // Enqueue to offline sync queue
    try {
      await this.syncService.enqueueChange({
        entity: 'activity_sessions',
        entityId: sessionRecord.id,
        operation: 'create',
        userId: DEFAULT_USER_ID,
        deviceId: DEFAULT_DEVICE_ID,
        version: sessionRecord.version,
        payload: sessionRecord,
      })
    } catch (err) {
      console.warn('[Daybit Extension] Failed to enqueue detailed session create:', err)
    }

    return sessionRecord
  }

  /**
   * Purpose-Built V4 Atomic Session Persistence (Option B)
   * @deprecated Runtime tracker and recovery must not invoke this method under NIRAV-LEGAL-001 v2.0.
   * Website duration is not tracked or persisted by the extension.
   * Retained for storage adapter interface backwards compatibility and database isolation tests.
   */
  public async commitSessionActivity(
    params: CommitSessionActivityParams
  ): Promise<CommitSessionActivityResult> {
    await this.initialize()
    if (isRevocationActive() && params.finalizationReason !== 'permission_revoked' && !params.isFinalized) {
      throw new Error('Website tracking has been revoked; cannot commit post-revocation activity')
    }
    if (!indexedDbStorageAdapter.commitSessionActivity) {
      throw new Error('IndexedDbStorageAdapter does not implement commitSessionActivity')
    }
    return indexedDbStorageAdapter.commitSessionActivity(params)
  }

  /**
   * Retrieve authoritative session watermark from IndexedDB.
   */
  public async getSessionWatermark(sessionId: string): Promise<SessionWatermark | null> {
    await this.initialize()
    return indexedDbStorageAdapter.getById('session_watermarks', sessionId)
  }

  /**
   * Cleans up legacy V4 recovery records directly without retrieving or inspecting payload.
   * Adheres strictly to owner-approved legacy V4 cleanup authorization:
   * Directly invokes browserStorage.local.remove(ACTIVE_SESSION_V4_KEY).
   * Never calls get() before or after removal.
   * Does NOT deserialize, parse, validate, inspect, log, copy, or reconstruct contents.
   * Does NOT delete, clear, or modify ACTIVE_SESSION_LEGACY_KEY, settings, consent, exclusions,
   * IndexedDB, or SQLite databases.
   *
   * Returns:
   * - 1 if removal succeeded (operation resolved successfully).
   * - 0 if removal failed (operation rejected).
   */
  public async recoverAbandonedSessions(): Promise<number> {
    return serializePersistenceOperation(async () => {
      try {
        // Directly invoke removal without retrieving or materializing payload
        await browserStorage.local.remove(ACTIVE_SESSION_V4_KEY)
        console.info('[Daybit Extension] Cleaned up legacy V4 recovery record directly without reading.')
        return 1
      } catch (err) {
        console.warn('[Daybit Extension] Error removing legacy V4 recovery key from storage:', err)
        return 0
      }
    })
  }

  /**
   * Retrieve today's domain observations (qualitative directory with zero duration).
   * Adheres strictly to NIRAV-LEGAL-001 v2.0: individual website duration is never calculated or reported.
   */
  public async getTodayMetrics(dateStr: string): Promise<{
    todayBrowserSeconds: number
    todayStudySeconds: number
    domains: Array<{
      domain: string
      totalSeconds: number
      category: string
      classification: string
      isStudy: boolean
    }>
  }> {
    await this.initialize()
    const rules = await this.getClassificationRules()

    let observedDomains: string[] = []
    try {
      const { nativeMessagingClient } = await import('./nativeClient.ts')
      await nativeMessagingClient.ensureRehydrated().catch(() => {})
      observedDomains = nativeMessagingClient.getCachedDomains()
    } catch {
      observedDomains = []
    }

    const domainList = observedDomains.map((domain) => {
      const isStudy = isStudyDomain(domain, rules)
      return {
        domain,
        totalSeconds: 0,
        category: isStudy ? 'Productivity' : 'Browsing',
        classification: 'Productive',
        isStudy,
      }
    })

    return {
      todayBrowserSeconds: 0,
      todayStudySeconds: 0,
      domains: domainList,
    }
  }

  /**
   * Count pending synchronization items
   */
  public async getPendingSyncCount(): Promise<number> {
    try {
      const pendingAggregates = await indexedDbStorageAdapter.getPendingSync('daily_domain_aggregates')
      const pendingSessions = await indexedDbStorageAdapter.getPendingSync('activity_sessions')
      return pendingAggregates.length + pendingSessions.length
    } catch {
      return 0
    }
  }
}

export const extensionStorageManager = ExtensionStorageManager.getInstance()
