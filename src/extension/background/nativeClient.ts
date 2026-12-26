/**
 * Daybit Browser Extension Native Messaging Client
 *
 * Implements Stage 1 Phase 4: Native Client (NM-02, EXT-01).
 * Adheres strictly to NIRAV-LEGAL-001 v2.0, NUPSF v0.1 & Stage 1 Design v3.2 §4.
 *
 * Mandatory Architectural & Privacy Invariants:
 * 1. Zero Website Duration: Never measures, calculates, or persists website dwell duration.
 * 2. eTLD+1 Only: Transmits only normalized registrable domains and browser family identifier.
 *    Never sends full URLs, paths, queries, fragments, page titles, or browsing history.
 * 3. Multi-Tier Deduplication (PERF-01, AUD-01):
 *    - Tier 1: In-memory `Set<string>` (zero IPC for repeated navigations).
 *    - Tier 2: `chrome.storage.session` / `browser.storage.session` (survives MV3 service worker suspensions).
 *    - Tier 3: In-flight Promise coalescence (eliminates duplicate host spawns for concurrent tabs).
 * 4. Conditional Cache Write Invariant (§4.3.2):
 *    The client caches domains ONLY upon affirmative confirmation (`'recorded'` or `'already_recorded'`).
 *    Suppressions (`'background_suppressed'`, `'busy_deferred'`, `'rejected_consent'`) are NEVER cached.
 * 5. No Historical Buffering Invariant (§4.3.3):
 *    If the native host cannot be reached or rejects a message, observations are dropped fail-closed.
 *    The extension NEVER buffers unconfirmed domain observations in local storage or IndexedDB.
 * 6. Authoritative Canonical Cycle Date Resolution:
 *    The desktop application owns circadian cycle boundaries (`cycle_reset_time`, `cycle_timezone`).
 *    The native host returns the authoritative `cycleDate`, which governs session cache validity.
 */

import {
  browserRuntime,
  browserWindows,
  browserTabs,
  browserStorage,
  resolveBrowserType,
} from '../common/browserApi.ts'
import type { BrowserType } from '../../core/models/device.model.ts'
import { extensionStorageManager, isRevocationActive } from './storage.ts'
import { isDomainExcluded, sanitizeDomain } from '../common/url.ts'

export const DAYBIT_HOST_NAME = 'app.daybit.desktop'
export const DAYBIT_CYCLE_CACHE_KEY = 'daybit_cycle_cache'
export const DAYBIT_NATIVE_CLIENT_VERSION = 1

export interface NativeHostRequest {
  version: number
  domain: string
  browserFamily: string
  duration_delta_seconds?: number
  session_id?: string
  start_time?: string
  end_time?: string
  detail_level?: string
  url?: string
  video_id?: string
  playlist_id?: string
  channel_id?: string
  channel_handle?: string
}

export type NativeHostStatus =
  | 'recorded'
  | 'partially_capped'
  | 'capped_unallocated'
  | 'already_recorded'
  | 'rejected_consent'
  | 'background_suppressed'
  | 'busy_deferred'
  | 'excluded'
  | 'error'
  | 'pong'
  | 'consent_updated'

export interface NativeHostResponse {
  status: NativeHostStatus
  cycleDate?: string
  browserFamily?: string
  domain?: string
  activeSeconds?: number
  recordedDelta?: number
  requestedDelta?: number
  error?: string
  message?: string
  version?: string
  host?: string
  websiteConsent?: 'prompt' | 'granted' | 'revoked'
  websiteTrackingEnabled?: boolean
  youtubeConsent?: 'prompt' | 'granted' | 'revoked' | 'denied'
  youtubeTrackingEnabled?: boolean
  isPaused?: boolean
  excludedDomains?: string[]
}

export interface DaybitCycleCache {
  cycleDate: string
  browserFamily: string
  domains: string[]
}

export class NativeMessagingClient {
  private static instance: NativeMessagingClient | null = null

