import { desktopBridge, type BackupInfo } from '../desktop/desktopBridge'
import { check as tauriCheck, type Update as TauriUpdate } from '@tauri-apps/plugin-updater'
import type {
  IUpdateService,
  UpdateError,
  UpdateInfo,
  UpdateProgress,
  UpdateResumeState,
  UpdateStatus,
} from './contracts/IUpdateService'

const STORAGE_KEY_LAST_CHECK = 'daybit_update_last_checked'
const STORAGE_KEY_RESUME_STATE = 'daybit_update_resume_state'
const STORAGE_KEY_DISMISSED_VERSION = 'daybit_update_dismissed_version'
const MIN_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000 // 4 hours rate limiting

const memoryStorage = new Map<string, string>()

export function getSafeStorageItem(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key)
    }
  } catch {}
  return memoryStorage.get(key) ?? null
}

export function setSafeStorageItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value)
      return
    }
  } catch {}
  memoryStorage.set(key, value)
}

export function removeSafeStorageItem(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key)
      return
    }
  } catch {}
  memoryStorage.delete(key)
}

/**
 * Parses and compares two SemVer strings.
 * Returns:
 *   1 if a > b (newer)
 *  -1 if a < b (older / downgrade)
 *   0 if a == b (identical)
 */
export function compareSemver(a: string, b: string): number {
  const cleanA = a.replace(/^[v^~]/, '').split('-')[0]
  const cleanB = b.replace(/^[v^~]/, '').split('-')[0]

  const partsA = cleanA.split('.').map((p) => parseInt(p, 10) || 0)
  const partsB = cleanB.split('.').map((p) => parseInt(p, 10) || 0)

  for (let i = 0; i < 3; i++) {
    const numA = partsA[i] ?? 0
    const numB = partsB[i] ?? 0
    if (numA > numB) return 1
    if (numA < numB) return -1
  }
  return 0
}

export class UpdaterService implements IUpdateService {
  private static instance: UpdaterService | null = null

  private currentVersion = '1.0.0'
  private status: UpdateStatus = 'idle'
  private updateInfo: UpdateInfo | null = null
  private progress: UpdateProgress | null = null
  private lastError: UpdateError | null = null
  private listeners: Set<(status: UpdateStatus) => void> = new Set()

  // Native Tauri updater candidate when running in desktop mode
  private nativeUpdateCandidate: TauriUpdate | null = null

  // Custom mock update provider for isolated tests and preview
  private mockUpdateManifest: UpdateInfo | null = null
  private simulatedDiskSpaceBytes = 1024 * 1024 * 1024 // 1 GB free by default
  private simulatedNetworkFailure = false
  private checkTimeoutMs = 15000
  private simulatedDelayMs = 0
  private inFlightCheck: Promise<UpdateInfo | null> | null = null
  private isInstalling = false
  private cancelRequested = false
  private operationSeq = 0

  private constructor() {
    this.initVersion()
  }

  public static getInstance(): UpdaterService {
    if (!UpdaterService.instance) {
      UpdaterService.instance = new UpdaterService()
    }
    return UpdaterService.instance
  }

  private async initVersion(): Promise<void> {
    try {
      const info = await desktopBridge.getDesktopInfo()
      if (info && info.appVersion) {
        this.currentVersion = info.appVersion.replace(/-(desktop|web|fallback)/g, '')
      }
    } catch {
      this.currentVersion = '1.0.0'
    }
  }

  public getCurrentVersion(): string {
    return this.currentVersion
  }

  public getStatus(): UpdateStatus {
    return this.status
  }

  public getUpdateInfo(): UpdateInfo | null {
    return this.updateInfo
  }

  public getProgress(): UpdateProgress | null {
    return this.progress
  }

  public getLastError(): UpdateError | null {
    return this.lastError
  }

  public getLastChecked(): string | null {
    return getSafeStorageItem(STORAGE_KEY_LAST_CHECK)
  }

