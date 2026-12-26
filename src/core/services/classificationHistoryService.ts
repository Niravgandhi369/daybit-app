import type { ClassificationType } from '../models/classification.model'
import type {
  ClassificationHistoryEntry,
  ClassificationTargetType,
  EffectiveClassificationResolution,
} from '../models/classificationHistory.model'
import { getStoredItem, setStoredItem } from '../utils/storage'
import { dataModeService } from './dataModeService'
import { resolveTargetAliases } from '../utils/targetAliases'

const EPOCH_BASELINE_DATE = '1970-01-01T00:00:00.000Z'

function normalizeHistoryTargetKey(targetName: string): string {
  const trimmed = (targetName || '').trim()
  if (!trimmed) return ''
  if (/^youtube:/i.test(trimmed)) {
    const rest = trimmed.slice('youtube:'.length)
    if (/^channel:@/i.test(rest)) {
      return `youtube:channel:${rest.slice('channel:'.length).toLowerCase()}`
    }
    if (/^channel:/i.test(rest)) {
      return `youtube:channel:${rest.slice('channel:'.length)}`
    }
    if (/^playlist:/i.test(rest)) {
      return `youtube:playlist:${rest.slice('playlist:'.length)}`
    }
    if (/^video:/i.test(rest)) {
      return `youtube:video:${rest.slice('video:'.length)}`
    }
    return `youtube:${rest}`
  }
  return trimmed.toLowerCase()
}

function getHistoryAliasSet(cleanName: string): Set<string> {
  if (/^youtube:/i.test(cleanName)) {
    return new Set([cleanName])
  }
  return new Set(resolveTargetAliases(cleanName).map((a) => a.toLowerCase()))
}

export class ClassificationHistoryService {
  private cachedHistory: ClassificationHistoryEntry[] | null = null
  private listeners: Set<() => void> = new Set()
  private isInitialized = false

