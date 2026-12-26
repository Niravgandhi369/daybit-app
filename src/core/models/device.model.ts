export type OsType = 'windows' | 'macos' | 'linux'
export type BrowserType = 'chrome' | 'edge' | 'firefox' | 'brave'

export interface Device {
  id: string
  userId: string
  deviceName: string
  osType: OsType
  osVersion: string
  architecture: 'x64' | 'arm64'
  agentVersion: string
  lastHeartbeatAt: string
  isCurrentDevice?: boolean
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface BrowserInstallation {
  id: string
  userId: string
  deviceId: string
  browserType: BrowserType
  extensionVersion: string
  extensionInstalled: boolean
  isStandalone: boolean
  lastSyncAt: string
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}
