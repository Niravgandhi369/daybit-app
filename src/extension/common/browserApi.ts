/**
 * Unified Cross-Browser WebExtensions API Abstraction
 *
 * Adheres to NUPSF v0.1 & NIRAV-LEGAL-001 v2.0.
 *
 * Zero external typing dependencies. Normalizes differences between:
 * - Google Chrome (Chromium Manifest V3)
 * - Microsoft Edge (Chromium Manifest V3)
 * - Brave (Chromium Manifest V3)
 * - Mozilla Firefox (Firefox WebExtensions MV3 / MV2)
 */

import type { BrowserType } from '../../core/models/device.model.ts'

export interface ExtensionTab {
  id?: number
  windowId?: number
  url?: string
  title?: string
  active?: boolean
  incognito?: boolean
  status?: string
}

export interface ExtensionWindow {
  id?: number
  focused?: boolean
  incognito?: boolean
  type?: string
  tabs?: ExtensionTab[]
}

export interface ExtensionAlarm {
  name: string
  scheduledTime: number
  periodInMinutes?: number
}

export type ExtensionIdleState = 'active' | 'idle' | 'locked' | 'unknown'

export interface BrowserStorageArea {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string | string[]): Promise<void>
}

// Global browser object reference (Firefox 'browser' or Chromium 'chrome')
export const getBrowserGlobal = (): any => {
  if (typeof globalThis !== 'undefined') {
    if ((globalThis as any).browser && (globalThis as any).browser.runtime) {
      return (globalThis as any).browser
    }
    if ((globalThis as any).chrome && (globalThis as any).chrome.runtime) {
      return (globalThis as any).chrome
    }
  }
  if (typeof window !== 'undefined') {
    if ((window as any).browser && (window as any).browser.runtime) {
      return (window as any).browser
    }
    if ((window as any).chrome && (window as any).chrome.runtime) {
      return (window as any).chrome
    }
  }
  if (typeof self !== 'undefined') {
    if ((self as any).browser && (self as any).browser.runtime) {
      return (self as any).browser
    }
    if ((self as any).chrome && (self as any).chrome.runtime) {
      return (self as any).chrome
    }
  }
  return null
}

const braveIsBraveCache = new WeakMap<object, boolean>()
const highEntropyBrandCache = new WeakMap<object, BrowserType>()

function detectFromBrandList(brands: unknown): BrowserType | null {
  if (!Array.isArray(brands)) return null
  for (const entry of brands) {
    const brand = typeof (entry as any)?.brand === 'string' ? (entry as any).brand.toLowerCase() : ''
    if (!brand) continue
    if (brand.includes('edge')) {
      return 'edge'
    }
    if (brand.includes('brave')) {
      return 'brave'
    }
  }
  return null
}

/**
 * Detect runtime browser brand synchronously without telemetry.
 * Supports Windows Edge, Firefox, Brave (via UA, User-Agent Client Hints in MV3
 * Service Workers, navigator.brave API, or Brave runtime namespaces), and Chrome.
 */
export function detectBrowserType(): BrowserType {
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : undefined
  const ua = typeof nav?.userAgent === 'string' ? nav.userAgent : ''

  if (ua.includes('Edg/')) {
    return 'edge'
  }
  if (ua.includes('Firefox/')) {
    return 'firefox'
  }
  if (ua.includes('Brave/')) {
    return 'brave'
  }

  // Chromium MV3 Service Workers expose navigator.userAgentData.brands (including "Brave" / "Microsoft Edge")
  const uaData = nav?.userAgentData
  if (uaData) {
    const cachedBrand = highEntropyBrandCache.get(uaData)
    if (cachedBrand) {
      return cachedBrand
    }
    const brandMatch = detectFromBrandList(uaData.brands)
    if (brandMatch) {
      return brandMatch
    }
  }

  // Window/worker navigator.brave.isBrave API
  const braveApi = nav?.brave
  if (braveApi && typeof braveApi.isBrave === 'function') {
    const cachedResult = braveIsBraveCache.get(braveApi)
    if (cachedResult === false) {
      return 'chrome'
    }
    return 'brave'
  }

  // Defensive check for Brave-specific extension runtime namespaces in MV3 workers
  const bg = getBrowserGlobal()
  if (bg && (bg.braveTheme || bg.braveRewards || bg.braveWallet || bg.shields)) {
    return 'brave'
  }

  return 'chrome'
}

/**
 * Asynchronously resolves runtime browser brand, awaiting `navigator.brave.isBrave()`
 * and `navigator.userAgentData.getHighEntropyValues(['brands', 'fullVersionList'])`
 * when available in Chromium MV3 Service Workers or extension popups.
 */
