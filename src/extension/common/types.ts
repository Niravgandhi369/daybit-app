/**
 * Extension Messaging & State Contracts
 *
 * Adheres to NUPSF v0.1 & NIRAV-LEGAL-001 v2.0.
 */

import type { BrowserType } from '../../core/models/device.model.ts'
import type { TrackingDetailLevel } from '../../core/models/activity.model.ts'
import type { ExtensionIdleState } from './browserApi.ts'

export type WebsiteSessionStatus =
  | 'active'
  | 'dormant_awaiting_session'
  | 'session_expired'
  | 'revoked'
  | 'not_configured'
  | 'clock_rollback_detected'
  | 'unsupported_browser'

export type TrackingStateReason =
  | 'tracking_active'
  | 'browser_inactive'
  | 'private_window_excluded'
  | 'consent_required'
  | 'session_dormant'
  | 'tracking_paused'
  | 'domain_excluded'
  | 'internal_page'
  | 'host_disconnected'

export interface ExtensionStatus {
  isTracking: boolean
  trackingReason: TrackingStateReason
  isPaused: boolean
  websiteTrackingEnabled: boolean
  websiteConsent: 'prompt' | 'granted' | 'revoked'
  youtubeConsent?: 'prompt' | 'granted' | 'revoked' | 'denied'
  youtubeTrackingEnabled?: boolean
  desktopConsentStatus?: {
    isConnected: boolean
    websiteConsent?: 'prompt' | 'granted' | 'revoked'
    websiteTrackingEnabled?: boolean
    youtubeConsent?: 'prompt' | 'granted' | 'revoked' | 'denied'
    youtubeTrackingEnabled?: boolean
  }
  isIncognito: boolean
  sessionStatus: WebsiteSessionStatus
  sessionExpiresAt: number | null
  sessionRemainingMs: number | null
  currentDomain: string | null
  todayBrowserSeconds: number       // Standalone metric: "Browser Screen Time"
  todayStudySeconds: number         // Educational / Study domain screen time
  detailLevel: TrackingDetailLevel
  browserType: BrowserType
  installationId: string
  idleState: ExtensionIdleState
  lastSyncAt: string | null
  pendingSyncCount: number
  isStandalone: boolean
}

export interface DomainUsageSummary {
  domain: string
  totalSeconds: number
  category: string
  classification: string
  isStudy: boolean
}

// Request & Response Message Typings
export type ExtensionMessage =
  | { type: 'GET_STATUS' }
  | { type: 'TOGGLE_PAUSE' }
  | { type: 'TOGGLE_WEBSITE_TRACKING' }
  | { type: 'START_SESSION_TRACKING' }
  | { type: 'REVOKE_WEBSITE_TRACKING' }
  | { type: 'FORCE_CHECKPOINT' }
  | { type: 'GET_DAILY_SUMMARY' }
  | { type: 'SYNC_CONSENT' }
  | { type: 'SET_YOUTUBE_CONSENT'; consent: 'granted' | 'revoked' | 'denied' | 'prompt'; enabled: boolean }
  | { type: 'WATCH_IDENTITY_CHANGED' }

export type ExtensionResponseMap = {
  GET_STATUS: ExtensionStatus
  TOGGLE_PAUSE: { success: boolean; isPaused: boolean }
  TOGGLE_WEBSITE_TRACKING: { success: boolean; websiteTrackingEnabled: boolean; sessionStatus: WebsiteSessionStatus }
  START_SESSION_TRACKING: { success: boolean; sessionStatus: WebsiteSessionStatus; leaseExpiresAt: number }
  REVOKE_WEBSITE_TRACKING: { success: boolean }
  FORCE_CHECKPOINT: { success: boolean }
  SYNC_CONSENT: { success: boolean; consent?: string; error?: string }
  SET_YOUTUBE_CONSENT: { success: boolean; youtubeConsent?: string; youtubeTrackingEnabled?: boolean; error?: string }
  WATCH_IDENTITY_CHANGED: { accepted: boolean }
  GET_DAILY_SUMMARY: {
    todayBrowserSeconds: number
    todayStudySeconds: number
    domains: DomainUsageSummary[]
  }
}

