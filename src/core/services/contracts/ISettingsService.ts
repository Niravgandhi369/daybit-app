import type {
  TrackingSettings,
  TrackingDetailLevel,
  ConsentGrantStatus,
} from '../../models'

/**
 * Authoritative Settings Service Contract
 *
 * Invariants:
 * - Separates explicit user consent (legal/privacy baseline) from operational feature toggles.
 * - Enforces immediate memory buffer purge and listener detachment upon permission revocation.
 * - Provides granular exclusion management and safe tombstone retention maintenance.
 */
export interface ISettingsService {
  initialize?(): Promise<void>
  getSettings(): TrackingSettings
  updateSettings(patch: Partial<TrackingSettings>): TrackingSettings

  // Dedicated User Consent Controls
  setAppConsent(status: ConsentGrantStatus): void
  setWebsiteConsent(status: ConsentGrantStatus): void
  setIdleConsent(status: ConsentGrantStatus): void

  // Operational Feature Toggles (Cannot override revoked consent)
  setAppTracking(enabled: boolean): void
  setWebsiteTracking(enabled: boolean): void
  setIdleDetection(enabled: boolean): void
  setDetailLevel(level: TrackingDetailLevel): void
  setPause(isPaused: boolean, pauseUntil?: string | null): void

  // Exclusion List Management
  addExcludedApp(appName: string, purgeExistingHistory?: boolean): void
  removeExcludedApp(appName: string): void
  addExcludedDomain(domain: string, purgeExistingHistory?: boolean): void
  removeExcludedDomain(domain: string): void

  // Data Maintenance & Safe Tombstone Purging
  purgeTombstones(olderThanDays?: number): Promise<number>
  resetData(): void
  purgeAllData?(): Promise<void>

  // Subscription
  subscribe(listener: () => void): () => void
}
