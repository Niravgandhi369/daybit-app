/**
 * Extension Background Lifecycle & Alarm Management
 *
 * Adheres to Phase 2.6 Section 4 & NUPSF v0.1.
 *
 * Implements:
 * 1. Periodic 1-minute durable checkpointing via browserAlarms.
 * 2. Startup registration and abandoned session recovery.
 * 3. Safe suspension and wake-up handling for MV3 Service Workers (Chromium) and Firefox background scripts.
 */

import { browserAlarms, browserRuntime, browserTabs, browserWindows } from '../common/browserApi.ts'
import { nativeMessagingClient } from './nativeClient.ts'
import { extensionTracker } from './tracker.ts'
import { extensionStorageManager } from './storage.ts'

export const CHECKPOINT_ALARM_NAME = 'daybit_checkpoint'

export class ExtensionLifecycleManager {
  private static instance: ExtensionLifecycleManager | null = null
  private isInitialized = false

  public static getInstance(): ExtensionLifecycleManager {
    if (!ExtensionLifecycleManager.instance) {
      ExtensionLifecycleManager.instance = new ExtensionLifecycleManager()
    }
    return ExtensionLifecycleManager.instance
  }

  public async initialize(): Promise<void> {
    if (this.isInitialized) return
    this.isInitialized = true

    // Register extension lifecycle handlers before the first async operation.
    // MV3 service workers may be suspended and restarted at any time; browser
    // events that fire while IndexedDB opens must still wake this module.

    // 1. Setup periodic checkpoint alarm (1 minute)
    this.setupCheckpointAlarm()
    const refreshSite = () => void nativeMessagingClient.refreshIdleSite().catch(() => {})
    browserTabs.onActivated.addListener(refreshSite)
    browserTabs.onUpdated.addListener((_id, change, tab) => { if (tab.active && change.url) refreshSite() })
    browserTabs.onRemoved.addListener(refreshSite)
    browserTabs.onReplaced?.addListener(refreshSite)
    browserWindows.onFocusChanged.addListener(refreshSite)
    refreshSite()

    // 3. Register alarm listener
    browserAlarms.onAlarm.addListener(async (alarm) => {
      if (alarm.name === CHECKPOINT_ALARM_NAME) {
        refreshSite()
        if (!extensionTracker.activeSession) {
          await extensionTracker.inspectCurrentState()
        }
        await extensionTracker.handlePeriodicCheckpoint()
        if (extensionTracker.activeSession) {
          extensionTracker.startActiveCheckpointTimer()
        }
      }
    })

    // 4. Register browser startup listener
    browserRuntime.onStartup.addListener(async () => {
      console.info('[Daybit Extension] Browser startup event received.')
      await extensionStorageManager.recoverAbandonedSessions()
      await extensionTracker.inspectCurrentState()
    })

    // 5. Register installation / update listener
    browserRuntime.onInstalled.addListener(async (details) => {
      console.info(`[Daybit Extension] Installed or updated: reason=${details.reason}`)
      this.setupCheckpointAlarm()
      await extensionTracker.inspectCurrentState()
    })

    // 6. Start tracker engine. Its browser event listeners are also attached
    // synchronously before it awaits storage initialization.
    await extensionTracker.start()
  }

  private setupCheckpointAlarm(): void {
    try {
      browserAlarms.create(CHECKPOINT_ALARM_NAME, {
        periodInMinutes: 1,
      })
    } catch (err) {
      console.warn('[Daybit Extension] Failed to create checkpoint alarm:', err)
    }
  }
}

export const extensionLifecycleManager = ExtensionLifecycleManager.getInstance()

