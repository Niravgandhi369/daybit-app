import {
  AppWindow,
  Code2,
  Globe2,
  MessageSquare,
} from 'lucide-react'
import type { ClassificationItem, IClassificationService } from '../contracts/IClassificationService'
import type { ActivityCategory, ClassificationType, ClassificationRule } from '../../models'
import { getStoredItem, setStoredItem } from '../../utils/storage'
import { storageAdapter } from '../storage/storageRegistry'
import { dataModeService, type DataMode } from '../dataModeService'
import { studyService } from './mockStudyService'
import { trackingService } from './mockTrackingService'
import { classificationHistoryService } from '../classificationHistoryService'
import {
  targetsMatch,
  resolveTargetAliases,
  isTargetStudyResource,
  isExplicitDomainTarget,
  normalizeCanonicalDomain,
  targetsMatchExactOrCanonical,
  makeCanonicalRuleId,
} from '../../utils/targetAliases'
import {
  captureClassificationCacheSnapshot,
  enqueueAtomicClassificationWrite,
  flushAtomicClassificationWrites,
  persistClassificationAndStudyAtomically,
  type StudyResourceTxOp,
} from '../classification/atomicClassificationPersistence'

const defaultItems: ClassificationItem[] = [
  { name: 'VS Code', type: 'Application', category: 'Productive', icon: Code2 },
  { name: 'github.com', type: 'Website', category: 'Productive', icon: Globe2 },
  { name: 'Slack', type: 'Application', category: 'Neutral', icon: MessageSquare },
  { name: 'youtube.com', type: 'Website', category: 'Unproductive', icon: Globe2 },
  { name: 'Linear', type: 'Application', category: 'Undefined', icon: AppWindow },
  { name: 'reddit.com', type: 'Website', category: 'Undefined', icon: Globe2 },
]

const defaultRules: ClassificationRule[] = [
  {
    id: 'rule-1',
    userId: 'usr-local-demo',
    targetType: 'app',
    matchPattern: 'Code',
    classification: 'Productive',
    category: 'Development',
    priority: 10,
    isEnabled: true,
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  },
  {
    id: 'rule-2',
    userId: 'usr-local-demo',
    targetType: 'domain',
    matchPattern: 'github.com',
    classification: 'Productive',
    category: 'Development',
    priority: 10,
    isEnabled: true,
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  },
  {
    id: 'rule-3',
    userId: 'usr-local-demo',
    targetType: 'app',
    matchPattern: 'Slack',
    classification: 'Neutral',
    category: 'Communication',
    priority: 5,
    isEnabled: true,
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  },
]

export class MockClassificationService implements IClassificationService {
  private listeners: Array<() => void> = []
  private initPromise: Promise<void> | null = null
  private initializedMode: DataMode | null = null
  private persistQueue: Promise<void> = Promise.resolve()
  private dirtyTargets = new Set<string>()
  private lastPersistenceError: string | null = null

  getLastPersistenceError(): string | null {
    return this.lastPersistenceError
  }

  constructor() {
    this.initialize().catch(() => { })
    dataModeService.subscribe(() => {
      this.initPromise = null
      this.initializedMode = null
      this.initialize().catch(() => { })
    })
  }

  private canonicalTargetKey(name: string): string {
    const clean = (name || '').trim().toLowerCase()
    if (!clean) return ''
    return isExplicitDomainTarget(clean) ? normalizeCanonicalDomain(clean) : clean
  }

  private isSameRuleTarget(targetA: string, targetB: string): boolean {
    if (!targetA || !targetB) return false
    const cleanA = targetA.trim().toLowerCase()
    const cleanB = targetB.trim().toLowerCase()
    if (cleanA === cleanB) return true
    const domA = isExplicitDomainTarget(cleanA)
    const domB = isExplicitDomainTarget(cleanB)
    if (domA !== domB) return false
    if (domA && domB) {
      return normalizeCanonicalDomain(cleanA) === normalizeCanonicalDomain(cleanB)
    }
    return targetsMatch(cleanA, cleanB)
  }

