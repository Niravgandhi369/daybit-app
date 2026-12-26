import appAliases from './appAliases.json'
import { isTauri, invoke } from '@tauri-apps/api/core'
import type { CustomIdleMode, PassiveActivityState } from '../models'
import { resolveKnownAppIcon } from '../services/knownAppIcons'

/**
 * Desktop Application Runtime Information
 */
export interface DesktopInfo {
  appVersion: string
  platform: string
  isDesktop: boolean
  buildMode: string
}

/**
 * Authoritative Idle Mode Resolution from native tracker
 */
export interface AuthoritativeIdleResolution {
  effectiveThresholdMinutes: number
  matchType: 'domain' | 'app' | 'global' | 'general' | 'pending'
  matchedModeId: string | null
  matchedModeName: string | null
  matchedResourceValue: string | null
  generalThresholdMinutes: number
  hasConflict: boolean
  recentRules?: Array<{ at: string; name: string; minutes: number }>
  conflictExplanation?: string | null
}

/**
 * Native Tracker Live Status
 */
export interface TrackerLiveStatus {
  isRunning: boolean
  isPaused: boolean
  currentApp: string | null
  currentWindowTitle: string | null
  isIdle: boolean
  idleSeconds: number
  detailLevel: string
  totalTodayAppSeconds: number
  bufferedRetryIntervals?: number
  droppedRetryIntervals?: number
  lastPersistenceError?: string | null
  isStorageExhausted: boolean
  passiveMode?: PassiveActivityState | null
  effectiveIdleResolution?: AuthoritativeIdleResolution | null
}

/**
 * Strongly typed application metadata including friendly display name and original icon
 */
export interface AppMetadata {
  executableName: string
  friendlyName: string
  iconDataUrl: string | null
  exePath: string | null
  source: string
}

export interface WindowsAutoStartStatus {
  supported: boolean
  eligible: boolean
  ineligibleReason: string | null
  savedPreference: boolean
  registered: boolean
  registeredCommand: string | null
  osDisabled: boolean
  effectiveState: 'enabled' | 'disabled' | 'disabled_by_windows' | 'stale_path' | 'ineligible' | 'unsupported'
  executablePath: string | null
}

export const KNOWN_BROWSER_FRIENDLY_NAMES: Record<string, string> = appAliases

export function formatFriendlyAppName(rawName: string): string {
  if (!rawName || !rawName.trim()) return ''
  const trimmed = rawName.trim()
  const normalized = trimmed.toLowerCase()
  if (KNOWN_BROWSER_FRIENDLY_NAMES[normalized]) {
    return KNOWN_BROWSER_FRIENDLY_NAMES[normalized]
  }
  const stripped = normalized.endsWith('.exe') ? normalized.slice(0, -4) : normalized
  if (KNOWN_BROWSER_FRIENDLY_NAMES[stripped]) {
    return KNOWN_BROWSER_FRIENDLY_NAMES[stripped]
  }
  return stripped
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ') || trimmed
}

/**
 * Result information for a created or exported database backup
 */
export interface BackupInfo {
  filePath: string
  fileName: string
  sizeBytes: number
  createdAt: string
  schemaVersion: number
  isValid: boolean
}

/**
 * Detailed validation result for a candidate database backup snapshot.
 */
export interface BackupValidationDetails {
  isValid: boolean
  filePath: string
  fileName: string
  sizeBytes: number
  schemaVersion: number
  activeSchemaVersion: number
  isCompatible: boolean
  requiredTablesPresent: boolean
  missingTables: string[]
  activitySessionsCount: number
  studySessionsCount: number
  classificationRulesCount: number
  error: string | null
}

/**
 * Result information returned upon completing a complete user data purge.
 */
export interface PurgeSummary {
  activitySessionsDeleted: number
  dailyAppAggregatesDeleted: number
  dailyDomainAggregatesDeleted: number
  dailyIdleAggregatesDeleted: number
  idleSessionsDeleted: number
  manualActivityEntriesDeleted: number
  studySessionsDeleted: number
  studyResourcesDeleted: number
  studyGoalsDeleted: number
  goalAchievementEventsDeleted: number
  savedReportsDeleted: number
  classificationRulesDeleted: number
  activeCycleDeltasDeleted: number
  dailyDomainObservationsDeleted: number
  syncQueueDeleted: number
  syncConflictsDeleted: number
  syncWatermarksDeleted: number
  cycleConfigurationsDeleted?: number
  browserInstallationsDeleted?: number
  devicesDeleted?: number
  totalRecordsDeleted: number
  walCheckpoint?: {
    busy: boolean
    logFrames: number
    checkpointedFrames: number
    truncated: boolean
  }
  vacuumCompleted?: boolean
}