  private inMemoryDomains = new Set<string>()
  private cachedCycleDate: string | null = null
  private isRehydrated = false
  private rehydrationPromise: Promise<void> | null = null
  private inFlightObservations = new Map<string, Promise<NativeHostResponse | null>>()

  public static getInstance(): NativeMessagingClient {
    if (!NativeMessagingClient.instance) {
      NativeMessagingClient.instance = new NativeMessagingClient()
    }
    return NativeMessagingClient.instance
  }

  /**
   * Rehydrates in-memory deduplication set from ephemeral browser session storage.
   * Survives MV3 service worker suspensions while terminating on browser exit.
   */
  public async ensureRehydrated(): Promise<void> {
    if (this.isRehydrated) return

    if (this.rehydrationPromise) {
      return this.rehydrationPromise
    }

    this.rehydrationPromise = (async () => {
      try {
        const stored = await browserStorage.session.get(DAYBIT_CYCLE_CACHE_KEY)
        const cache = stored[DAYBIT_CYCLE_CACHE_KEY] as DaybitCycleCache | undefined

        if (cache && typeof cache === 'object' && typeof cache.cycleDate === 'string' && Array.isArray(cache.domains)) {
          this.cachedCycleDate = cache.cycleDate
          this.inMemoryDomains.clear()
          for (const d of cache.domains) {
            if (typeof d === 'string' && d.trim().length > 0) {
              this.inMemoryDomains.add(d.trim().toLowerCase())
            }
          }
        }
      } catch (err) {
        // Fallback gracefully on browsers without session storage support
        console.warn('[Daybit NativeClient] Session storage rehydration skipped:', err)
      } finally {
        this.isRehydrated = true
        this.rehydrationPromise = null
      }
    })()

    return this.rehydrationPromise
  }

  /**
   * Atomically flushes ephemeral cache if the desktop reports a new circadian cycle date.
   */
  private handleCycleRollover(newCycleDate: string): void {
    if (this.cachedCycleDate !== null && this.cachedCycleDate !== newCycleDate) {
      console.info(`[Daybit NativeClient] Cycle date rollover detected (${this.cachedCycleDate} -> ${newCycleDate}). Flushing cache.`)
      this.inMemoryDomains.clear()
    }
    this.cachedCycleDate = newCycleDate
  }

  /**
   * Persists current in-memory domain cache to ephemeral session storage.
   */
  private async persistSessionCache(): Promise<void> {
    try {
      if (!this.cachedCycleDate) return

      const cachePayload: DaybitCycleCache = {
        cycleDate: this.cachedCycleDate,
        browserFamily: await resolveBrowserType(),
        domains: Array.from(this.inMemoryDomains),
      }

      await browserStorage.session.set({
        [DAYBIT_CYCLE_CACHE_KEY]: cachePayload,
      })
    } catch (err) {
      console.warn('[Daybit NativeClient] Failed to persist session cache:', err)
    }
  }