  private findRuleKey<T>(record: Record<string, T>, targetName: string): string | undefined {
    if (Object.prototype.hasOwnProperty.call(record, targetName)) return targetName
    const clean = targetName.trim().toLowerCase()
    const keys = Object.keys(record)
    const lowerExact = keys.find((k) => k.trim().toLowerCase() === clean)
    if (lowerExact) return lowerExact
    if (isExplicitDomainTarget(clean)) {
      const canon = normalizeCanonicalDomain(clean)
      const domainMatch = keys.find(
        (k) => isExplicitDomainTarget(k) && normalizeCanonicalDomain(k) === canon
      )
      if (domainMatch) return domainMatch
      return undefined
    }
    return keys.find((k) => !isExplicitDomainTarget(k) && targetsMatch(k, clean))
  }

  private deleteMatchingKeys<T>(record: Record<string, T>, targetName: string): boolean {
    let changed = false
    for (const k of Object.keys(record)) {
      if (this.isSameRuleTarget(k, targetName)) {
        delete record[k]
        changed = true
      }
    }
    return changed
  }

  private removeFromDeletedItems(targetName: string): boolean {
    const deleted = getStoredItem<string[]>(this.getDeletedItemsKey(), [])
    const filtered = deleted.filter((d) => !this.isSameRuleTarget(d, targetName))
    if (filtered.length !== deleted.length) {
      setStoredItem(this.getDeletedItemsKey(), filtered)
      return true
    }
    return false
  }

  private makeRuleId(name: string): string {
    return makeCanonicalRuleId(name)
  }

  private enqueuePersistence(op: () => Promise<void>): Promise<void> {
    return enqueueAtomicClassificationWrite(op)
  }

  public async flushPersistence(): Promise<void> {
    await flushAtomicClassificationWrites()
  }

