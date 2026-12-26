import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

const memoryStore: Record<string, string> = {}
const globalTarget = globalThis as unknown as {
  localStorage: Storage
  window: typeof globalThis
}
globalTarget.localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => {
    memoryStore[k] = v
  },
  removeItem: (k: string) => {
    delete memoryStore[k]
  },
  clear: () => {
    Object.keys(memoryStore).forEach((k) => delete memoryStore[k])
  },
  length: 0,
  key: () => null,
}
globalTarget.window = globalThis

import {
  AutoStartController,
  type AutoStartBridgeAdapter,
} from "../../src/core/services/autoStartService"
import { MockSettingsService } from "../../src/core/services/mock/mockSettingsService"
import { dataModeService } from "../../src/core/services/dataModeService"
import { setStoredItem } from "../../src/core/utils/storage"
import type { WindowsAutoStartStatus } from "../../src/core/desktop/desktopBridge"

test("Windows Auto-Start defaults to OFF and sanitizes invalid/corrupt preference safely", async () => {
  localStorage.clear()
  dataModeService.setMode("real")

  const fresh = new MockSettingsService()
  await fresh.initialize()
  assert.equal(fresh.getSettings().launchOnWindowsStartup, false)

  // Corrupt non-boolean value in stored settings must fail closed to false
  setStoredItem("settings", {
    ...fresh.getSettings(),
    launchOnWindowsStartup: "yes-corrupt",
  })
  const reloaded = new MockSettingsService()
  await reloaded.initialize()
  assert.equal(reloaded.getSettings().launchOnWindowsStartup, false)
})

test("AutoStartController enables, disables, and persists preference cleanly for eligible release builds", async () => {
  let savedPref = false
  let registered = false

  const adapter: AutoStartBridgeAdapter = {
    getAutoStartStatus: async () => ({
      supported: true,
      eligible: true,
      ineligibleReason: null,
      savedPreference: savedPref,
      registered,
      registeredCommand: registered
        ? '"C:\\Program Files\\Daybit\\daybit-desktop.exe" --autostart'
        : null,
      osDisabled: false,
      effectiveState: registered ? "enabled" : "disabled",
      executablePath: "C:\\Program Files\\Daybit\\daybit-desktop.exe",
    }),
    setAutoStartEnabled: async (enabled: boolean) => {
      registered = enabled
      savedPref = enabled
      return adapter.getAutoStartStatus()
    },
    persistPreference: async (enabled: boolean) => {
      savedPref = enabled
    },
  }

  const ctrl = new AutoStartController(adapter)
  const onState = await ctrl.setEnabled(true)
  assert.equal(onState.savedPreference, true)
  assert.equal(onState.registered, true)
  assert.equal(onState.effectiveState, "enabled")

  const offState = await ctrl.setEnabled(false)
  assert.equal(offState.savedPreference, false)
  assert.equal(offState.registered, false)
  assert.equal(offState.effectiveState, "disabled")
})

test("AutoStartController blocks DEV PREVIEW and failed registration without false success", async () => {
  const devCtrl = new AutoStartController({
    getAutoStartStatus: async () => ({
      supported: true,
      eligible: false,
      ineligibleReason:
        "Windows Auto-Start is disabled in DEV PREVIEW / debug builds.",
      savedPreference: false,
      registered: false,
      registeredCommand: null,
      osDisabled: false,
      effectiveState: "ineligible",
      executablePath: "P:\\repo\\src-tauri\\target\\debug\\daybit-desktop.exe",
    }),
    setAutoStartEnabled: async () => {
      throw new Error("Should not be called in DEV PREVIEW")
    },
    persistPreference: async () => {
      throw new Error("Should not persist in DEV PREVIEW")
    },
  })

  await assert.rejects(() => devCtrl.setEnabled(true), /DEV PREVIEW/i)

  let persistedCalled = false
  const failingCtrl = new AutoStartController({
    getAutoStartStatus: async () => ({
      supported: true,
      eligible: true,
      ineligibleReason: null,
      savedPreference: false,
      registered: false,
      registeredCommand: null,
      osDisabled: false,
      effectiveState: "disabled",
      executablePath: "C:\\Program Files\\Daybit\\daybit-desktop.exe",
    }),
    setAutoStartEnabled: async () => ({
      supported: true,
      eligible: true,
      ineligibleReason: null,
      savedPreference: false,
      registered: false,
      registeredCommand: null,
      osDisabled: false,
      effectiveState: "disabled",
      executablePath: "C:\\Program Files\\Daybit\\daybit-desktop.exe",
    }),
    persistPreference: async () => {
      persistedCalled = true
    },
  })

  await assert.rejects(
    () => failingCtrl.setEnabled(true),
    /could not be verified/i,
  )
  assert.equal(persistedCalled, false)
})

test("AutoStartController serializes rapid toggles so final state matches latest user choice", async () => {
  let savedPref = false
  let registered = false
  const ops: boolean[] = []

  const adapter: AutoStartBridgeAdapter = {
    getAutoStartStatus: async (): Promise<WindowsAutoStartStatus> => ({
      supported: true,
      eligible: true,
      ineligibleReason: null,
      savedPreference: savedPref,
      registered,
      registeredCommand: registered
        ? '"C:\\Program Files\\Daybit\\daybit-desktop.exe" --autostart'
        : null,
      osDisabled: false,
      effectiveState: registered ? "enabled" : "disabled",
      executablePath: "C:\\Program Files\\Daybit\\daybit-desktop.exe",
    }),
    setAutoStartEnabled: async (enabled: boolean) => {
      await new Promise((r) => setTimeout(r, enabled ? 20 : 5))
      ops.push(enabled)
      registered = enabled
      savedPref = enabled
      return adapter.getAutoStartStatus()
    },
    persistPreference: async (enabled: boolean) => {
      savedPref = enabled
    },
  }

  const ctrl = new AutoStartController(adapter)
  await Promise.all([
    ctrl.setEnabled(true),
    ctrl.setEnabled(false),
    ctrl.setEnabled(true),
    ctrl.setEnabled(false),
  ])
  assert.deepEqual(ops, [true, false, true, false])
  assert.equal(registered, false)
  assert.equal(savedPref, false)
})

test("NSIS installer & hooks preserve upgrade preference and clean only Daybit Run key on uninstall", () => {
  const root = path.resolve(process.cwd())
  const nsi = fs.readFileSync(
    path.join(root, "src-tauri", "nsis", "installer.nsi"),
    "utf-8",
  )
  const hooks = fs.readFileSync(
    path.join(root, "src-tauri", "nsis", "hooks.nsh"),
    "utf-8",
  )

  // Uninstall removes only Daybit Run value when not in update mode
  assert.ok(nsi.includes("${If} $UpdateMode <> 1"))
  assert.ok(
    nsi.includes(
      'DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "${PRODUCTNAME}"',
    ),
  )

  // Upgrade hook only repairs an already-existing Run value and never touches StartupApproved
  assert.ok(
    hooks.includes(
      'ReadRegStr $0 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "${PRODUCTNAME}"',
    ),
  )
  assert.ok(
    hooks.includes(
      'WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "${PRODUCTNAME}"',
    ),
  )
  assert.equal(/WriteReg\w+[^\r\n]*StartupApproved/i.test(hooks), false)
  assert.equal(/DeleteReg\w+[^\r\n]*StartupApproved/i.test(hooks), false)
})
