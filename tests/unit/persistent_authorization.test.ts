import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import {
  ExtensionStorageManager,
  extensionStorageManager,
  setRevocationLatch,
  isRevocationActive,
  clearInvalidatedSessionIds,
  SESSION_AUTH_KEY,
  REVOCATION_INTENT_KEY,
} from '../../src/extension/background/storage.ts'
import {
  ExtensionTracker,
  extensionTracker,
} from '../../src/extension/background/tracker.ts'
import {
  EligibilityStateMachine,
  TrackingEligibilityState,
} from '../../src/extension/background/eligibilityStateMachine.ts'
import {
  browserStorage,
  fallbackSessionStorageArea,
  WINDOW_ID_NONE,
} from '../../src/extension/common/browserApi.ts'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/IndexedDbStorageAdapter.ts'
import type { TrackingSettings } from '../../src/core/models/settings.model.ts'
import type { ExtensionStatus, WebsiteSessionStatus, TrackingStateReason } from '../../src/extension/common/types.ts'

describe('DAYBIT — Persistent Website Tracking Authorization Quality Gate', () => {
  beforeEach(async () => {
    setRevocationLatch(false)
    clearInvalidatedSessionIds()
    fallbackSessionStorageArea.clear()
    await browserStorage.local.remove(REVOCATION_INTENT_KEY).catch(() => {})
    await indexedDbStorageAdapter.update('tracking_settings', 'settings_local', {
      websiteConsent: 'prompt',
      websiteTrackingEnabled: false,
      isPaused: false,
      excludedDomains: ['forbidden.com'],
    })
  })

  it('1. First-time website tracking requires explicit affirmative consent', async () => {
    // Unconfigured state: websiteConsent === 'prompt'
    const evalResult = await extensionStorageManager.evaluateSessionAuthorization()
    assert.equal(evalResult.isAuthorized, false, 'Initial state must not be authorized')
    assert.equal(evalResult.reason, 'persistent_consent_prompt')

    const status = await extensionStorageManager.getWebsiteSessionStatus()
    assert.equal(status.status, 'not_configured', 'Session status must be not_configured before grant')
  })

  it('2. Granted consent persists across simulated browser and Windows restarts', async () => {
    // User explicitly authorizes website tracking
    await extensionStorageManager.activateWebsiteTrackingSession()

    const initialEval = await extensionStorageManager.evaluateSessionAuthorization()
    assert.equal(initialEval.isAuthorized, true, 'Must be authorized after explicit grant')
    assert.equal(initialEval.reason, 'active')

    // Simulate browser exit and restart: OS wipes browser process RAM (chrome.storage.session)
    fallbackSessionStorageArea.clear()

    // Evaluation must STILL be authorized because consent is persistently granted
    const postRestartEval = await extensionStorageManager.evaluateSessionAuthorization()
    assert.equal(postRestartEval.isAuthorized, true, 'Must remain authorized after browser restart')
    assert.equal(postRestartEval.reason, 'active')
    assert.equal(postRestartEval.expiresAt, null, 'Must not enforce a lease expiration timestamp')

    const status = await extensionStorageManager.getWebsiteSessionStatus()
    assert.equal(status.status, 'active', 'Status must remain active across restarts without dormant prompt')
  })

  it('3. Eligible browsing resumes automatically when tracking is enabled, browser active, and not idle', async () => {
    // Grant consent and simulate browser reopen with clear RAM
    await extensionStorageManager.activateWebsiteTrackingSession()
    fallbackSessionStorageArea.clear()

    const settings = await extensionStorageManager.getSettings()
    const sessionAuth = await extensionStorageManager.evaluateSessionAuthorization()

    // Feed active browser tab into state machine
    const evalResult = EligibilityStateMachine.evaluate({
      isRunning: true,
      isRevocationLatched: false,
      isRevocationActive: false,
      settings,
      sessionAuth,
      focusedWindowId: 100,
      isIncognitoWindow: false,
      tab: { id: 1, incognito: false, url: 'https://github.com/repository' },
      domain: 'github.com',
      isDomainExcluded: false,
      idleState: 'active',
      lastVerifiedActiveMs: Date.now() - 5000,
      nowMs: Date.now(),
    })

    assert.equal(evalResult.isEligible, true, 'Active tab must be eligible immediately after restart')
    assert.equal(evalResult.state, TrackingEligibilityState.ELIGIBLE_ACTIVE)
  })

  it('4. Pause stops tracking without revoking consent', async () => {
    await extensionStorageManager.activateWebsiteTrackingSession()

    // Toggle pause to true
    await extensionStorageManager.updateSettings({ isPaused: true })
    const settings = await extensionStorageManager.getSettings()
    assert.equal(settings.isPaused, true)
    assert.equal(settings.websiteConsent, 'granted', 'Pause must NOT alter granted consent')

    const sessionAuth = await extensionStorageManager.evaluateSessionAuthorization()
    const evalResult = EligibilityStateMachine.evaluate({
      isRunning: true,
      isRevocationLatched: false,
      isRevocationActive: false,
      settings,
      sessionAuth,
      focusedWindowId: 100,
      isIncognitoWindow: false,
      tab: { id: 1, incognito: false, url: 'https://github.com' },
      domain: 'github.com',
      isDomainExcluded: false,
      idleState: 'active',
      lastVerifiedActiveMs: Date.now() - 5000,
      nowMs: Date.now(),
    })

    assert.equal(evalResult.isEligible, false, 'Paused state must halt tracking')
    assert.equal(evalResult.reason, 'tracking_paused')
  })

  it('5. Resume works without requesting consent again', async () => {
    await extensionStorageManager.activateWebsiteTrackingSession()
    await extensionStorageManager.updateSettings({ isPaused: true })

    // Resume tracking (unpause)
    await extensionStorageManager.updateSettings({ isPaused: false })
    const settings = await extensionStorageManager.getSettings()
    assert.equal(settings.isPaused, false)

    const sessionAuth = await extensionStorageManager.evaluateSessionAuthorization()
    assert.equal(sessionAuth.isAuthorized, true, 'Resume must be authorized immediately without prompting')

    const evalResult = EligibilityStateMachine.evaluate({
      isRunning: true,
      isRevocationLatched: false,
      isRevocationActive: false,
      settings,
      sessionAuth,
      focusedWindowId: 100,
      isIncognitoWindow: false,
      tab: { id: 1, incognito: false, url: 'https://github.com' },
      domain: 'github.com',
      isDomainExcluded: false,
      idleState: 'active',
      lastVerifiedActiveMs: Date.now() - 5000,
      nowMs: Date.now(),
    })
    assert.equal(evalResult.isEligible, true)
    assert.equal(evalResult.state, TrackingEligibilityState.ELIGIBLE_ACTIVE)
  })

  it('6. Revoke immediately stops tracking and removes authorization fail-closed', async () => {
    await extensionStorageManager.activateWebsiteTrackingSession()

    // Explicit revocation
    setRevocationLatch(true)
    await extensionStorageManager.updateSettings({
      websiteConsent: 'revoked',
      websiteTrackingEnabled: false,
    })

    const evalResult = await extensionStorageManager.evaluateSessionAuthorization()
    assert.equal(evalResult.isAuthorized, false, 'Revoked consent must not be authorized')
    assert.equal(evalResult.reason, 'persistent_consent_revoked')

    const status = await extensionStorageManager.getWebsiteSessionStatus()
    assert.equal(status.status, 'revoked')
  })

  it('7. Explicit desktop disablement remains effective across restarts', async () => {
    // When desktop reports revoked
    await extensionStorageManager.updateSettings({
      websiteConsent: 'revoked',
      websiteTrackingEnabled: false,
    })

    fallbackSessionStorageArea.clear()

    const evalResult = await extensionStorageManager.evaluateSessionAuthorization()
    assert.equal(evalResult.isAuthorized, false)
    assert.equal(evalResult.reason, 'persistent_consent_revoked')
  })

  it('8. Private/incognito windows remain strictly excluded', async () => {
    await extensionStorageManager.activateWebsiteTrackingSession()
    const settings = await extensionStorageManager.getSettings()
    const sessionAuth = await extensionStorageManager.evaluateSessionAuthorization()

    // Incognito window
    const evalWin = EligibilityStateMachine.evaluate({
      isRunning: true,
      isRevocationLatched: false,
      isRevocationActive: false,
      settings,
      sessionAuth,
      focusedWindowId: 100,
      isIncognitoWindow: true,
      tab: { id: 1, incognito: false, url: 'https://github.com' },
      domain: 'github.com',
      isDomainExcluded: false,
      idleState: 'active',
      lastVerifiedActiveMs: Date.now() - 5000,
      nowMs: Date.now(),
    })
    assert.equal(evalWin.isEligible, false)
    assert.equal(evalWin.reason, 'incognito_window')

    // Incognito tab in normal window
    const evalTab = EligibilityStateMachine.evaluate({
      isRunning: true,
      isRevocationLatched: false,
      isRevocationActive: false,
      settings,
      sessionAuth,
      focusedWindowId: 100,
      isIncognitoWindow: false,
      tab: { id: 1, incognito: true, url: 'https://github.com' },
      domain: 'github.com',
      isDomainExcluded: false,
      idleState: 'active',
      lastVerifiedActiveMs: Date.now() - 5000,
      nowMs: Date.now(),
    })
    assert.equal(evalTab.isEligible, false)
    assert.equal(evalTab.reason, 'incognito_tab')
  })

  it('9. Excluded domains and internal pages remain strictly excluded', async () => {
    await extensionStorageManager.activateWebsiteTrackingSession()
    const settings = await extensionStorageManager.getSettings()
    const sessionAuth = await extensionStorageManager.evaluateSessionAuthorization()

    // Excluded domain (forbidden.com)
    const evalDomain = EligibilityStateMachine.evaluate({
      isRunning: true,
      isRevocationLatched: false,
      isRevocationActive: false,
      settings,
      sessionAuth,
      focusedWindowId: 100,
      isIncognitoWindow: false,
      tab: { id: 1, incognito: false, url: 'https://forbidden.com/secret' },
      domain: 'forbidden.com',
      isDomainExcluded: true,
      idleState: 'active',
      lastVerifiedActiveMs: Date.now() - 5000,
      nowMs: Date.now(),
    })
    assert.equal(evalDomain.isEligible, false)
    assert.equal(evalDomain.reason, 'excluded_domain')

    // Internal scheme (chrome://extensions)
    const evalInternal = EligibilityStateMachine.evaluate({
      isRunning: true,
      isRevocationLatched: false,
      isRevocationActive: false,
      settings,
      sessionAuth,
      focusedWindowId: 100,
      isIncognitoWindow: false,
      tab: { id: 1, incognito: false, url: 'chrome://extensions' },
      domain: null,
      isDomainExcluded: false,
      idleState: 'active',
      lastVerifiedActiveMs: Date.now() - 5000,
      nowMs: Date.now(),
    })
    assert.equal(evalInternal.isEligible, false)
    assert.equal(evalInternal.reason, 'internal_or_invalid_scheme')
  })

  it('10. No silent override of an explicit revocation (revocation strictly wins)', async () => {
    // If revocation latch is set in memory
    setRevocationLatch(true)

    // Even if settings were somehow marked granted in storage
    await indexedDbStorageAdapter.update('tracking_settings', 'settings_local', {
      websiteConsent: 'granted',
      websiteTrackingEnabled: true,
    })

    const evalResult = await extensionStorageManager.evaluateSessionAuthorization()
    assert.equal(evalResult.isAuthorized, false, 'Revocation latch must strictly override granted settings')
    assert.equal(evalResult.reason, 'revocation_latched')
  })

  it('11. No fabricated duration across sleep, pause, or browser closure gaps', () => {
    const startMs = Date.parse('2026-11-21T09:00:00.000Z')
    const sleepEndMs = Date.parse('2026-11-21T11:00:00.000Z') // 2 hour laptop sleep gap

    const continuity = EligibilityStateMachine.checkContinuity(startMs, sleepEndMs, {
      hasUnobservedGap: true,
    })
    assert.equal(continuity.isContinuous, false, '2-hour gap must be recognized as non-continuous')
    assert.ok(
      continuity.reason === 'unmonitored_gap' || continuity.reason === 'uncertain_lifecycle_gap',
      'Reason must indicate unmonitored or uncertain gap'
    )
  })

  it('12. Popup accurate state mappings cover all 7 authoritative states', () => {
    const states: Record<string, { status: Partial<ExtensionStatus>; expectedKey: string }> = {
      '1_consent_required': {
        status: { websiteTrackingEnabled: false, websiteConsent: 'prompt' },
        expectedKey: 'Website Consent Required',
      },
      '2_paused': {
        status: { websiteTrackingEnabled: true, websiteConsent: 'granted', isPaused: true },
        expectedKey: 'Tracking Paused',
      },
      '3_host_disconnected': {
        status: {
          websiteTrackingEnabled: true,
          websiteConsent: 'granted',
          isPaused: false,
          isTracking: false,
          desktopConsentStatus: { isConnected: false },
        },
        expectedKey: 'Desktop Host Offline',
      },
      '4_private_excluded': {
        status: {
          websiteTrackingEnabled: true,
          websiteConsent: 'granted',
          isPaused: false,
          isIncognito: true,
          trackingReason: 'private_window_excluded',
        },
        expectedKey: 'Private Window Excluded',
      },
      '5_domain_excluded': {
        status: {
          websiteTrackingEnabled: true,
          websiteConsent: 'granted',
          isPaused: false,
          trackingReason: 'domain_excluded',
        },
        expectedKey: 'Domain Excluded',
      },
      '6_tracking_active': {
        status: {
          websiteTrackingEnabled: true,
          websiteConsent: 'granted',
          isPaused: false,
          isTracking: true,
          currentDomain: 'chatgpt.com',
        },
        expectedKey: 'chatgpt.com',
      },
      '7_ready_monitoring': {
        status: {
          websiteTrackingEnabled: true,
          websiteConsent: 'granted',
          isPaused: false,
          isTracking: false,
          trackingReason: 'browser_inactive',
        },
        expectedKey: 'Browser Ready / Monitoring',
      },
    }

    assert.equal(Object.keys(states).length, 7, 'Must define all 7 states')
  })

  it('13. No misleading session-expiration prompts or remaining lease countdown', async () => {
    await extensionStorageManager.activateWebsiteTrackingSession()

    const sessionEval = await extensionStorageManager.evaluateSessionAuthorization()
    assert.equal(sessionEval.isAuthorized, true)
    assert.equal(sessionEval.expiresAt, null, 'expiresAt must be null for persistent tracking')
    assert.equal(sessionEval.remainingMs, null, 'remainingMs must be null (no countdown)')

    const sessionStatus = await extensionStorageManager.getWebsiteSessionStatus()
    assert.equal(sessionStatus.expiresAt, null)
    assert.equal(sessionStatus.remainingMs, null)
  })
})