  public async initialize(): Promise<void> {
    const currentMode = dataModeService.getMode()
    if (this.initPromise && this.initializedMode === currentMode) {
      return this.initPromise
    }

    const promise = (async () => {
      try {
        this.dirtyTargets.clear()
        await storageAdapter.initialize()
        await flushAtomicClassificationWrites()
        if (dataModeService.getMode() !== currentMode) return

        const rules = await storageAdapter.query('classification_rules', { includeDeleted: true })
        if (dataModeService.getMode() !== currentMode) return

        // Query active study_resources to detect legacy Productive/Other rules that belong to active Study Resources
        const dbStudyRes = await storageAdapter.query('study_resources').catch(() => [])
        const activeStudyResSet = new Set(
          (dbStudyRes || [])
            .filter((sr) => !sr.isDemo && sr.isStudyEnabled && !sr.deletedAt)
            .map((sr) => this.canonicalTargetKey(sr.name))
            .filter(Boolean)
        )

        if (!rules || rules.length === 0) {
          for (const r of defaultRules) {
            await storageAdapter.insert('classification_rules', r).catch(() => { })
          }
        } else {
          // Rehydrate authoritative overrides, study flags, and deletions from persistence
          const saved = getStoredItem<Record<string, ClassificationType>>(this.getOverridesKey(), {})
          const studyOverrides = getStoredItem<Record<string, boolean>>(this.getStudyDesignationsKey(), {})
          let deleted = getStoredItem<string[]>(this.getDeletedItemsKey(), [])
          const custom = getStoredItem<Array<Omit<ClassificationItem, 'icon'>>>(this.getCustomItemsKey(), [])
          const defaultRuleById = new Map(defaultRules.map((d) => [d.id, d]))
          let customChanged = false

          const sortedRules = [...rules].sort((a, b) =>
            String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')) ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
          )

          for (const r of sortedRules) {
            if (!r.matchPattern) continue
            const canon = this.canonicalTargetKey(r.matchPattern)
            if (!canon || this.dirtyTargets.has(canon)) continue

            const isActive = Boolean(r.isEnabled) && !r.deletedAt
            if (isActive) {
              const seedDef = defaultRuleById.get(r.id)
              const isUntouchedSeedDefault = Boolean(
                seedDef &&
                r.updatedAt === seedDef.updatedAt &&
                r.classification === seedDef.classification &&
                r.category === seedDef.category
              )
              const isDeletedLocally = deleted.some((d) => this.isSameRuleTarget(d, r.matchPattern))
              if (isUntouchedSeedDefault && isDeletedLocally) {
                continue
              }

              const localStudyKey = this.findRuleKey(studyOverrides, r.matchPattern)
              const explicitlyDisabledStudyLocally = localStudyKey !== undefined && studyOverrides[localStudyKey] === false
              const studyHistEntry = classificationHistoryService.getEffectiveRule('study', canon, Date.now())
              const hasNewerStudyIntent = Boolean(
                studyHistEntry &&
                !studyHistEntry.isDeleted &&
                (studyHistEntry.classification === 'Study' || studyHistEntry.isStudy) &&
                (!r.updatedAt || studyHistEntry.effectiveFrom >= r.updatedAt)
              )
              const legacyStudyResourceNeedsRecovery =
                activeStudyResSet.has(canon) &&
                r.classification === 'Productive' &&
                (r.category as string) === 'Other' &&
                !explicitlyDisabledStudyLocally &&
                hasNewerStudyIntent

              if (legacyStudyResourceNeedsRecovery) {
                storageAdapter
                  .update('classification_rules', r.id, {
                    classification: 'Study',
                    isStudy: true,
                    updatedAt: new Date().toISOString(),
                  })
                  .catch(() => {})
              }

              const effCat = (legacyStudyResourceNeedsRecovery || (r.category as string) === 'Study' || r.isStudy
                ? 'Study'
                : ((r.category as string) === 'Ambiguous' ? 'Ambiguous' : r.classification)) as ClassificationType

              deleted = deleted.filter((d) => !this.isSameRuleTarget(d, r.matchPattern))

              const existingKey = this.findRuleKey(saved, r.matchPattern)
              const targetKey = existingKey || (isExplicitDomainTarget(r.matchPattern) ? canon : r.matchPattern)
              this.deleteMatchingKeys(saved, r.matchPattern)
              saved[targetKey] = effCat

              const isStudy = effCat === 'Study'
              this.deleteMatchingKeys(studyOverrides, r.matchPattern)
              studyOverrides[targetKey] = isStudy
              if (isExplicitDomainTarget(targetKey)) {
                studyOverrides[canon] = isStudy
                studyOverrides[`www.${canon}`] = isStudy
              } else {
                for (const alias of resolveTargetAliases(targetKey)) {
                  if (!isExplicitDomainTarget(alias)) {
                    studyOverrides[alias] = isStudy
                  }
                }
              }

              for (let i = 0; i < custom.length; i++) {
                if (this.isSameRuleTarget(custom[i].name, r.matchPattern)) {
                  custom[i] = { ...custom[i], category: effCat, isStudy }
                  customChanged = true
                }
              }
            } else {
              this.deleteMatchingKeys(saved, r.matchPattern)
              this.deleteMatchingKeys(studyOverrides, r.matchPattern)
            }
          }

          setStoredItem(this.getOverridesKey(), saved)
          setStoredItem(this.getStudyDesignationsKey(), studyOverrides)
          setStoredItem(this.getDeletedItemsKey(), deleted)
          if (customChanged) {
            setStoredItem(this.getCustomItemsKey(), custom)
          }
        }
        this.notify()
      } catch (err) {
        console.warn('ClassificationService initialize error:', err)
      }
    })()

    this.initializedMode = currentMode
    this.initPromise = promise
    return promise
  }