export async function resolveBrowserType(): Promise<BrowserType> {
  const syncDetected = detectBrowserType()
  if (syncDetected === 'edge' || syncDetected === 'firefox') {
    return syncDetected
  }

  const nav = typeof navigator !== 'undefined' ? (navigator as any) : undefined
  if (!nav) {
    return syncDetected
  }

  // 1. Resolve navigator.brave.isBrave() when exposed (caches boolean result safely per object ref)
  const braveApi = nav.brave
  if (braveApi && typeof braveApi.isBrave === 'function') {
    try {
      const confirmed = Boolean(await braveApi.isBrave())
      braveIsBraveCache.set(braveApi, confirmed)
      if (confirmed) {
        return 'brave'
      }
    } catch {
      // Ignore probe failure and continue checking Client Hints
    }
  }

  // 2. Resolve Chromium User-Agent Client Hints (fullVersionList / brands) in MV3 workers
  const uaData = nav.userAgentData
  if (uaData && typeof uaData.getHighEntropyValues === 'function') {
    try {
      const hints = await uaData.getHighEntropyValues(['brands', 'fullVersionList'])
      const match =
        detectFromBrandList(hints?.fullVersionList) ??
        detectFromBrandList(hints?.brands)
      if (match) {
        highEntropyBrandCache.set(uaData, match)
        return match
      }
    } catch {
      // Ignore if Client Hints query rejected
    }
  }

  return detectBrowserType()
}

/**
 * Normalizes callback and promise-based WebExtensions API calls
 */
function promisify<T>(fn: (callback: (result: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    try {
      fn((result: T) => {
        const bg = getBrowserGlobal()
        const err = bg?.runtime?.lastError
        if (err) {
          reject(new Error(err.message || String(err)))
        } else {
          resolve(result)
        }
      })
    } catch (e) {
      reject(e)
    }
  })
}

// ==========================================
// TABS API
// ==========================================
export const browserTabs = {
  async readWatchIdentity(tabId: number): Promise<import('../content/youtubeIdentity').VerifiedYouTubeIdentityPayload | null> {
    try {
      return await getBrowserGlobal()?.tabs?.sendMessage(tabId, { type: 'READ_WATCH_IDENTITY' }, { frameId: 0 }) ?? null
    } catch {
      return null
    }
  },

  async query(queryInfo: { active?: boolean; currentWindow?: boolean; lastFocusedWindow?: boolean; windowId?: number }): Promise<ExtensionTab[]> {
    const bg = getBrowserGlobal()
    if (!bg?.tabs?.query) {
      if (bg) {
        // In browser runtime with missing tabs API: fail closed with empty array
        return []
      }
      // In-memory / Node.js test environment without browser global
      if ((globalThis as any).__mockTabsQuery !== undefined) {
        return (globalThis as any).__mockTabsQuery(queryInfo)
      }
      if ((globalThis as any).__mockTabs !== undefined) {
        return (globalThis as any).__mockTabs
      }
      const activeSess =
        (globalThis as any).__activeSession ??
        ((globalThis as any).__currentActiveSessionGetter ? (globalThis as any).__currentActiveSessionGetter() : null)
      if (activeSess && (queryInfo.windowId === undefined || queryInfo.windowId === activeSess.windowId)) {
        return [{ id: activeSess.tabId, windowId: activeSess.windowId, active: true, url: `https://${activeSess.domain}/` }]
      }
      return [{ id: 1, windowId: queryInfo.windowId ?? 1, active: true, url: 'https://example.com/' }]
    }

    // If native promise returned
    try {
      const res = bg.tabs.query(queryInfo)
      if (res && typeof res.then === 'function') {
        return await res
      }
    } catch {
      // Fallback to callback below
    }

    return promisify<ExtensionTab[]>((cb) => bg.tabs.query(queryInfo, cb)).catch(() => [])
  },

  async get(tabId: number): Promise<ExtensionTab | null> {
    const bg = getBrowserGlobal()
    if (!bg?.tabs?.get) return null

    try {
      const res = bg.tabs.get(tabId)
      if (res && typeof res.then === 'function') {
        return await res
      }
    } catch {
      // Fallback
    }

    return promisify<ExtensionTab | null>((cb) => bg.tabs.get(tabId, cb)).catch(() => null)
  },

  onActivated: {
    addListener(callback: (activeInfo: { tabId: number; windowId: number }) => void) {
      const bg = getBrowserGlobal()
      bg?.tabs?.onActivated?.addListener(callback)
    },
    removeListener(callback: (activeInfo: { tabId: number; windowId: number }) => void) {
      const bg = getBrowserGlobal()
      bg?.tabs?.onActivated?.removeListener(callback)
    },
  },

  onUpdated: {
    addListener(callback: (tabId: number, changeInfo: { url?: string; status?: string }, tab: ExtensionTab) => void) {
      const bg = getBrowserGlobal()
      bg?.tabs?.onUpdated?.addListener(callback)
    },
    removeListener(callback: (tabId: number, changeInfo: { url?: string; status?: string }, tab: ExtensionTab) => void) {
      const bg = getBrowserGlobal()
      bg?.tabs?.onUpdated?.removeListener(callback)
    },
  },

  onRemoved: {
    addListener(callback: (tabId: number, removeInfo: { windowId: number; isWindowClosing: boolean }) => void) {
      const bg = getBrowserGlobal()
      bg?.tabs?.onRemoved?.addListener(callback)
    },
    removeListener(callback: (tabId: number, removeInfo: { windowId: number; isWindowClosing: boolean }) => void) {
      const bg = getBrowserGlobal()
      bg?.tabs?.onRemoved?.removeListener(callback)
    },
  },

  onReplaced: {
    addListener(callback: (addedTabId: number, removedTabId: number) => void) {
      const bg = getBrowserGlobal()
      bg?.tabs?.onReplaced?.addListener(callback)
    },
    removeListener(callback: (addedTabId: number, removedTabId: number) => void) {
      const bg = getBrowserGlobal()
      bg?.tabs?.onReplaced?.removeListener(callback)
    },
  },
}