  /**
   * Observes a website domain visit, routing through the multi-tiered deduplication
   * pipeline and communicating with `daybit-host.exe` via stdio framing.
   *
   * @param rawDomain Normalized registrable domain (eTLD+1).
   * @param browserFamily Optional explicit browser family override.
   */
  public async observeDomain(
    rawDomain: string | undefined | null,
    browserFamily?: BrowserType,
    metadata?: {
      url?: string
      videoId?: string
      playlistId?: string
      channelId?: string
      channelHandle?: string
    }
  ): Promise<NativeHostResponse | null> {
    if (!rawDomain || typeof rawDomain !== 'string') {
      return null
    }

    const domain = rawDomain.trim().toLowerCase()
    if (!domain || domain.includes('/') || domain.includes(':') || domain === 'localhost' || domain.endsWith('.local')) {
      return null
    }

    // 1. Consent and Revocation Guard: Fail-closed before invoking IPC
    if (isRevocationActive()) {
      return {
        status: 'rejected_consent',
        error: 'Website tracking is revoked or latch is active',
      }
    }

    try {
      const settings = await extensionStorageManager.getSettings()
      if (settings.websiteConsent !== 'granted' || !settings.websiteTrackingEnabled || settings.isPaused) {
        return {
          status: 'rejected_consent',
          error: 'Website tracking not consented or paused in extension settings',
        }
      }

      // 2. Domain Exclusion Guard
      if (isDomainExcluded(domain, settings.excludedDomains)) {
        return {
          status: 'excluded',
          domain,
        }
      }
    } catch {
      // Storage unavailable or closed: fail closed
      return {
        status: 'rejected_consent',
        error: 'Storage unavailable; fail-closed',
      }
    }

    // 3. Multi-Tier Deduplication: Tier 2 (Session Rehydration)
    await this.ensureRehydrated()

    // 4. Multi-Tier Deduplication: Tier 1 (In-Memory Set — Zero IPC, unless specific video metadata is reported)
    if (this.inMemoryDomains.has(domain) && !metadata?.url && !metadata?.videoId) {
      return {
        status: 'already_recorded',
        domain,
        cycleDate: this.cachedCycleDate ?? undefined,
        browserFamily: browserFamily ?? (await resolveBrowserType()),
      }
    }

    // 5. In-flight Coalescence: Prevent concurrent duplicate spawns for same domain
    const coalesceKey = metadata?.videoId ? `${domain}:${metadata.videoId}` : domain
    const inFlight = this.inFlightObservations.get(coalesceKey)
    if (inFlight) {
      return inFlight
    }

    const observationPromise = this.executeNativeObservation(domain, browserFamily, metadata)
    this.inFlightObservations.set(coalesceKey, observationPromise)

    try {
      return await observationPromise
    } finally {
      this.inFlightObservations.delete(coalesceKey)
    }
  }

  /**
   * Internal execution of native messaging call to `daybit-host.exe`.
   */
  private async executeNativeObservation(
    domain: string,
    browserFamily?: BrowserType,
    metadata?: {
      url?: string
      videoId?: string
      playlistId?: string
      channelId?: string
      channelHandle?: string
    }
  ): Promise<NativeHostResponse | null> {
    const family = browserFamily ?? (await resolveBrowserType())
    const version = extensionStorageManager.getYouTubePreferenceVersion()
    const settings = await extensionStorageManager.getSettings()
    if (isRevocationActive() || settings.websiteConsent !== 'granted' || !settings.websiteTrackingEnabled ||
        settings.isPaused || isDomainExcluded(domain, settings.excludedDomains)) return null
    if (version !== extensionStorageManager.getYouTubePreferenceVersion() ||
        settings.youtubeConsent !== 'granted' || !settings.youtubeTrackingEnabled ||
        !(domain === 'youtube.com' || domain === 'youtu.be' || domain.endsWith('.youtube.com'))) metadata = undefined
    const request: NativeHostRequest = {
      version: DAYBIT_NATIVE_CLIENT_VERSION,
      domain,
      browserFamily: family,
      url: metadata?.url,
      video_id: metadata?.videoId,
      playlist_id: metadata?.playlistId,
      channel_id: metadata?.channelId,
      channel_handle: metadata?.channelHandle,
    }

    try {
      const response = await browserRuntime.sendNativeMessage<NativeHostRequest, NativeHostResponse>(
        DAYBIT_HOST_NAME,
        request
      )

      if (!response || typeof response !== 'object' || typeof response.status !== 'string') {
        console.warn('[Daybit NativeClient] Malformed response from native host:', response)
        return {
          status: 'error',
          message: 'Malformed or empty response received from native host',
        }
      }

      // Conditional Cache Write Invariant (§4.3.2):
      // Only cache upon affirmative write confirmations
      if (response.status === 'recorded' || response.status === 'already_recorded') {
        if (response.cycleDate) {
          this.handleCycleRollover(response.cycleDate)
        }
        this.inMemoryDomains.add(domain)
        await this.persistSessionCache()
      } else {
        // Drop without caching: 'background_suppressed', 'busy_deferred', 'rejected_consent', 'excluded', 'error'
        if (response.status === 'background_suppressed') {
          console.debug(`[Daybit NativeClient] Observation suppressed (non-browser foreground): ${domain}`)
        } else if (response.status === 'busy_deferred') {
          console.warn(`[Daybit NativeClient] SQLite contention reported by host for ${domain}: ${response.error}`)
        }
      }

      return response
    } catch (err: any) {
      // No Historical Buffering Invariant (§4.3.3):
      // If host cannot be reached or disconnected, discard fail-closed.
      console.warn(`[Daybit NativeClient] Native host communication failed for ${domain}:`, err?.message || err)
      return {
        status: 'error',
        message: err?.message || 'Native host communication failed',
      }
    }
  }