/**
 * Strongly Typed Native IPC Bridge
 *
 * Provides a clean separation between the React frontend and Tauri Rust desktop backend.
 * Gracefully operates in both standard browser (web development) and native Windows desktop environments.
 */
export class DesktopBridge {
  private static instance: DesktopBridge | null = null

  private constructor() {}

  public static getInstance(): DesktopBridge {
    if (!DesktopBridge.instance) {
      DesktopBridge.instance = new DesktopBridge()
    }
    return DesktopBridge.instance
  }

  /**
   * Check whether Daybit is executing within the native Tauri desktop runtime.
   */
  public isRunningInDesktop(): boolean {
    if (typeof window === 'undefined') return false
    return isTauri() || '__TAURI_INTERNALS__' in window || '__TAURI__' in window
  }

  /**
   * Retrieve native desktop environment metadata via typed IPC.
   */
  public async getDesktopInfo(): Promise<DesktopInfo> {
    if (!this.isRunningInDesktop()) {
      return {
        appVersion: '1.0.0-web',
        platform: 'web',
        isDesktop: false,
        buildMode: 'web',
      }
    }

    try {
      return await invoke<DesktopInfo>('get_desktop_info')
    } catch (err) {
      console.warn('Failed to invoke get_desktop_info IPC command:', err)
      return {
        appVersion: '1.0.0-desktop',
        platform: 'windows',
        isDesktop: true,
        buildMode: 'fallback',
      }
    }
  }

  /**
   * Ping the native desktop backend to verify bidirectional IPC handshake.
   */
  public async ping(): Promise<boolean> {
    if (!this.isRunningInDesktop()) {
      return false
    }

    try {
      return await invoke<boolean>('ping')
    } catch {
      return false
    }
  }

  /**
   * Retrieve live operational status of the native Windows tracking agent.
   */
  public async getTrackerStatus(): Promise<TrackerLiveStatus | null> {
    if (!this.isRunningInDesktop()) {
      return null
    }

    try {
      return await invoke<TrackerLiveStatus>('tracker_get_status')
    } catch (err) {
      console.warn('Failed to invoke tracker_get_status:', err)
      return null
    }
  }

  /**
   * Start the native Windows tracking background agent.
   */
  public async startTracker(): Promise<boolean> {
    if (!this.isRunningInDesktop()) {
      return false
    }

    try {
      await invoke('tracker_start')
      return true
    } catch (err) {
      console.error('Failed to start native tracker:', err)
      return false
    }
  }

  /**
   * Stop the native Windows tracking background agent and flush telemetry.
   */
  public async stopTracker(): Promise<boolean> {
    if (!this.isRunningInDesktop()) {
      return false
    }

    try {
      await invoke('tracker_stop')
      return true
    } catch (err) {
      console.error('Failed to stop native tracker:', err)
      return false
    }
  }

  /**
   * Pause the native Windows tracking background agent.
   */
  public async pauseTracker(): Promise<boolean> {
    if (!this.isRunningInDesktop()) {
      return false
    }

    try {
      await invoke('tracker_pause')
      return true
    } catch (err) {
      console.error('Failed to pause native tracker:', err)
      return false
    }
  }

  /**
   * Resume the native Windows tracking background agent.
   */
  public async resumeTracker(): Promise<boolean> {
    if (!this.isRunningInDesktop()) {
      return false
    }

    try {
      await invoke('tracker_resume')
      return true
    } catch (err) {
      console.error('Failed to resume native tracker:', err)
      return false
    }
  }

  /**
   * Set passive activity mode (watching lecture, reading, presentation)
   * to suppress keyboard/mouse idle detection during continuous passive consumption.
   */
  public async setPassiveMode(
    mode: 'lecture' | 'reading' | 'presentation' | string,
    label: string,
    maxDurationMinutes: number,
    studySessionId?: string | null
  ): Promise<boolean> {
    if (!this.isRunningInDesktop()) {
      return true
    }

    try {
      await invoke('tracker_set_passive_mode', {
        mode,
        label,
        maxDurationMinutes,
        studySessionId: studySessionId ?? null,
      })
      return true
    } catch (err) {
      console.error('Failed to set passive mode:', err)
      return false
    }
  }

