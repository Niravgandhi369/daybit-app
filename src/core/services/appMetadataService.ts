/**
 * Daybit Application Metadata & Icon Resolution Service
 *
 * Resolves authentic Windows application friendly names and original icons
 * via desktopBridge IPC, with graceful browser fallbacks.
 *
 * Invariants:
 * 1. Resolves friendly names using Windows VersionInfo (FileDescription/ProductName) and Shell display names.
 * 2. Extracts original Windows application icons as Base64 PNG data URLs.
 * 3. Caches metadata in memory to prevent redundant IPC extraction calls.
 * 4. Never alters underlying activity session process names or SQLite schemas.
 * 5. Provides synchronous friendly name formatting fallback for instant zero-latency UI rendering.
 */

import { useState, useEffect } from 'react'
import {
  desktopBridge,
  formatFriendlyAppName,
  type AppMetadata,
} from '../desktop/desktopBridge'
import { resolveKnownAppIcon } from './knownAppIcons'
import { BoundedDerivedCache, InFlightDeduplicator } from '../utils/derivedSummaryCache'
import { getStoredItem, setStoredItem } from '../utils/storage'

const ICON_CACHE_STORAGE_KEY = 'daybit-app-icon-cache-v1'
const MAX_PERSISTED_ICON_ENTRIES = 200

export class AppMetadataService {
  private static instance: AppMetadataService | null = null
  private cache = new BoundedDerivedCache<AppMetadata>(500)
  private inFlight = new InFlightDeduplicator<AppMetadata>()
  private listeners: Array<() => void> = []

  constructor() {
    this.hydrateFromLocalCache()
  }

  private hydrateFromLocalCache(): void {
    try {
      const saved = getStoredItem<Record<string, AppMetadata>>(ICON_CACHE_STORAGE_KEY, {})
      if (saved && typeof saved === 'object') {
        for (const [key, meta] of Object.entries(saved).slice(0, MAX_PERSISTED_ICON_ENTRIES)) {
          if (meta && typeof meta.executableName === 'string') {
            this.cache.set(key.toLowerCase(), meta)
          }
        }
      }
    } catch { }
  }

  private persistToLocalCache(): void {
    try {
      const snapshot: Record<string, AppMetadata> = {}
      const keys = this.cache.keys().slice(-MAX_PERSISTED_ICON_ENTRIES)
      for (const k of keys) {
        const val = this.cache.get(k)
        if (val && val.iconDataUrl) {
          snapshot[k] = val
        }
      }
      setStoredItem(ICON_CACHE_STORAGE_KEY, snapshot)
    } catch { }
  }

  public static getInstance(): AppMetadataService {
    if (!AppMetadataService.instance) {
      AppMetadataService.instance = new AppMetadataService()
    }
    return AppMetadataService.instance
  }