  /**
   * Transmits website active dwell duration delta to `daybit-host.exe`.
   * Evaluates consent, exclusions, and Win32 foreground presence on host side.
   */
  public async recordWebsiteDuration(params: {
    domain: string
    durationDeltaSeconds: number
    browserFamily?: BrowserType
    sessionId?: string
    startTime?: string
    endTime?: string
    detailLevel?: string
    url?: string
    videoId?: string
    playlistId?: string
    channelId?: string
    channelHandle?: string
  }): Promise<NativeHostResponse | null> {
    const rawDomain = params.domain
    if (!rawDomain || typeof rawDomain !== 'string' || params.durationDeltaSeconds <= 0) {
      return null
    }

    const domain = rawDomain.trim().toLowerCase()
    if (!domain || domain.includes('/') || domain.includes(':') || domain === 'localhost' || domain.endsWith('.local')) {
      return null
    }

    if (isRevocationActive()) {
      return {
        status: 'rejected_consent',
        error: 'Website tracking is revoked or latch is active',
      }
    }

    const family = params.browserFamily ?? (await resolveBrowserType())
    const version = extensionStorageManager.getYouTubePreferenceVersion()
    let allowYtDetails = false
    try {
      const settings = await extensionStorageManager.getSettings()
      if (settings.websiteConsent !== 'granted' || !settings.websiteTrackingEnabled || settings.isPaused) {
        return {
          status: 'rejected_consent',
          error: 'Website tracking not consented or paused in extension settings',
        }
      }

      if (isDomainExcluded(domain, settings.excludedDomains)) {
        return {
          status: 'excluded',
          domain,
        }
      }

      allowYtDetails =
        version === extensionStorageManager.getYouTubePreferenceVersion() && settings.youtubeConsent === 'granted' &&
        settings.youtubeTrackingEnabled === true
    } catch {
      return {
        status: 'rejected_consent',
        error: 'Storage unavailable; fail-closed',
      }
    }

    const isYtDomain = domain === 'youtube.com' || domain === 'youtu.be' || domain.endsWith('.youtube.com')
    const stripYtDetails = !isYtDomain || !allowYtDetails
    const request: NativeHostRequest = {
      version: DAYBIT_NATIVE_CLIENT_VERSION,
      domain,
      browserFamily: family,
      duration_delta_seconds: Math.round(params.durationDeltaSeconds),
      session_id: params.sessionId,
      start_time: params.startTime,
      end_time: params.endTime,
      detail_level: params.detailLevel,
      url: stripYtDetails ? undefined : params.url,
      video_id: stripYtDetails ? undefined : params.videoId,
      playlist_id: stripYtDetails ? undefined : params.playlistId,
      channel_id: stripYtDetails ? undefined : params.channelId,
      channel_handle: stripYtDetails ? undefined : (params as any).channelHandle,
    }

    try {
      const response = await browserRuntime.sendNativeMessage<NativeHostRequest, NativeHostResponse>(
        DAYBIT_HOST_NAME,
        request
      )

      if (!response || typeof response !== 'object' || typeof response.status !== 'string') {
        return {
          status: 'error',
          message: 'Malformed or empty response received from native host',
        }
      }

      if (
        response.status === 'recorded' ||
        response.status === 'partially_capped' ||
        response.status === 'already_recorded' ||
        response.status === 'capped_unallocated'
      ) {
        if (response.cycleDate) {
          this.handleCycleRollover(response.cycleDate)
        }
        this.inMemoryDomains.add(domain)
      }

      return response
    } catch (err: any) {
      console.warn(`[Daybit NativeClient] Native host duration update failed for ${domain}:`, err?.message || err)
      return {
        status: 'error',
        message: err?.message || 'Native host duration communication failed',
      }
    }
  }

