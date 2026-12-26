import type React from 'react'
import type { ActivityCategory, ClassificationType } from './classification.model'
import type { YouTubeVideoMetadata } from './youtubeClassification.model'

export type TrackingDetailLevel = 'basic' | 'detailed'

export interface ApplicationEntity {
  id: string
  name: string
  executableName: string
  bundleId?: string
  icon?: string
  color: string
  category: ActivityCategory
  defaultClassification: ClassificationType
}

export interface WebsiteEntity {
  id: string
  domain: string
  faviconUrl?: string
  color: string
  category: ActivityCategory
  defaultClassification: ClassificationType
  isExcluded: boolean
}

export interface ActivitySession {
  id: string
  userId: string
  deviceId: string
  browserInstallationId?: string              // Foreign key to BrowserInstallation when multiple browsers are active
  source: 'desktop_agent' | 'browser_extension' | 'manual' | 'demo'
  sourceType: 'app' | 'website'
  appId?: string
  appName: string
  domainId?: string
  domain?: string
  startTime: string
  endTime: string
  durationSeconds: number
  detailLevel: TrackingDetailLevel
  windowTitle?: string | null
  url?: string | null
  youtubeMetadata?: YouTubeVideoMetadata
  classification: ClassificationType
  category: ActivityCategory
  isDemo?: boolean
  isSynthetic?: boolean
  /** Canonical cycle date for synthetic daily aggregates; their timestamps are not observed intervals. */
  aggregateCycleDate?: string
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface ActivityTimelineEntry {
  id: string
  app: string
  detail: string
  category: string
  type: ClassificationType | 'Idle'
  time: string
  duration: string
  durationSeconds?: number
  startTime?: string
  endTime?: string
  timestamp?: string
  isLive?: boolean
  iconDataUrl?: string | null
  icon: React.ElementType
  color: string
  isAggregate?: boolean
}
