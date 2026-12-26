/**
 * Extension Background Entry Point (Service Worker / Background Script)
 *
 * Adheres to Phase 2.6 Section 4, NUPSF v0.1 & NIRAV-LEGAL-001 v2.0.
 * Compatible with Chromium (Chrome, Edge, Brave) and Mozilla Firefox.
 */

import { browserRuntime } from '../common/browserApi.ts'
import { extensionLifecycleManager } from './lifecycle.ts'
import { extensionStorageManager, setRevocationLatch, isRevocationActive } from './storage.ts'
import { extensionTracker } from './tracker.ts'
import { nativeMessagingClient } from './nativeClient.ts'
import type { ExtensionMessage, ExtensionStatus } from '../common/types.ts'

let youtubeConsentSequence = 0
let youtubeConsentWrites = Promise.resolve()

// Initialize lifecycle, storage, alarm and tracking engine immediately
extensionLifecycleManager.initialize().catch((err) => {
  console.error('[Daybit Extension] Failed to initialize background lifecycle:', err)
})

// Production message dispatcher with synchronous revocation boundary
export async function dispatchExtensionMessage(message: unknown, sender?: any): Promise<any> {
  const msg = message as ExtensionMessage

  if (!msg || typeof msg !== 'object' || !msg.type) {
    throw new Error('Invalid extension message')
  }

  // 1. SYNCHRONOUS REVOCATION BOUNDARY: Intercept revocation BEFORE ANY AWAITS
  if (msg.type === 'REVOKE_WEBSITE_TRACKING') {
    // a. Synchronously seal tracker in memory
    extensionTracker.stopTrackingImmediate()
    // b. Synchronously seal storage module latch
    setRevocationLatch(true)

    return handleRevocationAsync()
  }

  if (msg.type === 'TOGGLE_WEBSITE_TRACKING' && extensionTracker.isTrackingActive()) {
    // If tracking is active, toggling is a revocation: synchronously seal tracker
    extensionTracker.stopTrackingImmediate()
    setRevocationLatch(true)
  }

  return handleMessage(msg, sender)
}

// Listen to messages from Daybit Popup and content scripts
browserRuntime.onMessage.addListener((message: unknown, sender: any, sendResponse: (response?: any) => void) => {
  dispatchExtensionMessage(message, sender)
    .then((result) => sendResponse(result))
    .catch((err) => {
      console.error('[Daybit Extension] Message handler error:', err)
      sendResponse({ error: err.message || String(err) })
    })

  // Return true to indicate asynchronous response callback
  return true
})

export async function handleRevocationAsync(): Promise<{ success: boolean }> {
  await extensionStorageManager.updateSettings({
    websiteTrackingEnabled: false,
    websiteConsent: 'revoked',
  })
  await nativeMessagingClient.setWebsiteConsent('revoked', false).catch(() => {})
  await nativeMessagingClient.flushCache().catch(() => {})
  await extensionTracker.inspectCurrentState()
  return { success: true }
}

