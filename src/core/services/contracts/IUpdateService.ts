export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up_to_date'
  | 'unavailable'
  | 'downloading'
  | 'verifying'
  | 'preparing'
  | 'backing_up'
  | 'installing'
  | 'relaunching'
  | 'verifying_post_update'
  | 'error'
  | 'offline'

export interface UpdateInfo {
  version: string
  currentVersion: string
  releaseDate: string
  releaseNotes: string[]
  downloadUrl: string
  signature: string
  sha256: string
  packageSizeBytes: number
  isMandatory: boolean
  minRequiredVersion?: string
}

export interface UpdateProgress {
  percent: number
  downloadedBytes: number
  totalBytes: number
  stage: string
}

export interface UpdateError {
  code:
    | 'DOWNLOAD_FAILED'
    | 'SIGNATURE_INVALID'
    | 'CORRUPTED_PACKAGE'
    | 'INSUFFICIENT_DISK_SPACE'
    | 'BACKUP_FAILED'
    | 'MIGRATION_FAILED'
    | 'INSTALLATION_FAILED'
    | 'POST_UPDATE_VERIFY_FAILED'
    | 'OFFLINE'
    | 'UNAVAILABLE'
    | 'TIMEOUT'
    | 'CANCELLED'
  message: string
  recoveryAction: string
  rollbackBackupPath?: string
  rollbackSuccessful?: boolean
}

export interface UpdateResumeState {
  targetVersion: string
  previousVersion: string
  timestamp: string
  backupPath: string
  resumeRoute: string
  status: 'pending_verification' | 'completed' | 'rolled_back'
}

export interface IUpdateService {
  getStatus(): UpdateStatus
  getUpdateInfo(): UpdateInfo | null
  getProgress(): UpdateProgress | null
  getLastError(): UpdateError | null
  getLastChecked(): string | null
  checkForUpdates(force?: boolean): Promise<UpdateInfo | null>
  startSafeUpdate(updateInfo?: UpdateInfo): Promise<boolean>
  cancelUpdate?(): void
  recoverToIdle?(): void
  dismissNotification(): void
  subscribe(listener: (status: UpdateStatus) => void): () => void
  verifyPostUpdateStartup(): Promise<boolean>
}

