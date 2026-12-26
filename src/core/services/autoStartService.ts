import {
  desktopBridge,
  type WindowsAutoStartStatus,
} from "../desktop/desktopBridge"
import { settingsService } from "./mock/mockSettingsService"

export interface AutoStartBridgeAdapter {
  getAutoStartStatus: () => Promise<WindowsAutoStartStatus>
  setAutoStartEnabled: (enabled: boolean) => Promise<WindowsAutoStartStatus>
  persistPreference: (enabled: boolean) => Promise<void>
}

const defaultAdapter: AutoStartBridgeAdapter = {
  getAutoStartStatus: () => desktopBridge.getAutoStartStatus(),
  setAutoStartEnabled: (enabled: boolean) =>
    desktopBridge.setAutoStartEnabled(enabled),
  persistPreference: async (enabled: boolean) => {
    await settingsService.updateSettings({ launchOnWindowsStartup: enabled })
  },
}

/**
 * Serializes Auto-Start reads/writes so rapid toggle clicks cannot race or leave
 * Windows Registry out of sync with the latest confirmed user preference.
 */
export class AutoStartController {
  private pendingChain: Promise<unknown> = Promise.resolve()
  private adapter: AutoStartBridgeAdapter

  constructor(adapter: AutoStartBridgeAdapter = defaultAdapter) {
    this.adapter = adapter
  }

  public getStatus(): Promise<WindowsAutoStartStatus> {
    return this.adapter.getAutoStartStatus()
  }

  public setEnabled(enabled: boolean): Promise<WindowsAutoStartStatus> {
    const task = this.pendingChain.then(async () => {
      const current = await this.adapter.getAutoStartStatus()
      if (!current.supported || !current.eligible) {
        throw new Error(
          current.ineligibleReason ||
            "Windows Auto-Start is unavailable in this environment (DEV PREVIEW / non-installed build).",
        )
      }

      const updated = await this.adapter.setAutoStartEnabled(enabled)
      if (
        updated.savedPreference !== enabled ||
        updated.registered !== enabled
      ) {
        throw new Error(
          enabled
            ? "Windows startup registration could not be verified. Setting was not enabled."
            : "Windows startup entry could not be cleanly removed.",
        )
      }

      await this.adapter.persistPreference(enabled)
      return updated
    })

    // Keep queue alive even when an individual toggle fails
    this.pendingChain = task.catch(() => {})
    return task
  }
}

export const autoStartController = new AutoStartController()
