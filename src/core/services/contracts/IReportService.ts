import type { SavedReport } from '../../models/report.model'

/**
 * Authoritative Report Service Contract
 *
 * Invariants:
 * - Provides historical productivity snapshots using standardized numeric primitives.
 * - Supports soft-deletion and tombstone management for generated report snapshots.
 */
export interface ReportSnapshotMetrics {
  score?: number
  focusSeconds?: number
  screenSeconds?: number
  trend?: Array<{ period: string; score: number; focus: number; category?: string }>
}

export interface IReportService {
  initialize?(): Promise<void>
  getSavedReports(options?: { includeArchived?: boolean; includeDeleted?: boolean }): SavedReport[]
  getReportById(id: string): SavedReport | undefined
  createReportSnapshot(range: 'Weekly' | 'Monthly', label: string, metrics?: ReportSnapshotMetrics, selectedDate?: Date): SavedReport
  deleteReport(id: string): Promise<boolean> | boolean
  restoreReport?(id: string): Promise<boolean>
  subscribe(listener: () => void): () => void
}