  constructor() {
    dataModeService.subscribe(() => {
      this.cachedHistory = null
      this.isInitialized = false
      this.notify()
    })
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(): void {
    this.listeners.forEach((l) => l())
  }

  private getStorageKey(): string {
    return dataModeService.isDemoMode() ? 'classification-history-demo' : 'classification-history'
  }

  private getBackupKey(): string {
    return dataModeService.isDemoMode()
      ? 'classification-overrides-backup-pre-prospective-demo'
      : 'classification-overrides-backup-pre-prospective'
  }

  /**
   * Initializes durable classification history, creating a non-destructive safety backup
   * and establishing a transparent migration baseline if no history exists yet.
   */
  public initializeMigrationBaseline(): void {
    if (this.isInitialized && this.cachedHistory !== null) return

    const key = this.getStorageKey()
    const stored = getStoredItem<ClassificationHistoryEntry[] | null>(key, null)

    if (stored && Array.isArray(stored)) {
      this.cachedHistory = stored
      this.isInitialized = true
      return
    }

    // Safety backup of existing overrides before first migration
    const overridesKey = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
    const existingOverrides = getStoredItem<Record<string, ClassificationType>>(overridesKey, {})
    setStoredItem(this.getBackupKey(), {
      timestamp: new Date().toISOString(),
      overrides: existingOverrides,
    })

    // Seed baseline entries for all existing overrides and defaults
    const initialEntries: ClassificationHistoryEntry[] = []
    const now = new Date().toISOString()
    const seededNames = new Set<string>()

    for (const [name, classification] of Object.entries(existingOverrides)) {
      const cleanName = name.trim().toLowerCase()
      if (!cleanName) continue
      seededNames.add(cleanName)
      const isDomain = cleanName.includes('.') || cleanName.includes('/')
      initialEntries.push({
        id: `ch_base_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        targetType: isDomain ? 'website' : 'app',
        targetName: cleanName,
        classification,
        effectiveFrom: EPOCH_BASELINE_DATE,
        effectiveTo: null,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      })
    }

    this.saveHistory(initialEntries)
    this.isInitialized = true
  }

  public getHistory(targetType?: ClassificationTargetType, targetName?: string): ClassificationHistoryEntry[] {
    this.initializeMigrationBaseline()
    const history = this.cachedHistory || []
    const aliases = targetName ? getHistoryAliasSet(normalizeHistoryTargetKey(targetName)) : null
    return history.filter((entry) => {
      if (targetType && entry.targetType !== targetType) return false
      if (aliases && !aliases.has(normalizeHistoryTargetKey(entry.targetName))) return false
      return true
    })
  }

  private saveHistory(entries: ClassificationHistoryEntry[]): void {
    // Deterministic ordering: effectiveFrom ASC, createdAt ASC
    const sorted = [...entries].sort((a, b) => {
      const diff = new Date(a.effectiveFrom).getTime() - new Date(b.effectiveFrom).getTime()
      if (diff !== 0) return diff
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    })
    this.cachedHistory = sorted
    setStoredItem(this.getStorageKey(), sorted)
    this.notify()
  }

  /**
   * Records a classification or study designation change effective from effectiveTimestamp onward.
   * If an active rule currently exists, it is closed with effectiveTo = effectiveTimestamp.
   */
  public recordRuleChange(
    targetTypeOrParams: ClassificationTargetType | {
      targetType: ClassificationTargetType
      targetName: string
      classification: ClassificationType
      isStudy?: boolean
      effectiveFrom?: string | number
      category?: string
    },
    targetNameParam?: string,
    classificationParam?: ClassificationType,
    isStudyParam?: boolean,
    effectiveTimestampParam?: string | number
  ): ClassificationHistoryEntry {
    this.initializeMigrationBaseline()

    let targetType: ClassificationTargetType
    let targetName: string
    let classification: ClassificationType
    let category: string | undefined
    let isStudy: boolean | undefined
    let effectiveTimestamp: string | number | undefined

    if (typeof targetTypeOrParams === 'object' && targetTypeOrParams !== null) {
      targetType = targetTypeOrParams.targetType
      targetName = targetTypeOrParams.targetName
      classification = targetTypeOrParams.classification
      category = targetTypeOrParams.category
      isStudy = targetTypeOrParams.isStudy
      effectiveTimestamp = targetTypeOrParams.effectiveFrom
    } else {
      targetType = targetTypeOrParams as ClassificationTargetType
      targetName = targetNameParam!
      classification = classificationParam!
      isStudy = isStudyParam
      effectiveTimestamp = effectiveTimestampParam
    }

    const cleanName = normalizeHistoryTargetKey(targetName)
    if (!cleanName) {
      throw new Error('Target name cannot be empty.')
    }

    const effTime = effectiveTimestamp ? new Date(effectiveTimestamp).toISOString() : new Date().toISOString()
    const history = [...(this.cachedHistory || [])]
    const now = new Date().toISOString()
    const targetAliases = getHistoryAliasSet(cleanName)

    // Close any open prior entry (active or soft-deleted tombstone) whose window starts at/before effTime
    const activeIdx = history.findIndex(
      (e) =>
        e.targetType === targetType &&
        targetAliases.has(normalizeHistoryTargetKey(e.targetName)) &&
        e.effectiveTo === null &&
        (!e.isDeleted || e.effectiveFrom <= effTime)
    )

    let previousClassification: ClassificationType | null = null

    if (activeIdx >= 0) {
      const active = history[activeIdx]
      // If already identical in classification, category, and isStudy and not deleted, do not duplicate
      if (
        !active.isDeleted &&
        active.classification === classification &&
        (category === undefined || active.category === category) &&
        (isStudy === undefined || active.isStudy === isStudy)
      ) {
        return active
      }
      previousClassification = active.isDeleted ? active.previousClassification ?? null : active.classification
      history[activeIdx] = {
        ...active,
        effectiveTo: effTime,
        updatedAt: now,
      }
    }

    const newEntry: ClassificationHistoryEntry = {
      id: `ch_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      targetType,
      targetName: cleanName,
      classification,
      ...(category !== undefined ? { category } : {}),
      isStudy,
      effectiveFrom: effTime,
      effectiveTo: null,
      isDeleted: false,
      previousClassification,
      createdAt: now,
      updatedAt: now,
    }

    history.push(newEntry)
    this.saveHistory(history)
    return newEntry
  }

  /**
   * Records a rule deletion tombstone effective from effectiveTimestamp onward.
   * Earlier activity retains its historical classification.
   */
  public recordRuleDeletion(
    targetType: ClassificationTargetType,
    targetName: string,
    effectiveTimestamp?: string | number
  ): void {
    this.initializeMigrationBaseline()
    const cleanName = normalizeHistoryTargetKey(targetName)
    if (!cleanName) return

    const effTime = effectiveTimestamp ? new Date(effectiveTimestamp).toISOString() : new Date().toISOString()
    const history = [...(this.cachedHistory || [])]
    const now = new Date().toISOString()
    const targetAliases = getHistoryAliasSet(cleanName)

    // Find currently active entry for this target (matching any alias)
    const activeIdx = history.findIndex(
      (e) =>
        e.targetType === targetType &&
        targetAliases.has(normalizeHistoryTargetKey(e.targetName)) &&
        e.effectiveTo === null &&
        !e.isDeleted
    )

    if (activeIdx >= 0) {
      const active = history[activeIdx]
      history[activeIdx] = {
        ...active,
        effectiveTo: effTime,
        updatedAt: now,
      }

      // Add tombstone entry
      history.push({
        id: `ch_del_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        targetType,
        targetName: cleanName,
        classification: 'Undefined',
        isStudy: false,
        effectiveFrom: effTime,
        effectiveTo: null,
        isDeleted: true,
        previousClassification: active.classification,
        createdAt: now,
        updatedAt: now,
      })

      this.saveHistory(history)
    }
  }

  /**
   * Resolves the effective rule active for targetName at a specific epoch millisecond timestamp.
   */
  public getEffectiveRule(
    targetType: ClassificationTargetType,
    targetName: string,
    timestampMs: number
  ): ClassificationHistoryEntry | null {
    this.initializeMigrationBaseline()
    const cleanName = normalizeHistoryTargetKey(targetName)
    const targetAliases = getHistoryAliasSet(cleanName)
    const history = this.cachedHistory || []

    // Filter relevant entries for this target (matching targetName or any alias)
    const matching = history.filter(
      (e) => e.targetType === targetType && targetAliases.has(normalizeHistoryTargetKey(e.targetName))
    )

    if (matching.length === 0) return null

    // Find the entry that covers timestampMs
    for (const entry of matching.reverse()) {
      const fromMs = new Date(entry.effectiveFrom).getTime()
      const toMs = entry.effectiveTo ? new Date(entry.effectiveTo).getTime() : Infinity

      if (timestampMs >= fromMs && timestampMs < toMs) {
        return entry
      }
    }

    return null
  }

  /**
   * Resolves classification for targetName at timestampMs, considering domain vs app rules.
   */
  public getEffectiveClassification(
    targetName: string,
    timestampMs: number,
    fallback?: ClassificationType
  ): ClassificationType | undefined {
    this.initializeMigrationBaseline()
    const clean = targetName.trim().toLowerCase()
    const isDomain = clean.includes('.') || clean.includes('/')

    // Check study history first: if target was designated Study at this time, its exclusive category is 'Study'
    const studyRule = this.getEffectiveRule('study', clean, timestampMs)
    if (studyRule && !studyRule.isDeleted && (studyRule.classification === 'Study' || Boolean(studyRule.isStudy))) {
      return 'Study'
    }

    // Check specific target type rule
    const rule = this.getEffectiveRule(isDomain ? 'website' : 'app', clean, timestampMs)
    if (rule && !rule.isDeleted) {
      if (rule.classification === 'Study' || Boolean(rule.isStudy)) {
        return 'Study'
      }
      return rule.classification
    }

    return fallback
  }

  /**
   * Checks whether targetName was designated as an active Study Resource at timestampMs.
   */
  public isDesignatedStudyAt(targetName: string, timestampMs: number): boolean {
    this.initializeMigrationBaseline()
    const clean = targetName.trim().toLowerCase()
    const rule = this.getEffectiveRule('study', clean, timestampMs)
    return Boolean(rule && rule.isStudy && !rule.isDeleted)
  }

  /**
   * Returns all rule-change timestamps for the specified target names strictly between startMs and endMs.
   * Used to split continuous sessions crossing classification boundaries.
   */
  public getChangeTimestamps(names: string[], startMs: number, endMs: number): number[] {
    if (startMs >= endMs || names.length === 0) return []
    this.initializeMigrationBaseline()

    const allAliases = new Set<string>()
    for (const name of names) {
      if (!name) continue
      for (const a of getHistoryAliasSet(normalizeHistoryTargetKey(name))) {
        allAliases.add(a)
      }
    }
    const history = this.cachedHistory || []
    const timestamps = new Set<number>()

    for (const entry of history) {
      if (allAliases.has(normalizeHistoryTargetKey(entry.targetName))) {
        const fromMs = new Date(entry.effectiveFrom).getTime()
        if (fromMs > startMs && fromMs < endMs) {
          timestamps.add(fromMs)
        }
        if (entry.effectiveTo) {
          const toMs = new Date(entry.effectiveTo).getTime()
          if (toMs > startMs && toMs < endMs) {
            timestamps.add(toMs)
          }
        }
      }
    }

    return Array.from(timestamps).sort((a, b) => a - b)
  }

  /**
   * Splits an interval [startMs, endMs] at all change boundaries strictly within (startMs, endMs).
   */
  public splitIntervalByChangeBoundaries(
    startMs: number,
    endMs: number,
    changeTimestamps: number[]
  ): Array<{ start: number; end: number }> {
    if (startMs >= endMs) return []
    const valid = changeTimestamps.filter((t) => t > startMs && t < endMs).sort((a, b) => a - b)
    if (valid.length === 0) {
      return [{ start: startMs, end: endMs }]
    }

    const segments: Array<{ start: number; end: number }> = []
    let curStart = startMs

    for (const t of valid) {
      if (t > curStart) {
        segments.push({ start: curStart, end: t })
        curStart = t
      }
    }

    if (curStart < endMs) {
      segments.push({ start: curStart, end: endMs })
    }

    return segments
  }

  /**
   * Resets the classification history and in-memory cache (primarily for tests and state resets).
   */
  public clearHistory(): void {
    this.cachedHistory = []
    this.isInitialized = true
    setStoredItem(this.getStorageKey(), [])
    this.notify()
  }

  public invalidateCache(): void {
    this.cachedHistory = null
    this.notify()
  }
}

export const classificationHistoryService = new ClassificationHistoryService()
