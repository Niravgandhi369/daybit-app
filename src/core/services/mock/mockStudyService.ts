import type { IStudyService } from '../contracts/IStudyService'
import type {
  ActiveStudyTimer,
  StudyGoal,
  StudyResource,
  StudySession,
  StudySessionReview,
  StudySummary,
} from '../../models/study.model'
import type { Period } from '../../models/summary.model'
import type { ClassificationType } from '../../models/classification.model'
import { trackingService } from './mockTrackingService'
import { settingsService } from './mockSettingsService'
import { reportService } from './mockReportService'
import { notificationService } from '../notificationService'
import { BoundedDerivedCache } from '../../utils/derivedSummaryCache'
import { getStoredItem, setStoredItem } from '../../utils/storage'
import { storageAdapter } from '../storage/storageRegistry'
import {
  createCycleDateResolver,
  getCycleDateForTimestamp,
  getCycleBounds,
  getAlignedWeekBounds,
  type CycleConfig,
} from '../../utils/cycle'
import { calculateAuthoritativeStudyStreak } from '../../utils/studyStreak'
import { dataModeService } from '../dataModeService'
import { DemoDataRegistry } from '../demo/demoDataRegistry'
import { classificationHistoryService } from '../classificationHistoryService'
import { makeCanonicalRuleId } from '../../utils/targetAliases'
import {
  captureClassificationCacheSnapshot,
  flushAtomicClassificationWrites,
  persistClassificationAndStudyAtomically,
  type ClassificationRuleTxOp,
  type StudyResourceTxOp,
} from '../classification/atomicClassificationPersistence'
import {
  calculateAuthoritativeStudyMetrics,
  calculateSessionReview,
} from '../../utils/authoritativeStudyCalculation'
import { targetsMatch, resolveTargetAliases } from '../../utils/targetAliases'
import {
  buildCycleConfigSnapshot,
  canDiscardTimerSession,
  canMutateManualSession,
  getFollowingCycleEndMs,
  isTimerOrigin,
  resolveEffectiveOriginType,
  splitIntervalAcrossCycles,
  validateManualSessionInsert,
  validateStudySessionUpdate,
} from '../../utils/studyLifecycle'

const defaultStudyResources: StudyResource[] = [
  {
    id: 'sr-1',
    userId: 'usr-local-demo',
    name: 'Notion',
    type: 'Application',
    isStudyEnabled: true,
    category: 'Productivity & Notes',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sr-2',
    userId: 'usr-local-demo',
    name: 'Coursera',
    type: 'Website',
    isStudyEnabled: true,
    category: 'Online Learning',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sr-3',
    userId: 'usr-local-demo',
    name: 'PDF Reader',
    type: 'Application',
    isStudyEnabled: true,
    category: 'Textbooks & Papers',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sr-4',
    userId: 'usr-local-demo',
    name: 'VS Code',
    type: 'Application',
    isStudyEnabled: false,
    category: 'Development',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sr-5',
    userId: 'usr-local-demo',
    name: 'YouTube',
    type: 'Website',
    isStudyEnabled: false,
    category: 'Video Lectures',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    deletedAt: null,
  },
]

const defaultManualSessions: StudySession[] = [
  {
    id: 'stud-1',
    userId: 'usr-local-demo',
    deviceId: 'dev-desktop-local',
    source: 'manual',
    resourceId: 'sr-1',
    title: 'Distributed Systems & Consensus Algorithms',
    startTime: '2026-03-18T09:30:00.000Z',
    endTime: '2026-03-18T10:45:00.000Z',
    durationSeconds: 75 * 60, // 4500 sec = 75 min
    notes: 'Raft consensus paper reading and chapter 4 review notes.',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T10:45:00.000Z',
    updatedAt: '2026-03-18T10:45:00.000Z',
    deletedAt: null,
  },
  {
    id: 'stud-2',
    userId: 'usr-local-demo',
    deviceId: 'dev-desktop-local',
    source: 'manual',
    resourceId: 'sr-2',
    title: 'Advanced React Architecture Deep Dive',
    startTime: '2026-03-18T14:00:00.000Z',
    endTime: '2026-03-18T14:48:00.000Z',
    durationSeconds: 48 * 60, // 2880 sec = 48 min
    notes: 'Module 3: Server actions and concurrent transitions.',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T14:48:00.000Z',
    updatedAt: '2026-03-18T14:48:00.000Z',
    deletedAt: null,
  },
  {
    id: 'stud-3',
    userId: 'usr-local-demo',
    deviceId: 'dev-desktop-local',
    source: 'manual',
    resourceId: 'sr-3',
    title: 'Database Indexing & B-Trees Lecture',
    startTime: '2026-03-17T16:15:00.000Z',
    endTime: '2026-03-17T16:50:00.000Z',
    durationSeconds: 35 * 60, // 2100 sec = 35 min
    notes: 'Storage engine internals chapter 2.',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-17T16:50:00.000Z',
    updatedAt: '2026-03-17T16:50:00.000Z',
    deletedAt: null,
  },
]

const defaultGoals: StudyGoal = {
  id: 'goal-study-default',
  userId: 'usr-local-demo',
  dailyGoalSeconds: 120 * 60, // 7200 sec = 2 hours
  weeklyGoalSeconds: 720 * 60, // 43200 sec = 12 hours
  syncStatus: 'synced',
  version: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
}

const initialActiveTimer: ActiveStudyTimer = {
  isRunning: false,
  isPaused: false,
  startedAt: null,
  pausedAt: null,
  accumulatedSeconds: 0,
  title: 'Focused Study Session',
  targetDurationSeconds: null,
  alarmEnabled: false,
  alarmSound: 'chime',
  alarmFired: false,
}

/**
 * Calculates non-overlapping union duration between time intervals in seconds.
 * Strictly prevents double-counting if manual study and automatic resource activity overlap.
 */
function calculateIntervalUnionSeconds(intervals: Array<{ start: number; end: number }>): number {
  if (intervals.length === 0) return 0
  const valid = intervals.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start)
  if (valid.length === 0) return 0

  const merged: Array<{ start: number; end: number }> = [valid[0]]

  for (let i = 1; i < valid.length; i++) {
    const current = valid[i]
    const last = merged[merged.length - 1]

    if (current.start <= last.end) {
      last.end = Math.max(last.end, current.end)
    } else {
      merged.push(current)
    }
  }

  const totalMs = merged.reduce((acc, curr) => acc + (curr.end - curr.start), 0)
  return Math.round(totalMs / 1000)
}

/**
 * Subtracts idle periods from automatic study activity intervals.
 */
function subtractIntervals(
  baseIntervals: Array<{ start: number; end: number }>,
  subtrahends: Array<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  if (baseIntervals.length === 0 || subtrahends.length === 0) return baseIntervals

  let result = [...baseIntervals]

  subtrahends.forEach((sub) => {
    const nextResult: Array<{ start: number; end: number }> = []

    result.forEach((base) => {
      if (sub.end <= base.start || sub.start >= base.end) {
        nextResult.push(base)
      } else {
        if (base.start < sub.start) {
          nextResult.push({ start: base.start, end: sub.start })
        }
        if (base.end > sub.end) {
          nextResult.push({ start: sub.end, end: base.end })
        }
      }
    })

    result = nextResult
  })

  return result
}

export class MockStudyService implements IStudyService {
  private listeners: Array<() => void> = []
  private cachedResources: StudyResource[] | null = null
  private cachedSessions: StudySession[] | null = null
  private cachedGoals: StudyGoal | null = null
  private cachedAchievements: Array<{
    id: string
    userId: string
    cycleDate: string
    goalType: 'daily' | 'weekly'
    targetSeconds: number
    achievedAt: string
    revokedAt?: string | null
    celebrated: boolean
  }> | null = null
  private cachedTimer: ActiveStudyTimer | null = null
  private cachedDemoTimer: ActiveStudyTimer | null = null
  private initPromise: Promise<void> | null = null
  private hasCompletedInitialHydration = false

  constructor() {
    this.initialize().catch(() => { })
    // Re-render and rehydrate real data when switching between Real and Demo mode
    dataModeService.subscribe((mode) => {
      if (mode === 'real') {
        this.hasCompletedInitialHydration = false
        this.initPromise = null
        this.initialize().catch(() => { })
      }
      this.notify()
    })
    // Re-calculate when tracking service finishes loading or updates
    trackingService.subscribe(() => {
      this.notify()
    })
  }

  public async initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise

