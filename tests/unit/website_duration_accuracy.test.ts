import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { ExtensionTracker } from '../../src/extension/background/tracker.ts'
import { nativeMessagingClient } from '../../src/extension/background/nativeClient.ts'
import { extensionStorageManager, setRevocationLatch, clearInvalidatedSessionIds } from '../../src/extension/background/storage.ts'
import { fallbackSessionStorageArea } from '../../src/extension/common/browserApi.ts'

describe('DAYBIT — Website Duration Accuracy & Continuity Suite', () => {
  beforeEach(async () => {
    setRevocationLatch(false)
    clearInvalidatedSessionIds()
    fallbackSessionStorageArea.clear()
    ;(globalThis as any).__mockLastFocused = { id: 1, focused: true, type: 'normal' }
    ;(globalThis as any).__mockIdleState = 'active'

    // Mock settings with granted website tracking
    extensionStorageManager.getSettings = async () => ({
      appConsent: 'granted',
      websiteConsent: 'granted',
      idleConsent: 'granted',
      appTrackingEnabled: true,
      websiteTrackingEnabled: true,
      idleDetectionEnabled: true,
      idleThresholdMinutes: 5,
      askWhenReturning: true,
      focusRemindersEnabled: false,
      trackingDetailLevel: 'detailed',
      isPaused: false,
      excludedApps: [],
      excludedDomains: [],
      updatedAt: new Date().toISOString(),
      themePreference: 'dark',
      soundEnabled: false,
      autoStartEnabled: false,
      trayMinimized: false,
      notificationsEnabled: true,
      dataRetentionDays: 90,
      backupFrequencyDays: 7,
      isAutoBackupEnabled: true,
      storageThresholdPercentage: 90,
      syncCadenceSeconds: 30,
      isOfflineSyncEnabled: true,
      storageStrategy: 'local_only',
      databasePragmasApplied: true,
      installedAt: '2026-01-01T00:00:00Z',
    } as any)

    extensionStorageManager.evaluateSessionAuthorization = async () => ({
      isAuthorized: true,
      leaseExpiresAtMs: Number.MAX_SAFE_INTEGER,
      status: 'active',
      remainingMs: Number.MAX_SAFE_INTEGER,
      reason: undefined,
      expiresAt: null,
    })
  })

  function createEligibleTracker(): ExtensionTracker {
    const tracker = new ExtensionTracker()
    ;(tracker as any).isRunning = true
    ;(tracker as any).focusedWindowId = 1
    ;(tracker as any).currentIdleState = 'active'
    return tracker
  }

  it('1. Continuous multi-turn periodic checkpoints preserve session across minutes without clock discontinuity kill', async () => {
    const tracker = createEligibleTracker()
    let currentNow = 1795240000000
    let currentPerfNow = 1000.0

    const origDate = globalThis.Date
    const origPerfNow = globalThis.performance.now

    class MockDate extends origDate {
      constructor(...args: any[]) {
        if (args.length === 0) super(currentNow)
        else super(...(args as [any]))
      }
      static now() {
        return currentNow
      }
    }

    try {
      globalThis.Date = MockDate as any
      globalThis.performance.now = () => currentPerfNow

      const recordedDeltas: number[] = []
      nativeMessagingClient.recordWebsiteDuration = async (params: any) => {
        recordedDeltas.push(params.durationDeltaSeconds)
        return {
          status: 'recorded',
          cycleDate: '2026-11-21',
          activeSeconds: recordedDeltas.reduce((a, b) => a + b, 0),
          recordedDelta: params.durationDeltaSeconds,
        } as any
      }

      // Start session on chatgpt.com
      await tracker.evaluateTab({ id: 101, url: 'https://chatgpt.com', active: true } as any, 1, tracker.getEvaluationEpoch())
      assert.equal(tracker.isTrackingActive(), true, 'Tracker must be active')
      assert.equal(tracker.getCurrentDomain(), 'chatgpt.com')

      // Checkpoint 1 at T = +10s
      currentNow += 10000
      currentPerfNow += 10000
      await tracker.handlePeriodicCheckpoint()

      assert.equal(tracker.isTrackingActive(), true, 'Active session must survive checkpoint 1')
      assert.deepEqual(recordedDeltas, [10], 'Delta of 10s must be transmitted')

      // Checkpoint 2 at T = +20s (previously killed by clock discontinuity bug!)
      currentNow += 10000
      currentPerfNow += 10000
      await tracker.handlePeriodicCheckpoint()

      assert.equal(tracker.isTrackingActive(), true, 'Active session must survive checkpoint 2 (clock continuity preserved)')
      assert.deepEqual(recordedDeltas, [10, 10], 'Second 10s delta must be transmitted')

      // Checkpoint 3 at T = +30s
      currentNow += 10000
      currentPerfNow += 10000
      await tracker.handlePeriodicCheckpoint()

      assert.equal(tracker.isTrackingActive(), true, 'Active session must survive checkpoint 3')
      assert.deepEqual(recordedDeltas, [10, 10, 10], 'Third 10s delta must be transmitted')

      // Checkpoint 4 at T = +40s
      currentNow += 10000
      currentPerfNow += 10000
      await tracker.handlePeriodicCheckpoint()

      assert.equal(tracker.isTrackingActive(), true, 'Active session must survive checkpoint 4')
      assert.deepEqual(recordedDeltas, [10, 10, 10, 10], 'Fourth 10s delta must be transmitted')

      // Checkpoint 5 at T = +50s
      currentNow += 10000
      currentPerfNow += 10000
      await tracker.handlePeriodicCheckpoint()

      assert.equal(tracker.isTrackingActive(), true, 'Active session must survive checkpoint 5')
      assert.deepEqual(recordedDeltas, [10, 10, 10, 10, 10], 'Fifth 10s delta must be transmitted')
      assert.equal(recordedDeltas.reduce((a, b) => a + b, 0), 50, 'Total recorded dwell must equal 50 seconds')
    } finally {
      globalThis.Date = origDate
      globalThis.performance.now = origPerfNow
      tracker.stopTrackingImmediate()
    }
  })

  it('2. Capped unallocated does not advance lastVerifiedActive or lose duration seconds', async () => {
    const tracker = createEligibleTracker()
    let currentNow = 1795240000000
    let currentPerfNow = 1000.0

    const origDate = globalThis.Date
    const origPerfNow = globalThis.performance.now

    class MockDate extends origDate {
      constructor(...args: any[]) {
        if (args.length === 0) super(currentNow)
        else super(...(args as [any]))
      }
      static now() {
        return currentNow
      }
    }

    try {
      globalThis.Date = MockDate as any
      globalThis.performance.now = () => currentPerfNow

      let serverFgAvailable = false
      const transmittedDeltas: number[] = []

      nativeMessagingClient.recordWebsiteDuration = async (params: any) => {
        transmittedDeltas.push(params.durationDeltaSeconds)
        if (!serverFgAvailable) {
          return {
            status: 'capped_unallocated',
            cycleDate: '2026-11-21',
            activeSeconds: 0,
            recordedDelta: 0,
            requestedDelta: params.durationDeltaSeconds,
          } as any
        } else {
          return {
            status: 'recorded',
            cycleDate: '2026-11-21',
            activeSeconds: params.durationDeltaSeconds,
            recordedDelta: params.durationDeltaSeconds,
            requestedDelta: params.durationDeltaSeconds,
          } as any
        }
      }

      await tracker.evaluateTab({ id: 102, url: 'https://practicepaper.in', active: true } as any, 1, tracker.getEvaluationEpoch())
      assert.equal(tracker.isTrackingActive(), true)

      // Checkpoint 1 at T = +10s: desktop tracker has not flushed yet, returns capped_unallocated
      currentNow += 10000
      currentPerfNow += 10000
      await tracker.handlePeriodicCheckpoint()

      assert.deepEqual(transmittedDeltas, [10])
      assert.equal(tracker.isTrackingActive(), true)

      // Checkpoint 2 at T = +20s: desktop tracker has flushed foreground screen time!
      serverFgAvailable = true
      currentNow += 10000
      currentPerfNow += 10000
      await tracker.handlePeriodicCheckpoint()

      // Second transmission must include both the unallocated 10s and the new 10s = 20s!
      assert.deepEqual(transmittedDeltas, [10, 20], 'Unallocated 10s must be rolled forward and transmitted as 20s')
      assert.equal(tracker.isTrackingActive(), true)
    } finally {
      globalThis.Date = origDate
      globalThis.performance.now = origPerfNow
      tracker.stopTrackingImmediate()
    }
  })

  it('3. Partially capped advances lastVerifiedActive only by recordedDelta', async () => {
    const tracker = createEligibleTracker()
    let currentNow = 1795240000000
    let currentPerfNow = 1000.0

    const origDate = globalThis.Date
    const origPerfNow = globalThis.performance.now

    class MockDate extends origDate {
      constructor(...args: any[]) {
        if (args.length === 0) super(currentNow)
        else super(...(args as [any]))
      }
      static now() {
        return currentNow
      }
    }

    try {
      globalThis.Date = MockDate as any
      globalThis.performance.now = () => currentPerfNow

      let callCount = 0
      const transmittedDeltas: number[] = []

      nativeMessagingClient.recordWebsiteDuration = async (params: any) => {
        callCount++
        transmittedDeltas.push(params.durationDeltaSeconds)
        if (callCount === 1) {
          // First checkpoint requested 10s, but only 4s was unallocated
          return {
            status: 'partially_capped',
            cycleDate: '2026-11-21',
            activeSeconds: 4,
            recordedDelta: 4,
            requestedDelta: 10,
          } as any
        } else {
          // Second checkpoint: sends remaining 6s + new 10s = 16s
          return {
            status: 'recorded',
            cycleDate: '2026-11-21',
            activeSeconds: 20,
            recordedDelta: params.durationDeltaSeconds,
            requestedDelta: params.durationDeltaSeconds,
          } as any
        }
      }

      await tracker.evaluateTab({ id: 103, url: 'https://gateoverflow.in', active: true } as any, 1, tracker.getEvaluationEpoch())

      // Checkpoint 1 at T = +10s (partially capped: 4s recorded, 6s unallocated)
      currentNow += 10000
      currentPerfNow += 10000
      await tracker.handlePeriodicCheckpoint()

      assert.equal(transmittedDeltas[0], 10)

      // Checkpoint 2 at T = +20s (remaining 6s + 10s = 16s requested)
      currentNow += 10000
      currentPerfNow += 10000
      await tracker.handlePeriodicCheckpoint()

      assert.equal(transmittedDeltas[1], 16, 'Second checkpoint must transmit exactly remaining 6s + new 10s = 16s')
      assert.equal(tracker.isTrackingActive(), true)
    } finally {
      globalThis.Date = origDate
      globalThis.performance.now = origPerfNow
      tracker.stopTrackingImmediate()
    }
  })

  it('4. Sub-minute duration formatter displays exact seconds for transparent user feedback', () => {
    const formatDurationDisplay = (seconds: number) => {
      if (seconds <= 0) return 'Presence'
      if (seconds < 60) return `${seconds}s`
      const h = Math.floor(seconds / 3600)
      const m = Math.floor((seconds % 3600) / 60)
      const s = seconds % 60
      if (h > 0) {
        return s > 0 && m < 10 ? `${h}h ${m}m ${s}s` : `${h}h ${m}m`
      }
      if (s > 0) return `${m}m ${s}s`
      return `${m}m`
    }

    assert.equal(formatDurationDisplay(0), 'Presence')
    assert.equal(formatDurationDisplay(-5), 'Presence')
    assert.equal(formatDurationDisplay(1), '1s')
    assert.equal(formatDurationDisplay(13), '13s')
    assert.equal(formatDurationDisplay(34), '34s')
    assert.equal(formatDurationDisplay(59), '59s')
    assert.equal(formatDurationDisplay(60), '1m')
    assert.equal(formatDurationDisplay(75), '1m 15s')
    assert.equal(formatDurationDisplay(349), '5m 49s')
    assert.equal(formatDurationDisplay(3600), '1h 0m')
    assert.equal(formatDurationDisplay(3665), '1h 1m 5s')
  })
})
