export interface SavedReport {
  id: string
  userId: string
  title: string
  date: string
  type: 'Weekly report' | 'Monthly report'
  range: 'Weekly' | 'Monthly'
  score: number
  focusSeconds: number
  screenSeconds: number
  bestDay: string
  summaryNote: string
  trend: Array<{ period: string; score: number; focus: number; category?: string }>
  topApps?: Array<{ name: string; durationSeconds: number; percent: number; color?: string }>
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  isArchived: boolean
  isSample?: boolean
  isDemo?: boolean
  source?: 'system' | 'manual' | 'demo'
  reportOrigin?: 'auto_weekly' | 'manual_snapshot'
  periodStart?: string
  periodEnd?: string
  periodEndMonth?: string
  studySeconds?: number
}
