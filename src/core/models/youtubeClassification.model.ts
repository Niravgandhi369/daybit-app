import type { ActivityCategory, ClassificationType } from './classification.model'

export type YouTubeRuleType = 'video' | 'playlist' | 'channel'

export interface YouTubeRule {
  id: string
  userId?: string
  ruleType: YouTubeRuleType
  targetId: string // normalized 11-char videoId, playlistId, or channelId (@handle)
  title?: string // user-provided or video title for display
  classification: ClassificationType
  category: ActivityCategory
  isStudy?: boolean // Independent Study Resource designation
  isEnabled: boolean
  isDeleted?: boolean // Soft-delete / tombstone flag
  effectiveFrom: string // ISO 8601 timestamp for prospective-only enforcement
  effectiveTo?: string | null // ISO 8601 timestamp when rule ended or was deleted
  createdAt: string
  updatedAt: string
}

export type YouTubeRuleInput = Omit<YouTubeRule, 'id' | 'createdAt' | 'updatedAt' | 'effectiveFrom'> & {
  effectiveFrom?: string
  priority?: number
  ruleType?: YouTubeRuleType
  targetType?: YouTubeRuleType
}

export type YouTubeConsentStatus = 'prompt' | 'granted' | 'denied'

export interface YouTubeClassificationSettings {
  consent: YouTubeConsentStatus
  enabled: boolean
  defaultClassification: ClassificationType // Default fallback for unclassified YouTube videos (default 'Unproductive')
  defaultCategory: ActivityCategory // Default fallback category (default 'Entertainment')
  unknownVideoFallback: 'use_youtube_default' | 'use_channel_rule' | 'use_playlist_rule'
}

export interface YouTubeVideoMetadata {
  videoId?: string
  playlistId?: string
  channelId?: string
  channelHandle?: string
  title?: string
}

export interface ResolvedYouTubeClassification {
  classification: ClassificationType
  category: ActivityCategory
  isStudy: boolean
  matchedRule: YouTubeRule | null
  matchLevel: 'video' | 'playlist' | 'channel' | 'website_youtube' | 'browser_default' | 'unclassified'
}

export interface YouTubeVideoSession {
  id: string
  cycleDate: string
  browserFamily: string
  videoId: string
  playlistId?: string | null
  channelId?: string | null
  startTime: string
  end_time?: string
  endTime: string
  durationSeconds: number
  classification: ClassificationType
  category: ActivityCategory
  isStudy: boolean
  createdAt: string
}
