export type ClassificationType = 'Study' | 'Productive' | 'Unproductive' | 'Neutral' | 'Undefined' | 'Ambiguous'

export function resolveClassificationType(
  name: string,
  entries: readonly { name: string; category: ClassificationType }[]
): ClassificationType {
  const normalizedName = name.trim().toLowerCase()
  return entries.find((entry) => entry.name.trim().toLowerCase() === normalizedName)?.category || 'Undefined'
}

export type ActivityCategory =
  | 'Development'
  | 'Browsing'
  | 'Design'
  | 'Communication'
  | 'Entertainment'
  | 'Productivity'
  | 'Utilities'
  | 'Ambiguous'
  | 'Other'

export interface ClassificationRule {
  id: string
  userId: string
  targetType: 'app' | 'domain' | 'window_title_pattern' | 'url_pattern'
  matchPattern: string
  classification: ClassificationType
  category: ActivityCategory
  priority: number
  isEnabled: boolean
  isStudy?: boolean
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}