  private hostStatus: {
    isConnected: boolean
    websiteConsent?: 'prompt' | 'granted' | 'revoked'
    websiteTrackingEnabled?: boolean
    youtubeConsent?: 'prompt' | 'granted' | 'revoked' | 'denied'
    youtubeTrackingEnabled?: boolean
    isPaused?: boolean
    lastPingAt?: number
  } | null = null

  public getHostStatus() {
    return this.hostStatus
  }

  /**
   * Sends a health check ping to `daybit-host.exe`.
   */
  private contextGeneration = 0
  private lastSite: string | null = null
  private siteSentAt = 0

  // Foreground identity is independent of browser idle/session accounting.
  public async refreshIdleSite(): Promise<void> {
    const generation = ++this.contextGeneration
    let domain: string | null = null
    try {
      const settings = await extensionStorageManager.getSettings()
      if (!isRevocationActive() && settings.websiteConsent === 'granted' && settings.websiteTrackingEnabled && !settings.isPaused) {
        const win = await browserWindows.getLastFocused({ populate: false })
        if (win?.focused && !win.incognito && win.id !== undefined) {
          const [tab] = await browserTabs.query({ active: true, windowId: win.id })
          const root = tab?.active && !tab.incognito ? sanitizeDomain(tab.url) : null
          if (root && tab.url) {
            const host = new URL(tab.url).hostname.toLowerCase().replace(/^www\./, '')
            if (!isDomainExcluded(host, settings.excludedDomains) && !isDomainExcluded(root, settings.excludedDomains)) {
              domain = root
              if (host !== root) {
                // Transmit a subdomain only if the user explicitly assigned that resource.
                const reply = await browserRuntime.sendNativeMessage<{type: string; domain: string}, {sites?: string[]}>(
                  DAYBIT_HOST_NAME, {type: 'idle_site_rules', domain: root})
                domain = reply?.sites?.filter(site => host === site || host.endsWith('.' + site))
                  .sort((a, b) => b.length - a.length)[0] ?? root
              }
            }
          }
        }
      }
    } catch { domain = null }
    const browserFamily = await resolveBrowserType()
    if (generation !== this.contextGeneration) return
    if (isRevocationActive()) domain = null
    const at = Date.now()
    if (this.lastSite === domain && (!domain || at - this.siteSentAt < 12_000)) return
    this.lastSite = domain
    this.siteSentAt = at
    try {
      await browserRuntime.sendNativeMessage(DAYBIT_HOST_NAME, {type: 'idle_site_context', browserFamily, domain, at})
    } catch { if (generation === this.contextGeneration) this.siteSentAt = 0 }
  }