    this.initPromise = (async () => {
      try {
        await storageAdapter.initialize()
        const [dbRes, dbSess, dbGoals, dbAchievements, dbTimerState] = await Promise.all([
          storageAdapter.query('study_resources'),
          storageAdapter.query('study_sessions'),
          storageAdapter.query('study_goals', { limit: 1 }),
          storageAdapter.query('goal_achievement_events').catch(() => []),
          storageAdapter.getById('study_timer_state', 'active-study-timer').catch(() => null),
        ])

        if (dbTimerState && !dataModeService.isDemoMode()) {
          const localTimer = getStoredItem<ActiveStudyTimer | null>('study-active-timer', null)
          const dbUpdated = dbTimerState.updatedAt || ''
          const localUpdated = localTimer?.startedAt || ''
          if (!localTimer || !localTimer.isRunning || dbUpdated >= localUpdated) {
            this.cachedTimer = {
              ...initialActiveTimer,
              ...dbTimerState,
            }
            setStoredItem('study-active-timer', this.cachedTimer)
          }
        }

        if (this.cachedResources === null) {
          const realRes = (dbRes || []).filter((r) => !r.isDemo)
          if (realRes.length > 0) {
            this.cachedResources = realRes
          } else {
            // Real fresh installation starts with ZERO study resources
            // DEMONSTRATION DATA IS NEVER INSERTED INTO STORAGEADAPTER
            const stored = getStoredItem<StudyResource[]>('study-resources', [])
            this.cachedResources = stored.filter((r) => !r.isDemo)
          }
        }

        if (this.cachedSessions === null) {
          const realSess = (dbSess || []).filter((s) => !s.isDemo)
          if (realSess.length > 0) {
            this.cachedSessions = realSess
          } else {
            // Real fresh installation starts with ZERO study sessions
            // DEMONSTRATION DATA IS NEVER INSERTED INTO STORAGEADAPTER
            const stored = getStoredItem<StudySession[]>('study-sessions', [])
            this.cachedSessions = stored.filter((s) => !s.isDemo)
          }
        }

        if (this.cachedGoals === null && !dataModeService.isDemoMode()) {
          const realGoals = (dbGoals || []).filter((g) => !g.isDemo)
          const stored = getStoredItem<StudyGoal | null>('study-goals', null)
          if (realGoals.length > 0) {
            const dbG = realGoals[0]
            if (stored && (stored.updatedAt || '') > (dbG.updatedAt || '')) {
              const mergedGoal: StudyGoal = {
                ...dbG,
                dailyGoalSeconds: stored.dailyGoalSeconds,
                weeklyGoalSeconds: stored.weeklyGoalSeconds,
                updatedAt: stored.updatedAt,
                version: (dbG.version || 1) + 1,
              }
              this.cachedGoals = mergedGoal
              setStoredItem('study-goals', mergedGoal)
              storageAdapter.update('study_goals', dbG.id, {
                dailyGoalSeconds: mergedGoal.dailyGoalSeconds,
                weeklyGoalSeconds: mergedGoal.weeklyGoalSeconds,
                updatedAt: mergedGoal.updatedAt,
                version: mergedGoal.version,
              }).catch(() => { })
            } else {
              this.cachedGoals = dbG
              setStoredItem('study-goals', dbG)
            }
          } else {
            const resolvedGoal = stored || defaultGoals
            this.cachedGoals = resolvedGoal
            if (stored) {
              storageAdapter.insert('study_goals', stored).catch(() => { })
            }
          }
        }

        if (this.cachedAchievements === null) {
          const storedAch = getStoredItem<any[]>('daybit-goal-achievements', [])
          const dbAch = Array.isArray(dbAchievements) ? dbAchievements : []
          const byKey = new Map<string, any>()
          for (const a of storedAch) {
            if (a && a.cycleDate && a.goalType) byKey.set(`${a.goalType}:${a.cycleDate}`, a)
          }
          for (const a of dbAch) {
            if (a && a.cycleDate && a.goalType) byKey.set(`${a.goalType}:${a.cycleDate}`, a)
          }
          this.cachedAchievements = Array.from(byKey.values())
          setStoredItem('daybit-goal-achievements', this.cachedAchievements)
        }

        await notificationService.initialize().catch(() => { })
        this.hasCompletedInitialHydration = true
        this.notify()
      } catch (err) {
        this.hasCompletedInitialHydration = true
        console.warn('StudyService initialize error:', err)
      }
    })()

