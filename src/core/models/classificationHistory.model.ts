import type { ClassificationType } from './classification.model'

export type ClassificationTargetType = 'app' | 'website' | 'study'

export interface ClassificationHistoryEntry {
  id: string
  targetType: ClassificationTargetType
  targetName: string // Normalized identifier (e.g., 'code.exe', 'youtube.com')
  classification: ClassificationType
  category?: string
  isStudy?: boolean
  effectiveFrom: string // ISO 8601 timestamp
  effectiveTo: string | null // ISO 8601 timestamp or null if current
  isDeleted?: boolean // Tombstone if rule was deleted/removed
  previousClassification?: ClassificationType | null
  createdAt: string
  updatedAt: string
}

export interface EffectiveClassificationResolution {
  classification: ClassificationType
  isStudy: boolean
  matchedEntry: ClassificationHistoryEntry | null
  isFallback: boolean
  source: 'history_rule' | 'tombstone_fallback' | 'session_inherent' | 'default_policy'
}