// ==========================================
// WINDOWS API
// ==========================================
export const WINDOW_ID_NONE = -1

export const browserWindows = {
  WINDOW_ID_NONE,

  async getLastFocused(getInfo?: { populate?: boolean }): Promise<ExtensionWindow | null> {
    const bg = getBrowserGlobal()
    if (!bg?.windows?.getLastFocused) {
      if (bg) {
        // In browser runtime with missing windows API: fail closed with null
        return null
      }
      // In-memory / Node.js test environment without browser global
      if ((globalThis as any).__mockLastFocused !== undefined) {
        return (globalThis as any).__mockLastFocused
      }
      const activeSess =
        (globalThis as any).__activeSession ??
        ((globalThis as any).__currentActiveSessionGetter ? (globalThis as any).__currentActiveSessionGetter() : null)
      const winId = activeSess?.windowId ?? 1
      return { id: winId, focused: true }
    }

    try {
      const res = bg.windows.getLastFocused(getInfo)
      if (res && typeof res.then === 'function') {
        return await res
      }
    } catch {
      // Fallback
    }

    return promisify<ExtensionWindow | null>((cb) => bg.windows.getLastFocused(getInfo, cb)).catch(() => null)
  },

  onFocusChanged: {
    addListener(callback: (windowId: number) => void) {
      const bg = getBrowserGlobal()
      bg?.windows?.onFocusChanged?.addListener(callback)
    },
    removeListener(callback: (windowId: number) => void) {
      const bg = getBrowserGlobal()
      bg?.windows?.onFocusChanged?.removeListener(callback)
    },
  },
}

// ==========================================
// IDLE API
// ==========================================
export const browserIdle = {
  async queryState(detectionIntervalInSeconds: number): Promise<ExtensionIdleState> {
    const bg = getBrowserGlobal()
    if (!bg?.idle?.queryState) {
      if (bg) {
        // In browser runtime with missing idle API: fail closed with 'unknown'
        return 'unknown'
      }
      // In-memory / Node.js test environment without browser global
      return ((globalThis as any).__mockIdleState || 'active') as ExtensionIdleState
    }

    try {
      const res = bg.idle.queryState(detectionIntervalInSeconds)
      if (res && typeof res.then === 'function') {
        const state = await res
        return (state === 'active' || state === 'idle' || state === 'locked') ? state : 'unknown'
      }
    } catch {
      // Fallback
    }

    return promisify<ExtensionIdleState>((cb) => bg.idle.queryState(detectionIntervalInSeconds, cb))
      .then((state) => (state === 'active' || state === 'idle' || state === 'locked') ? state : 'unknown')
      .catch(() => 'unknown')
  },

  setDetectionInterval(intervalInSeconds: number) {
    const bg = getBrowserGlobal()
    bg?.idle?.setDetectionInterval?.(intervalInSeconds)
  },

  onStateChanged: {
    addListener(callback: (newState: ExtensionIdleState) => void) {
      const bg = getBrowserGlobal()
      bg?.idle?.onStateChanged?.addListener(callback)
    },
    removeListener(callback: (newState: ExtensionIdleState) => void) {
      const bg = getBrowserGlobal()
      bg?.idle?.onStateChanged?.removeListener(callback)
    },
  },
}