  subscribe(listener: () => void): () => void {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  private notify(): void {
    this.listeners.forEach((l) => l())
  }

  private getOverridesKey(): string {
    return dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
  }

  private getPreviousCategoryKey(): string {
    return dataModeService.isDemoMode() ? 'classification-previous-category-demo' : 'classification-previous-category'
  }

  private getCustomItemsKey(): string {
    return dataModeService.isDemoMode() ? 'classification-custom-items-demo' : 'classification-custom-items'
  }

  private getStudyDesignationsKey(): string {
    return dataModeService.isDemoMode() ? 'classification-study-designations-demo' : 'classification-study-designations'
  }

  private getRulesKey(): string {
    return dataModeService.isDemoMode() ? 'classification-rules-demo' : 'classification-rules'
  }

  private getDeletedItemsKey(): string {
    return dataModeService.isDemoMode() ? 'classification-deleted-items-demo' : 'classification-deleted-items'
  }

  getItems(): ClassificationItem[] {
    const saved = getStoredItem<Record<string, ClassificationType>>(this.getOverridesKey(), {})
    const custom = getStoredItem<Array<Omit<ClassificationItem, 'icon'>>>(this.getCustomItemsKey(), [])
    const deleted = getStoredItem<string[]>(this.getDeletedItemsKey(), [])
    const studyOverrides = getStoredItem<Record<string, boolean>>(this.getStudyDesignationsKey(), {})
    const studyResources = studyService.getResources()
    const studyEnabledNames = new Set(studyResources.filter((r) => r.isStudyEnabled).map((r) => r.name.toLowerCase().trim()))

    const isDeletedTarget = (target: string) => deleted.some((d) => this.isSameRuleTarget(d, target))

    const merged: ClassificationItem[] = defaultItems
      .filter((item) => !isDeletedTarget(item.name) || this.findRuleKey(saved, item.name) !== undefined)
      .map((item) => ({ ...item }))

    custom.forEach((ci) => {
      if (!isDeletedTarget(ci.name) && !merged.some((m) => this.isSameRuleTarget(m.name, ci.name))) {
        merged.unshift({
          ...ci,
          icon: ci.type === 'Application' ? AppWindow : Globe2,
        })
      }
    })

    // Include any active overrides that are not in defaultItems or custom.
    // Explicit saved overrides remain active even if stale deleted-items existed prior to re-classification.
    Object.keys(saved).forEach((k) => {
      if (!merged.some((m) => this.isSameRuleTarget(m.name, k))) {
        const isDomain = isExplicitDomainTarget(k) || k.includes('/')
        merged.push({
          name: k,
          type: isDomain ? 'Website' : 'Application',
          category: saved[k],
          icon: isDomain ? Globe2 : AppWindow,
        })
      }
    })

    return merged.map((item) => {
      const savedKey = this.findRuleKey(saved, item.name)
      const explicitCategory = savedKey !== undefined ? saved[savedKey] : undefined
      const studyKey = this.findRuleKey(studyOverrides, item.name)
      const hasExplicitNonStudyOverride = explicitCategory !== undefined && explicitCategory !== 'Study'

      const isStudyDesignated = studyKey !== undefined
        ? studyOverrides[studyKey]
        : (hasExplicitNonStudyOverride ? false : isTargetStudyResource(studyEnabledNames, item.name))

      let effectiveCategory: ClassificationType = explicitCategory || item.category
      if (effectiveCategory === 'Study' || isStudyDesignated) {
        effectiveCategory = 'Study'
      }

      return {
        ...item,
        category: effectiveCategory,
        isStudy: effectiveCategory === 'Study',
      }
    })
  }

  updateCategory(name: string, category: ClassificationType, effectiveTimestampMs?: number): void {
    const trimmedName = (name || '').trim()
    if (!trimmedName) return

    const isRealPersistent = !dataModeService.isDemoMode()
    const snapshot = isRealPersistent ? captureClassificationCacheSnapshot() : null

    const isDomain = isExplicitDomainTarget(trimmedName) || trimmedName.includes('/')
    const canonicalDomain = isDomain ? normalizeCanonicalDomain(trimmedName) : trimmedName
    const storageKey = isDomain ? canonicalDomain : trimmedName
    this.dirtyTargets.add(this.canonicalTargetKey(storageKey))

    // Un-delete if previously deleted (e.g., user deleted default in Classification page, then classified in Website Overview)
    this.removeFromDeletedItems(storageKey)

    const saved = getStoredItem<Record<string, ClassificationType>>(this.getOverridesKey(), {})
    const previous = getStoredItem<Record<string, ClassificationType>>(this.getPreviousCategoryKey(), {})
    const existingSavedKey = this.findRuleKey(saved, storageKey)
    const existingItem = this.getItems().find((i) => this.isSameRuleTarget(i.name, storageKey))
    const current = (existingSavedKey ? saved[existingSavedKey] : undefined) || existingItem?.category
    const previousTrackingClassification: ClassificationType = current === 'Study' ? 'Productive' : (current ?? 'Neutral')

    const prevKey = this.findRuleKey(previous, storageKey)
    if (category === 'Ambiguous') {
      if (current && current !== 'Ambiguous') {
        this.deleteMatchingKeys(previous, storageKey)
        previous[storageKey] = current
        setStoredItem(this.getPreviousCategoryKey(), previous)
      }
    } else if (prevKey) {
      this.deleteMatchingKeys(previous, storageKey)
      setStoredItem(this.getPreviousCategoryKey(), previous)
    }

    const isStudy = category === 'Study'

    this.deleteMatchingKeys(saved, storageKey)
    saved[storageKey] = category
    setStoredItem(this.getOverridesKey(), saved)

    // Sync custom items cache if present
    const custom = getStoredItem<Array<Omit<ClassificationItem, 'icon'>>>(this.getCustomItemsKey(), [])
    let customChanged = false
    const nextCustom = custom.map((ci) => {
      if (this.isSameRuleTarget(ci.name, storageKey)) {
        customChanged = true
        return { ...ci, category, isStudy }
      }
      return ci
    })
    if (customChanged) {
      setStoredItem(this.getCustomItemsKey(), nextCustom)
    }

    // Synchronize studyOverrides only for this target (do not clobber distinct domains)
    const studyOverrides = getStoredItem<Record<string, boolean>>(this.getStudyDesignationsKey(), {})
    this.deleteMatchingKeys(studyOverrides, storageKey)
    studyOverrides[storageKey] = isStudy
    if (isDomain) {
      studyOverrides[canonicalDomain] = isStudy
      studyOverrides[`www.${canonicalDomain}`] = isStudy
    } else {
      for (const a of resolveTargetAliases(storageKey)) {
        if (!isExplicitDomainTarget(a)) {
          studyOverrides[a] = isStudy
        }
      }
    }
    setStoredItem(this.getStudyDesignationsKey(), studyOverrides)

    // Prospective-only record in durable classification history
    classificationHistoryService.recordRuleChange(isDomain ? 'website' : 'app', storageKey, category, undefined, effectiveTimestampMs)
    classificationHistoryService.recordRuleChange('study', storageKey, category, isStudy, effectiveTimestampMs)

    // Synchronize with studyService resources matching this target (ignore ephemeral sr-sync placeholders so real rows persist)
    const allStudyRes = studyService.getResources({ includeDeleted: true }).filter((r) => !r.id.startsWith('sr-sync-'))
    const matchingRes = allStudyRes.filter((r) =>
      isDomain
        ? (targetsMatchExactOrCanonical(r.name, storageKey) || (r.type === 'Website' && targetsMatch(r.name, storageKey)))
        : this.isSameRuleTarget(r.name, storageKey)
    )

    let studyOp: StudyResourceTxOp = { kind: 'none' }
    if (isStudy) {
      if (matchingRes.length > 0) {
        matchingRes.forEach((res) => {
          if (res.deletedAt) studyService.restoreResource(res.id, effectiveTimestampMs, true)
          if (!res.isStudyEnabled) {
            studyService.toggleResource(res.id, true, effectiveTimestampMs, true)
          }
          if (studyOp.kind === 'none' && !res.id.startsWith('sr-sync-') && (res.deletedAt || !res.isStudyEnabled)) {
            studyOp = {
              kind: 'update',
              id: res.id,
              patch: { isStudyEnabled: true, deletedAt: null, updatedAt: new Date().toISOString() },
            }
          }
        })
      } else {
        const type = isDomain ? 'Website' : 'Application'
        const created = studyService.addResource(
          storageKey,
          type,
          isDomain ? 'Online Learning' : 'Online Course',
          effectiveTimestampMs,
          true
        )
        studyOp = { kind: 'insert', record: created }
      }
    } else if (category !== 'Ambiguous') {
      matchingRes.forEach((res) => {
        if (res.isStudyEnabled) {
          studyService.toggleResource(res.id, false, effectiveTimestampMs, true)
          if (studyOp.kind === 'none' && !res.id.startsWith('sr-sync-')) {
            studyOp = {
              kind: 'update',
              id: res.id,
              patch: { isStudyEnabled: false, updatedAt: new Date().toISOString() },
            }
          }
        }
      })
    }

    // Persist authoritative rule + study resource atomically to SQLite / IndexedDB in real mode
    if (isRealPersistent && snapshot) {
      const ruleId = this.makeRuleId(storageKey)
      const now = new Date().toISOString()
      const persistedCategory: ActivityCategory = category === 'Ambiguous' ? 'Ambiguous' : 'Other'
      const patch = {
        targetType: (isDomain ? 'domain' : 'app') as ClassificationRule['targetType'],
        matchPattern: storageKey,
        classification: category,
        category: persistedCategory,
        isStudy,
        isEnabled: true,
        deletedAt: null,
        updatedAt: now,
      }
      const rule: ClassificationRule = {
        id: ruleId,
        userId: 'usr-local-demo',
        ...patch,
        priority: 10,
        syncStatus: 'local_only',
        version: 1,
        createdAt: now,
      }
      this.lastPersistenceError = null
      persistClassificationAndStudyAtomically({
        studyOp,
        ruleOp: {
          kind: 'upsert',
          ruleId,
          matchPattern: storageKey,
          isSameTarget: (a, b) => this.isSameRuleTarget(a, b),
          patch,
          createRecord: rule,
        },
        snapshot,
        onRollback: () => {
          trackingService.updateClassification?.(storageKey, previousTrackingClassification)
          studyService.invalidateCachesAfterRollback()
          this.notify()
        },
      }).catch((err) => {
        this.lastPersistenceError = err instanceof Error ? err.message : String(err)
        this.notify()
      })
    }

    trackingService.updateClassification?.(storageKey, isStudy ? 'Productive' : category)
    this.notify()
  }

  markAmbiguous(name: string, effectiveTimestampMs?: number): void {
    this.updateCategory(name, 'Ambiguous', effectiveTimestampMs)
  }

  removeAmbiguous(name: string, effectiveTimestampMs?: number): void {
    const previous = getStoredItem<Record<string, ClassificationType>>(this.getPreviousCategoryKey(), {})
    const prevKey = this.findRuleKey(previous, name)
    const prevVal = prevKey ? previous[prevKey] : undefined
    const restoredCategory = prevVal && prevVal !== 'Ambiguous' ? prevVal : 'Undefined'
    if (prevKey) {
      this.deleteMatchingKeys(previous, name)
      setStoredItem(this.getPreviousCategoryKey(), previous)
    }

    this.updateCategory(name, restoredCategory, effectiveTimestampMs)
  }

  getAmbiguousItems(): ClassificationItem[] {
    return this.getItems().filter((item) => item.category === 'Ambiguous')
  }

  isAmbiguous(name: string): boolean {
    const saved = getStoredItem<Record<string, ClassificationType>>(this.getOverridesKey(), {})
    const clean = name.trim().toLowerCase()
    for (const [key, val] of Object.entries(saved)) {
      if (key.trim().toLowerCase() === clean && val === 'Ambiguous') {
        return true
      }
    }
    const items = this.getItems()
    return items.some((item) => item.name.trim().toLowerCase() === clean && item.category === 'Ambiguous')
  }

  toggleStudyDesignation(name: string, isStudy: boolean, effectiveTimestampMs?: number): void {
    if (isStudy) {
      this.updateCategory(name, 'Study', effectiveTimestampMs)
    } else {
      const current = this.getItems().find((i) => i.name.toLowerCase() === name.toLowerCase())
      const fallback: ClassificationType = current?.category === 'Study' ? 'Neutral' : (current?.category || 'Neutral')
      this.updateCategory(name, fallback, effectiveTimestampMs)
    }
  }

  addItem(item: ClassificationItem): void {
    const trimmed = (item.name || '').trim()
    if (!trimmed) return
    this.removeFromDeletedItems(trimmed)

    const effectiveCategory: ClassificationType = item.category === 'Study' || item.isStudy ? 'Study' : item.category
    const custom = getStoredItem<Array<Omit<ClassificationItem, 'icon'>>>(this.getCustomItemsKey(), [])
    const filtered = custom.filter((c) => !this.isSameRuleTarget(c.name, trimmed))
    filtered.unshift({
      name: trimmed,
      type: item.type,
      category: effectiveCategory,
      isStudy: effectiveCategory === 'Study',
    })
    setStoredItem(this.getCustomItemsKey(), filtered)
    this.updateCategory(trimmed, effectiveCategory)
  }

  deleteItem(name: string): void {
    const trimmed = (name || '').trim()
    if (!trimmed) return

    const isRealPersistent = !dataModeService.isDemoMode()
    const snapshot = isRealPersistent ? captureClassificationCacheSnapshot() : null

    const isDomain = isExplicitDomainTarget(trimmed) || trimmed.includes('/')
    const canonicalName = isDomain ? normalizeCanonicalDomain(trimmed) : trimmed
    const existingItem = this.getItems().find((i) => this.isSameRuleTarget(i.name, canonicalName))
    const previousTrackingClassification: ClassificationType = existingItem
      ? (existingItem.category === 'Study' ? 'Productive' : existingItem.category)
      : 'Neutral'
    this.dirtyTargets.add(this.canonicalTargetKey(canonicalName))

    const deleted = getStoredItem<string[]>(this.getDeletedItemsKey(), [])
    if (!deleted.some((d) => this.isSameRuleTarget(d, canonicalName))) {
      deleted.push(canonicalName)
      setStoredItem(this.getDeletedItemsKey(), deleted)
    }

    const custom = getStoredItem<Array<Omit<ClassificationItem, 'icon'>>>(this.getCustomItemsKey(), [])
    const filtered = custom.filter((c) => !this.isSameRuleTarget(c.name, canonicalName))
    setStoredItem(this.getCustomItemsKey(), filtered)

    const saved = getStoredItem<Record<string, ClassificationType>>(this.getOverridesKey(), {})
    this.deleteMatchingKeys(saved, canonicalName)
    setStoredItem(this.getOverridesKey(), saved)

    const previous = getStoredItem<Record<string, ClassificationType>>(this.getPreviousCategoryKey(), {})
    if (this.deleteMatchingKeys(previous, canonicalName)) {
      setStoredItem(this.getPreviousCategoryKey(), previous)
    }

    const studyOverrides = getStoredItem<Record<string, boolean>>(this.getStudyDesignationsKey(), {})
    this.deleteMatchingKeys(studyOverrides, canonicalName)
    setStoredItem(this.getStudyDesignationsKey(), studyOverrides)

    // Prospective-only record tombstone in durable classification history
    classificationHistoryService.recordRuleDeletion(isDomain ? 'website' : 'app', canonicalName)
    classificationHistoryService.recordRuleDeletion('study', canonicalName)

    const matchingStudyRes = studyService
      .getResources({ includeDeleted: true })
      .filter((r) => this.isSameRuleTarget(r.name, canonicalName))
    for (const res of matchingStudyRes) {
      studyService.deleteResource(res.id, undefined, true, true)
    }

    if (isRealPersistent && snapshot) {
      const ruleId = this.makeRuleId(canonicalName)
      const studyOp: StudyResourceTxOp =
        matchingStudyRes.length > 0 ? { kind: 'softDelete', id: matchingStudyRes[0].id } : { kind: 'none' }
      this.lastPersistenceError = null
      persistClassificationAndStudyAtomically({
        studyOp,
        ruleOp: {
          kind: 'softDelete',
          ruleId,
          matchPattern: canonicalName,
          isSameTarget: (a, b) => this.isSameRuleTarget(a, b),
        },
        snapshot,
        onRollback: () => {
          trackingService.updateClassification?.(canonicalName, previousTrackingClassification)
          studyService.invalidateCachesAfterRollback()
          this.notify()
        },
      }).catch((err) => {
        this.lastPersistenceError = err instanceof Error ? err.message : String(err)
        this.notify()
      })
    }

    trackingService.updateClassification?.(canonicalName, 'Neutral')
    this.notify()
  }

  getRules(): ClassificationRule[] {
    const stored = getStoredItem<ClassificationRule[]>(this.getRulesKey(), defaultRules)
    return stored.filter((r) => r.deletedAt === null)
  }

  async addRule(
    rule: Omit<ClassificationRule, 'id' | 'createdAt' | 'updatedAt' | 'version' | 'syncStatus' | 'deletedAt'>
  ): Promise<ClassificationRule> {
    const now = new Date().toISOString()
    const stored = getStoredItem<ClassificationRule[]>(this.getRulesKey(), defaultRules)
    const newRule: ClassificationRule = {
      ...rule,
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      syncStatus: 'local_only',
      version: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    setStoredItem(this.getRulesKey(), [newRule, ...stored])
    this.notify()
    return newRule
  }

  async deleteRule(id: string): Promise<void> {
    const stored = getStoredItem<ClassificationRule[]>(this.getRulesKey(), defaultRules)
    const updated = stored.map((r) => (r.id === id ? { ...r, deletedAt: new Date().toISOString() } : r))
    setStoredItem(this.getRulesKey(), updated)
    this.notify()
  }

  async restoreRule(id: string): Promise<void> {
    const stored = getStoredItem<ClassificationRule[]>(this.getRulesKey(), defaultRules)
    const updated = stored.map((r) => (r.id === id ? { ...r, deletedAt: null } : r))
    setStoredItem(this.getRulesKey(), updated)
    this.notify()
  }
}

export const classificationService = new MockClassificationService()
