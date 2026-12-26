import type { TrackingDetailLevel } from './activity.model'
import type { WeekStartDay } from './cycle.model'

export type ConsentGrantStatus = 'granted' | 'revoked' | 'prompt'
export type SystemPermissionStatus = 'authorized' | 'denied' | 'restricted' | 'not_determined'

export interface PlatformPermissionState {
  osAccessibilityGranted: boolean
  browserTabsGranted: boolean
  idleQuerySupported: boolean
}

export interface TrackingSettings {
  id: string
  userId: string
  deviceId: string
  appConsent: ConsentGrantStatus
  websiteConsent: ConsentGrantStatus
  idleConsent: ConsentGrantStatus
  youtubeConsent?: 'granted' | 'revoked' | 'denied' | 'prompt'
  appTrackingEnabled: boolean
  websiteTrackingEnabled: boolean
  idleDetectionEnabled: boolean
  youtubeTrackingEnabled?: boolean
  idleThresholdMinutes: number
  askWhenReturning: boolean
  focusRemindersEnabled: boolean
  trackingDetailLevel: TrackingDetailLevel
  isPaused: boolean
  pauseUntil?: string | null
  excludedApps: string[]
  excludedDomains: string[]
  localRetentionDays: number
  tombstoneRetentionDays: number
  cloudSyncEnabled: boolean
  encryptAtRest: boolean
  cycleResetTime: string
  cycleTimezone: string
  cycleConfigurationVersion: number
  weekStartDay: WeekStartDay
  launchOnWindowsStartup?: boolean
  focusGoalMinutes?: number
  continuousFocusTargetMinutes?: number
  alarmSound?: 'chime' | 'pulse' | 'bell' | 'gong'
  alarmVolume?: number
  notificationsEnabled?: boolean
  notificationSoundEnabled?: boolean
  notifyGoalAchieved?: boolean
  notifyStreakMilestones?: boolean
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
}