// ==========================================
// ALARMS API
// ==========================================
export const browserAlarms = {
  create(name: string, alarmInfo: { periodInMinutes?: number; delayInMinutes?: number; when?: number }) {
    const bg = getBrowserGlobal()
    bg?.alarms?.create?.(name, alarmInfo)
  },

  async clear(name: string): Promise<boolean> {
    const bg = getBrowserGlobal()
    if (!bg?.alarms?.clear) return false

    try {
      const res = bg.alarms.clear(name)
      if (res && typeof res.then === 'function') {
        return await res
      }
    } catch {
      // Fallback
    }

    return promisify<boolean>((cb) => bg.alarms.clear(name, cb)).catch(() => false)
  },

  onAlarm: {
    addListener(callback: (alarm: ExtensionAlarm) => void) {
      const bg = getBrowserGlobal()
      bg?.alarms?.onAlarm?.addListener(callback)
    },
    removeListener(callback: (alarm: ExtensionAlarm) => void) {
      const bg = getBrowserGlobal()
      bg?.alarms?.onAlarm?.removeListener(callback)
    },
  },
}

// ==========================================
// STORAGE API
// ==========================================
export class MemoryStorageArea implements BrowserStorageArea {
  private store = new Map<string, unknown>()

  async get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>> {
    if (!keys) return Object.fromEntries(this.store.entries())
    if (typeof keys === 'string') {
      return this.store.has(keys) ? { [keys]: this.store.get(keys) } : {}
    }
    if (Array.isArray(keys)) {
      const result: Record<string, unknown> = {}
      for (const k of keys) {
        if (this.store.has(k)) result[k] = this.store.get(k)
      }
      return result
    }
    const result: Record<string, unknown> = { ...keys }
    for (const k of Object.keys(keys)) {
      if (this.store.has(k)) result[k] = this.store.get(k)
    }
    return result
  }

  async set(items: Record<string, unknown>): Promise<void> {
    for (const [k, v] of Object.entries(items)) {
      this.store.set(k, v)
    }
  }

  async remove(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys]
    for (const k of list) {
      this.store.delete(k)
    }
  }

  clear(): void {
    this.store.clear()
  }
}

export const fallbackLocalStorageArea = new MemoryStorageArea()
export const fallbackSessionStorageArea = new MemoryStorageArea()

// Deprecated alias for backwards-compatibility
export const fallbackStorageArea = fallbackLocalStorageArea

export function isSessionStorageSupported(): boolean {
  const bg = getBrowserGlobal()
  if (!bg) {
    // In headless Node test environments without browser globals, fallback memory area is active
    return true
  }
  return Boolean(bg?.storage?.session)
}

function wrapStorageArea(areaName: 'local' | 'session'): BrowserStorageArea {
  const fallback = areaName === 'session' ? fallbackSessionStorageArea : fallbackLocalStorageArea
  return {
    async get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>> {
      const bg = getBrowserGlobal()
      const area = bg?.storage?.[areaName]
      if (!area) {
        if (bg && areaName === 'session') {
          throw new Error('UnsupportedBrowserError: browser.storage.session is not supported on this browser engine. Firefox 115+ or Chromium 102+ required.')
        }
        return fallback.get(keys)
      }

      if (typeof area.get === 'function') {
        try {
          const res = area.get(keys)
          if (res && typeof res.then === 'function') {
            return await res
          }
        } catch (err) {
          if (area.get.length <= 1) throw err
        }
      }

      return promisify<Record<string, unknown>>((cb) => area.get(keys, cb))
    },

    async set(items: Record<string, unknown>): Promise<void> {
      const bg = getBrowserGlobal()
      const area = bg?.storage?.[areaName]
      if (!area) {
        if (bg && areaName === 'session') {
          throw new Error('UnsupportedBrowserError: browser.storage.session is not supported on this browser engine. Firefox 115+ or Chromium 102+ required.')
        }
        return fallback.set(items)
      }

      if (typeof area.set === 'function') {
        try {
          const res = area.set(items)
          if (res && typeof res.then === 'function') {
            await res
            return
          }
        } catch (err) {
          if (area.set.length <= 1) throw err
        }
      }

      return promisify<void>((cb) => area.set(items, cb))
    },

    async remove(keys: string | string[]): Promise<void> {
      const bg = getBrowserGlobal()
      const area = bg?.storage?.[areaName]
      if (!area) {
        if (bg && areaName === 'session') {
          throw new Error('UnsupportedBrowserError: browser.storage.session is not supported on this browser engine. Firefox 115+ or Chromium 102+ required.')
        }
        return fallback.remove(keys)
      }

      if (typeof area.remove === 'function') {
        try {
          const res = area.remove(keys)
          if (res && typeof res.then === 'function') {
            await res
            return
          }
        } catch (err) {
          if (area.remove.length <= 1) throw err
        }
      }

      return promisify<void>((cb) => area.remove(keys, cb))
    },
  }
}