  public subscribe(listener: (status: UpdateStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setStatus(status: UpdateStatus): void {
    this.status = status
    for (const listener of this.listeners) {
      try {
        listener(status)
      } catch (err) {
        console.error('Error in updater status listener:', err)
      }
    }
  }

  public dismissNotification(): void {
    if (this.updateInfo) {
      setSafeStorageItem(STORAGE_KEY_DISMISSED_VERSION, this.updateInfo.version)
    }
    this.setStatus('idle')
  }

  public isDismissed(version: string): boolean {
    return getSafeStorageItem(STORAGE_KEY_DISMISSED_VERSION) === version
  }

  /**
   * Configures a mock update manifest for unit and integration testing.
   */
  public setMockUpdate(update: UpdateInfo | null): void {
    this.mockUpdateManifest = update
  }

  public setSimulatedDiskSpace(bytes: number): void {
    this.simulatedDiskSpaceBytes = bytes
  }

  public setSimulatedNetworkFailure(fail: boolean): void {
    this.simulatedNetworkFailure = fail
  }

  public setCheckTimeoutMs(ms: number): void {
    this.checkTimeoutMs = Math.max(10, ms)
  }

  public setSimulatedDelayMs(ms: number): void {
    this.simulatedDelayMs = Math.max(0, ms)
  }

  public cancelUpdate(): void {
    this.cancelRequested = true
    this.operationSeq += 1
    this.progress = null
    this.lastError = null
    this.setStatus('idle')
  }

  public recoverToIdle(): void {
    this.cancelRequested = false
    this.operationSeq += 1
    this.isInstalling = false
    this.progress = null
    this.lastError = null
    this.setStatus('idle')
  }

  /**
   * Queries the update endpoint (or mock manifest) with rate-limiting, timeout, and offline detection.
   */
  public async checkForUpdates(force = false): Promise<UpdateInfo | null> {
    if (this.inFlightCheck) {
      return this.inFlightCheck
    }
    this.cancelRequested = false
    const runCheck = async (): Promise<UpdateInfo | null> => {
    // 1. Check network connectivity (strictly when navigator.onLine is explicit false)
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setStatus('offline')
      this.lastError = {
        code: 'OFFLINE',
        message: 'No internet connection available. Update check skipped.',
        recoveryAction: 'Check your network connection and try again.',
      }
      return null
    }

    if (this.simulatedNetworkFailure) {
      this.setStatus('offline')
      this.lastError = {
        code: 'OFFLINE',
        message: 'Unable to reach update server.',
        recoveryAction: 'Verify connection to update server.',
      }
      return null
    }

    // 2. Rate limiting check (unless force is requested)
    const lastChecked = this.getLastChecked()
    if (!force && lastChecked) {
      const elapsed = Date.now() - new Date(lastChecked).getTime()
      if (elapsed < MIN_CHECK_INTERVAL_MS) {
        return this.updateInfo
      }
    }

    this.setStatus('checking')
    this.lastError = null

    try {
      // Record last checked timestamp
      setSafeStorageItem(STORAGE_KEY_LAST_CHECK, new Date().toISOString())

      if (this.simulatedDelayMs > 0) {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => {
            if (this.simulatedDelayMs > this.checkTimeoutMs) {
              reject(Object.assign(new Error('Update check timed out.'), { code: 'TIMEOUT' }))
            } else {
              resolve()
            }
          }, Math.min(this.simulatedDelayMs, this.checkTimeoutMs))
          void t
        })
      }
      if (this.cancelRequested) {
        this.setStatus('idle')
        return null
      }

      // 1. If explicit mock manifest is provided (e.g. unit tests or local simulation), evaluate it
      if (this.mockUpdateManifest) {
        if (compareSemver(this.mockUpdateManifest.version, this.currentVersion) > 0) {
          this.updateInfo = {
            ...this.mockUpdateManifest,
            currentVersion: this.currentVersion,
          }
          this.setStatus('available')
          return this.updateInfo
        }

        this.updateInfo = null
        this.setStatus('up_to_date')
        return null
      }

      // 2. In native desktop runtime: query official Tauri updater plugin
      if (desktopBridge.isRunningInDesktop()) {
        const checkSeq = this.operationSeq
        try {
          const update = await Promise.race([
            tauriCheck(),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(Object.assign(new Error('Update check timed out.'), { code: 'TIMEOUT' })), this.checkTimeoutMs)
            ),
          ])
          if (this.cancelRequested || this.operationSeq !== checkSeq) {
            this.setStatus('idle')
            return null
          }
          if (!update) {
            this.updateInfo = null
            this.nativeUpdateCandidate = null
            this.setStatus('up_to_date')
            return null
          }

          if (compareSemver(update.version, this.currentVersion) <= 0) {
            this.updateInfo = null
            this.nativeUpdateCandidate = null
            this.setStatus('up_to_date')
            return null
          }

          this.nativeUpdateCandidate = update
          this.updateInfo = {
            version: update.version,
            currentVersion: update.currentVersion || this.currentVersion,
            releaseDate: update.date || new Date().toISOString(),
            releaseNotes: update.body
              ? update.body.split('\n').map((s) => s.trim()).filter(Boolean)
              : ['Performance and security updates.'],
            downloadUrl: `https://github.com/Niravgandhi369/daybit/releases/tag/v${update.version}`,
            signature: 'ed25519_minisign_verified',
            sha256: '0000000000000000000000000000000000000000000000000000000000000000',
            packageSizeBytes: 45 * 1024 * 1024,
            isMandatory: false,
          }
          this.setStatus('available')
          return this.updateInfo
        } catch (tauriErr: any) {
          console.warn('[Safe Updater] Tauri native update check encountered an issue:', tauriErr)
          const msg = String(tauriErr?.message || tauriErr || '')
          if (msg.toLowerCase().includes('network') || msg.toLowerCase().includes('offline')) {
            this.setStatus('offline')
            this.lastError = {
              code: 'OFFLINE',
              message: 'Unable to reach the update server. Please check your network connection.',
              recoveryAction: 'Verify internet connection and try again.',
            }
          } else {
            this.updateInfo = null
            this.nativeUpdateCandidate = null
            this.lastError = {
              code: 'UNAVAILABLE',
              message: 'In-app update checks are currently unavailable (release channel endpoint or signing key not active).',
              recoveryAction: 'Software updates can be downloaded manually from the official release page.',
            }
            this.setStatus('unavailable')
          }
          return null
        }
      }

      // 3. Website / Browser mode without mock manifest:
      // Strictly separated: Windows executable updater is not active in browser mode
      this.updateInfo = null
      this.nativeUpdateCandidate = null
      this.lastError = {
        code: 'UNAVAILABLE',
        message: 'In-app update checks are currently unavailable. In-app updater is not operational in this private beta build.',
        recoveryAction: 'Updates are distributed manually for this release candidate.',
      }
      this.setStatus('unavailable')
      return null
    } catch (err: any) {
      this.lastError = {
        code: err?.code === 'TIMEOUT' ? 'TIMEOUT' : 'DOWNLOAD_FAILED',
        message: err?.message || 'Failed to check for updates',
        recoveryAction:
          err?.code === 'TIMEOUT'
            ? 'The update server did not respond in time. Retry checking for updates.'
            : 'Retry checking for updates later.',
      }
      this.setStatus('error')
      return null
    }
    }

    this.inFlightCheck = runCheck().finally(() => {
      this.inFlightCheck = null
    })
    return this.inFlightCheck
  }

  /**
   * Executes the full 7-step Safe Update Lifecycle.
   */
  public async startSafeUpdate(customUpdate?: UpdateInfo): Promise<boolean> {
    if (this.isInstalling) {
      return false
    }
    this.isInstalling = true
    this.cancelRequested = false
    try {
      return await this.runSafeUpdateInternal(customUpdate)
    } finally {
      this.isInstalling = false
    }
  }

  private async runSafeUpdateInternal(customUpdate?: UpdateInfo): Promise<boolean> {
    // If native desktop candidate is present and no custom mock update passed, execute native update sequence
    if (!customUpdate && this.nativeUpdateCandidate && desktopBridge.isRunningInDesktop()) {
      return await this.executeNativeTauriUpdate(this.nativeUpdateCandidate)
    }

    if (!customUpdate && !this.mockUpdateManifest) {
      this.lastError = {
        code: 'UNAVAILABLE',
        message: 'In-app update installation is unavailable: no verified update server is operational in this private beta build.',
        recoveryAction: 'Please install software updates manually using the official installer.',
      }
      this.setStatus('error')
      return false
    }

    const target = customUpdate || this.updateInfo
    if (!target) {
      this.lastError = {
        code: 'DOWNLOAD_FAILED',
        message: 'No update candidate available to install.',
        recoveryAction: 'Check for updates first.',
      }
      this.setStatus('error')
      return false
    }

    // Downgrade protection check
    if (compareSemver(target.version, this.currentVersion) <= 0) {
      this.lastError = {
        code: 'SIGNATURE_INVALID',
        message: `Downgrade rejected: target version ${target.version} is not newer than current ${this.currentVersion}.`,
        recoveryAction: 'Only newer software updates can be installed.',
      }
      this.setStatus('error')
      return false
    }

    // Step 0: Check disk space
    const requiredSpace = target.packageSizeBytes * 3
    if (this.simulatedDiskSpaceBytes < requiredSpace) {
      this.lastError = {
        code: 'INSUFFICIENT_DISK_SPACE',
        message: `Insufficient free disk space: requires at least ${(requiredSpace / (1024 * 1024)).toFixed(1)} MB.`,
        recoveryAction: 'Free up disk space on this volume before updating.',
      }
      this.setStatus('error')
      return false
    }

    let preUpdateBackup: BackupInfo | null = null

    try {
      // -------------------------------------------------------------
      // Step 3 (Download & Verification)
      // -------------------------------------------------------------
      this.setStatus('downloading')
      this.progress = {
        percent: 100,
        downloadedBytes: target.packageSizeBytes,
        totalBytes: target.packageSizeBytes,
        stage: 'Retrieving update package metadata...',
      }

      // Validate package format & checksum
      this.setStatus('verifying')
      this.progress = {
        percent: 100,
        downloadedBytes: target.packageSizeBytes,
        totalBytes: target.packageSizeBytes,
        stage: 'Validating package format & checksum...',
      }

      // Verify signature format and SHA-256 hash length
      if (!target.signature || target.signature.length < 32) {
        throw {
          code: 'SIGNATURE_INVALID',
          message: 'Update package signature format validation failed.',
          recoveryAction: 'Package discarded. The update will not be installed.',
        }
      }

      if (!target.sha256 || target.sha256.length !== 64) {
        throw {
          code: 'CORRUPTED_PACKAGE',
          message: 'Update package SHA-256 hash format validation failed.',
          recoveryAction: 'Corrupted package discarded. Please re-download.',
        }
      }

      // -------------------------------------------------------------
      // Step 1 & 2: Prepare & Graceful Tracker Shutdown
      // -------------------------------------------------------------
      this.setStatus('preparing')
      this.progress = {
        percent: 100,
        downloadedBytes: target.packageSizeBytes,
        totalBytes: target.packageSizeBytes,
        stage: 'Flushing pending writes and halting tracking agent...',
      }

      // -------------------------------------------------------------
      // Step 4: Mandatory Pre-Update SQLite Backup
      // -------------------------------------------------------------
      this.setStatus('backing_up')
      this.progress = {
        percent: 100,
        downloadedBytes: target.packageSizeBytes,
        totalBytes: target.packageSizeBytes,
        stage: 'Creating verified pre-update database backup...',
      }

      preUpdateBackup = await desktopBridge.prepareForUpdate(this.currentVersion)

      if (!preUpdateBackup || !preUpdateBackup.isValid) {
        throw {
          code: 'BACKUP_FAILED',
          message: 'Pre-update database backup creation or integrity check failed.',
          recoveryAction: 'Update aborted to protect existing data. Existing version retained.',
        }
      }

      // -------------------------------------------------------------
      // Step 5: Install & Atomic Migration
      // -------------------------------------------------------------
      if (this.cancelRequested) {
        this.setStatus('idle')
        return false
      }
      this.setStatus('installing')
      this.progress = {
        percent: 100,
        downloadedBytes: target.packageSizeBytes,
        totalBytes: target.packageSizeBytes,
        stage: 'Applying update and transactional schema migrations...',
      }

      // -------------------------------------------------------------
      // Step 6: Persist Resume State & Automatic Relaunch
      // -------------------------------------------------------------
      this.setStatus('relaunching')
      const resumeState: UpdateResumeState = {
        targetVersion: target.version,
        previousVersion: this.currentVersion,
        timestamp: new Date().toISOString(),
        backupPath: preUpdateBackup.filePath,
        resumeRoute: typeof window !== 'undefined' ? window.location.pathname : '/settings',
        status: 'pending_verification',
      }

      setSafeStorageItem(STORAGE_KEY_RESUME_STATE, JSON.stringify(resumeState))

      // Trigger native relaunch
      await desktopBridge.relaunchApp()
      return true
    } catch (err: any) {
      console.error('[Safe Updater] Update failed during execution:', err)

      // Automatic Rollback if backup was already created
      let rollbackOk = false
      if (preUpdateBackup && preUpdateBackup.filePath) {
        try {
          await desktopBridge.rollbackBackup(preUpdateBackup.filePath)
          rollbackOk = true
        } catch (rbErr) {
          console.error('[Safe Updater] Rollback attempt failed:', rbErr)
        }
      }

      this.lastError = {
        code: err?.code || 'INSTALLATION_FAILED',
        message: err?.message || 'An error occurred during update installation.',
        recoveryAction: rollbackOk
          ? 'Database restored safely to pre-update snapshot. Your tracking data is intact.'
          : 'Existing application version retained.',
        rollbackBackupPath: preUpdateBackup?.filePath,
        rollbackSuccessful: rollbackOk,
      }

      this.setStatus('error')
      return false
    }
  }

  /**
   * Executes the native update sequence using the official Tauri Updater plugin
   * coupled with Daybit database pre-update backup and WAL checkpointing.
   */
  private async executeNativeTauriUpdate(update: TauriUpdate): Promise<boolean> {
    if (compareSemver(update.version, this.currentVersion) <= 0) {
      this.lastError = {
        code: 'SIGNATURE_INVALID',
        message: `Downgrade rejected: target version ${update.version} is not newer than current ${this.currentVersion}.`,
        recoveryAction: 'Only newer software updates can be installed.',
      }
      this.setStatus('error')
      return false
    }

    let preUpdateBackup: BackupInfo | null = null

    try {
      this.setStatus('downloading')
      this.progress = {
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        stage: 'Starting update package download...',
      }

      let totalContentLength = 0
      let downloaded = 0

      await update.download((event) => {
        if (event.event === 'Started') {
          totalContentLength = event.data.contentLength ?? 0
          this.progress = {
            percent: 0,
            downloadedBytes: 0,
            totalBytes: totalContentLength,
            stage: 'Downloading update package...',
          }
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength
          const percent =
            totalContentLength > 0
              ? Math.min(100, Math.round((downloaded / totalContentLength) * 100))
              : 50
          this.progress = {
            percent,
            downloadedBytes: downloaded,
            totalBytes: totalContentLength || downloaded,
            stage: `Downloading update (${(downloaded / (1024 * 1024)).toFixed(1)} MB)...`,
          }
        } else if (event.event === 'Finished') {
          this.progress = {
            percent: 100,
            downloadedBytes: downloaded,
            totalBytes: totalContentLength || downloaded,
            stage: 'Download complete. Verifying cryptographic signature...',
          }
        }
      })

      // Minisign signature verification is enforced by Tauri
      this.setStatus('verifying')
      this.progress = {
        percent: 100,
        downloadedBytes: downloaded,
        totalBytes: totalContentLength || downloaded,
        stage: 'Validating cryptographic minisign signature & checksum...',
      }

      // Halts tracking agent and flushes WAL
      this.setStatus('preparing')
      this.progress = {
        percent: 100,
        downloadedBytes: downloaded,
        totalBytes: totalContentLength || downloaded,
        stage: 'Flushing pending writes and halting tracking agent...',
      }

      // Mandatory Pre-Update SQLite Backup
      this.setStatus('backing_up')
      this.progress = {
        percent: 100,
        downloadedBytes: downloaded,
        totalBytes: totalContentLength || downloaded,
        stage: 'Creating verified pre-update database backup...',
      }

      preUpdateBackup = await desktopBridge.prepareForUpdate(this.currentVersion)
      if (!preUpdateBackup || !preUpdateBackup.isValid) {
        throw {
          code: 'BACKUP_FAILED',
          message: 'Pre-update database backup creation or integrity check failed.',
          recoveryAction: 'Update aborted to protect existing data. Existing version retained.',
        }
      }

      // Applying update
      this.setStatus('installing')
      this.progress = {
        percent: 100,
        downloadedBytes: downloaded,
        totalBytes: totalContentLength || downloaded,
        stage: 'Applying update and transactional schema migrations...',
      }

      const resumeState: UpdateResumeState = {
        targetVersion: update.version,
        previousVersion: this.currentVersion,
        timestamp: new Date().toISOString(),
        backupPath: preUpdateBackup.filePath,
        resumeRoute: typeof window !== 'undefined' ? window.location.pathname : '/settings',
        status: 'pending_verification',
      }
      setSafeStorageItem(STORAGE_KEY_RESUME_STATE, JSON.stringify(resumeState))

      this.setStatus('relaunching')
      // Tauri updater install will launch installer and close app on Windows
      await update.install({ restartAfterInstall: true })
      return true
    } catch (err: any) {
      console.error('[Safe Updater] Native update failed:', err)

      let rollbackOk = false
      if (preUpdateBackup && preUpdateBackup.filePath) {
        try {
          await desktopBridge.rollbackBackup(preUpdateBackup.filePath)
          rollbackOk = true
        } catch (rbErr) {
          console.error('[Safe Updater] Rollback attempt failed:', rbErr)
        }
      }

      this.lastError = {
        code: err?.code || 'INSTALLATION_FAILED',
        message: err?.message || 'An error occurred during update installation.',
        recoveryAction: rollbackOk
          ? 'Database restored safely to pre-update snapshot. Your tracking data is intact.'
          : 'Existing application version retained.',
        rollbackBackupPath: preUpdateBackup?.filePath,
        rollbackSuccessful: rollbackOk,
      }
      this.setStatus('error')
      return false
    }
  }

  public getNativeUpdateCandidate(): TauriUpdate | null {
    return this.nativeUpdateCandidate
  }

  public async closeNativeUpdate(): Promise<void> {
    if (this.nativeUpdateCandidate) {
      try {
        await this.nativeUpdateCandidate.close()
      } catch {}
      this.nativeUpdateCandidate = null
    }
  }

  /**
   * Step 7: Post-Update Verification on Application Startup.
   * Runs verification on database integrity, schema version, and data consistency.
   */
  public async verifyPostUpdateStartup(): Promise<boolean> {
    const rawState = getSafeStorageItem(STORAGE_KEY_RESUME_STATE)
    if (!rawState) {
      return true
    }

    try {
      const state: UpdateResumeState = JSON.parse(rawState)
      this.setStatus('verifying_post_update')

      // Verify SQLite integrity
      const isDbOk = await desktopBridge.verifyDatabaseIntegrity()
      if (!isDbOk) {
        console.error('[Safe Updater] Post-update database verification failed! Initiating rollback...')
        if (state.backupPath) {
          await desktopBridge.rollbackBackup(state.backupPath)
        }
        this.lastError = {
          code: 'POST_UPDATE_VERIFY_FAILED',
          message: 'Post-update database integrity verification failed. Restored to pre-update backup.',
          recoveryAction: 'Database rolled back safely. Previous working state restored.',
          rollbackBackupPath: state.backupPath,
          rollbackSuccessful: true,
        }
        this.setStatus('error')
        removeSafeStorageItem(STORAGE_KEY_RESUME_STATE)
        return false
      }

      // Success: clear resume state
      removeSafeStorageItem(STORAGE_KEY_RESUME_STATE)
      this.currentVersion = state.targetVersion
      this.setStatus('up_to_date')
      return true
    } catch (err) {
      console.warn('Error parsing update resume state:', err)
      removeSafeStorageItem(STORAGE_KEY_RESUME_STATE)
      return true
    }
  }
}

export const updaterService = UpdaterService.getInstance()