  /**
   * Explicitly clear passive activity mode and resume standard idle detection.
   */
  public async clearPassiveMode(): Promise<boolean> {
    if (!this.isRunningInDesktop()) {
      return true
    }

    try {
      await invoke('tracker_clear_passive_mode')
      return true
    } catch (err) {
      console.error('Failed to clear passive mode:', err)
      return false
    }
  }

  /**
   * Sync custom idle modes to the desktop tracker.
   */
  public async syncCustomIdleModes(modes: CustomIdleMode[]): Promise<void> {
    const payload = modes.map(({ resources, ...mode }) => ({
      ...mode,
      resources: resources.map(({ type, ...resource }) => ({ ...resource, resourceType: type })),
    }))
    await invoke('tracker_set_custom_idle_modes', { modes: payload })
  }

  public async getCustomIdleModes(): Promise<CustomIdleMode[]> {
    type Snapshot = Omit<CustomIdleMode, 'resources'> & {
      resources: Array<Omit<CustomIdleMode['resources'][number], 'type'> & {resourceType: 'app' | 'domain'}>
    }
    const modes = await invoke<Snapshot[]>('tracker_get_custom_idle_modes')
    return modes.map(({resources, ...mode}) => ({
      ...mode,
      resources: resources.map(({resourceType, ...resource}, index) => ({
        ...resource, type: resourceType, id: resource.id || 'res_' + mode.id + '_' + index, addedAt: resource.addedAt || '',
      })),
    }))
  }

  /**
   * Query authoritative effective idle resolution directly from native desktop tracker.
   */
  public async getEffectiveIdleResolution(): Promise<AuthoritativeIdleResolution | null> {
    if (!this.isRunningInDesktop()) {
      return null
    }
    try {
      return await invoke<AuthoritativeIdleResolution>('tracker_get_effective_idle_resolution')
    } catch (err) {
      console.warn('Failed to get effective idle resolution from desktop tracker:', err)
      return null
    }
  }

  /**
   * Query the current passive activity state if active and unexpired.
   */
  public async getPassiveMode(): Promise<PassiveActivityState | null> {
    if (!this.isRunningInDesktop()) {
      return null
    }

    try {
      return await invoke<PassiveActivityState | null>('tracker_get_passive_mode')
    } catch (err) {
      console.warn('Failed to get passive mode:', err)
      return null
    }
  }

  /**
   * Export an atomic, consistent database snapshot.
   * - Desktop: Native SQLite online backup engine via Rust IPC
   * - Browser: Genuine client-side JSON export of all IndexedDB stores via Blob download
   */
  public async exportDatabase(targetPath?: string): Promise<BackupInfo> {
    if (!this.isRunningInDesktop()) {
      const { browserBackupService } = await import('../services/backup/browserBackupService')
      return await browserBackupService.exportBrowserBackup()
    }

    return await invoke<BackupInfo>('db_export_backup', {
      targetPath: targetPath ?? null,
    })
  }

  /**
   * Enumerate all existing backups in `%LOCALAPPDATA%\app.daybit.desktop\backups\`.
   */
  public async listBackups(): Promise<BackupInfo[]> {
    if (!this.isRunningInDesktop()) {
      return []
    }

    try {
      return await invoke<BackupInfo[]>('db_list_backups')
    } catch (err) {
      console.warn('Failed to list backups via IPC:', err)
      return []
    }
  }

  /**
   * Validate a candidate SQLite database snapshot before restoring.
   */
  public async validateBackup(backupPath: string): Promise<BackupValidationDetails> {
    if (!this.isRunningInDesktop()) {
      return {
        isValid: false,
        filePath: backupPath,
        fileName: backupPath.split(/[/\\]/).pop() || 'unknown.db',
        sizeBytes: 0,
        schemaVersion: 0,
        activeSchemaVersion: 6,
        isCompatible: false,
        requiredTablesPresent: false,
        missingTables: [],
        activitySessionsCount: 0,
        studySessionsCount: 0,
        classificationRulesCount: 0,
        error: 'Database validation is only available in native desktop runtime',
      }
    }

    return await invoke<BackupValidationDetails>('db_validate_backup', {
      backupPath,
    })
  }

