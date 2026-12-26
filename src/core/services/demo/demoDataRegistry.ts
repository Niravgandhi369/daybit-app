/**
 * Daybit Demonstration Data Registry
 *
 * Authoritative, isolated container for all sample/demonstration data.
 * Adheres strictly to APPROVED DECISION 2 (Separate demonstration data) & NUPSF v0.1.
 *
 * Invariants:
 * 1. Demo records are strictly isolated from real tracking storage.
 * 2. Demo records are NEVER written into SQLite or IndexedDB tracking tables.
 * 3. Every demo record is explicitly labelled with `isDemo: true` (and `source: 'demo'`).
 * 4. Real tracking never reads demo records.
 * 5. Demo data never distorts real screen time, productivity scores, streaks, or goals.
 * 6. Deterministically generates 35 contiguous days of realistic activity dynamically anchored to today.
 */

import type { ActivitySession } from '../../models/activity.model'
import type { IdleSession } from '../../models/idle.model'
import type { SavedReport } from '../../models/report.model'
import type { StudyResource, StudySession, StudyGoal } from '../../models/study.model'
import type { DailyDomainObservation } from '../../models/aggregate.model'
import {
  type CycleConfig,
  getCycleDateForTimestamp,
} from '../../utils/cycle.ts'
import {
  generateSyntheticDemoDataset,
  type SyntheticDemoDataset,
} from './syntheticDataGenerator.ts'

// Baseline generation for default export compatibility
const baselineDataset = generateSyntheticDemoDataset()
export const DEMO_SESSIONS: ActivitySession[] = baselineDataset.sessions
export const DEMO_IDLE_SESSIONS: IdleSession[] = baselineDataset.idleSessions
export const DEMO_SAVED_REPORTS: SavedReport[] = baselineDataset.savedReports
export const DEMO_STUDY_RESOURCES: StudyResource[] = baselineDataset.studyResources
export const DEMO_STUDY_SESSIONS: StudySession[] = baselineDataset.studySessions
export const DEMO_STUDY_GOALS: StudyGoal = baselineDataset.studyGoals
export const DEMO_DOMAIN_OBSERVATIONS: DailyDomainObservation[] = baselineDataset.domainObservations

export class DemoDataRegistry {
  private static cachedDataset: SyntheticDemoDataset | null = null
  private static cachedAnchorCycleDate = ''
  private static isUserModified = false
  private static pinnedAnchorDate: Date | null = null
  private static revision = 0

  public static getRevision(): number {
    return this.revision
  }

  private static ensureDataset(anchorDate?: Date): SyntheticDemoDataset {
    const effAnchor = anchorDate ?? this.pinnedAnchorDate ?? new Date()
    const cycleConfig: CycleConfig = {
      resetTime: '00:00',
      timezone: 'auto',
      weekStartDay: 'monday',
    }
    const currentAnchorCycleDate = getCycleDateForTimestamp(effAnchor.getTime(), cycleConfig)

    // If already generated for this cycle date and not reset, return cached
    if (this.cachedDataset && this.cachedAnchorCycleDate === currentAnchorCycleDate) {
      return this.cachedDataset
    }

    // Generate fresh deterministic 35-day dataset ending on currentAnchorCycleDate
    const dataset = generateSyntheticDemoDataset({
      anchorDate: effAnchor,
      cycleConfig,
    })

    this.cachedDataset = dataset
    this.cachedAnchorCycleDate = currentAnchorCycleDate
    this.isUserModified = false
    return dataset
  }

  public static getSessions(): ActivitySession[] {
    const ds = this.ensureDataset()
    return structuredClone(ds.sessions)
  }

  public static setSessions(sessions: ActivitySession[]): void {
    const ds = this.ensureDataset()
    ds.sessions = structuredClone(sessions)
    this.isUserModified = true
    this.revision++
  }

  public static getIdleSessions(): IdleSession[] {
    const ds = this.ensureDataset()
    return structuredClone(ds.idleSessions)
  }

  public static setIdleSessions(idle: IdleSession[]): void {
    const ds = this.ensureDataset()
    ds.idleSessions = structuredClone(idle)
    this.isUserModified = true
    this.revision++
  }

  public static getSavedReports(): SavedReport[] {
    const ds = this.ensureDataset()
    return structuredClone(ds.savedReports)
  }

  public static getReports(): SavedReport[] {
    return this.getSavedReports()
  }

  public static setSavedReports(reports: SavedReport[]): void {
    const ds = this.ensureDataset()
    ds.savedReports = structuredClone(reports)
    this.isUserModified = true
    this.revision++
  }

  public static getStudyResources(): StudyResource[] {
    const ds = this.ensureDataset()
    return structuredClone(ds.studyResources)
  }

  public static setStudyResources(resources: StudyResource[]): void {
    const ds = this.ensureDataset()
    ds.studyResources = structuredClone(resources)
    this.isUserModified = true
    this.revision++
  }

  public static getStudySessions(): StudySession[] {
    const ds = this.ensureDataset()
    return structuredClone(ds.studySessions)
  }

  public static setStudySessions(sessions: StudySession[]): void {
    const ds = this.ensureDataset()
    ds.studySessions = structuredClone(sessions)
    this.isUserModified = true
    this.revision++
  }

  public static getStudyGoals(): StudyGoal {
    const ds = this.ensureDataset()
    return structuredClone(ds.studyGoals)
  }

  public static setStudyGoals(goals: StudyGoal): void {
    const ds = this.ensureDataset()
    ds.studyGoals = structuredClone(goals)
    this.isUserModified = true
    this.revision++
  }

  public static getDomainObservations(): DailyDomainObservation[] {
    const ds = this.ensureDataset()
    return structuredClone(ds.domainObservations)
  }

  public static setDomainObservations(obs: DailyDomainObservation[]): void {
    const ds = this.ensureDataset()
    ds.domainObservations = structuredClone(obs)
    this.isUserModified = true
    this.revision++
  }

  public static getCycleDates(): string[] {
    const ds = this.ensureDataset()
    return structuredClone(ds.cycleDates)
  }

  public static resetToDefaults(anchorDate?: Date): void {
    this.cachedDataset = null
    this.cachedAnchorCycleDate = ''
    this.isUserModified = false
    this.pinnedAnchorDate = anchorDate ?? null
    this.revision++
    this.ensureDataset(anchorDate)
  }
}