    return this.initPromise
  }

  subscribe(listener: () => void): () => void {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  private studySummaryCache = new BoundedDerivedCache<StudySummary>(120)
  private studyRevision = 0

  private syncAutoWeeklyForCycleDates(cycleDates: string[]): void {
    if (!this.hasCompletedInitialHydration || dataModeService.isDemoMode() || cycleDates.length === 0) return
    const cycleConfig = this.getActiveCycleConfig()
    const seenWeeks = new Set<string>()
    for (const cd of cycleDates) {
      if (!cd) continue
      const wb = getAlignedWeekBounds(cd, cycleConfig)
      if (seenWeeks.has(wb.weekStartDate)) continue
      seenWeeks.add(wb.weekStartDate)
      void reportService.upsertAutoWeeklyForCycleDate?.(cd, cycleConfig).catch(() => { })
    }
  }

  private notify(affectedCycleDates?: string | string[]): void {
    this.studyRevision++
    this.studySummaryCache.clear()
    this.listeners.forEach((l) => l())
    if (affectedCycleDates) {
      const list = Array.isArray(affectedCycleDates) ? affectedCycleDates : [affectedCycleDates]
      this.syncAutoWeeklyForCycleDates(list)
    }
  }

  private getRawPersistedResources(options?: { includeDeleted?: boolean }): StudyResource[] {
    let list: StudyResource[]
    if (dataModeService.isDemoMode()) {
      const demoRes = DemoDataRegistry.getStudyResources()
      list = demoRes.filter((r) => options?.includeDeleted || r.deletedAt === null)
    } else {
      const items = this.cachedResources ?? getStoredItem<StudyResource[]>('study-resources', [])
      list = items.filter((r) => !r.isDemo && !r.id.startsWith('sr-sync-') && (options?.includeDeleted || r.deletedAt === null))
    }

    // Auto-normalize resource type: any domain target is strictly a 'Website'
    return list.map((r) => {
      const isDomain = r.name.includes('.') && !r.name.endsWith('.exe') && !r.name.endsWith('.bat') && !r.name.endsWith('.cmd')
      if (isDomain && r.type !== 'Website') {
        return { ...r, type: 'Website' as const }
      }
      return r
    })
  }

  getResources(options?: { includeDeleted?: boolean }): StudyResource[] {
    const normalized = this.getRawPersistedResources(options)

    // Synchronize with any targets marked as Study in durable classification overrides
    const overridesKey = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
    const overrides = getStoredItem<Record<string, ClassificationType>>(overridesKey, {})
    const existingNames = new Set(normalized.map((r) => r.name.toLowerCase().trim()))

    for (const [targetName, cat] of Object.entries(overrides)) {
      const cleanTarget = targetName.trim()
      if (cat === 'Study' && !existingNames.has(cleanTarget.toLowerCase())) {
        const isDomain = cleanTarget.includes('.') && !cleanTarget.endsWith('.exe') && !cleanTarget.endsWith('.bat') && !cleanTarget.endsWith('.cmd')
        normalized.push({
          id: `sr-sync-${cleanTarget.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
          userId: 'usr-local-demo',
          name: cleanTarget,
          type: isDomain ? 'Website' : 'Application',
          isStudyEnabled: true,
          category: isDomain ? 'Online Learning' : 'Online Course',
          syncStatus: 'local_only',
          version: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          deletedAt: null,
        })
      }
    }

    return normalized
  }

  private saveResources(resources: StudyResource[]): void {
    if (dataModeService.isDemoMode()) {
      DemoDataRegistry.setStudyResources(resources)
      this.notify()
      return
    }
    const realRes = resources.filter((r) => !r.isDemo && !r.id.startsWith('sr-sync-'))
    this.cachedResources = realRes
    setStoredItem('study-resources', realRes)
    this.notify()
  }

  public async flushPersistence(): Promise<void> {
    await flushAtomicClassificationWrites()
  }

  public invalidateCachesAfterRollback(): void {
    this.cachedResources = null
    classificationHistoryService.invalidateCache()
    this.notify()
  }

  private buildClassificationRuleUpsertOp(
    targetName: string,
    isWebsite: boolean,
    isStudy: boolean,
    fallbackClass: ClassificationType = 'Neutral'
  ): ClassificationRuleTxOp {
    const clean = (targetName || '').trim()
    if (!clean) return { kind: 'none' }
    const nextClass: ClassificationType = isStudy ? 'Study' : fallbackClass
    try {
      const overridesKey = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
      const overrides = getStoredItem<Record<string, ClassificationType>>(overridesKey, {})
      overrides[clean] = nextClass
      setStoredItem(overridesKey, overrides)
    } catch { }

    if (dataModeService.isDemoMode()) return { kind: 'none' }

    const matchPattern = isWebsite ? clean.toLowerCase().replace(/^www\./, '') : clean
    const ruleId = makeCanonicalRuleId(matchPattern)
    const now = new Date().toISOString()
    const patch = {
      targetType: (isWebsite ? 'domain' : 'app') as 'domain' | 'app',
      matchPattern,
      classification: nextClass,
      category: 'Other' as const,
      isStudy,
      isEnabled: true,
      deletedAt: null,
      updatedAt: now,
    }
    return {
      kind: 'upsert',
      ruleId,
      matchPattern,
      isSameTarget: (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase() || targetsMatch(a, b),
      patch,
      createRecord: {
        id: ruleId,
        userId: 'usr-local-demo',
        ...patch,
        priority: 10,
        syncStatus: 'local_only',
        version: 1,
        createdAt: now,
      },
    }
  }

  toggleResource(
    id: string,
    enabled: boolean,
    effectiveTimestamp?: number | string,
    skipDurablePersistence = false
  ): void {
    const isRealPersistent = !skipDurablePersistence && !dataModeService.isDemoMode()
    const snapshot = isRealPersistent ? captureClassificationCacheSnapshot() : null
    const resources = this.getRawPersistedResources({ includeDeleted: true })
    const target = resources.find((r) => r.id === id)
    let ruleOp: ClassificationRuleTxOp = { kind: 'none' }
    if (target) {
      const overridesKey = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
      const overrides = getStoredItem<Record<string, ClassificationType>>(overridesKey, {})
      let fallbackClass: ClassificationType = 'Neutral'
      for (const [k, v] of Object.entries(overrides)) {
        if (targetsMatch(k, target.name) && v !== 'Study') {
          fallbackClass = v
          break
        }
      }
      classificationHistoryService.recordRuleChange(
        'study',
        target.name,
        enabled ? 'Study' : fallbackClass,
        enabled,
        effectiveTimestamp as any
      )
      try {
        const key = dataModeService.isDemoMode() ? 'classification-study-designations-demo' : 'classification-study-designations'
        const studyOverrides = getStoredItem<Record<string, boolean>>(key, {})
        studyOverrides[target.name] = enabled
        const allAliases = resolveTargetAliases(target.name)
        for (const a of allAliases) {
          studyOverrides[a] = enabled
        }
        setStoredItem(key, studyOverrides)
      } catch { }
      ruleOp = this.buildClassificationRuleUpsertOp(target.name, target.type === 'Website', enabled, fallbackClass)
    }
    const nowIso = new Date().toISOString()
    const updated = resources.map((r) =>
      r.id === id ? { ...r, isStudyEnabled: enabled, updatedAt: nowIso } : r
    )
    this.saveResources(updated)

    if (isRealPersistent && snapshot) {
      const studyOp: StudyResourceTxOp = !id.startsWith('sr-sync-')
        ? { kind: 'update', id, patch: { isStudyEnabled: enabled, updatedAt: nowIso } }
        : { kind: 'none' }
      persistClassificationAndStudyAtomically({
        studyOp,
        ruleOp,
        snapshot,
        onRollback: () => this.invalidateCachesAfterRollback(),
      }).catch(() => { })
    }
  }

  addResource(
    name: string,
    type: 'Application' | 'Website',
    category = 'Self Study',
    effectiveTimestamp?: number | string,
    skipDurablePersistence = false
  ): StudyResource {
    const isRealPersistent = !skipDurablePersistence && !dataModeService.isDemoMode()
    const snapshot = isRealPersistent ? captureClassificationCacheSnapshot() : null
    const resources = this.getRawPersistedResources({ includeDeleted: true })
    const cleanName = name.trim()
    const isDomain = cleanName.includes('.') && !cleanName.endsWith('.exe') && !cleanName.endsWith('.bat') && !cleanName.endsWith('.cmd')
    const effectiveType = isDomain ? 'Website' : type
    const existing = resources.find((r) => r.name.toLowerCase() === cleanName.toLowerCase())
    if (existing) {
      if (existing.deletedAt !== null) {
        this.restoreResource(existing.id, effectiveTimestamp, true)
      }
      this.toggleResource(existing.id, true, effectiveTimestamp, skipDurablePersistence)
      return { ...existing, isStudyEnabled: true, deletedAt: null, type: effectiveType }
    }

    // Record in prospective-only classification history
    classificationHistoryService.recordRuleChange('study', cleanName, 'Study', true, effectiveTimestamp as any)
    try {
      const key = dataModeService.isDemoMode() ? 'classification-study-designations-demo' : 'classification-study-designations'
      const studyOverrides = getStoredItem<Record<string, boolean>>(key, {})
      studyOverrides[cleanName] = true
      setStoredItem(key, studyOverrides)
    } catch { }

    const isDemo = dataModeService.isDemoMode()
    const now = new Date().toISOString()
    const newRes: StudyResource = {
      id: `sr-${isDemo ? 'demo-' : ''}${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      userId: isDemo ? 'usr-demo' : 'usr-local-demo',
      name: cleanName,
      type: effectiveType,
      isStudyEnabled: true,
      category,
      isDemo,
      source: 'manual',
      syncStatus: 'local_only',
      version: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }

    const ruleOp = this.buildClassificationRuleUpsertOp(cleanName, effectiveType === 'Website', true)
    this.saveResources([newRes, ...resources])
    if (isRealPersistent && snapshot) {
      persistClassificationAndStudyAtomically({
        studyOp: { kind: 'insert', record: newRes },
        ruleOp,
        snapshot,
        onRollback: () => this.invalidateCachesAfterRollback(),
      }).catch(() => { })
    }
    return newRes
  }

  deleteResource(
    id: string,
    effectiveTimestamp?: number | string,
    skipClassificationSync = false,
    skipDurablePersistence = false
  ): void {
    const isRealPersistent = !skipDurablePersistence && !dataModeService.isDemoMode()
    const snapshot = isRealPersistent ? captureClassificationCacheSnapshot() : null
    const resources = this.getResources({ includeDeleted: true })
    const target = resources.find((r) => r.id === id)
    let ruleOp: ClassificationRuleTxOp = { kind: 'none' }
    if (target) {
      classificationHistoryService.recordRuleDeletion('study', target.name, effectiveTimestamp as any)
      try {
        const key = dataModeService.isDemoMode() ? 'classification-study-designations-demo' : 'classification-study-designations'
        const studyOverrides = getStoredItem<Record<string, boolean>>(key, {})
        for (const k of Object.keys(studyOverrides)) {
          if (k === target.name || targetsMatch(k, target.name)) {
            delete studyOverrides[k]
          }
        }
        setStoredItem(key, studyOverrides)
      } catch { }
      if (!skipClassificationSync) {
        ruleOp = this.buildClassificationRuleUpsertOp(target.name, target.type === 'Website', false, 'Neutral')
      }
    }
    const updated = resources.map((r) =>
      r.id === id ? { ...r, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } : r
    )
    this.saveResources(updated)

    if (isRealPersistent && snapshot) {
      persistClassificationAndStudyAtomically({
        studyOp: { kind: 'softDelete', id },
        ruleOp,
        snapshot,
        onRollback: () => this.invalidateCachesAfterRollback(),
      }).catch(() => { })
    }
  }

  restoreResource(id: string, effectiveTimestamp?: number | string, skipDurablePersistence = false): void {
    const isRealPersistent = !skipDurablePersistence && !dataModeService.isDemoMode()
    const snapshot = isRealPersistent ? captureClassificationCacheSnapshot() : null
    const resources = this.getResources({ includeDeleted: true })
    const target = resources.find((r) => r.id === id)
    let ruleOp: ClassificationRuleTxOp = { kind: 'none' }
    if (target) {
      if (target.isStudyEnabled) {
        classificationHistoryService.recordRuleChange('study', target.name, 'Study', true, effectiveTimestamp as any)
        ruleOp = this.buildClassificationRuleUpsertOp(target.name, target.type === 'Website', true, 'Study')
      } else {
        ruleOp = this.buildClassificationRuleUpsertOp(target.name, target.type === 'Website', false, 'Neutral')
      }
    }
    const updated = resources.map((r) =>
      r.id === id ? { ...r, deletedAt: null, updatedAt: new Date().toISOString() } : r
    )
    this.saveResources(updated)

    if (isRealPersistent && snapshot) {
      persistClassificationAndStudyAtomically({
        studyOp: { kind: 'restore', id },
        ruleOp,
        snapshot,
        onRollback: () => this.invalidateCachesAfterRollback(),
      }).catch(() => { })
    }
  }

  getSessions(options?: { includeDeleted?: boolean }): StudySession[] {
    if (dataModeService.isDemoMode()) {
      const demoSess = DemoDataRegistry.getStudySessions()
      return demoSess.filter((s) => options?.includeDeleted || s.deletedAt === null)
    }

    const items = this.cachedSessions ?? getStoredItem<StudySession[]>('study-sessions', [])
    return items.filter((s) => !s.isDemo && (options?.includeDeleted || s.deletedAt === null))
  }

  private saveSessions(sessions: StudySession[], affectedCycleDates?: string | string[]): void {
    if (dataModeService.isDemoMode()) {
      DemoDataRegistry.setStudySessions(sessions)
      this.notify(affectedCycleDates)
      return
    }
    const realSessions = sessions.filter((s) => !s.isDemo)
    this.cachedSessions = realSessions
    setStoredItem('study-sessions', realSessions)
    this.notify(affectedCycleDates)
  }

  private operationLocks = new Map<string, Promise<unknown>>()

  private async runWithOperationLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.operationLocks.get(key) || Promise.resolve()
    const next = prev.then(fn, fn)
    this.operationLocks.set(key, next)
    try {
      return await next
    } finally {
      if (this.operationLocks.get(key) === next) {
        this.operationLocks.delete(key)
      }
    }
  }

  private getActiveCycleConfig(): CycleConfig {
    const settings = settingsService.getSettings()
    return {
      resetTime: settings.cycleResetTime || '00:00',
      timezone: settings.cycleTimezone || 'auto',
      weekStartDay: settings.weekStartDay || 'monday',
    }
  }

  private computeEvidenceRevision(startIso: string, endIso: string): string {
    const startMs = Date.parse(startIso)
    const endMs = Date.parse(endIso)
    const trackingOverlap = trackingService
      .getSessions()
      .filter((s) => {
        const sStart = Date.parse(s.startTime)
        const sEnd = Date.parse(s.endTime)
        return Number.isFinite(sStart) && Number.isFinite(sEnd) && sEnd > startMs && sStart < endMs
      })
      .map((s) => `${s.id}:${s.version || 1}:${s.endTime}:${s.durationSeconds}`)
      .join('|')
    const idleOverlap = trackingService
      .getIdleSessions()
      .filter((i) => {
        const iStart = Date.parse(i.startTime)
        const iEnd = Date.parse(i.endTime)
        return Number.isFinite(iStart) && Number.isFinite(iEnd) && iEnd > startMs && iStart < endMs
      })
      .map((i) => `${i.id}:${i.status || ''}:${i.endTime}`)
      .join('|')
    const resKey = this.getResources()
      .filter((r) => r.deletedAt === null)
      .map((r) => `${r.id}:${r.isStudyEnabled ? 1 : 0}:${r.version}`)
      .join('|')
    return `ev-${trackingOverlap.length}-${idleOverlap.length}-${resKey.length}-${trackingOverlap.slice(0, 64)}-${idleOverlap.slice(0, 48)}`
  }

  async addManualSession(payload: {
    title: string
    startTime: string
    endTime: string
    durationSeconds?: number
    durationMinutes?: number
    notes?: string | null
    resourceId?: string | null
  }): Promise<StudySession> {
    return await this.runWithOperationLock('manual_add', async () => {
      const rawDuration = payload.durationSeconds ?? (payload.durationMinutes ? payload.durationMinutes * 60 : 0)
      if (rawDuration <= 0) {
        throw new Error('Study session duration must be greater than zero seconds.')
      }
      if (rawDuration > 86400) {
        throw new Error('Study session duration cannot exceed 24 hours.')
      }

      const start = new Date(payload.startTime)
      const end = new Date(payload.endTime)
      if (isNaN(start.getTime()) || isNaN(end.getTime())) {
        throw new Error('Please provide valid start and end dates.')
      }
      if (start.getTime() >= end.getTime()) {
        throw new Error('Session start time must be before end time.')
      }

      const nowMs = Date.now()
      // Guard against future-dated session submissions (allow 5s tolerance for clock jitter)
      if (end.getTime() > nowMs + 5000) {
        throw new Error('Cannot record study sessions in the future.')
      }

      const cycleConfig = this.getActiveCycleConfig()
      const slices = splitIntervalAcrossCycles(payload.startTime, payload.endTime, cycleConfig)
      if (slices.length === 0) {
        throw new Error('Study session interval is invalid.')
      }

      // Validate every cycle slice against manual correction window (end of following cycle)
      for (const slice of slices) {
        const followingEndMs = getFollowingCycleEndMs(slice.cycleDate, cycleConfig, slice.configSnapshot)
        if (nowMs >= followingEndMs) {
          throw new Error(
            `Cannot add manual Study session for cycle '${slice.cycleDate}' after its correction window (end of following cycle) has expired.`
          )
        }
      }

      const existing = this.getSessions({ includeDeleted: true })
      const trimmedTitle = payload.title.trim() || 'Self-Guided Study Session'
      const calculatedSeconds = Math.round((end.getTime() - start.getTime()) / 1000)
      const totalDurationSeconds = calculatedSeconds > 0 ? calculatedSeconds : rawDuration

      // Duplicate prevention
      const duplicate = existing.find(
        (s) =>
          s.deletedAt === null &&
          s.title.toLowerCase() === trimmedTitle.toLowerCase() &&
          s.startTime === payload.startTime &&
          Math.abs(s.durationSeconds - totalDurationSeconds) <= 1
      )
      if (duplicate) {
        return duplicate
      }

      const isDemo = dataModeService.isDemoMode()
      const nowIso = new Date().toISOString()
      const goals = this.getGoals()
      const batchId = slices.length > 1 ? `manual-batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` : null
      const createdSessions: StudySession[] = []

      for (let i = 0; i < slices.length; i++) {
        const slice = slices[i]
        const followingEndMs = getFollowingCycleEndMs(slice.cycleDate, cycleConfig, slice.configSnapshot)
        const session: StudySession = {
          id: `stud-${isDemo ? 'demo-' : ''}${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
          userId: isDemo ? 'usr-demo' : 'usr-local-demo',
          deviceId: 'dev-desktop-local',
          source: 'manual',
          originType: 'manual_entry',
          status: 'confirmed',
          resourceId: payload.resourceId ?? null,
          title: trimmedTitle,
          startTime: slice.startTime,
          endTime: slice.endTime,
          durationSeconds: slice.durationSeconds,
          grossDurationSeconds: slice.durationSeconds,
          notes: payload.notes?.trim() ?? null,
          cycleDate: slice.cycleDate,
          cycleConfigSnapshot: slice.configSnapshot,
          historicalDailyGoalSeconds: goals.dailyGoalSeconds,
          isHistoricallyLocked: false,
          correctionDeadlineUtc: new Date(followingEndMs).toISOString(),
          parentBatchId: batchId,
          syncStatus: 'local_only',
          version: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
          isDemo,
        }
        const check = validateManualSessionInsert(session, cycleConfig, nowMs)
        if (!check.ok) {
          throw new Error(check.error)
        }
        if (!isDemo) {
          await storageAdapter.insert('study_sessions', session)
        }
        createdSessions.push(session)
      }

      this.saveSessions(
        [...createdSessions, ...existing],
        createdSessions.map((s) => s.cycleDate).filter((c): c is string => Boolean(c))
      )
      return createdSessions[0]
    })
  }

  async updateManualSession(id: string, patch: Partial<StudySession>): Promise<StudySession> {
    return await this.runWithOperationLock(`session:${id}`, async () => {
      const existing = this.getSessions({ includeDeleted: true })
      const index = existing.findIndex((s) => s.id === id)
      if (index === -1) {
        throw new Error(`Study session ${id} not found.`)
      }

      const current = existing[index]
      const cycleConfig = this.getActiveCycleConfig()
      const updatedDurationSeconds = patch.durationSeconds ?? current.durationSeconds
      let updatedEndTime = patch.endTime ?? current.endTime
      const updatedStartTime = patch.startTime ?? current.startTime

      if (patch.durationSeconds !== undefined && !patch.endTime) {
        const startMs = new Date(updatedStartTime).getTime()
        if (!isNaN(startMs)) {
          updatedEndTime = new Date(startMs + patch.durationSeconds * 1000).toISOString()
        }
      }

      const candidatePatch: Partial<StudySession> = {
        ...patch,
        startTime: updatedStartTime,
        endTime: updatedEndTime,
        durationSeconds: updatedDurationSeconds,
      }

      const check = validateStudySessionUpdate(current, candidatePatch, cycleConfig)
      if (!check.ok) {
        throw new Error(check.error)
      }

      const persistedPatch: Partial<StudySession> = {
        ...check.normalizedPatch,
        updatedAt: new Date().toISOString(),
        version: current.version + 1,
      }

      if (!dataModeService.isDemoMode()) {
        await storageAdapter.update('study_sessions', id, persistedPatch)
      }

      const updated: StudySession = {
        ...current,
        ...persistedPatch,
      }
      const next = [...existing]
      next[index] = updated
      this.saveSessions(
        next,
        [current.cycleDate, updated.cycleDate].filter((c): c is string => Boolean(c))
      )
      return updated
    })
  }

  async deleteManualSession(id: string): Promise<void> {
    return await this.runWithOperationLock(`session:${id}`, async () => {
      const existing = this.getSessions({ includeDeleted: true })
      const current = existing.find((s) => s.id === id)
      if (!current) return

      const cycleConfig = this.getActiveCycleConfig()
      if (current.status !== 'pending_review' && current.status !== 'legacy_paused') {
        const origin = resolveEffectiveOriginType(current)
        if (isTimerOrigin(origin)) {
          const check = canDiscardTimerSession(current, cycleConfig)
          if (!check.allowed) throw new Error(check.reason)
        } else if (current.source !== 'automatic' && current.source !== 'demo') {
          const mut = canMutateManualSession(current, cycleConfig)
          if (!mut.allowed) throw new Error(mut.reason)
        }
      }

      if (!dataModeService.isDemoMode()) {
        await storageAdapter.softDelete('study_sessions', id)
      }
      const nowIso = new Date().toISOString()
      const updated = existing.map((s) =>
        s.id === id
          ? {
              ...s,
              status: s.status === 'pending_review' ? ('discarded' as const) : s.status,
              deletedAt: nowIso,
              updatedAt: nowIso,
            }
          : s
      )
      this.saveSessions(updated, current.cycleDate || undefined)
    })
  }

  async restoreManualSession(id: string): Promise<void> {
    return await this.runWithOperationLock(`session:${id}`, async () => {
      const existing = this.getSessions({ includeDeleted: true })
      const current = existing.find((s) => s.id === id)
      if (!current) return

      const cycleConfig = this.getActiveCycleConfig()
      const origin = resolveEffectiveOriginType(current)
      if (isTimerOrigin(origin)) {
        const check = canDiscardTimerSession(current, cycleConfig)
        if (!check.allowed) throw new Error(check.reason)
      } else if (current.source !== 'automatic' && current.source !== 'demo') {
        const mut = canMutateManualSession(current, cycleConfig)
        if (!mut.allowed) throw new Error(mut.reason)
      }

      if (!dataModeService.isDemoMode()) {
        await storageAdapter.restore('study_sessions', id)
      }
      const updated = existing.map((s) =>
        s.id === id ? { ...s, deletedAt: null, updatedAt: new Date().toISOString() } : s
      )
      this.saveSessions(updated, current.cycleDate || undefined)
    })
  }

  getActiveTimer(): ActiveStudyTimer {
    const isDemo = dataModeService.isDemoMode()
    if (isDemo) {
      if (this.cachedDemoTimer) return this.cachedDemoTimer
      return getStoredItem<ActiveStudyTimer>('study-active-timer-demo', initialActiveTimer)
    }
    if (this.cachedTimer) return this.cachedTimer
    return getStoredItem<ActiveStudyTimer>('study-active-timer', initialActiveTimer)
  }

  private async persistTimerStateToStorage(timer: ActiveStudyTimer): Promise<void> {
    if (dataModeService.isDemoMode()) return
    const record = {
      id: 'active-study-timer',
      userId: 'usr-local-demo',
      timerId: timer.timerId || 'idle',
      mode: (timer.mode || (timer.targetDurationSeconds ? 'timed' : 'stopwatch')) as 'timed' | 'stopwatch',
      isRunning: timer.isRunning,
      isPaused: timer.isPaused,
      startedAt: timer.startedAt,
      pausedAt: timer.pausedAt,
      accumulatedSeconds: timer.accumulatedSeconds,
      title: timer.title || 'Focused Study Session',
      targetDurationSeconds: timer.targetDurationSeconds ?? null,
      alarmEnabled: Boolean(timer.alarmEnabled),
      alarmSound: timer.alarmSound || 'chime',
      alarmVolume: typeof timer.alarmVolume === 'number' ? timer.alarmVolume : 0.85,
      alarmFired: Boolean(timer.alarmFired),
      alarmFiredAt: timer.alarmFiredAt ?? null,
      alarmDismissed: Boolean(timer.alarmDismissed),
      alarmDismissedAt: timer.alarmDismissedAt ?? null,
      alarmEventId: timer.alarmEventId ?? null,
      endedAt: timer.endedAt ?? null,
      pendingBatchId: timer.pendingBatchId ?? null,
      updatedAt: new Date().toISOString(),
    }
    try {
      const existing = await storageAdapter.getById('study_timer_state', 'active-study-timer')
      if (existing) {
        await storageAdapter.update('study_timer_state', 'active-study-timer', record)
      } else {
        await storageAdapter.insert('study_timer_state', record)
      }
    } catch {
      // Non-fatal fallback if storage adapter is unavailable in unit test context
    }
  }

  private saveActiveTimer(timer: ActiveStudyTimer): void {
    if (dataModeService.isDemoMode()) {
      this.cachedDemoTimer = timer
      setStoredItem('study-active-timer-demo', timer)
      this.notify()
      return
    }
    this.cachedTimer = timer
    setStoredItem('study-active-timer', timer)
    void this.persistTimerStateToStorage(timer)
    this.notify()
  }

  private endTimerInFlight: Promise<StudySession[] | null> | null = null

  startTimer(
    title: string,
    options?: {
      mode?: 'timed' | 'stopwatch'
      targetDurationSeconds?: number | null
      alarmEnabled?: boolean
      alarmSound?: 'chime' | 'pulse' | 'bell' | 'gong'
      alarmVolume?: number
    }
  ): void {
    const existing = this.getActiveTimer()
    if (existing.isRunning && existing.isPaused) {
      throw new Error('A legacy paused Study session requires explicit resolution before starting a new timer.')
    }
    if (existing.isRunning) {
      throw new Error('A Study timer is already running.')
    }
    if (this.getPendingReviewSessions().length > 0) {
      throw new Error('Please log or discard unresolved pending Study session reviews before starting a new timer.')
    }
    const targetSec = options?.targetDurationSeconds ?? null
    const mode: 'timed' | 'stopwatch' =
      options?.mode || (targetSec && targetSec > 0 ? 'timed' : 'stopwatch')
    if (mode === 'timed' && (!targetSec || targetSec <= 0)) {
      throw new Error('Timed Focus requires a target duration greater than 0 seconds.')
    }
    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const timerId = `timer-${nowMs}-${Math.random().toString(36).slice(2, 7)}`
    const timer: ActiveStudyTimer = {
      timerId,
      mode,
      isRunning: true,
      isPaused: false,
      startedAt: nowIso,
      initialStartedAt: nowIso,
      pausedAt: null,
      accumulatedSeconds: 0,
      activeSpans: [{ start: nowIso, end: null }],
      title: title.trim() || (mode === 'timed' ? 'Timed Focus Session' : 'Focused Study Session'),
      targetDurationSeconds: mode === 'timed' ? targetSec : null,
      alarmEnabled: options?.alarmEnabled ?? (mode === 'timed'),
      alarmSound: options?.alarmSound ?? 'chime',
      alarmVolume: options?.alarmVolume ?? 0.85,
      alarmFired: false,
      alarmFiredAt: null,
      alarmDismissed: false,
      alarmDismissedAt: null,
      alarmEventId: null,
      endedAt: null,
      pendingBatchId: null,
      completedAt: null,
      completedSessionId: null,
    }
    this.saveActiveTimer(timer)
  }

  /**
   * Checks whether a running Timed Focus timer has reached its alarm threshold.
   * Fires the alarm AT MOST ONCE per timer run (idempotent via alarmEventId) and NEVER pauses, freezes, or ends the timer.
   */
  checkAndFireTargetAlarm(): { fired: boolean; alarmEventId: string; timer: ActiveStudyTimer } | null {
    const timer = this.getActiveTimer()
    if (!timer.isRunning || timer.isPaused) return null
    if (!timer.targetDurationSeconds || timer.targetDurationSeconds <= 0) return null
    if (timer.alarmFired || timer.alarmEventId) return null

    const startMs = timer.startedAt ? Date.parse(timer.startedAt) : Date.now()
    const elapsedSec = timer.accumulatedSeconds + Math.max(0, Math.floor((Date.now() - startMs) / 1000))
    if (elapsedSec < timer.targetDurationSeconds) return null

    const nowIso = new Date().toISOString()
    const alarmEventId = `alarm-${timer.timerId || startMs}-${timer.targetDurationSeconds}`
    const updated: ActiveStudyTimer = {
      ...timer,
      alarmFired: true,
      alarmFiredAt: nowIso,
      alarmEventId,
      // Never pause, freeze, or end timer on target threshold crossing
    }
    this.saveActiveTimer(updated)
    return { fired: true, alarmEventId, timer: updated }
  }

  dismissAlarm(): void {
    const timer = this.getActiveTimer()
    if (!timer.isRunning && !timer.alarmFired) return
    if (timer.alarmDismissed) return
    this.saveActiveTimer({
      ...timer,
      alarmDismissed: true,
      alarmDismissedAt: new Date().toISOString(),
    })
  }

  markAlarmFired(): void {
    this.checkAndFireTargetAlarm()
  }

  pauseTimer(): void {
    // No-Pause Upward Timer policy: pausing active Study timers is permanently removed.
    throw new Error('Pausing active Study timers is not supported. End the session when finished.')
  }

  resumeTimer(): void {
    throw new Error('Resuming paused Study timers is not supported.')
  }

  getLegacyPausedTimer(): ActiveStudyTimer | null {
    const timer = this.getActiveTimer()
    if (timer.isRunning && timer.isPaused) {
      return timer
    }
    return null
  }

  async resolveLegacyPausedTimer(action: 'end_and_review' | 'discard'): Promise<StudySession[] | null> {
    return await this.runWithOperationLock('legacy_paused_resolve', async () => {
      const timer = this.getActiveTimer()
      if (!timer.isRunning || !timer.isPaused) return null

      if (action === 'discard') {
        this.saveActiveTimer(initialActiveTimer)
        return null
      }

      // Convert accumulated legacy paused interval into pending_review portion(s) without fabricating unrecorded time
      const durationSeconds = Math.max(1, timer.accumulatedSeconds || 0)
      const endMs = timer.pausedAt ? Date.parse(timer.pausedAt) : Date.now()
      const startIso = timer.initialStartedAt || new Date(endMs - durationSeconds * 1000).toISOString()
      const endIso = new Date(endMs).toISOString()
      const created = await this.createPendingPortionsForInterval({
        startTime: startIso,
        endTime: endIso,
        title: timer.title || 'Legacy Paused Study Session',
        originType: 'legacy_pending',
        timerMode: timer.targetDurationSeconds ? 'timed' : 'stopwatch',
        targetDurationSeconds: timer.targetDurationSeconds ?? null,
        alarmFired: Boolean(timer.alarmFired),
        alarmEventId: timer.alarmEventId ?? null,
        activeSpans: timer.activeSpans?.map((s) => ({
          start: Date.parse(s.start),
          end: Date.parse(s.end || endIso),
        })),
      })
      this.saveActiveTimer(initialActiveTimer)
      return created
    })
  }

  private async createPendingPortionsForInterval(params: {
    startTime: string
    endTime: string
    title: string
    originType: 'timer_timed' | 'timer_stopwatch' | 'legacy_pending'
    timerMode: 'timed' | 'stopwatch'
    targetDurationSeconds: number | null
    alarmFired: boolean
    alarmEventId: string | null
    activeSpans?: Array<{ start: number; end: number }>
    batchId?: string
  }): Promise<StudySession[]> {
    const cycleConfig = this.getActiveCycleConfig()
    const slices = splitIntervalAcrossCycles(params.startTime, params.endTime, cycleConfig)
    if (slices.length === 0) return []

    const isDemo = dataModeService.isDemoMode()
    const nowIso = new Date().toISOString()
    const goals = this.getGoals()
    const trackingSessions = trackingService.getSessions()
    const idleSessions = trackingService.getIdleSessions()
    const studyResources = this.getResources()
    const batchId =
      params.batchId ||
      `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

    const existing = this.getSessions({ includeDeleted: true })
    const created: StudySession[] = []

    for (let i = 0; i < slices.length; i++) {
      const slice = slices[i]
      const sliceStartMs = Date.parse(slice.startTime)
      const sliceEndMs = Date.parse(slice.endTime)
      const clippedSpans = params.activeSpans
        ?.map((sp) => ({
          start: Math.max(sp.start, sliceStartMs),
          end: Math.min(sp.end, sliceEndMs),
        }))
        .filter((sp) => sp.end > sp.start)

      const review = calculateSessionReview({
        startTime: slice.startTime,
        endTime: slice.endTime,
        activeSpans: clippedSpans && clippedSpans.length > 0 ? clippedSpans : undefined,
        grossDurationSeconds: slice.durationSeconds,
        trackingSessions,
        idleSessions,
        studyResources,
        deductIdle: true,
        deductSleep: true,
        offlineStudySeconds: 0,
      })

      const session: StudySession = {
        id: `stud-timer-${isDemo ? 'demo-' : ''}${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
        userId: isDemo ? 'usr-demo' : 'usr-local-demo',
        deviceId: 'dev-desktop-local',
        source: isDemo ? 'demo' : 'manual',
        originType: params.originType,
        resourceId: null,
        title: params.title,
        startTime: slice.startTime,
        endTime: slice.endTime,
        grossDurationSeconds: slice.durationSeconds,
        durationSeconds: 0, // Unresolved pending_review grants 0 Study credit until explicitly logged
        notes:
          params.timerMode === 'timed'
            ? 'Logged via Timed Focus upward timer'
            : 'Logged via Study Stopwatch upward timer',
        status: 'pending_review',
        review: {
          ...review,
          confirmed: false,
          confirmedAt: undefined,
        },
        cycleDate: slice.cycleDate,
        cycleConfigSnapshot: slice.configSnapshot,
        historicalDailyGoalSeconds: goals.dailyGoalSeconds,
        isHistoricallyLocked: false,
        correctionDeadlineUtc: slice.bounds.endUtc,
        parentBatchId: batchId,
        evidenceRevision: this.computeEvidenceRevision(slice.startTime, slice.endTime),
        timerMode: params.timerMode,
        targetDurationSeconds: params.targetDurationSeconds,
        alarmFired: params.alarmFired,
        alarmEventId: params.alarmEventId,
        syncStatus: 'local_only',
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        isDemo,
      }

      if (!isDemo) {
        await storageAdapter.insert('study_sessions', session)
      }
      created.push(session)
    }

    this.saveSessions(
      [...created, ...existing.filter((s) => !created.some((c) => c.id === s.id))],
      created.map((s) => s.cycleDate).filter((c): c is string => Boolean(c))
    )
    return created
  }

  async endTimer(): Promise<StudySession[] | null> {
    if (this.endTimerInFlight) {
      return await this.endTimerInFlight
    }

    const run = async (): Promise<StudySession[] | null> => {
      const timer = this.getActiveTimer()
      if (!timer.isRunning) return null
      if (timer.isPaused) {
        return await this.resolveLegacyPausedTimer('end_and_review')
      }

      // If already ended and pending batch exists, return existing pending portions idempotently
      if (timer.pendingBatchId) {
        const existingPending = this.getPendingReviewSessions().filter(
          (s) => s.parentBatchId === timer.pendingBatchId
        )
        if (existingPending.length > 0) {
          this.saveActiveTimer(initialActiveTimer)
          return existingPending
        }
      }

      const endMs = Date.now()
      const startMs = timer.initialStartedAt
        ? Date.parse(timer.initialStartedAt)
        : timer.startedAt
          ? Date.parse(timer.startedAt) - timer.accumulatedSeconds * 1000
          : endMs
      const elapsedMs = endMs - startMs

      // Only clear transparently if genuinely zero/invalid interval (endMs <= startMs)
      if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
        this.saveActiveTimer(initialActiveTimer)
        return null
      }

      const startIso = new Date(startMs).toISOString()
      const endIso = new Date(endMs).toISOString()
      const mode: 'timed' | 'stopwatch' =
        timer.mode || (timer.targetDurationSeconds && timer.targetDurationSeconds > 0 ? 'timed' : 'stopwatch')
      const batchId = `batch-${timer.timerId || startMs}`

      // Persist durable endedAt + pendingBatchId before creating portions for crash safety
      this.saveActiveTimer({
        ...timer,
        endedAt: endIso,
        pendingBatchId: batchId,
      })

      const created = await this.createPendingPortionsForInterval({
        startTime: startIso,
        endTime: endIso,
        title: timer.title || (mode === 'timed' ? 'Timed Focus Session' : 'Focused Study Session'),
        originType: mode === 'timed' ? 'timer_timed' : 'timer_stopwatch',
        timerMode: mode,
        targetDurationSeconds: timer.targetDurationSeconds ?? null,
        alarmFired: Boolean(timer.alarmFired),
        alarmEventId: timer.alarmEventId ?? null,
        activeSpans: timer.activeSpans?.map((s) => ({
          start: Date.parse(s.start),
          end: Date.parse(s.end || endIso),
        })),
        batchId,
      })

      this.saveActiveTimer(initialActiveTimer)
      return created
    }

    this.endTimerInFlight = run()
    try {
      return await this.endTimerInFlight
    } finally {
      this.endTimerInFlight = null
    }
  }

  refreshPendingSessionReview(id: string): {
    session: StudySession
    review: StudySessionReview
    evidenceChanged: boolean
  } | null {
    const existing = this.getSessions({ includeDeleted: true })
    const index = existing.findIndex((s) => s.id === id)
    if (index === -1) return null
    const session = existing[index]
    const nextRev = this.computeEvidenceRevision(session.startTime, session.endTime)
    const evidenceChanged = Boolean(session.evidenceRevision && session.evidenceRevision !== nextRev)
    const freshReview = this.calculateSessionReview(
      session.startTime,
      session.endTime,
      session.grossDurationSeconds,
      {
        deductIdle: session.review?.deductIdle ?? true,
        deductSleep: session.review?.deductSleep ?? true,
        offlineStudySeconds: session.review?.offlineStudySeconds ?? 0,
        activeSpans: session.review?.activeSpans,
      }
    )
    if (evidenceChanged) {
      const updated: StudySession = {
        ...session,
        review: { ...freshReview, confirmed: false },
        evidenceRevision: nextRev,
        updatedAt: new Date().toISOString(),
      }
      const next = [...existing]
      next[index] = updated
      this.saveSessions(next)
      if (!dataModeService.isDemoMode()) {
        storageAdapter
          .update('study_sessions', id, {
            review: updated.review,
            evidenceRevision: nextRev,
          })
          .catch(() => {})
      }
      return { session: updated, review: freshReview, evidenceChanged: true }
    }
    return { session, review: freshReview, evidenceChanged: false }
  }

  calculateSessionReview(
    startTime: string,
    endTime: string,
    grossDurationSeconds?: number,
    options?: { deductIdle?: boolean; deductSleep?: boolean; offlineStudySeconds?: number; activeSpans?: StudySessionReview['activeSpans'] }
  ): StudySessionReview {
    const trackingSessions = trackingService.getSessions()
    const idleSessions = trackingService.getIdleSessions()
    const studyResources = this.getResources()

    return calculateSessionReview({
      startTime,
      endTime,
      grossDurationSeconds,
      trackingSessions,
      idleSessions,
      studyResources,
      activeSpans: options?.activeSpans,
      deductIdle: options?.deductIdle ?? true,
      deductSleep: options?.deductSleep ?? true,
      offlineStudySeconds: options?.offlineStudySeconds ?? 0,
    })
  }

  async confirmSessionReview(id: string, review: StudySessionReview): Promise<StudySession> {
    return await this.runWithOperationLock(`session:${id}`, async () => {
      const existing = this.getSessions({ includeDeleted: true })
      const index = existing.findIndex((s) => s.id === id)
      if (index === -1) {
        throw new Error(`Study session ${id} not found.`)
      }
      const current = existing[index]
      if (current.status === 'confirmed' && current.review?.confirmed) {
        return current
      }

      // Reconcile against latest settled evidence before persisting confirmation
      const latestRev = this.computeEvidenceRevision(current.startTime, current.endTime)
      const authoritativeReview =
        current.evidenceRevision && current.evidenceRevision !== latestRev
          ? this.calculateSessionReview(current.startTime, current.endTime, current.grossDurationSeconds, {
              deductIdle: review.deductIdle,
              deductSleep: review.deductSleep,
              offlineStudySeconds: review.offlineStudySeconds,
              activeSpans: review.activeSpans,
            })
          : review

      const nowIso = new Date().toISOString()
      const confirmedReview: StudySessionReview = {
        ...authoritativeReview,
        confirmed: true,
        confirmedAt: nowIso,
      }

      const cycleConfig = this.getActiveCycleConfig()
      const patch: Partial<StudySession> = {
        status: 'confirmed',
        durationSeconds: confirmedReview.netContributionSeconds,
        grossDurationSeconds: confirmedReview.grossDurationSeconds,
        review: confirmedReview,
        evidenceRevision: latestRev,
        updatedAt: nowIso,
        version: current.version + 1,
      }

      const check = validateStudySessionUpdate(current, patch, cycleConfig)
      if (!check.ok) {
        throw new Error(check.error)
      }

      const updated: StudySession = {
        ...current,
        ...check.normalizedPatch,
      }

      if (!dataModeService.isDemoMode()) {
        await storageAdapter.transaction(async (tx) => {
          if (await tx.getById('study_sessions', id)) {
            await tx.update('study_sessions', id, check.normalizedPatch)
          } else {
            await tx.insert('study_sessions', updated)
          }
        })
      }
      const next = [...existing]
      next[index] = updated
      this.saveSessions(
        next,
        [current.cycleDate, updated.cycleDate].filter((c): c is string => Boolean(c))
      )
      return updated
    })
  }

  async confirmBatchReview(
    items: Array<{ id: string; review: StudySessionReview }>
  ): Promise<StudySession[]> {
    const results: StudySession[] = []
    for (const item of items) {
      results.push(await this.confirmSessionReview(item.id, item.review))
    }
    return results
  }

  async discardSessionReview(id: string): Promise<void> {
    await this.deleteManualSession(id)
  }

  async discardBatchReview(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.deleteManualSession(id)
    }
  }

  getPendingReviewSessions(): StudySession[] {
    return this.getSessions().filter((s) => s.status === 'pending_review' && s.deletedAt === null)
  }

  getGoals(): StudyGoal {
    if (dataModeService.isDemoMode()) {
      return DemoDataRegistry.getStudyGoals()
    }
    return this.cachedGoals ?? getStoredItem<StudyGoal>('study-goals', defaultGoals)
  }

  updateGoals(goals: Partial<StudyGoal>): void {
    if (dataModeService.isDemoMode()) {
      const current = DemoDataRegistry.getStudyGoals()
      const updated: StudyGoal = {
        ...current,
        ...goals,
        isDemo: true,
        updatedAt: new Date().toISOString(),
        version: current.version + 1,
      }
      DemoDataRegistry.setStudyGoals(updated)
      this.notify()
      return
    }

    const current = this.getGoals()
    const updated: StudyGoal = {
      ...current,
      ...goals,
      updatedAt: new Date().toISOString(),
      version: current.version + 1,
    }
    this.cachedGoals = updated
    setStoredItem('study-goals', updated)
    storageAdapter
      .query('study_goals', { limit: 1 })
      .then((rows) => {
        const existing = (rows || []).find((g) => !g.isDemo)
        if (existing) {
          return storageAdapter.update('study_goals', existing.id, {
            ...goals,
            updatedAt: updated.updatedAt,
            version: (existing.version || 1) + 1,
          })
        }
        return storageAdapter.insert('study_goals', updated)
      })
      .catch(() => { })
    this.notify()
  }

  getSummary(selectedDate?: Date, period: Period = 'Daily'): StudySummary {
    const goals = this.getGoals()
    const timer = this.getActiveTimer()
    const settings = settingsService.getSettings()
    const overridesKey = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
    const overrides = getStoredItem<Record<string, ClassificationType>>(overridesKey, {})
    const cycleConfig: CycleConfig = {
      resetTime: settings.cycleResetTime || '00:00',
      timezone: settings.cycleTimezone || 'auto',
      weekStartDay: settings.weekStartDay || 'monday',
    }
    const nowMs = Date.now()
    const activeCycleDate = getCycleDateForTimestamp(nowMs, cycleConfig)
    const primaryDate = selectedDate || new Date(nowMs)
    const primaryCycleDate = getCycleDateForTimestamp(primaryDate.getTime(), cycleConfig)
    const overridesSig = Object.entries(overrides).sort().map(([k, v]) => `${k}=${v}`).join(',')
    const demoRev = dataModeService.isDemoMode() ? DemoDataRegistry.getRevision() : 0
    const cacheKey = `${dataModeService.getMode()}:${period}:${primaryCycleDate}:${activeCycleDate}:${cycleConfig.resetTime}:${cycleConfig.timezone}:${cycleConfig.weekStartDay}:${goals.dailyGoalSeconds}:${goals.weeklyGoalSeconds}:${trackingService.getCacheStateSignature()}:${demoRev}:${this.studyRevision}:${overridesSig}:${classificationHistoryService.getHistory().length}`
    if (!timer.isRunning) {
      const cached = this.studySummaryCache.get(cacheKey)
      if (cached) return cached
    }

    const resources = this.getResources()
    const trackingSessions = trackingService.getSessions()
    const studySessions = this.getSessions()
    const idleSessions = trackingService.getIdleSessions()

    // Precompute global epoch boundaries and O(N) cycle-date buckets
    const resolveCycleDate = createCycleDateResolver(cycleConfig)
    const trackingByCycle = new Map<string, typeof trackingSessions>()
    const studyByCycle = new Map<string, typeof studySessions>()
    const idleByCycle = new Map<string, typeof idleSessions>()
    const multiOrSyntheticTracking: typeof trackingSessions = []
    const multiOrSyntheticStudy: typeof studySessions = []
    const multiOrSyntheticIdle: typeof idleSessions = []

    const addBucket = <T>(map: Map<string, T[]>, key: string, item: T) => {
      let arr = map.get(key)
      if (!arr) {
        arr = []
        map.set(key, arr)
      }
      arr.push(item)
    }

    let minStudyEpoch = Infinity
    let maxStudyEpoch = -Infinity
    for (const sess of studySessions) {
      if (sess.deletedAt !== null) continue
      const s = Date.parse(sess.startTime)
      const e = Date.parse(sess.endTime)
      if (!Number.isFinite(s) || !Number.isFinite(e)) continue
      if (s < minStudyEpoch) minStudyEpoch = s
      if (e > maxStudyEpoch) maxStudyEpoch = e
      const sc = resolveCycleDate(s)
      const ec = resolveCycleDate(e)
      if (e - s > 20 * 3600 * 1000) {
        multiOrSyntheticStudy.push(sess)
      } else {
        addBucket(studyByCycle, sc, sess)
        if (ec !== sc) addBucket(studyByCycle, ec, sess)
      }
    }
    for (const act of trackingSessions) {
      if (act.deletedAt !== null) continue
      const s = Date.parse(act.startTime)
      const e = Date.parse(act.endTime)
      if (!Number.isFinite(s) || !Number.isFinite(e)) continue
      if (s < minStudyEpoch) minStudyEpoch = s
      if (e > maxStudyEpoch) maxStudyEpoch = e
      if (act.isSynthetic || e - s > 20 * 3600 * 1000) {
        multiOrSyntheticTracking.push(act)
      } else {
        const sc = resolveCycleDate(s)
        const ec = resolveCycleDate(e)
        addBucket(trackingByCycle, sc, act)
        if (ec !== sc) addBucket(trackingByCycle, ec, act)
      }
    }
    for (const idle of idleSessions) {
      if (idle.deletedAt !== null) continue
      const s = Date.parse(idle.startTime)
      const e = Date.parse(idle.endTime)
      if (!Number.isFinite(s) || !Number.isFinite(e)) continue
      if (idle.isSynthetic || e - s > 20 * 3600 * 1000) {
        multiOrSyntheticIdle.push(idle)
      } else {
        const sc = resolveCycleDate(s)
        const ec = resolveCycleDate(e)
        addBucket(idleByCycle, sc, idle)
        if (ec !== sc) addBucket(idleByCycle, ec, idle)
      }
    }

    const getBucketedInputs = (dates: string[]) => {
      const tr: typeof trackingSessions = [...multiOrSyntheticTracking]
      const st: typeof studySessions = [...multiOrSyntheticStudy]
      const idl: typeof idleSessions = [...multiOrSyntheticIdle]
      const seenT = new Set<string>()
      const seenS = new Set<string>()
      const seenI = new Set<string>()
      for (const d of dates) {
        for (const item of trackingByCycle.get(d) || []) {
          if (!seenT.has(item.id)) { seenT.add(item.id); tr.push(item) }
        }
        for (const item of studyByCycle.get(d) || []) {
          if (!seenS.has(item.id)) { seenS.add(item.id); st.push(item) }
        }
        for (const item of idleByCycle.get(d) || []) {
          if (!seenI.has(item.id)) { seenI.add(item.id); idl.push(item) }
        }
      }
      return { tr, st, idl }
    }

    // Helper: calculate non-overlapping study seconds for any given canonical cycle date
    const cycleCache = new Map<string, number>()
    const getCycleSeconds = (targetCycleDate: string): number => {
      if (cycleCache.has(targetCycleDate)) {
        return cycleCache.get(targetCycleDate)!
      }

      const bounds = getCycleBounds(targetCycleDate, cycleConfig)
      if (bounds.endEpochMs <= minStudyEpoch || bounds.startEpochMs >= maxStudyEpoch) {
        cycleCache.set(targetCycleDate, 0)
        return 0
      }

      const scoped = getBucketedInputs([targetCycleDate])
      const dMetrics = calculateAuthoritativeStudyMetrics({
        trackingSessions: scoped.tr,
        studySessions: scoped.st,
        studyResources: resources,
        idleSessions: scoped.idl,
        cycleConfig,
        selectedDate: new Date(bounds.startEpochMs + 3600000 * 12),
        period: 'Daily',
        overrides,
      })

      const totalSec = dMetrics.totalStudySeconds
      cycleCache.set(targetCycleDate, totalSec)
      return totalSec
    }

    const isToday = primaryCycleDate === activeCycleDate

    // Calculate primary period authoritative metrics using cycle-scoped inputs
    const weekBounds = getAlignedWeekBounds(primaryCycleDate, cycleConfig)
    const primaryDates = period === 'Weekly'
      ? weekBounds.cycleDates
      : period === 'Last 30 days'
        ? Array.from({ length: 30 }, (_, idx) => {
            const [y, m, d] = primaryCycleDate.split('-').map(Number)
            return new Date(Date.UTC(y, m - 1, d - idx)).toISOString().slice(0, 10)
          })
        : [primaryCycleDate]
    const primaryScoped = getBucketedInputs(primaryDates)
    const primaryMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: primaryScoped.tr,
      studySessions: primaryScoped.st,
      studyResources: resources,
      idleSessions: primaryScoped.idl,
      cycleConfig,
      selectedDate: primaryDate,
      period,
      overrides,
    })

    // 1. Period & single-day study seconds (non-overlapping union)
    const safeLive =
      isToday && timer.isRunning && !timer.isPaused && timer.startedAt
        ? Math.max(0, timer.accumulatedSeconds + Math.floor((Date.now() - new Date(timer.startedAt).getTime()) / 1000))
        : 0
    let totalTodaySeconds = primaryMetrics.totalStudySeconds + safeLive
    let studyResourcesScreenSeconds = primaryMetrics.studyResourcesScreenSeconds
    let reviewedManualStudySeconds = primaryMetrics.reviewedManualStudySeconds + safeLive

    const dailyReferenceSeconds =
      (period === 'Daily' ? primaryMetrics.totalStudySeconds : getCycleSeconds(primaryCycleDate)) + safeLive

    // 2. Weekly study duration: aligned weekly cycle bounds (D-05, D-07)
    const weeklyDurationSeconds = period === 'Weekly'
      ? totalTodaySeconds
      : weekBounds.cycleDates.reduce((acc, dStr) => {
        if (dStr === primaryCycleDate) return acc + totalTodaySeconds
        return acc + getCycleSeconds(dStr)
      }, 0)

    // 3. Comparison with previous equivalent period
    let previousPeriodSeconds = 0
    if (period === 'Weekly') {
      const [year, month, day] = weekBounds.weekStartDate.split('-').map(Number)
      const prevWeekDateObj = new Date(Date.UTC(year, month - 1, day - 7, 12, 0, 0))
      const prevWeekBounds = getAlignedWeekBounds(getCycleDateForTimestamp(prevWeekDateObj.getTime(), cycleConfig), cycleConfig)
      const prevScoped = getBucketedInputs(prevWeekBounds.cycleDates)
      const prevWeekMetrics = calculateAuthoritativeStudyMetrics({
        trackingSessions: prevScoped.tr,
        studySessions: prevScoped.st,
        studyResources: resources,
        idleSessions: prevScoped.idl,
        cycleConfig,
        selectedDate: prevWeekDateObj,
        period: 'Weekly',
        overrides,
      })
      previousPeriodSeconds = prevWeekMetrics.totalStudySeconds
    } else {
      const [year, month, day] = primaryCycleDate.split('-').map(Number)
      const prevDayObj = new Date(Date.UTC(year, month - 1, day - 1, 12, 0, 0))
      const prevCycleDate = getCycleDateForTimestamp(prevDayObj.getTime(), cycleConfig)
      previousPeriodSeconds = getCycleSeconds(prevCycleDate)
    }

    const currentPeriodSeconds = period === 'Weekly' ? weeklyDurationSeconds : totalTodaySeconds

    // 4. Longest session in seconds
    const longestSessionSeconds = studySessions
      .filter((s) => s.deletedAt === null && s.status !== 'pending_review')
      .reduce((max, s) => Math.max(max, s.durationSeconds), 0)

    // 5. Goal progress percentages (daily goal always uses single-day cycle study seconds)
    const dailyGoalProgressPercent = goals.dailyGoalSeconds > 0
      ? Math.min(100, Math.round((dailyReferenceSeconds / goals.dailyGoalSeconds) * 100))
      : 100
    const weeklyGoalProgressPercent = goals.weeklyGoalSeconds > 0
      ? Math.min(100, Math.round((weeklyDurationSeconds / goals.weeklyGoalSeconds) * 100))
      : 100
    const remainingDailySeconds = Math.max(0, goals.dailyGoalSeconds - dailyReferenceSeconds)

    // 6. Streaks: calculated from actual cycle days with qualifying study activity (NUPSF & Phase 8)
    const activeBounds = getCycleBounds(activeCycleDate, cycleConfig)
    const isActiveCycleInProgress = nowMs < activeBounds.endEpochMs

    // Retrieve durable best streak from localStorage if available (isolated by dataMode, F-11)
    const streakKey = dataModeService.isDemoMode() ? 'daybit-study-best-streak-demo' : 'daybit-study-best-streak'
    let storedBestStreak = 0
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem(streakKey)
      if (val) {
        storedBestStreak = parseInt(val, 10) || 0
      }
    }

    const achKey = dataModeService.isDemoMode() ? 'daybit-goal-achievements-demo' : 'daybit-goal-achievements'
    const achList = dataModeService.isDemoMode()
      ? getStoredItem<any[]>(achKey, [])
      : getStoredItem<any[]>(achKey, this.cachedAchievements ?? [])
    const historicalQualifications: Record<string, { achieved: boolean; targetSeconds?: number }> = {}
    for (const ev of achList) {
      if (ev && ev.goalType === 'daily' && ev.cycleDate) {
        historicalQualifications[ev.cycleDate] = {
          achieved: !ev.revokedAt,
          targetSeconds: ev.targetSeconds,
        }
      }
    }

    // Production closed-cycle catch-up (only for cycles on/after goal creation where target is known)
    const targetEffectiveAt = goals.updatedAt || goals.createdAt
    const goalStartCycle = targetEffectiveAt ? getCycleDateForTimestamp(Date.parse(targetEffectiveAt), cycleConfig) : activeCycleDate
    let nextAch = [...achList]
    let achChanged = false
    if (goals.dailyGoalSeconds > 0 && dataModeService.isDemoMode()) {
      const demoDates = DemoDataRegistry.getCycleDates()
      for (const dStr of demoDates) {
        if (dStr < activeCycleDate && historicalQualifications[dStr] === undefined) {
          historicalQualifications[dStr] = {
            achieved: getCycleSeconds(dStr) >= goals.dailyGoalSeconds,
            targetSeconds: goals.dailyGoalSeconds,
          }
        }
      }
    }
    if (goals.dailyGoalSeconds > 0 && !dataModeService.isDemoMode()) {
      let checkDate = activeCycleDate
      for (let i = 0; i < 30; i++) {
        const [yy, mm, dd] = checkDate.split('-').map(Number)
        const prevDt = new Date(Date.UTC(yy, mm - 1, dd - 1))
        checkDate = prevDt.toISOString().slice(0, 10)
        if (checkDate < goalStartCycle) break
        if (historicalQualifications[checkDate] !== undefined) continue

        const closedSec = getCycleSeconds(checkDate)
        const achieved = closedSec >= goals.dailyGoalSeconds
        const ev = {
          id: `gae_daily_${checkDate}`,
          userId: goals.userId || 'usr-local-demo',
          cycleDate: checkDate,
          goalType: 'daily' as const,
          targetSeconds: goals.dailyGoalSeconds,
          achievedAt: `${checkDate}T23:59:59.000Z`,
          revokedAt: achieved ? null : `${checkDate}T23:59:59.000Z`,
          celebrated: achieved,
        }
        historicalQualifications[checkDate] = { achieved, targetSeconds: goals.dailyGoalSeconds }
        nextAch = [...nextAch.filter((e) => !(e.goalType === 'daily' && e.cycleDate === checkDate)), ev]
        achChanged = true
        storageAdapter.insert('goal_achievement_events', ev).catch(() => { })
      }
    }

    // Active-cycle qualification ONLY from eligible reconciled Study seconds (excludes unreviewed live stopwatch)
    const reviewedDailySeconds = period === 'Daily' ? primaryMetrics.totalStudySeconds : getCycleSeconds(primaryCycleDate)
    if (
      goals.dailyGoalSeconds > 0 &&
      primaryCycleDate === activeCycleDate &&
      reviewedDailySeconds >= goals.dailyGoalSeconds &&
      !historicalQualifications[activeCycleDate]?.achieved
    ) {
      const newEv = {
        id: `gae_daily_${activeCycleDate}`,
        userId: goals.userId || 'usr-local-demo',
        cycleDate: activeCycleDate,
        goalType: 'daily' as const,
        targetSeconds: goals.dailyGoalSeconds,
        achievedAt: new Date().toISOString(),
        revokedAt: null,
        celebrated: true,
      }
      historicalQualifications[activeCycleDate] = {
        achieved: true,
        targetSeconds: goals.dailyGoalSeconds,
      }
      nextAch = [...nextAch.filter((e) => !(e.goalType === 'daily' && e.cycleDate === activeCycleDate)), newEv]
      achChanged = true
      if (!dataModeService.isDemoMode()) {
        storageAdapter.insert('goal_achievement_events', newEv).catch(() => { })
        if (this.hasCompletedInitialHydration && primaryCycleDate === activeCycleDate) {
          void notificationService.notifyStudyGoalAchieved({
            cycleDate: activeCycleDate,
            confirmedSeconds: reviewedDailySeconds,
            targetSeconds: goals.dailyGoalSeconds,
            isInitialHydration: false,
          })
        }
      }
    }

    if (achChanged) {
      if (!dataModeService.isDemoMode()) {
        this.cachedAchievements = nextAch
      }
      setStoredItem(achKey, nextAch)
    }

    const streakResult = calculateAuthoritativeStudyStreak({
      referenceCycleDate: primaryCycleDate,
      activeCycleDate,
      isActiveCycleInProgress,
      dailyGoalSeconds: goals.dailyGoalSeconds,
      getCycleStudySeconds: (dStr) => {
        if (dStr === primaryCycleDate) {
          return reviewedDailySeconds
        }
        return getCycleSeconds(dStr)
      },
      storedBestStreak,
      historicalQualifications,
    })

    if (
      this.hasCompletedInitialHydration &&
      !dataModeService.isDemoMode() &&
      primaryCycleDate === activeCycleDate &&
      historicalQualifications[activeCycleDate]?.achieved &&
      streakResult.currentStreakDays >= 3
    ) {
      void notificationService.notifyStreakMilestone({
        cycleDate: activeCycleDate,
        streakDays: streakResult.currentStreakDays,
        isInitialHydration: false,
      })
    }

    // Update stored best streak if surpassed
    if (typeof localStorage !== 'undefined' && streakResult.bestStreakDays > storedBestStreak) {
      localStorage.setItem(streakKey, String(streakResult.bestStreakDays))
    }

    const summaryOut: StudySummary = {
      totalTodaySeconds,
      dailyDurationSeconds: totalTodaySeconds,
      weeklyDurationSeconds,
      currentPeriodSeconds,
      previousPeriodSeconds,
      longestSessionSeconds,
      dailyGoalProgressPercent,
      remainingDailySeconds,
      weeklyGoalProgressPercent,
      streakDays: streakResult.currentStreakDays,
      bestStreakDays: streakResult.bestStreakDays,
      streakStage: streakResult.milestoneInfo.stage,
      nextStreakMilestone: streakResult.milestoneInfo.nextMilestone,
      streakProgressPercent: streakResult.milestoneInfo.progressPercent,
      currentContinuousStreakDays: streakResult.currentStreakDays,
      currentStage: streakResult.milestoneInfo.stage,
      nextStageTarget: streakResult.milestoneInfo.nextMilestone,
      daysRemainingToNextStage: streakResult.milestoneInfo.daysRemaining,
      activeTimer: timer.isRunning ? timer : null,
      studyResourcesScreenSeconds,
      reviewedManualStudySeconds,
      pendingReviewCount: primaryMetrics.pendingReviewCount,
      pendingReviewSeconds: primaryMetrics.pendingReviewSeconds,
    }
    if (!timer.isRunning) {
      if (this.studySummaryCache.size > 32) this.studySummaryCache.clear()
      this.studySummaryCache.set(cacheKey, summaryOut)
    }
    return summaryOut
  }

  /**
   * High-performance batch study duration calculation across canonical cycle dates.
   * Calculates non-overlapping union seconds without executing expensive historical streak lookbacks.
   */
  getTotalStudySecondsForCycleDates(cycleDates: string[], customCycleConfig?: CycleConfig): number {
    if (!cycleDates || cycleDates.length === 0) return 0

    const settings = settingsService.getSettings()
    const cycleConfig: CycleConfig = customCycleConfig || {
      resetTime: settings.cycleResetTime || '00:00',
      timezone: settings.cycleTimezone || 'auto',
      weekStartDay: settings.weekStartDay || 'monday',
    }

    const resources = this.getResources()
    const trackingSessions = trackingService.getSessions()
    const studySessions = this.getSessions()
    const idleSessions = trackingService.getIdleSessions()
    const timer = this.getActiveTimer()
    const overridesKey = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
    const overrides = getStoredItem<Record<string, ClassificationType>>(overridesKey, {})

    const nowMs = Date.now()
    const activeCycleDate = getCycleDateForTimestamp(nowMs, cycleConfig)
    let totalSeconds = 0

    for (const targetCycleDate of cycleDates) {
      const bounds = getCycleBounds(targetCycleDate, cycleConfig)
      const dMetrics = calculateAuthoritativeStudyMetrics({
        trackingSessions,
        studySessions,
        studyResources: resources,
        idleSessions,
        cycleConfig,
        selectedDate: new Date(bounds.startEpochMs + 3600000 * 12),
        period: 'Daily',
        overrides,
      })

      let daySec = dMetrics.totalStudySeconds

      if (targetCycleDate === activeCycleDate && timer.isRunning && !timer.isPaused && timer.startedAt) {
        const liveSeconds = timer.accumulatedSeconds + Math.floor((Date.now() - new Date(timer.startedAt).getTime()) / 1000)
        daySec += Math.max(0, liveSeconds)
      }

      totalSeconds += daySec
    }

    return totalSeconds
  }
}

export const studyService = new MockStudyService()