  /**
   * Restore the active SQLite database from an existing validated backup file.
   */
  public async restoreBackup(backupPath: string): Promise<BackupInfo> {
    if (!this.isRunningInDesktop()) {
      throw new Error('Database restoration is only available in native desktop runtime')
    }

    return await invoke<BackupInfo>('db_restore_backup', {
      backupPath,
    })
  }

  /**
   * Open the native Windows file picker dialog to select a Daybit .db snapshot.
   */
  public async pickBackupFile(): Promise<string | null> {
    if (!this.isRunningInDesktop()) {
      return null
    }

    try {
      return await invoke<string | null>('db_pick_backup_file')
    } catch (err) {
      console.warn('Failed to open native file picker dialog via IPC:', err)
      return null
    }
  }

  /**
   * Prepares the application for a safe update:
   * 1. Stops the native tracking agent.
   * 2. Flushes database writes and checkpoints WAL.
   * 3. Creates an atomic, verified pre-update database backup with PRAGMA integrity_check.
   */
  public async prepareForUpdate(currentVersion: string): Promise<BackupInfo> {
    if (!this.isRunningInDesktop()) {
      return {
        filePath: 'browser-pre-update-backup.db',
        fileName: `daybit_pre_update_v${currentVersion.replace(/\./g, '_')}_mock.db`,
        sizeBytes: 2048,
        createdAt: new Date().toISOString(),
        schemaVersion: 4,
        isValid: true,
      }
    }

    return await invoke<BackupInfo>('updater_prepare_update', {
      currentVersion,
    })
  }

  /**
   * Verifies database integrity after update or migration.
   */
  public async verifyDatabaseIntegrity(): Promise<boolean> {
    if (!this.isRunningInDesktop()) {
      return true
    }

    try {
      return await invoke<boolean>('updater_verify_database')
    } catch (err) {
      console.error('Failed to verify database integrity via IPC:', err)
      return false
    }
  }

  /**
   * Restores database from a verified pre-update backup if an update fails.
   */
  public async rollbackBackup(backupPath: string): Promise<BackupInfo> {
    if (!this.isRunningInDesktop()) {
      return {
        filePath: backupPath,
        fileName: 'rollback.db',
        sizeBytes: 2048,
        createdAt: new Date().toISOString(),
        schemaVersion: 4,
        isValid: true,
      }
    }

    return await invoke<BackupInfo>('updater_rollback_backup', {
      backupPath,
    })
  }

  /**
   * Permanently hard-deletes domain observations for a given cycle date or across all history.
   */
  public async deleteDailyDomainObservations(cycleDate?: string): Promise<number> {
    if (!this.isRunningInDesktop()) {
      return 0
    }
    return await invoke<number>('db_delete_daily_domain_observations', {
      cycleDate: cycleDate ?? null,
    })
  }

  /**
   * Resolve friendly application name for an executable in browser or desktop mode.
   */
  public formatFriendlyAppName(rawName: string): string {
    return formatFriendlyAppName(rawName)
  }

  /**
   * Resolve friendly application name and original icon metadata for an executable.
   */
  public async getAppMetadata(executableName: string): Promise<AppMetadata> {
    if (!this.isRunningInDesktop()) {
      const knownIcon = resolveKnownAppIcon(executableName)
      return {
        executableName,
        friendlyName: formatFriendlyAppName(executableName),
        iconDataUrl: knownIcon,
        exePath: null,
        source: knownIcon ? 'bundled_known_icon' : 'browser_fallback',
      }
    }

    try {
      const meta = await invoke<AppMetadata>('app_get_metadata', { executableName })
      if (!meta.iconDataUrl) {
        meta.iconDataUrl = resolveKnownAppIcon(executableName)
      }
      return meta
    } catch (err) {
      console.warn('Failed to resolve app metadata via IPC:', err)
      const knownIcon = resolveKnownAppIcon(executableName)
      return {
        executableName,
        friendlyName: formatFriendlyAppName(executableName),
        iconDataUrl: knownIcon,
        exePath: null,
        source: knownIcon ? 'bundled_known_icon' : 'error_fallback',
      }
    }
  }

