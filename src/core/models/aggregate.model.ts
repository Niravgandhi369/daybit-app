import type { ActivityCategory, ClassificationType } from './classification.model'

export interface DailyAppAggregate {
  id: string
  userId: string
  deviceId: string
  date: string
  appName: string
  category: ActivityCategory
  classification: ClassificationType
  totalSeconds: number
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface DailyDomainAggregate {
  id: string
  userId: string
  deviceId: string
  date: string
  domain: string
  appName?: string                             // Host browser label (e.g. "Google Chrome", "Microsoft Edge")
  category: ActivityCategory
  classification: ClassificationType
  totalSeconds: number
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface DailyIdleAggregate {
  id: string
  userId: string
  deviceId: string
  date: string
  totalIdleSeconds: number
  thresholdMinutes: number
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export type BrowserFamily = 'chrome' | 'firefox' | 'edge' | 'brave'

export interface BrowserBreakdownItem {
  readonly browserFamily: BrowserFamily
  readonly seconds: number
}

export interface WebsiteUsageSummary {
  readonly domain: string
  readonly totalSeconds: number
  readonly category: ActivityCategory
  readonly classification: ClassificationType
  readonly byBrowser: readonly BrowserBreakdownItem[]
}

export interface BrowserWebsiteItem {
  readonly domain: string
  readonly seconds: number
  readonly category: ActivityCategory
  readonly classification: ClassificationType
}

export interface BrowserWebsiteBreakdown {
  readonly browserFamily: BrowserFamily
  readonly displayName: string
  readonly color: string
  readonly browserForegroundSeconds: number
  readonly attributedWebsiteSeconds: number
  readonly unclassifiedSeconds: number
  readonly domains: readonly BrowserWebsiteItem[]
}

/**
 * Authoritative Daily Domain Observation (Phase 2 DB-01 / DB-02)
 *
 * Strict Privacy & Identity Invariants:
 * 1. Logical identity: (cycleDate, browserFamily, domain).
 * 2. Purely local-only (zero cloud sync, zero sync tombstones).
 * 3. ZERO duration: Never stores seconds, visit timestamps, intervals, or sessions.
 * 4. 90-day retention horizon via desktop cycle date convention.
 */
export interface DailyDomainObservation {
  readonly id: string // `${cycleDate}:${browserFamily}:${domain}`
  readonly cycleDate: string // YYYY-MM-DD
  readonly browserFamily: BrowserFamily
  readonly domain: string // eTLD+1 normalized registrable domain
  readonly createdAt: string // ISO timestamp
  readonly updatedAt: string // ISO timestamp
}

export interface DailyDomainObservationInput {
  readonly cycleDate: string
  readonly browserFamily: BrowserFamily
  readonly domain: string
}