export const browserStorage = {
  local: wrapStorageArea('local'),
  session: wrapStorageArea('session'),
}

// ==========================================
// RUNTIME API
// ==========================================
export const browserRuntime = {
  getManifest(): { version: string; name: string } {
    const bg = getBrowserGlobal()
    return bg?.runtime?.getManifest?.() || { version: '1.0.0', name: 'Daybit' }
  },

  getURL(path: string): string {
    const bg = getBrowserGlobal()
    return bg?.runtime?.getURL?.(path) || path
  },

  async sendMessage<TRequest = unknown, TResponse = unknown>(message: TRequest): Promise<TResponse> {
    const bg = getBrowserGlobal()
    if (!bg?.runtime?.sendMessage) {
      throw new Error('Extension runtime sendMessage unavailable')
    }

    try {
      const res = bg.runtime.sendMessage(message)
      if (res && typeof res.then === 'function') {
        return await res
      }
    } catch {
      // Fallback
    }

    return promisify<TResponse>((cb) => bg.runtime.sendMessage(message, cb))
  },

  async sendNativeMessage<TRequest = unknown, TResponse = unknown>(
    application: string,
    message: TRequest
  ): Promise<TResponse> {
    const bg = getBrowserGlobal()
    if (!bg?.runtime?.sendNativeMessage) {
      if ((globalThis as any).__mockSendNativeMessage) {
        return (globalThis as any).__mockSendNativeMessage(application, message)
      }
      throw new Error('Native messaging unavailable: runtime.sendNativeMessage is not supported on this platform')
    }

    try {
      const res = bg.runtime.sendNativeMessage(application, message)
      if (res && typeof res.then === 'function') {
        return await res
      }
    } catch {
      // Fallback
    }

    return promisify<TResponse>((cb) => bg.runtime.sendNativeMessage(application, message, cb))
  },

  connectNative(application: string): any {
    const bg = getBrowserGlobal()
    if (bg?.runtime?.connectNative) {
      return bg.runtime.connectNative(application)
    }
    if ((globalThis as any).__mockConnectNative) {
      return (globalThis as any).__mockConnectNative(application)
    }
    throw new Error('Native messaging unavailable: runtime.connectNative is not supported on this platform')
  },

  onMessage: {
    addListener(callback: (message: any, sender: any, sendResponse: (response?: any) => void) => boolean | void) {
      const bg = getBrowserGlobal()
      bg?.runtime?.onMessage?.addListener(callback)
    },
    removeListener(callback: (message: any, sender: any, sendResponse: (response?: any) => void) => boolean | void) {
      const bg = getBrowserGlobal()
      bg?.runtime?.onMessage?.removeListener(callback)
    },
  },

  onStartup: {
    addListener(callback: () => void) {
      const bg = getBrowserGlobal()
      bg?.runtime?.onStartup?.addListener(callback)
    },
  },

  onInstalled: {
    addListener(callback: (details: { reason: string }) => void) {
      const bg = getBrowserGlobal()
      bg?.runtime?.onInstalled?.addListener(callback)
    },
  },
}

// ==========================================
// BADGE & ACTION API
// ==========================================
export const browserAction = {
  setBadgeText(details: { text: string }) {
    const bg = getBrowserGlobal()
    if (bg?.action?.setBadgeText) {
      bg.action.setBadgeText(details)
    } else if (bg?.browserAction?.setBadgeText) {
      bg.browserAction.setBadgeText(details)
    }
  },

  setBadgeBackgroundColor(details: { color: string }) {
    const bg = getBrowserGlobal()
    if (bg?.action?.setBadgeBackgroundColor) {
      bg.action.setBadgeBackgroundColor(details)
    } else if (bg?.browserAction?.setBadgeBackgroundColor) {
      bg.browserAction.setBadgeBackgroundColor(details)
    }
  },

  setTitle(details: { title: string }) {
    const bg = getBrowserGlobal()
    if (bg?.action?.setTitle) {
      bg.action.setTitle(details)
    } else if (bg?.browserAction?.setTitle) {
      bg.browserAction.setTitle(details)
    }
  },
}
