import type {
  CycleConfig,
  CycleBounds,
  WeekBounds,
  CycleIntervalSlice,
  CycleShiftPreview,
  CycleShiftResult,
  WeekStartDay,
} from '../../models/cycle.model'

export interface ICycleService {
  getActiveCycleConfig(): Promise<CycleConfig>
  getActiveCycleDate(): Promise<string>
  getCycleBounds(cycleDate: string): Promise<CycleBounds>
  getAlignedWeekBounds(cycleDate: string): Promise<WeekBounds>
  getCycleDateForTimestamp(epochMs: number): Promise<string>
  partitionIntervalAcrossCycles(startTimeIso: string, endTimeIso: string): Promise<CycleIntervalSlice[]>
  previewCycleShift(newResetTime: string, newTimezone?: string, newWeekStart?: WeekStartDay): Promise<CycleShiftPreview>
  applyCycleShiftImmediate(newResetTime: string, newTimezone?: string, newWeekStart?: WeekStartDay): Promise<CycleShiftResult>
  subscribe(listener: () => void): () => void
}