  /**
   * Subscribe to metadata cache updates.
   */
  public subscribe(listener: () => void): () => void {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (err) {
        console.warn('[AppMetadataService] Listener error:', err)
      }
    }
  }

  /**
   * Synchronously get friendly application name from cache or fallback formatter.
   */
  public getFriendlyName(executableName: string): string {
    if (!executableName) return ''
    const key = executableName.trim().toLowerCase()
    const cached = this.cache.get(key)
    if (cached && cached.friendlyName) {
      return cached.friendlyName
    }
    return formatFriendlyAppName(executableName)
  }

  /**
   * Synchronously get original icon data URL (if cached).
   */
  public getIconDataUrl(executableName: string): string | null {
    if (!executableName) return null
    const key = executableName.trim().toLowerCase()
    return this.cache.get(key)?.iconDataUrl ?? resolveKnownAppIcon(executableName) ?? null
  }

  /**
   * Synchronously get full cached metadata (or fallback representation).
   */
  public getCachedMetadata(executableName: string): AppMetadata {
    const key = executableName.trim().toLowerCase()
    const existing = this.cache.get(key)
    if (existing) {
      return existing
    }
    const knownIcon = resolveKnownAppIcon(executableName)
    return {
      executableName,
      friendlyName: formatFriendlyAppName(executableName),
      iconDataUrl: knownIcon,
      exePath: null,
      source: knownIcon ? 'bundled_known_icon' : 'initial_fallback',
    }
  }

  /**
   * Resolve metadata asynchronously for a single application.
   */
  public async resolveMetadata(executableName: string): Promise<AppMetadata> {
    const key = executableName.trim().toLowerCase()
    const cached = this.cache.get(key)
    if (cached && (cached.iconDataUrl || !desktopBridge.isRunningInDesktop())) {
      return cached
    }

    return await this.inFlight.run(key, async () => {
      const meta = await desktopBridge.getAppMetadata(executableName)
      this.cache.set(key, meta)
      if (meta.iconDataUrl) {
        this.persistToLocalCache()
      }
      this.notify()
      return meta
    })
  }

  /**
   * Batch resolve application metadata and original icons for multiple applications.
   */
  public async resolveBatch(executableNames: string[]): Promise<Record<string, AppMetadata>> {
    const unique = Array.from(new Set(executableNames.map((n) => n.trim()).filter(Boolean)))
    if (unique.length === 0) return {}

    // Identify which executables are missing or need icon resolution
    const needed: string[] = []
    const results: Record<string, AppMetadata> = {}

    for (const name of unique) {
      const key = name.toLowerCase()
      const cached = this.cache.get(key)
      if (cached && (cached.iconDataUrl || !desktopBridge.isRunningInDesktop())) {
        results[key] = cached
      } else {
        needed.push(name)
      }
    }

    if (needed.length === 0) {
      return results
    }

    try {
      const batchResult = await desktopBridge.getAppMetadataBatch(needed)
      let hasNewData = false
      for (const [key, meta] of Object.entries(batchResult)) {
        this.cache.set(key.toLowerCase(), meta)
        results[key.toLowerCase()] = meta
        hasNewData = true
      }
      if (hasNewData) {
        this.persistToLocalCache()
        this.notify()
      }
    } catch (err) {
      console.warn('[AppMetadataService] Batch resolution failed:', err)
      for (const name of needed) {
        const key = name.toLowerCase()
        const fallback: AppMetadata = {
          executableName: name,
          friendlyName: formatFriendlyAppName(name),
          iconDataUrl: null,
          exePath: null,
          source: 'error_fallback',
        }
        this.cache.set(key, fallback)
        results[key] = fallback
      }
    }

    return results
  }
}

export const appMetadataService = AppMetadataService.getInstance()

/**
 * React hook to access friendly application name and original icon reactively.
 */
export function useAppMetadata(executableName: string): {
  friendlyName: string
  iconDataUrl: string | null
  metadata: AppMetadata
} {
  const [, setTick] = useState(0)

  useEffect(() => {
    if (!executableName) return
    appMetadataService.resolveMetadata(executableName)
    return appMetadataService.subscribe(() => setTick((t) => t + 1))
  }, [executableName])

  const metadata = appMetadataService.getCachedMetadata(executableName)
  return {
    friendlyName: metadata.friendlyName,
    iconDataUrl: metadata.iconDataUrl,
    metadata,
  }
}

/**
 * React hook to batch-resolve multiple application names.
 */
export function useBatchAppMetadata(executableNames: string[]): {
  getFriendlyName: (name: string) => string
  getIconDataUrl: (name: string) => string | null
} {
  const [, setTick] = useState(0)
  const namesKey = executableNames.slice().sort().join('|')

  useEffect(() => {
    if (executableNames.length === 0) return
    appMetadataService.resolveBatch(executableNames)
    return appMetadataService.subscribe(() => setTick((t) => t + 1))
  }, [namesKey])

  return {
    getFriendlyName: (name: string) => appMetadataService.getFriendlyName(name),
    getIconDataUrl: (name: string) => appMetadataService.getIconDataUrl(name),
  }
}