  /**
   * Batch resolve application metadata and original icons for a list of executables.
   */
  public async getAppMetadataBatch(executableNames: string[]): Promise<Record<string, AppMetadata>> {
    if (!this.isRunningInDesktop()) {
      const result: Record<string, AppMetadata> = {}
      for (const name of executableNames) {
        const knownIcon = resolveKnownAppIcon(name)
        result[name.toLowerCase()] = {
          executableName: name,
          friendlyName: formatFriendlyAppName(name),
          iconDataUrl: knownIcon,
          exePath: null,
          source: knownIcon ? 'bundled_known_icon' : 'browser_fallback',
        }
      }
      return result
    }

    try {
      const batchResult = await invoke<Record<string, AppMetadata>>('app_get_metadata_batch', { executableNames })
      for (const [key, meta] of Object.entries(batchResult)) {
        if (!meta.iconDataUrl) {
          meta.iconDataUrl = resolveKnownAppIcon(meta.executableName || key)
        }
      }
      return batchResult
    } catch (err) {
      console.warn('Failed to resolve batch app metadata via IPC:', err)
      const fallback: Record<string, AppMetadata> = {}
      for (const name of executableNames) {
        const knownIcon = resolveKnownAppIcon(name)
        fallback[name.toLowerCase()] = {
          executableName: name,
          friendlyName: formatFriendlyAppName(name),
          iconDataUrl: knownIcon,
          exePath: null,
          source: knownIcon ? 'bundled_known_icon' : 'error_fallback',
        }
      }
      return fallback
    }
  }

  /**
   * Atomically purges all user tracking, study, domain, and report data from SQLite.
   * System schema, migrations, devices, and browser installations are strictly preserved.
   */
  public async purgeAllUserData(): Promise<PurgeSummary | null> {
    if (!this.isRunningInDesktop()) {
      return null
    }
    return await invoke<PurgeSummary>('db_purge_all_user_data')
  }

  public async notifyGetCapabilities(): Promise<{ supported: boolean; platform: string; mechanism: string }> {
    if (!this.isRunningInDesktop()) {
      return {
        supported: typeof Notification !== 'undefined',
        platform: 'web',
        mechanism: 'web_notification_api',
      }
    }
    try {
      return await invoke<{ supported: boolean; platform: string; mechanism: string }>('notify_get_capabilities')
    } catch {
      return { supported: false, platform: 'desktop', mechanism: 'unavailable' }
    }
  }

  public async notifySendNative(
    title: string,
    body: string,
    silent: boolean,
    appId?: string
  ): Promise<{ supported: boolean; attempted: boolean; delivered: boolean; platform: string; detail?: string | null }> {
    if (!this.isRunningInDesktop()) {
      return {
        supported: typeof Notification !== 'undefined',
        attempted: false,
        delivered: false,
        platform: 'web',
        detail: 'Not running in desktop shell',
      }
    }
    try {
      return await invoke<{
        supported: boolean
        attempted: boolean
        delivered: boolean
        platform: string
        detail?: string | null
      }>('notify_send_native', {
        title,
        body,
        silent,
        appId: appId ?? null,
      })
    } catch (err) {
      return {
        supported: false,
        attempted: true,
        delivered: false,
        platform: 'desktop',
        detail: err instanceof Error ? err.message : String(err),
      }
    }
  }

  /**
   * Triggers an application relaunch post-update.
   */
  public async relaunchApp(): Promise<void> {
    if (!this.isRunningInDesktop()) {
      if (typeof window !== 'undefined' && window.location) {
        window.location.reload()
      }
      return
    }

    try {
      await invoke('updater_relaunch')
    } catch (err) {
      console.warn('updater_relaunch invoke failed, falling back to reload:', err)
      if (typeof window !== 'undefined' && window.location) {
        window.location.reload()
      }
    }
  }

  public async getAutoStartStatus(): Promise<WindowsAutoStartStatus> {
    if (!this.isRunningInDesktop()) {
      return {
        supported: false,
        eligible: false,
        ineligibleReason: 'Windows Auto-Start is only available in the installed Windows desktop application.',
        savedPreference: false,
        registered: false,
        registeredCommand: null,
        osDisabled: false,
        effectiveState: 'unsupported',
        executablePath: null,
      }
    }
    return await invoke<WindowsAutoStartStatus>('autostart_get_status')
  }

  public async setAutoStartEnabled(enabled: boolean): Promise<WindowsAutoStartStatus> {
    if (!this.isRunningInDesktop()) {
      throw new Error('Windows Auto-Start can only be configured from the installed Windows desktop application.')
    }
    return await invoke<WindowsAutoStartStatus>('autostart_set_enabled', { enabled })
  }
}

export const desktopBridge = DesktopBridge.getInstance()