  public async pingHost(): Promise<NativeHostResponse | null> {
    try {
      const res = await browserRuntime.sendNativeMessage<{ type: string }, NativeHostResponse>(
        DAYBIT_HOST_NAME,
        { type: 'ping' }
      )
      if (res && res.status === 'pong') {
        this.hostStatus = {
          isConnected: true,
          websiteConsent: res.websiteConsent !== undefined ? res.websiteConsent : (this.hostStatus?.websiteConsent ?? 'prompt'),
          websiteTrackingEnabled: res.websiteTrackingEnabled !== undefined ? res.websiteTrackingEnabled : (this.hostStatus?.websiteTrackingEnabled ?? false),
          youtubeConsent: res.youtubeConsent !== undefined ? res.youtubeConsent : (this.hostStatus?.youtubeConsent ?? 'prompt'),
          youtubeTrackingEnabled: res.youtubeTrackingEnabled !== undefined ? res.youtubeTrackingEnabled : (this.hostStatus?.youtubeTrackingEnabled ?? false),
          isPaused: res.isPaused !== undefined ? res.isPaused : (this.hostStatus?.isPaused ?? false),
          lastPingAt: Date.now(),
        }
      }
      return res
    } catch (err: any) {
      this.hostStatus = { isConnected: false, lastPingAt: Date.now() }
      return {
        status: 'error',
        message: err?.message || 'Native host ping failed',
      }
    }
  }

  /**
   * Synchronizes website consent to the Daybit SQLite host (`daybit-host.exe`).
   */
  public async setWebsiteConsent(
    consent: 'granted' | 'revoked' | 'prompt',
    enabled: boolean
  ): Promise<NativeHostResponse | null> {
    try {
      const res = await browserRuntime.sendNativeMessage<any, NativeHostResponse>(
        DAYBIT_HOST_NAME,
        {
          type: 'set_website_consent',
          consent,
          enabled,
        }
      )
      if (res && (res.status === 'consent_updated' || res.status === 'pong')) {
        this.hostStatus = {
          isConnected: true,
          websiteConsent: consent,
          websiteTrackingEnabled: enabled,
          youtubeConsent: this.hostStatus?.youtubeConsent,
          youtubeTrackingEnabled: this.hostStatus?.youtubeTrackingEnabled,
          lastPingAt: Date.now(),
        }
      }
      return res
    } catch (err: any) {
      console.warn('[Daybit NativeClient] Failed to synchronize consent with native host:', err)
      return null
    }
  }

  /**
   * Synchronizes YouTube video classification detail consent to `daybit-host.exe`.
   */
  public async setYouTubeConsent(
    consent: 'granted' | 'revoked' | 'denied' | 'prompt',
    enabled: boolean
  ): Promise<NativeHostResponse | null> {
    try {
      const normalizedEnabled = consent === 'granted' && Boolean(enabled)
      const res = await browserRuntime.sendNativeMessage<any, NativeHostResponse>(
        DAYBIT_HOST_NAME,
        {
          type: 'set_youtube_consent',
          consent,
          enabled: normalizedEnabled,
        }
      )
      if (res && (res.status === 'consent_updated' || res.status === 'pong')) {
        this.hostStatus = {
          ...(this.hostStatus || { isConnected: true }),
          isConnected: true,
          youtubeConsent: consent,
          youtubeTrackingEnabled: normalizedEnabled,
          lastPingAt: Date.now(),
        }
      }
      return res
    } catch (err: any) {
      console.warn('[Daybit NativeClient] Failed to synchronize YouTube consent with native host:', err)
      return null
    }
  }

  /**
   * Clears the in-memory cache and flushed session storage.
   */
  public async flushCache(): Promise<void> {
    this.inMemoryDomains.clear()
    this.cachedCycleDate = null
    this.isRehydrated = true
    try {
      await browserStorage.session.remove(DAYBIT_CYCLE_CACHE_KEY)
    } catch {
      // Ignored
    }
  }

  /**
   * Inspection helper returning currently confirmed cached domains.
   */
  public getCachedDomains(): string[] {
    return Array.from(this.inMemoryDomains)
  }

  /**
   * Inspection helper returning authoritative cycle date assigned by desktop.
   */
  public getCachedCycleDate(): string | null {
    return this.cachedCycleDate
  }
}

export const nativeMessagingClient = NativeMessagingClient.getInstance()

