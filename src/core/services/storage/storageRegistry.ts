import { desktopBridge } from '../../desktop/desktopBridge'
import type { IStorageAdapter } from '../contracts/IStorageAdapter'
import { sqliteStorageAdapter, SqliteStorageAdapter } from './SqliteStorageAdapter'
import { indexedDbStorageAdapter, IndexedDbStorageAdapter } from './IndexedDbStorageAdapter'

/**
 * Authoritative Storage Adapter Resolver
 *
 * Automatically resolves the environment-appropriate storage adapter:
 * - Desktop (Tauri): Native SQLite via parameterized Rust IPC (`SqliteStorageAdapter`)
 * - Browser (Web Dev / Standalone): Browser-native persistent IndexedDB (`IndexedDbStorageAdapter`)
 */
export function getStorageAdapter(): IStorageAdapter {
  if (desktopBridge.isRunningInDesktop()) {
    return sqliteStorageAdapter
  }
  return indexedDbStorageAdapter
}

/**
 * Universal Storage Adapter Proxy
 *
 * Delegating singleton that routes every call dynamically to the active environment's adapter.
 */
export const storageAdapter: IStorageAdapter = {
  initialize: () => getStorageAdapter().initialize(),
  migrate: (targetVersion) => getStorageAdapter().migrate(targetVersion),
  getCurrentSchemaVersion: () => getStorageAdapter().getCurrentSchemaVersion(),
  query: (entity, spec) => getStorageAdapter().query(entity, spec),
  getById: (entity, id) => getStorageAdapter().getById(entity, id),
  insert: (entity, record) => getStorageAdapter().insert(entity, record),
  update: (entity, id, patch) => getStorageAdapter().update(entity, id, patch),
  transaction: (work) => getStorageAdapter().transaction(work),
  softDelete: (entity, id) => getStorageAdapter().softDelete(entity, id),
  restore: (entity, id) => getStorageAdapter().restore(entity, id),
  getPendingSync: (entity) => getStorageAdapter().getPendingSync(entity),
  acknowledgeSync: (entity, ids, syncedAt) => getStorageAdapter().acknowledgeSync(entity, ids, syncedAt),
  purgeAcknowledgedTombstones: (entity, olderThanTimestamp) => getStorageAdapter().purgeAcknowledgedTombstones(entity, olderThanTimestamp),
  applySettingsPatch: (patch, watermarks) => getStorageAdapter().applySettingsPatch(patch, watermarks),
  commitSessionActivity: (params) => {
    const adapter = getStorageAdapter()
    if (!adapter.commitSessionActivity) {
      throw new Error('commitSessionActivity is not supported on this adapter')
    }
    return adapter.commitSessionActivity(params)
  },
  recordDomainObservation: (input) => getStorageAdapter().recordDomainObservation(input),
  getDailyDomainObservations: (cycleDate, browserFamily) => getStorageAdapter().getDailyDomainObservations(cycleDate, browserFamily),
  pruneDailyDomainObservations: (cutoffCycleDate) => getStorageAdapter().pruneDailyDomainObservations(cutoffCycleDate),
  deleteDailyDomainObservations: (cycleDate) => getStorageAdapter().deleteDailyDomainObservations(cycleDate),
  getWebsiteUsageSummaries: (cycleDates, browserFamilyFilter) => getStorageAdapter().getWebsiteUsageSummaries(cycleDates, browserFamilyFilter),
  getBrowserWebsiteBreakdowns: (cycleDates) => getStorageAdapter().getBrowserWebsiteBreakdowns(cycleDates),
  recordWebsiteDurationDelta: (cycleDate, browserFamily, domain, durationDeltaSeconds, sessionId, startTime, endTime, detailLevel) =>
    getStorageAdapter().recordWebsiteDurationDelta(cycleDate, browserFamily, domain, durationDeltaSeconds, sessionId, startTime, endTime, detailLevel),
  deleteWebsiteDurationData: (cycleDate, domain) => getStorageAdapter().deleteWebsiteDurationData(cycleDate, domain),
  exportAllStores: () => {
    const adapter = getStorageAdapter()
    if (adapter.exportAllStores) return adapter.exportAllStores()
    throw new Error('exportAllStores is not supported on this adapter')
  },
  restoreAllStores: (data) => {
    const adapter = getStorageAdapter()
    if (adapter.restoreAllStores) return adapter.restoreAllStores(data)
    throw new Error('restoreAllStores is not supported on this adapter')
  },
  getStoreCounts: () => {
    const adapter = getStorageAdapter()
    if (adapter.getStoreCounts) return adapter.getStoreCounts()
    return Promise.resolve({})
  },
}

export { SqliteStorageAdapter, sqliteStorageAdapter }
export { IndexedDbStorageAdapter, indexedDbStorageAdapter }

