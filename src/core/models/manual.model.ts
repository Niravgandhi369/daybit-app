import type { ActivityCategory, ClassificationType } from './classification.model'

export type ManualActivityIntent = 'offline_meeting' | 'onscreen_reclassification'

export interface ManualActivityEntry {
  id: string
  userId: string
  deviceId: string
  date: string
  title: string
  category: ActivityCategory
  classification: ClassificationType
  intent: ManualActivityIntent
  durationSeconds: number
  startTime?: string | null
  endTime?: string | null
  notes?: string | null
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

