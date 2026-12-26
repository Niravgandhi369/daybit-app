import type { ISettingsService } from '../contracts/ISettingsService'
import type { TrackingSettings, TrackingDetailLevel, ConsentGrantStatus } from '../../models'
import { getStoredItem, setStoredItem, removeStoredItem } from '../../utils/storage'
import { storageAdapter } from '../storage/storageRegistry'
import { DesktopBridge } from '../../desktop/desktopBridge'
import { dataModeService } from '../dataModeService'

const defaultSettings: TrackingSettings = {
  id: 'set-default',
  userId: 'usr-local-demo',
  deviceId: 'dev-desktop-local',
  appConsent: 'prompt',
  websiteConsent: 'prompt',
  idleConsent: 'prompt',
  appTrackingEnabled: false,
  websiteTrackingEnabled: false,
  idleDetectionEnabled: false,
  idleThresholdMinutes: 5,
  askWhenReturning: true,
  focusRemindersEnabled: false,
  trackingDetailLevel: 'basic',
  isPaused: false,
  pauseUntil: null,
  excludedApps: ['1Password', 'Messages'],
  excludedDomains: ['bank.example.com'],
  localRetentionDays: 90,
  tombstoneRetentionDays: 30,
  cloudSyncEnabled: false,
  encryptAtRest: true,
  cycleResetTime: '00:00',
  cycleTimezone: 'auto',
  cycleConfigurationVersion: 1,
  weekStartDay: 'monday',
  launchOnWindowsStartup: false,
  focusGoalMinutes: 300,
  continuousFocusTargetMinutes: 90,
  syncStatus: 'local_only',
  version: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function sanitizeConsent(status: unknown): ConsentGrantStatus {
  if (status === 'granted' || status === 'revoked' || status === 'prompt') {
    return status
  }
  return 'prompt'
}

function sanitizeTrackingSettings(raw: TrackingSettings): TrackingSettings {
  const appConsent = sanitizeConsent(raw.appConsent)
  const websiteConsent = sanitizeConsent(raw.websiteConsent)
  const idleConsent = sanitizeConsent(raw.idleConsent)

  return {
    ...raw,
    appConsent,
    websiteConsent,
    idleConsent,
    appTrackingEnabled: appConsent === 'granted' ? Boolean(raw.appTrackingEnabled) : false,
    websiteTrackingEnabled: websiteConsent === 'granted' ? Boolean(raw.websiteTrackingEnabled) : false,
    idleDetectionEnabled: idleConsent === 'granted' ? Boolean(raw.idleDetectionEnabled) : false,
    launchOnWindowsStartup: raw.launchOnWindowsStartup === true,
  }
}

export class MockSettingsService implements ISettingsService {
  private listeners: Array<() => void> = []
  private cachedSettings: TrackingSettings | null = null
  private initPromise: Promise<void> | null = null

  constructor() {
    // Non-blocking background hydration
    this.initialize().catch(() => {})

    // Subscribe to DataMode switches to ensure isolated mode settings are loaded
    dataModeService.subscribe(() => {
      this.cachedSettings = null
      this.initPromise = null
      this.initialize().then(() => this.notify()).catch(() => {})
    })
  }

  private getStorageKey(): string {
    return dataModeService.isDemoMode() ? 'settings-demo' : 'settings'
  }

  public async initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise

    this.initPromise = (async () => {
      try {
        await storageAdapter.initialize()

        // Check for any unconfirmed revocation marker from prior session (F-02, F-05)
        const pendingRevocation = getStoredItem<any>('daybit-unconfirmed-revocation', null)
        if (pendingRevocation && pendingRevocation.patch) {
          console.warn('[Daybit Settings] Enforcing pending unconfirmed revocation on startup.')
          try {
            await storageAdapter.applySettingsPatch(pendingRevocation.patch)
            removeStoredItem('daybit-unconfirmed-revocation')
          } catch {
            // Storage still rejecting: keep in-memory cached state fail-closed
          }
          this.cachedSettings = sanitizeTrackingSettings({
            ...defaultSettings,
            ...pendingRevocation.patch,
            appTrackingEnabled: false,
            websiteTrackingEnabled: false,
            idleDetectionEnabled: false,
          })
          setStoredItem(this.getStorageKey(), this.cachedSettings)
          this.notify()
          return
        }

        if (this.cachedSettings === null) {
          const rows = await storageAdapter.query('tracking_settings', { limit: 1 })
          if (rows && rows.length > 0) {
            // Existing installation: preserve user's settings and sanitize consent invariants
            this.cachedSettings = sanitizeTrackingSettings(rows[0])
            setStoredItem(this.getStorageKey(), this.cachedSettings)
            this.notify()
            return
          }

          // Migrate legacy localStorage data if available, or seed default settings (tracking OFF by default)
          const stored = getStoredItem<TrackingSettings | null>(this.getStorageKey(), null)
          const toPersist: TrackingSettings = stored
            ? sanitizeTrackingSettings({ ...defaultSettings, ...stored })
            : defaultSettings
          await storageAdapter.insert('tracking_settings', toPersist).catch(() => {})
          this.cachedSettings = toPersist
          this.notify()
        }
      } catch (err) {
        console.warn('SettingsService initialize fallback:', err)
        if (!this.cachedSettings) {
          const stored = getStoredItem<TrackingSettings>(this.getStorageKey(), defaultSettings)
          this.cachedSettings = sanitizeTrackingSettings(stored)
        }
      }
    })()

    return this.initPromise
  }

  subscribe(listener: () => void): () => void {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  private notify(): void {
    this.listeners.forEach((l) => l())
  }

  getSettings(): TrackingSettings {
    if (this.cachedSettings) {
      return this.cachedSettings
    }
    const stored = getStoredItem<TrackingSettings>(this.getStorageKey(), defaultSettings)
    return sanitizeTrackingSettings(stored)
  }

  async updateSettingsAsync(patch: Partial<TrackingSettings>): Promise<TrackingSettings> {
    const current = this.getSettings()

    // Determine target consent values
    const appConsent = sanitizeConsent('appConsent' in patch ? patch.appConsent : current.appConsent)
    const websiteConsent = sanitizeConsent('websiteConsent' in patch ? patch.websiteConsent : current.websiteConsent)
    const idleConsent = sanitizeConsent('idleConsent' in patch ? patch.idleConsent : current.idleConsent)

    // Enforce consent invariants: tracking CANNOT be enabled unless consent is explicitly 'granted'
    let appTrackingEnabled = patch.appTrackingEnabled !== undefined
      ? Boolean(patch.appTrackingEnabled)
      : current.appTrackingEnabled
    let websiteTrackingEnabled = patch.websiteTrackingEnabled !== undefined
      ? Boolean(patch.websiteTrackingEnabled)
      : current.websiteTrackingEnabled
    let idleDetectionEnabled = patch.idleDetectionEnabled !== undefined
      ? Boolean(patch.idleDetectionEnabled)
      : current.idleDetectionEnabled

    if (appConsent !== 'granted') {
      appTrackingEnabled = false
    }
    if (websiteConsent !== 'granted') {
      websiteTrackingEnabled = false
    }
    if (idleConsent !== 'granted') {
      idleDetectionEnabled = false
    }

    // Immediate collection cutoff signal: if app tracking is revoked/disabled, pause native tracker immediately
    if (appConsent !== 'granted' || !appTrackingEnabled) {
      DesktopBridge.getInstance().pauseTracker().catch(() => {})
    }

    const sanitizedPatch: Partial<TrackingSettings> = {
      ...patch,
      appConsent,
      websiteConsent,
      idleConsent,
      appTrackingEnabled,
      websiteTrackingEnabled,
      idleDetectionEnabled,
    }

    try {
      await storageAdapter.applySettingsPatch(sanitizedPatch)
    } catch (err) {
      console.warn('Failed to persist settings patch to storageAdapter:', err)
      // Check if this was an attempt to enable/grant any category (F-03: includes idle)
      const isEnabling =
        (patch.appTrackingEnabled && appConsent === 'granted') ||
        (patch.websiteTrackingEnabled && websiteConsent === 'granted') ||
        (patch.idleDetectionEnabled && idleConsent === 'granted') ||
        patch.appConsent === 'granted' ||
        patch.websiteConsent === 'granted' ||
        patch.idleConsent === 'granted'

      if (isEnabling) {
        DesktopBridge.getInstance().pauseTracker().catch(() => {})
        const safeFallback: TrackingSettings = {
          ...current,
          appConsent: 'prompt',
          websiteConsent: 'prompt',
          idleConsent: 'prompt',
          appTrackingEnabled: false,
          websiteTrackingEnabled: false,
          idleDetectionEnabled: false,
          updatedAt: new Date().toISOString(),
          version: current.version + 1,
        }
        this.cachedSettings = safeFallback
        setStoredItem(this.getStorageKey(), safeFallback)
        this.notify()
        throw new Error('Settings persistence failed. Tracking remains disabled for privacy.')
      }

      // If attempting to revoke consent or disable tracking and persistence fails (F-02):
      const isRevoking =
        ('appConsent' in patch && patch.appConsent !== 'granted') ||
        ('websiteConsent' in patch && patch.websiteConsent !== 'granted') ||
        ('idleConsent' in patch && patch.idleConsent !== 'granted') ||
        patch.appTrackingEnabled === false ||
        patch.websiteTrackingEnabled === false ||
        patch.idleDetectionEnabled === false

      if (isRevoking) {
        // Enforce immediate in-memory cutoff: collection MUST NOT continue
        DesktopBridge.getInstance().pauseTracker().catch(() => {})
        const haltedFallback: TrackingSettings = {
          ...current,
          ...sanitizedPatch,
          appTrackingEnabled: false,
          websiteTrackingEnabled: false,
          idleDetectionEnabled: false,
          updatedAt: new Date().toISOString(),
          version: current.version + 1,
        }
        this.cachedSettings = haltedFallback
        setStoredItem(this.getStorageKey(), haltedFallback)
        // Record pending unconfirmed revocation marker so relaunch forces SQLite to revoked (F-02, F-05)
        setStoredItem('daybit-unconfirmed-revocation', {
          timestamp: new Date().toISOString(),
          patch: sanitizedPatch,
        })
        this.notify()
        throw new Error('Revocation persistence failed. Tracking has been halted for this session, but settings could not be saved to disk.')
      }

      throw new Error(`Failed to persist settings patch: ${err}`)
    }

    // Clear any pending unconfirmed revocation marker on successful persistence
    removeStoredItem('daybit-unconfirmed-revocation')

    const updated: TrackingSettings = {
      ...current,
      ...sanitizedPatch,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    this.cachedSettings = updated
    setStoredItem(this.getStorageKey(), updated)
    if (typeof window !== 'undefined') {
      const soundKey = dataModeService.isDemoMode() ? 'daybit-alarm-sound-demo' : 'daybit-alarm-sound'
      const volKey = dataModeService.isDemoMode() ? 'daybit-alarm-volume-demo' : 'daybit-alarm-volume'
      if (updated.alarmSound) {
        localStorage.setItem(soundKey, updated.alarmSound)
      }
      if (typeof updated.alarmVolume === 'number' && Number.isFinite(updated.alarmVolume)) {
        localStorage.setItem(volKey, String(Math.min(1, Math.max(0, updated.alarmVolume))))
      }
    }
    this.notify()
    return updated
  }

  publishCommittedCycleSettings(patch: Pick<TrackingSettings, 'cycleResetTime' | 'cycleTimezone' | 'cycleConfigurationVersion' | 'weekStartDay' | 'updatedAt' | 'version'>): void {
    this.cachedSettings = { ...this.getSettings(), ...patch }
    setStoredItem(this.getStorageKey(), this.cachedSettings)
    this.notify()
  }

  updateSettings(patch: Partial<TrackingSettings>): TrackingSettings {
    const current = this.getSettings()

    // Determine target consent values
    const appConsent = sanitizeConsent('appConsent' in patch ? patch.appConsent : current.appConsent)
    const websiteConsent = sanitizeConsent('websiteConsent' in patch ? patch.websiteConsent : current.websiteConsent)
    const idleConsent = sanitizeConsent('idleConsent' in patch ? patch.idleConsent : current.idleConsent)

    let appTrackingEnabled = patch.appTrackingEnabled !== undefined
      ? Boolean(patch.appTrackingEnabled)
      : current.appTrackingEnabled
    let websiteTrackingEnabled = patch.websiteTrackingEnabled !== undefined
      ? Boolean(patch.websiteTrackingEnabled)
      : current.websiteTrackingEnabled
    let idleDetectionEnabled = patch.idleDetectionEnabled !== undefined
      ? Boolean(patch.idleDetectionEnabled)
      : current.idleDetectionEnabled

    if (appConsent !== 'granted') {
      appTrackingEnabled = false
    }
    if (websiteConsent !== 'granted') {
      websiteTrackingEnabled = false
    }
    if (idleConsent !== 'granted') {
      idleDetectionEnabled = false
    }

    // Immediate collection cutoff signal: pause native tracker synchronously
    if (appConsent !== 'granted' || !appTrackingEnabled) {
      DesktopBridge.getInstance().pauseTracker().catch(() => {})
    }

    const updated: TrackingSettings = {
      ...current,
      ...patch,
      appConsent,
      websiteConsent,
      idleConsent,
      appTrackingEnabled,
      websiteTrackingEnabled,
      idleDetectionEnabled,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    this.cachedSettings = updated
    setStoredItem(this.getStorageKey(), updated)
    if (typeof window !== 'undefined') {
      const soundKey = dataModeService.isDemoMode() ? 'daybit-alarm-sound-demo' : 'daybit-alarm-sound'
      const volKey = dataModeService.isDemoMode() ? 'daybit-alarm-volume-demo' : 'daybit-alarm-volume'
      if (updated.alarmSound) {
        localStorage.setItem(soundKey, updated.alarmSound)
      }
      if (typeof updated.alarmVolume === 'number' && Number.isFinite(updated.alarmVolume)) {
        localStorage.setItem(volKey, String(Math.min(1, Math.max(0, updated.alarmVolume))))
      }
    }

    // Fire off async persistence with fail-closed guarantee
    this.updateSettingsAsync(patch).catch(() => {})

    this.notify()
    return updated
  }

  setAppConsent(status: ConsentGrantStatus): void {
    const current = this.getSettings()
    const patch: Partial<TrackingSettings> = { appConsent: status }
    if (status !== 'granted') {
      patch.appTrackingEnabled = false
    }
    this.updateSettings(patch)
  }

  setWebsiteConsent(status: ConsentGrantStatus): void {
    const current = this.getSettings()
    const patch: Partial<TrackingSettings> = { websiteConsent: status }
    if (status !== 'granted') {
      patch.websiteTrackingEnabled = false
    }
    this.updateSettings(patch)
  }

  setIdleConsent(status: ConsentGrantStatus): void {
    const current = this.getSettings()
    const patch: Partial<TrackingSettings> = { idleConsent: status }
    if (status !== 'granted') {
      patch.idleDetectionEnabled = false
    }
    this.updateSettings(patch)
  }

  setAppTracking(enabled: boolean): void {
    const current = this.getSettings()
    if (enabled && current.appConsent !== 'granted') {
      return
    }
    this.updateSettings({ appTrackingEnabled: enabled })
  }

  setWebsiteTracking(enabled: boolean): void {
    const current = this.getSettings()
    if (enabled && current.websiteConsent !== 'granted') {
      return
    }
    this.updateSettings({ websiteTrackingEnabled: enabled })
  }

  setIdleDetection(enabled: boolean): void {
    const current = this.getSettings()
    if (enabled && current.idleConsent !== 'granted') {
      return
    }
    this.updateSettings({ idleDetectionEnabled: enabled })
  }

  setDetailLevel(level: TrackingDetailLevel): void {
    this.updateSettings({ trackingDetailLevel: level })
  }

  setPause(isPaused: boolean, pauseUntil?: string | null): void {
    this.updateSettings({ isPaused, pauseUntil: pauseUntil ?? null })
  }

  addExcludedApp(appName: string, _purgeExistingHistory?: boolean): void {
    const current = this.getSettings()
    const clean = appName.trim()
    if (!clean) return
    const exists = current.excludedApps.some((a) => a.toLowerCase() === clean.toLowerCase())
    if (!exists) {
      this.updateSettings({ excludedApps: [...current.excludedApps, clean] })
    }
  }

  removeExcludedApp(appName: string): void {
    const current = this.getSettings()
    const clean = appName.trim().toLowerCase()
    this.updateSettings({
      excludedApps: current.excludedApps.filter((a) => a.toLowerCase() !== clean),
    })
  }

  addExcludedDomain(domain: string, _purgeExistingHistory?: boolean): void {
    const current = this.getSettings()
    const clean = domain.trim().toLowerCase()
    if (!clean) return
    const exists = current.excludedDomains.some((d) => d.toLowerCase() === clean)
    if (!exists) {
      this.updateSettings({ excludedDomains: [...current.excludedDomains, clean] })
    }
  }

  removeExcludedDomain(domain: string): void {
    const current = this.getSettings()
    const clean = domain.trim().toLowerCase()
    this.updateSettings({
      excludedDomains: current.excludedDomains.filter((d) => d.toLowerCase() !== clean),
    })
  }

  async purgeTombstones(_olderThanDays?: number): Promise<number> {
    // In mock storage, purge tombstones across mock entities and return count
    return 0
  }

  async purgeAllData(): Promise<void> {
    this.cachedSettings = { ...defaultSettings, updatedAt: new Date().toISOString() }
    removeStoredItem('settings')
    removeStoredItem('settings-demo')
    removeStoredItem('theme')
    removeStoredItem('sidebar-collapsed')
    removeStoredItem('tracking-sessions')
    removeStoredItem('tracking-idle-sessions')
    removeStoredItem('study-sessions')
    removeStoredItem('study-resources')
    removeStoredItem('saved-reports')
    removeStoredItem('daybit-unconfirmed-revocation')

    if (storageAdapter.purgeAllUserData) {
      await storageAdapter.purgeAllUserData()
    }
    await storageAdapter.applySettingsPatch(defaultSettings)
    this.notify()
  }

  resetData(): void {
    this.cachedSettings = { ...defaultSettings, updatedAt: new Date().toISOString() }
    removeStoredItem('settings')
    removeStoredItem('settings-demo')
    removeStoredItem('theme')
    removeStoredItem('sidebar-collapsed')
    removeStoredItem('tracking-sessions')
    removeStoredItem('tracking-idle-sessions')
    removeStoredItem('study-sessions')
    removeStoredItem('study-resources')
    removeStoredItem('saved-reports')
    removeStoredItem('daybit-unconfirmed-revocation')

    storageAdapter.purgeAllUserData?.().catch(() => {})
    storageAdapter.applySettingsPatch(defaultSettings).catch(() => {})
    this.notify()
  }
}

export const settingsService = new MockSettingsService()