async function handleMessage(msg: ExtensionMessage, sender?: any): Promise<any> {
  const todayStr = new Date().toISOString().split('T')[0]

  switch (msg.type) {
    case 'GET_STATUS': {
      await nativeMessagingClient.pingHost().catch(() => {})
      const hostStatus = nativeMessagingClient.getHostStatus()

      const settings = await extensionStorageManager.getSettings()

      const metrics = await extensionStorageManager.getTodayMetrics(todayStr)
      const pendingSyncCount = await extensionStorageManager.getPendingSyncCount()
      const sessionInfo = await extensionStorageManager.getWebsiteSessionStatus()

      const isTracking = extensionTracker.isTrackingActive()
      let trackingReason = extensionTracker.getCurrentTrackingReason()

      if (hostStatus && !hostStatus.isConnected && !isTracking) {
        trackingReason = 'host_disconnected'
      }

      const status: ExtensionStatus = {
        isTracking,
        trackingReason,
        isPaused: settings.isPaused,
        websiteTrackingEnabled: settings.websiteTrackingEnabled,
        websiteConsent: settings.websiteConsent,
        youtubeConsent: settings.youtubeConsent ?? 'prompt',
        youtubeTrackingEnabled: settings.youtubeTrackingEnabled ?? false,
        desktopConsentStatus: hostStatus ? {
          isConnected: hostStatus.isConnected,
          websiteConsent: hostStatus.websiteConsent,
          websiteTrackingEnabled: hostStatus.websiteTrackingEnabled,
          youtubeConsent: hostStatus.youtubeConsent,
          youtubeTrackingEnabled: hostStatus.youtubeTrackingEnabled,
        } : undefined,
        isIncognito: extensionTracker.isCurrentWindowIncognito(),
        sessionStatus: sessionInfo.status,
        sessionExpiresAt: sessionInfo.expiresAt,
        sessionRemainingMs: sessionInfo.remainingMs,
        currentDomain: extensionTracker.getCurrentDomain(),
        todayBrowserSeconds: metrics.todayBrowserSeconds,
        todayStudySeconds: metrics.todayStudySeconds,
        detailLevel: settings.trackingDetailLevel,
        browserType: extensionStorageManager.getBrowserType(),
        installationId: extensionStorageManager.getInstallationId(),
        idleState: extensionTracker.getCurrentIdleState(),
        lastSyncAt: null,
        pendingSyncCount,
        isStandalone: true,
      }
      return status
    }

    case 'SYNC_CONSENT': {
      try {
        const pingRes = await nativeMessagingClient.pingHost()
        const hostStatus = nativeMessagingClient.getHostStatus()

        if (!hostStatus || !hostStatus.isConnected) {
          return {
            success: false,
            error: 'Desktop host is offline or unreachable. Please verify Daybit is running.',
          }
        }

        const settings = await extensionStorageManager.getSettings()

        // Revocation enforcement: revocation strictly wins across boundaries
        if (isRevocationActive() || settings.websiteConsent === 'revoked' || hostStatus.websiteConsent === 'revoked') {
          await handleRevocationAsync()
          return { success: true, consent: 'revoked' }
        }

        // Grant both desktop SQLite and browser extension
        await extensionStorageManager.activateWebsiteTrackingSession()
        await extensionStorageManager.updateSettings({
          websiteConsent: 'granted',
          websiteTrackingEnabled: true,
        })
        const hostResp = await nativeMessagingClient.setWebsiteConsent('granted', true)
        if (hostResp && hostResp.status === 'error') {
          return { success: false, error: hostResp.message || 'SQLite consent update failed' }
        }

        await extensionTracker.inspectCurrentState()
        return { success: true, consent: 'granted' }
      } catch (err: any) {
        return { success: false, error: err?.message || 'Failed to synchronize consent' }
      }
    }

    case 'TOGGLE_PAUSE': {
      const settings = await extensionStorageManager.getSettings()
      const newPaused = !settings.isPaused
      await extensionStorageManager.updateSettings({ isPaused: newPaused })
      await extensionTracker.inspectCurrentState()
      return { success: true, isPaused: newPaused }
    }

    case 'START_SESSION_TRACKING': {
      const token = await extensionStorageManager.activateWebsiteTrackingSession()
      await nativeMessagingClient.setWebsiteConsent('granted', true).catch(() => {})
      await extensionTracker.inspectCurrentState()
      return {
        success: true,
        sessionStatus: 'active' as const,
        leaseExpiresAt: token.leaseExpiresAt,
      }
    }

    case 'REVOKE_WEBSITE_TRACKING': {
      return handleRevocationAsync()
    }

    case 'TOGGLE_WEBSITE_TRACKING': {
      const sessionEval = await extensionStorageManager.evaluateSessionAuthorization()
      if (sessionEval.isAuthorized) {
        // Stop tracking immediately in memory BEFORE awaiting storage update (F-08 fail-closed)
        extensionTracker.stopTrackingImmediate()
        try {
          await extensionStorageManager.updateSettings({
            websiteTrackingEnabled: false,
            websiteConsent: 'revoked',
          })
          await extensionTracker.inspectCurrentState()
          return { success: true, websiteTrackingEnabled: false, sessionStatus: 'revoked' as const }
        } catch (err: any) {
          extensionTracker.stopTrackingImmediate()
          throw err
        }
      } else {
        // Activate website tracking for this session
        const token = await extensionStorageManager.activateWebsiteTrackingSession()
        await extensionTracker.inspectCurrentState()
        return { success: true, websiteTrackingEnabled: true, sessionStatus: 'active' as const }
      }
    }

    case 'SET_YOUTUBE_CONSENT': {
      const normalizedConsent = msg.consent === 'granted' ? 'granted' : (msg.consent === 'denied' || msg.consent === 'revoked') ? msg.consent : 'prompt'
      const normalizedEnabled = normalizedConsent === 'granted' && Boolean(msg.enabled)
      extensionTracker.invalidateYouTubeObservation()
      const sequence = ++youtubeConsentSequence
      const localClose = normalizedEnabled ? Promise.resolve() :
        extensionStorageManager.setYouTubePreference(normalizedConsent, false)
      const update = youtubeConsentWrites.then(async () => {
        await localClose
        if (sequence !== youtubeConsentSequence) return { success: false }
        const reply = await nativeMessagingClient.setYouTubeConsent(normalizedConsent, normalizedEnabled)
        if (sequence !== youtubeConsentSequence || reply?.status !== 'consent_updated' ||
            reply.youtubeConsent !== normalizedConsent || reply.youtubeTrackingEnabled !== normalizedEnabled) {
          return { success: false, error: 'YouTube preference could not be confirmed by Daybit.' }
        }
        if (normalizedEnabled) await extensionStorageManager.setYouTubePreference(normalizedConsent, true)
        await extensionTracker.inspectCurrentState().catch(() => {})
        return { success: true, youtubeConsent: normalizedConsent, youtubeTrackingEnabled: normalizedEnabled }
      })
      youtubeConsentWrites = update.then(() => {}, () => {})
      return update
    }

    case 'WATCH_IDENTITY_CHANGED': {
      const tab = sender?.tab
      if (!tab?.active || tab.incognito || sender.frameId !== 0 || typeof tab.id !== 'number') return { accepted: false }
      await extensionTracker.refreshWatchIdentity(tab.id)
      return { accepted: true }
    }

    case 'FORCE_CHECKPOINT': {
      await extensionTracker.handlePeriodicCheckpoint()
      return { success: true }
    }

    case 'GET_DAILY_SUMMARY': {
      const metrics = await extensionStorageManager.getTodayMetrics(todayStr)
      return {
        todayBrowserSeconds: metrics.todayBrowserSeconds,
        todayStudySeconds: metrics.todayStudySeconds,
        domains: metrics.domains,
      }
    }

    default:
      throw new Error(`Unknown message type: ${(msg as any).type}`)
  }
}

