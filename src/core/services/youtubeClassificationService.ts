import type {
  YouTubeRule,
  YouTubeRuleType,
  YouTubeRuleInput,
  YouTubeConsentStatus,
  YouTubeClassificationSettings,
  YouTubeVideoMetadata,
  ResolvedYouTubeClassification,
} from '../models/youtubeClassification.model'
import type { ClassificationType, ActivityCategory, ClassificationRule } from '../models/classification.model'
import { getStoredItem, setStoredItem } from '../utils/storage'
import { normalizeYouTubeRuleTargetId } from '../utils/youtubeParser'
import { desktopBridge } from '../desktop/desktopBridge'
import { dataModeService } from './dataModeService'
import { classificationHistoryService } from './classificationHistoryService'
import { storageAdapter } from './storage/storageRegistry'

const DEFAULT_YOUTUBE_SETTINGS: YouTubeClassificationSettings = {
  consent: 'prompt',
  enabled: false,
  defaultClassification: 'Unproductive',
  defaultCategory: 'Entertainment',
  unknownVideoFallback: 'use_youtube_default',
}

export class YouTubeClassificationService {
  private static instance: YouTubeClassificationService | null = null
  private listeners: Set<() => void> = new Set()
  private consentRevision = 0
  private desktopConsentVerified = false
  private pendingConsentWrite: Promise<void> = Promise.resolve()
  public consentError = ''
  private consentModifiedLocally = false
  private conflictingDuplicateKeys = new Set<string>()

  public static getInstance(): YouTubeClassificationService {
    if (!YouTubeClassificationService.instance) {
      YouTubeClassificationService.instance = new YouTubeClassificationService()
    }
    return YouTubeClassificationService.instance
  }

  constructor() {
    dataModeService.subscribe(() => {
      this.consentRevision++
      this.desktopConsentVerified = false
      this.consentError = ''
      this.consentModifiedLocally = false
      if (desktopBridge.isRunningInDesktop()) void this.syncWithStorageAdapter()
      this.notify()
    })
    this.syncWithStorageAdapter().catch(() => { })
  }

  private durableIdMap = new Map<string, string>()
  private persistQueue: Promise<void> = Promise.resolve()
  private lastPersistenceError: string | null = null

  public flushPersistence(): Promise<void> {
    return this.persistQueue
  }

  public getLastPersistenceError(): string | null {
    return this.lastPersistenceError
  }

  private enqueueRulePersistence(op: () => Promise<void>, onRollback: () => void): Promise<void> {
    const next = this.persistQueue.then(async () => {
      try {
        await op()
        this.lastPersistenceError = null
      } catch (err) {
        this.lastPersistenceError = err instanceof Error ? err.message : String(err)
        onRollback()
        this.notify()
        throw err
      }
    })
    this.persistQueue = next.catch(() => { })
    return next
  }

  private async resolveDurableRuleId(localId: string, storagePattern?: string): Promise<string> {
    const mapped = this.durableIdMap.get(localId)
    if (mapped) return mapped
    if (storagePattern) {
      const all = await storageAdapter.query('classification_rules', { includeDeleted: true }).catch(() => [])
      const match = (all || []).find(
        (r) =>
          !r.deletedAt &&
          (r.id === localId || (r.targetType === 'url_pattern' && r.matchPattern === storagePattern))
      )
      if (match) {
        this.durableIdMap.set(localId, match.id)
        return match.id
      }
    }
    return localId
  }

  private normalizeCanonicalId(ruleType: YouTubeRuleType, targetId: string): string {
    return normalizeYouTubeRuleTargetId(ruleType, targetId)
  }

  private getCanonicalIdentityKey(ruleType: YouTubeRuleType, targetId: string): string {
    return `${ruleType}:${this.normalizeCanonicalId(ruleType, targetId)}`
  }

  private isSameCanonicalTarget(ruleType: YouTubeRuleType, a: string, b: string): boolean {
    const ca = this.normalizeCanonicalId(ruleType, a)
    const cb = this.normalizeCanonicalId(ruleType, b)
    if (!ca || !cb) return false
    return ca === cb
  }

  private getHistoryTargets(ruleType: YouTubeRuleType, targetId: string): string[] {
    const cleanId = this.normalizeCanonicalId(ruleType, targetId)
    const scoped = `youtube:${ruleType}:${cleanId}`
    return ruleType === 'video' ? [scoped, `youtube:${cleanId}`] : [scoped]
  }

  private getStorageMatchPattern(ruleType: YouTubeRuleType, targetId: string): string {
    const cleanId = this.normalizeCanonicalId(ruleType, targetId)
    return ruleType === 'video' ? `youtube:${cleanId}` : `youtube:${ruleType}:${cleanId}`
  }

  private parseStorageMatchPattern(pattern: string): { ruleType: YouTubeRuleType; targetId: string } {
    const raw = (pattern || '').replace(/^youtube:/i, '').trim()
    if (raw.toLowerCase().startsWith('playlist:')) {
      return { ruleType: 'playlist', targetId: this.normalizeCanonicalId('playlist', raw.slice('playlist:'.length)) }
    }
    if (raw.toLowerCase().startsWith('channel:')) {
      return { ruleType: 'channel', targetId: this.normalizeCanonicalId('channel', raw.slice('channel:'.length)) }
    }
    if (raw.toLowerCase().startsWith('video:')) {
      return { ruleType: 'video', targetId: this.normalizeCanonicalId('video', raw.slice('video:'.length)) }
    }
    return { ruleType: 'video', targetId: this.normalizeCanonicalId('video', raw) }
  }

  private syncConsentToStorage(settings: YouTubeClassificationSettings): void {
    if (dataModeService.isDemoMode()) return
    const normalizedConsent =
      settings.consent === 'granted' ? 'granted' : settings.consent === 'denied' ? 'denied' : (settings.consent as any) === 'revoked' ? 'revoked' : 'prompt'
    storageAdapter
      .applySettingsPatch({
        youtubeConsent: normalizedConsent,
        youtubeTrackingEnabled: normalizedConsent === 'granted' && Boolean(settings.enabled),
      })
      .catch(() => { })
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

  private getSettingsKey(): string {
    return dataModeService.isDemoMode() ? 'youtube-settings-demo' : 'youtube-settings'
  }

  private getRulesKey(): string {
    return dataModeService.isDemoMode() ? 'youtube-rules-demo' : 'youtube-rules'
  }

  public getSettings(): YouTubeClassificationSettings {
    const key = this.getSettingsKey()
    const stored = getStoredItem<Partial<YouTubeClassificationSettings> | null>(key, null)
    return {
      ...DEFAULT_YOUTUBE_SETTINGS,
      ...(stored || {}),
      ...(!dataModeService.isDemoMode() && desktopBridge.isRunningInDesktop() && !this.desktopConsentVerified
        ? { consent: 'prompt' as const, enabled: false } : {}),
    }
  }

  public updateSettings(partial: Partial<YouTubeClassificationSettings>): YouTubeClassificationSettings {
    const current = this.getSettings()
    const mergedConsent = partial.consent !== undefined ? partial.consent : current.consent
    const mergedEnabled =
      mergedConsent === 'granted'
        ? (partial.enabled !== undefined ? Boolean(partial.enabled) : current.enabled)
        : false
    const updated: YouTubeClassificationSettings = {
      ...current,
      ...partial,
      consent: mergedConsent,
      enabled: mergedEnabled,
    }
    if ('consent' in partial || 'enabled' in partial) {
      this.consentModifiedLocally = true
      if (!dataModeService.isDemoMode() && desktopBridge.isRunningInDesktop()) {
        const revision = ++this.consentRevision
        const key = this.getSettingsKey()
        this.desktopConsentVerified = false
        this.consentError = ''
        this.pendingConsentWrite = this.pendingConsentWrite.then(async () => {
          if (revision !== this.consentRevision || dataModeService.isDemoMode()) return
          try {
            const saved = await storageAdapter.applySettingsPatch({
              youtubeConsent: updated.consent, youtubeTrackingEnabled: updated.enabled,
            })
            if (revision !== this.consentRevision) return
            if (saved.youtubeConsent !== updated.consent || saved.youtubeTrackingEnabled !== updated.enabled) {
              throw new Error('Unconfirmed settings write')
            }
            setStoredItem(key, updated)
            this.desktopConsentVerified = true
          } catch {
            if (revision === this.consentRevision) this.consentError = 'Daybit could not confirm your YouTube tracking preference. Try saving it again.'
          } finally {
            if (revision === this.consentRevision) this.notify()
          }
        })
        this.notify()
        return this.getSettings()
      }
      this.syncConsentToStorage(updated)
    }
    setStoredItem(this.getSettingsKey(), updated)
    this.notify()
    return updated
  }

  public getConsentStatus(): YouTubeConsentStatus {
    return this.getSettings().consent
  }

  public setConsent(status: YouTubeConsentStatus): void {
    this.consentModifiedLocally = true
    this.updateSettings({
      consent: status,
      enabled: status === 'granted',
    })
  }

  /**
   * Affirmative Privacy Guard:
   * Tracking YouTube video details is ONLY permitted when the user has explicitly granted consent
   * AND video tracking is enabled.
   */
  public isTrackingPermitted(): boolean {
    const s = this.getSettings()
    return s.consent === 'granted' && s.enabled === true
  }

  public getRules(filter?: { ruleType?: YouTubeRuleType; isEnabled?: boolean; includeDeleted?: boolean }): YouTubeRule[] {
    const key = this.getRulesKey()
    const stored = getStoredItem<YouTubeRule[] | null>(key, null)
    let rules = stored && Array.isArray(stored) ? stored : []

    if (!filter?.includeDeleted) {
      rules = rules.filter((r) => !r.isDeleted)
    }
    if (filter?.ruleType) {
      rules = rules.filter((r) => r.ruleType === filter.ruleType)
    }
    if (filter?.isEnabled !== undefined) {
      rules = rules.filter((r) => r.isEnabled === filter.isEnabled)
    }
    return rules
  }

  public getRule(ruleType: YouTubeRuleType, targetId: string): YouTubeRule | null {
    const cleanTarget = this.normalizeCanonicalId(ruleType, targetId)
    const rules = this.getRules({ ruleType })
    return rules.find((r) => this.isSameCanonicalTarget(ruleType, r.targetId, cleanTarget)) || null
  }

  /**
   * Finds any existing non-deleted rule (enabled OR disabled) for the given canonical identity.
   */
  public findDuplicateRule(
    ruleType: YouTubeRuleType,
    rawTargetId: string,
    excludeRuleId?: string
  ): YouTubeRule | null {
    const cleanTarget = this.normalizeCanonicalId(ruleType, rawTargetId)
    if (!cleanTarget) return null
    const rules = this.getRules({ ruleType, includeDeleted: false })
    return (
      rules.find(
        (r) => r.id !== excludeRuleId && this.isSameCanonicalTarget(r.ruleType || 'video', r.targetId, cleanTarget)
      ) || null
    )
  }

  public getConflictingDuplicates(): Array<{
    key: string
    ruleType: YouTubeRuleType
    targetId: string
    rules: YouTubeRule[]
  }> {
    const all = this.getRules({ includeDeleted: false })
    const groups = new Map<string, YouTubeRule[]>()
    for (const r of all) {
      const rt = r.ruleType || 'video'
      const key = this.getCanonicalIdentityKey(rt, r.targetId)
      const list = groups.get(key) || []
      list.push(r)
      groups.set(key, list)
    }
    const conflicts: Array<{ key: string; ruleType: YouTubeRuleType; targetId: string; rules: YouTubeRule[] }> = []
    for (const [key, list] of groups.entries()) {
      if (list.length > 1 && this.conflictingDuplicateKeys.has(key)) {
        const rt = list[0].ruleType || 'video'
        conflicts.push({
          key,
          ruleType: rt,
          targetId: this.normalizeCanonicalId(rt, list[0].targetId),
          rules: list,
        })
      }
    }
    return conflicts
  }

  private consolidateDuplicateRules(rules: YouTubeRule[]): {
    rules: YouTubeRule[]
    changed: boolean
    duplicateIdsToSoftDelete: string[]
  } {
    this.conflictingDuplicateKeys.clear()
    const activeByKey = new Map<string, YouTubeRule[]>()
    const deletedRules: YouTubeRule[] = []

    for (const r of rules) {
      if (r.isDeleted) {
        deletedRules.push(r)
        continue
      }
      const rt = r.ruleType || 'video'
      const canonicalId = this.normalizeCanonicalId(rt, r.targetId)
      const key = this.getCanonicalIdentityKey(rt, canonicalId)
      const list = activeByKey.get(key) || []
      list.push({ ...r, targetId: canonicalId })
      activeByKey.set(key, list)
    }

    const consolidated: YouTubeRule[] = [...deletedRules]
    const duplicateIdsToSoftDelete: string[] = []
    let changed = false

    for (const [key, group] of activeByKey.entries()) {
      if (group.length === 1) {
        consolidated.push(group[0])
        continue
      }
      const firstClass = this.getEffectiveRuleClassification(group[0])
      const firstEnabled = Boolean(group[0].isEnabled)
      const isCompatible = group.every(
        (r) => this.getEffectiveRuleClassification(r) === firstClass && Boolean(r.isEnabled) === firstEnabled
      )

      if (isCompatible) {
        const sorted = [...group].sort((a, b) => Date.parse(a.createdAt || '') - Date.parse(b.createdAt || ''))
        const primary = { ...sorted[0] }
        for (let i = 1; i < sorted.length; i++) {
          const dup = sorted[i]
          if (!primary.title && dup.title) primary.title = dup.title
          if ((dup.updatedAt || '') > (primary.updatedAt || '')) {
            primary.updatedAt = dup.updatedAt
          }
          duplicateIdsToSoftDelete.push(dup.id)
        }
        consolidated.push(primary)
        changed = true
      } else {
        // Conflicting duplicates: preserve evidence, do NOT arbitrarily choose or prefer Study
        this.conflictingDuplicateKeys.add(key)
        consolidated.push(...group)
      }
    }

    return { rules: consolidated, changed, duplicateIdsToSoftDelete }
  }

  public addRule(ruleInput: YouTubeRuleInput): YouTubeRule {
    const now = new Date().toISOString()
    const ruleType: YouTubeRuleType = ruleInput.ruleType || (ruleInput as any).targetType || 'video'
    const cleanTargetId = this.normalizeCanonicalId(ruleType, ruleInput.targetId)

    // Authoritative exclusive classification:
    // If classification === 'Study' or isStudy === true, classification is 'Study' and isStudy is true.
    const isStudy = ruleInput.classification === 'Study' || Boolean(ruleInput.isStudy)
    const classification: ClassificationType = isStudy ? 'Study' : (ruleInput.classification || 'Productive')

    const key = this.getRulesKey()
    const stored = getStoredItem<YouTubeRule[] | null>(key, null)
    const existing = stored && Array.isArray(stored) ? stored : []

    const matchIdx = existing.findIndex(
      (r) =>
        (r.ruleType === ruleType || (!r.ruleType && ruleType === 'video')) &&
        this.isSameCanonicalTarget(ruleType, r.targetId, cleanTargetId) &&
        !r.isDeleted
    )

    const effectiveFrom = ruleInput.effectiveFrom || now

    const newRule: YouTubeRule = {
      ...ruleInput,
      id: matchIdx >= 0 ? existing[matchIdx].id : `ytr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      ruleType,
      targetId: cleanTargetId,
      classification,
      isStudy,
      isEnabled: ruleInput.isEnabled !== undefined ? ruleInput.isEnabled : true,
      isDeleted: false,
      effectiveFrom,
      effectiveTo: null,
      createdAt: matchIdx >= 0 ? existing[matchIdx].createdAt : now,
      updatedAt: now,
    }

    let updatedRules: YouTubeRule[]
    if (matchIdx >= 0) {
      updatedRules = [...existing]
      updatedRules[matchIdx] = newRule
    } else {
      updatedRules = [...existing, newRule]
    }

    setStoredItem(key, updatedRules)
    if (newRule.isEnabled) {
      for (const histTarget of this.getHistoryTargets(ruleType, cleanTargetId)) {
        classificationHistoryService.recordRuleChange({
          targetType: 'website',
          targetName: histTarget,
          classification,
          category: newRule.category,
          isStudy,
          effectiveFrom,
        })
        classificationHistoryService.recordRuleChange({
          targetType: 'study',
          targetName: histTarget,
          classification,
          category: newRule.category,
          isStudy,
          effectiveFrom,
        })
      }
    }

    const rulesKey = this.getRulesKey()
    const prevMatchedRule = matchIdx >= 0 ? { ...existing[matchIdx] } : null
    const classRule: ClassificationRule = {
      id: newRule.id,
      userId: 'usr_local_default',
      targetType: 'url_pattern',
      matchPattern: this.getStorageMatchPattern(ruleType, cleanTargetId),
      classification: newRule.classification,
      category: newRule.category as ActivityCategory,
      priority: 5,
      isEnabled: newRule.isEnabled,
      isStudy: newRule.isStudy,
      syncStatus: 'local_only',
      version: 1,
      createdAt: newRule.createdAt,
      updatedAt: newRule.updatedAt,
      deletedAt: null,
    }
    void this.enqueueRulePersistence(
      async () => {
        const all = await storageAdapter.query('classification_rules', { includeDeleted: true })
        const existingRow = (all || []).find(
          (r) =>
            !r.deletedAt &&
            (r.id === classRule.id ||
              (r.targetType === 'url_pattern' && r.matchPattern === classRule.matchPattern))
        )
        if (existingRow) {
          this.durableIdMap.set(newRule.id, existingRow.id)
          await storageAdapter.update('classification_rules', existingRow.id, {
            matchPattern: classRule.matchPattern,
            classification: classRule.classification,
            category: classRule.category,
            isEnabled: classRule.isEnabled,
            isStudy: classRule.isStudy,
            updatedAt: classRule.updatedAt,
            deletedAt: null,
          })
        } else {
          await storageAdapter.insert('classification_rules', classRule)
        }
        const current = getStoredItem<YouTubeRule[] | null>(rulesKey, null)
        const currentList = current && Array.isArray(current) ? current : []
        const idx = currentList.findIndex((r) => r.id === newRule.id)
        if (idx >= 0) {
          const next = [...currentList]
          next[idx] = newRule
          setStoredItem(rulesKey, next)
        } else {
          setStoredItem(rulesKey, [...currentList, newRule])
        }
      },
      () => {
        const current = getStoredItem<YouTubeRule[] | null>(rulesKey, null)
        const currentList = current && Array.isArray(current) ? current : []
        if (prevMatchedRule === null) {
          setStoredItem(
            rulesKey,
            currentList.filter((r) => r.id !== newRule.id),
          )
        } else {
          const idx = currentList.findIndex((r) => r.id === newRule.id)
          if (idx >= 0) {
            const next = [...currentList]
            next[idx] = prevMatchedRule
            setStoredItem(rulesKey, next)
          }
        }
      },
    )

    this.notify()
    return newRule
  }

  public updateRule(id: string, updates: Partial<YouTubeRule>): YouTubeRule | null {
    const key = this.getRulesKey()
    const stored = getStoredItem<YouTubeRule[] | null>(key, null)
    const existing = stored && Array.isArray(stored) ? stored : []
    const mappedDurableId = this.durableIdMap.get(id)
    const matchIdx = existing.findIndex((r) => r.id === id || (mappedDurableId !== undefined && r.id === mappedDurableId))
    if (matchIdx < 0) return null

    const oldRule = existing[matchIdx]
    const now = new Date().toISOString()

    let classification: ClassificationType
    let isStudy: boolean

    if (updates.classification !== undefined) {
      classification = updates.classification
      isStudy = updates.classification === 'Study'
    } else if (updates.isStudy !== undefined) {
      isStudy = Boolean(updates.isStudy)
      classification = isStudy ? 'Study' : (oldRule.classification === 'Study' ? 'Productive' : oldRule.classification)
    } else {
      classification = oldRule.classification
      isStudy = (classification === 'Study' || Boolean(oldRule.isStudy))
      if (isStudy) classification = 'Study'
    }

    const nextRuleType = updates.ruleType || oldRule.ruleType || 'video'
    const nextTargetId =
      updates.targetId !== undefined
        ? this.normalizeCanonicalId(nextRuleType, updates.targetId)
        : oldRule.targetId
    if (
      updates.targetId !== undefined ||
      updates.ruleType !== undefined
    ) {
      const collision = this.findDuplicateRule(nextRuleType, nextTargetId, id)
      if (collision) {
        throw new Error(`A ${nextRuleType} rule for "${nextTargetId}" already exists.`)
      }
    }

    const prospectiveFrom = updates.effectiveFrom || now
    const targetChanged =
      (updates.targetId !== undefined && nextTargetId !== oldRule.targetId) ||
      (updates.ruleType !== undefined && nextRuleType !== (oldRule.ruleType || 'video'))

    const updated: YouTubeRule = {
      ...oldRule,
      ...updates,
      ruleType: nextRuleType,
      targetId: nextTargetId,
      classification,
      isStudy,
      effectiveFrom: targetChanged ? prospectiveFrom : oldRule.effectiveFrom,
      updatedAt: now,
    }

    const updatedRules = [...existing]
    updatedRules[matchIdx] = updated
    setStoredItem(key, updatedRules)

    if (targetChanged && oldRule.isEnabled) {
      for (const oldHistTarget of this.getHistoryTargets(oldRule.ruleType || 'video', oldRule.targetId)) {
        classificationHistoryService.recordRuleDeletion('website', oldHistTarget, prospectiveFrom)
        classificationHistoryService.recordRuleDeletion('study', oldHistTarget, prospectiveFrom)
      }
    }

    if (updates.isEnabled === false && oldRule.isEnabled) {
      for (const histTarget of this.getHistoryTargets(updated.ruleType || 'video', updated.targetId)) {
        classificationHistoryService.recordRuleDeletion('website', histTarget, prospectiveFrom)
        classificationHistoryService.recordRuleDeletion('study', histTarget, prospectiveFrom)
      }
    } else if (
      targetChanged ||
      (updates.isEnabled === true && !oldRule.isEnabled) ||
      (updated.isEnabled && (updates.classification !== undefined || updates.isStudy !== undefined || updates.category !== undefined))
    ) {
      for (const histTarget of this.getHistoryTargets(updated.ruleType || 'video', updated.targetId)) {
        classificationHistoryService.recordRuleChange({
          targetType: 'website',
          targetName: histTarget,
          classification,
          category: updated.category,
          isStudy,
          effectiveFrom: prospectiveFrom,
        })
        classificationHistoryService.recordRuleChange({
          targetType: 'study',
          targetName: histTarget,
          classification,
          category: updated.category,
          isStudy,
          effectiveFrom: prospectiveFrom,
        })
      }
    }

    const oldStoragePattern = this.getStorageMatchPattern(oldRule.ruleType || 'video', oldRule.targetId)
    const nextStoragePattern = this.getStorageMatchPattern(updated.ruleType || 'video', updated.targetId)
    void this.enqueueRulePersistence(
      async () => {
        const durableId = await this.resolveDurableRuleId(id, oldStoragePattern)
        await storageAdapter.update('classification_rules', durableId, {
          matchPattern: nextStoragePattern,
          classification: updated.classification,
          category: updated.category as ActivityCategory,
          isEnabled: updated.isEnabled,
          isStudy: updated.isStudy,
          updatedAt: updated.updatedAt,
          deletedAt: updated.isDeleted ? (updated.effectiveTo || updated.updatedAt) : null,
        })
        const current = getStoredItem<YouTubeRule[] | null>(key, null)
        const currentList = current && Array.isArray(current) ? current : []
        const idx = currentList.findIndex((r) => r.id === updated.id || r.id === durableId)
        if (idx >= 0) {
          const next = [...currentList]
          next[idx] = updated
          setStoredItem(key, next)
        }
      },
      () => {
        const current = getStoredItem<YouTubeRule[] | null>(key, null)
        const currentList = current && Array.isArray(current) ? current : []
        const idx = currentList.findIndex((r) => r.id === updated.id)
        if (idx >= 0) {
          const next = [...currentList]
          next[idx] = oldRule
          setStoredItem(key, next)
        }
      },
    )

    this.notify()
    return updated
  }

  public deleteRule(id: string, soft = true): boolean {
    const key = this.getRulesKey()
    const stored = getStoredItem<YouTubeRule[] | null>(key, null)
    const existing = stored && Array.isArray(stored) ? stored : []
    const mappedDurableId = this.durableIdMap.get(id)
    const matchIdx = existing.findIndex((r) => r.id === id || (mappedDurableId !== undefined && r.id === mappedDurableId))
    if (matchIdx < 0) return false

    const targetRule = existing[matchIdx]
    const now = new Date().toISOString()

    const storagePattern = this.getStorageMatchPattern(targetRule.ruleType || 'video', targetRule.targetId)
    let updatedRules: YouTubeRule[]
    if (soft) {
      updatedRules = [...existing]
      updatedRules[matchIdx] = {
        ...targetRule,
        isEnabled: false,
        isDeleted: true,
        effectiveTo: now,
        updatedAt: now,
      }
      void this.enqueueRulePersistence(
        async () => {
          const durableId = await this.resolveDurableRuleId(id, storagePattern)
          await storageAdapter.update('classification_rules', durableId, {
            isEnabled: false,
            deletedAt: now,
            updatedAt: now,
          })
        },
        () => {
          const current = getStoredItem<YouTubeRule[] | null>(key, null)
          const currentList = current && Array.isArray(current) ? current : []
          const idx = currentList.findIndex((r) => r.id === targetRule.id)
          if (idx >= 0) {
            const next = [...currentList]
            next[idx] = targetRule
            setStoredItem(key, next)
          } else {
            setStoredItem(key, [...currentList, targetRule])
          }
        },
      )
    } else {
      updatedRules = existing.filter((r) => r.id !== targetRule.id)
      void this.enqueueRulePersistence(
        async () => {
          const durableId = await this.resolveDurableRuleId(id, storagePattern)
          await storageAdapter.softDelete('classification_rules', durableId)
        },
        () => {
          const current = getStoredItem<YouTubeRule[] | null>(key, null)
          const currentList = current && Array.isArray(current) ? current : []
          if (!currentList.some((r) => r.id === targetRule.id)) {
            setStoredItem(key, [...currentList, targetRule])
          }
        },
      )
    }

    setStoredItem(key, updatedRules)
    for (const histTarget of this.getHistoryTargets(targetRule.ruleType || 'video', targetRule.targetId)) {
      classificationHistoryService.recordRuleDeletion('website', histTarget, now)
      classificationHistoryService.recordRuleDeletion('study', histTarget, now)
    }
    this.notify()
    return true
  }

  public clearAllRules(): void {
    setStoredItem(this.getRulesKey(), [])
    this.notify()
  }

  /**
   * Rehydrates YouTube video rules and consent state from authoritative storageAdapter.
   */
  public async syncWithStorageAdapter(): Promise<void> {
    try {
      await this.persistQueue
      const revision = this.consentRevision
      if (!dataModeService.isDemoMode() && !this.consentModifiedLocally) {
        const settingsRows = await storageAdapter.query('tracking_settings').catch(() => [])
        const ts = settingsRows[0] as any
        if (ts && revision === this.consentRevision && !this.consentModifiedLocally && typeof ts.youtubeConsent === 'string') {
          const current = this.getSettings()
          const nextConsent: YouTubeConsentStatus =
            ts.youtubeConsent === 'granted' ? 'granted' : (ts.youtubeConsent === 'denied' || ts.youtubeConsent === 'revoked') ? 'denied' : 'prompt'
          const nextEnabled = nextConsent === 'granted' && Boolean(ts.youtubeTrackingEnabled)
          const hasStoredLocal = getStoredItem<Partial<YouTubeClassificationSettings> | null>(this.getSettingsKey(), null) !== null
          const isDesktopRuntime = desktopBridge.isRunningInDesktop()
          if (isDesktopRuntime) this.desktopConsentVerified = true
          if (!hasStoredLocal || nextConsent !== 'prompt' || isDesktopRuntime) {
            if (isDesktopRuntime || current.consent !== nextConsent || current.enabled !== nextEnabled) {
              setStoredItem(this.getSettingsKey(), {
                ...current,
                consent: nextConsent,
                enabled: nextEnabled,
              })
              this.notify()
            }
          }
        }
      }

      const storedRules = await storageAdapter.query('classification_rules')
      const ytRulesFromStorage = storedRules.filter(
        (r) => r.targetType === 'url_pattern' && r.matchPattern.startsWith('youtube:')
      )
      if (ytRulesFromStorage.length === 0) return

      const key = this.getRulesKey()
      const stored = getStoredItem<YouTubeRule[] | null>(key, null)
      const existing = stored && Array.isArray(stored) ? stored : []
      let modified = false

      for (const sr of ytRulesFromStorage) {
        const parsed = this.parseStorageMatchPattern(sr.matchPattern)
        // Match by row ID or adopted durableIdMap so duplicate rows in storage are preserved for consolidateDuplicateRules()
        const idx = existing.findIndex((r) => r.id === sr.id || this.durableIdMap.get(r.id) === sr.id)
        const isDeleted = Boolean(sr.deletedAt)
        const legacyStudyNeedsRecovery =
          idx >= 0 &&
          (Boolean(existing[idx].isStudy) || existing[idx].classification === 'Study') &&
          sr.classification === 'Productive' &&
          sr.category === 'Productivity'
        const hydratedStudy =
          legacyStudyNeedsRecovery
            ? true
            : sr.isStudy !== undefined
              ? Boolean(sr.isStudy)
              : sr.classification === 'Study'
        const hydratedClass: ClassificationType = hydratedStudy ? 'Study' : sr.classification
        const hydratedCategory: ActivityCategory = legacyStudyNeedsRecovery
          ? (existing[idx]?.category || 'Productivity')
          : sr.category

        if (legacyStudyNeedsRecovery) {
          storageAdapter.update('classification_rules', sr.id, {
            classification: 'Study',
            isStudy: true,
            updatedAt: new Date().toISOString(),
          }).catch(() => { })
        }

        if (idx >= 0) {
          existing[idx] = {
            ...existing[idx],
            ruleType: parsed.ruleType,
            classification: hydratedClass,
            category: hydratedCategory,
            isEnabled: sr.isEnabled && !isDeleted,
            isStudy: hydratedStudy,
            isDeleted,
            effectiveTo: sr.deletedAt || existing[idx].effectiveTo || null,
            updatedAt: sr.updatedAt,
          }
          modified = true
        } else if (!isDeleted) {
          existing.push({
            id: sr.id,
            ruleType: parsed.ruleType,
            targetId: parsed.targetId,
            classification: hydratedClass,
            category: hydratedCategory,
            isEnabled: sr.isEnabled,
            isStudy: hydratedStudy,
            isDeleted: false,
            effectiveFrom: sr.createdAt,
            effectiveTo: null,
            createdAt: sr.createdAt,
            updatedAt: sr.updatedAt,
          })
          modified = true
        }

        const primaryHistTarget = this.getHistoryTargets(parsed.ruleType, parsed.targetId)[0]
        if (classificationHistoryService.getHistory('website', primaryHistTarget).length === 0) {
          const baseTime = sr.createdAt || sr.updatedAt || new Date().toISOString()
          for (const histTarget of this.getHistoryTargets(parsed.ruleType, parsed.targetId)) {
            classificationHistoryService.recordRuleChange({
              targetType: 'website',
              targetName: histTarget,
              classification: hydratedClass,
              category: hydratedCategory,
              isStudy: hydratedStudy,
              effectiveFrom: baseTime,
            })
            classificationHistoryService.recordRuleChange({
              targetType: 'study',
              targetName: histTarget,
              classification: hydratedClass,
              category: hydratedCategory,
              isStudy: hydratedStudy,
              effectiveFrom: baseTime,
            })
            if (isDeleted && sr.deletedAt) {
              classificationHistoryService.recordRuleDeletion('website', histTarget, sr.deletedAt)
              classificationHistoryService.recordRuleDeletion('study', histTarget, sr.deletedAt)
            }
          }
        }
      }

      const consolidated = this.consolidateDuplicateRules(existing)
      if (consolidated.duplicateIdsToSoftDelete.length > 0) {
        for (const dupId of consolidated.duplicateIdsToSoftDelete) {
          storageAdapter.softDelete('classification_rules', dupId).catch(() => { })
        }
      }

      if (modified || consolidated.changed) {
        setStoredItem(key, consolidated.rules)
        this.notify()
      }
    } catch {
      // Best-effort storage hydration
    }
  }

  /**
   * Returns the exclusive effective classification for a given YouTube rule.
   * If a rule was designated Study (via classification === 'Study' or legacy isStudy === true),
   * its exclusive effective category is strictly 'Study'.
   */
  public getEffectiveRuleClassification(rule: YouTubeRule): ClassificationType {
    return (rule.classification === 'Study' || Boolean(rule.isStudy)) ? 'Study' : rule.classification
  }

  /**
   * Retrieves fallback classification that applies if this YouTube video/rule is disabled or unclassified.
   */
  public getEffectiveFallback(
    targetType: YouTubeRuleType,
    targetId: string,
    timestampMs = Date.now(),
    metadata?: { playlistId?: string; channelId?: string }
  ): {
    level: 'playlist' | 'channel' | 'website_youtube' | 'browser_default' | 'unclassified'
    description: string
    classification: ClassificationType
    category: ActivityCategory
    isStudy: boolean
  } {
    const tiers: Array<'playlist' | 'channel'> = targetType === 'video' ? ['playlist', 'channel'] :
      targetType === 'playlist' ? ['channel'] : []
    for (const tier of tiers) {
      const id = tier === 'playlist' ? metadata?.playlistId : metadata?.channelId
      if (!id) continue
      const rule = this.getRules({ ruleType: tier, isEnabled: true }).find(
        candidate => this.isSameCanonicalTarget(tier, candidate.targetId, id)
      )
      if (rule) {
        const classification = this.getEffectiveRuleClassification(rule)
        return {
          level: tier, description: `${tier === 'playlist' ? 'Playlist' : 'Channel'} rule: ${rule.title || rule.targetId} (${classification})`,
          classification, category: rule.category, isStudy: classification === 'Study'
        }
      }
    }
    const context = !metadata && tiers.length ? `Applicable ${tiers.join(' or ')} rule, otherwise ` : ''
    // 2. YouTube website domain rule
    const domainRule = classificationHistoryService.getEffectiveRule('website', 'youtube.com', timestampMs)
    if (domainRule && !domainRule.isDeleted && domainRule.classification !== 'Undefined') {
      const isStudy = domainRule.classification === 'Study' || Boolean(domainRule.isStudy)
      const classification: ClassificationType = isStudy ? 'Study' : domainRule.classification
      return {
        level: 'website_youtube',
        description: `${context}Website rule for youtube.com (${classification})`,
        classification,
        category: 'Entertainment',
        isStudy,
      }
    }

    // 3. Configured YouTube default
    const settings = this.getSettings()
    const isStudy = settings.defaultClassification === 'Study'
    return {
      level: 'unclassified',
      description: `${context}Default YouTube fallback (${settings.defaultClassification})`,
      classification: settings.defaultClassification,
      category: settings.defaultCategory,
      isStudy,
    }
  }

  /**
   * Extracts recently observed YouTube videos from tracking sessions for one-click user classification.
   */
  public getRecentlyTrackedVideos(sessions?: any[]): Array<{
    videoId: string
    title?: string
    lastSeen: string
    totalSeconds: number
    channelId?: string
  }> {
    const candidateSessions = sessions || []
    const map = new Map<string, { videoId: string; title?: string; lastSeen: string; totalSeconds: number; channelId?: string }>()

    for (const sess of candidateSessions) {
      if (sess.domain === 'youtube.com' || (sess.url && (sess.url.includes('youtube.com') || sess.url.includes('youtu.be')))) {
        const videoId = sess.youtubeMetadata?.videoId || (sess.url ? sess.url.match(/(?:v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/)?.[1] : null)
        if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
          const existing = map.get(videoId)
          const sessSec = sess.durationSeconds || 0
          const sessTime = sess.endTime || sess.startTime || ''
          if (!existing) {
            map.set(videoId, {
              videoId,
              title: sess.title || sess.youtubeMetadata?.title,
              lastSeen: sessTime,
              totalSeconds: sessSec,
              channelId: sess.youtubeMetadata?.channelId,
            })
          } else {
            existing.totalSeconds += sessSec
            if (sessTime && sessTime > existing.lastSeen) {
              existing.lastSeen = sessTime
            }
            if (!existing.title && sess.title) {
              existing.title = sess.title
            }
          }
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => b.totalSeconds - a.totalSeconds)
  }

  /**
   * Authoritative Classification Hierarchy Resolution:
   * 1. Individual Video Rule (exact videoId match active at timestamp)
   * 2. Verified Playlist Rule (playlistId match active at timestamp)
   * 3. Verified Channel Rule (channel handle/id match active at timestamp)
   * 4. YouTube Website Rule (effective rule for youtube.com)
   * 5. Parent Browser Application Rule (effective rule for parent browser)
   * 6. Configured Default / Unclassified
   *
   * Privacy Invariant: If video tracking is not consented, fails closed to domain-level fallback.
   */
  public resolveVideoClassification(
    metadata: YouTubeVideoMetadata | undefined | null,
    timestampMs: number,
    context?: {
      websiteClassification?: ClassificationType
      browserClassification?: ClassificationType
      isIncognito?: boolean
    }
  ): ResolvedYouTubeClassification {
    const settings = this.getSettings()

    // Privacy Guard: Incognito or missing consent suppresses video-level rules completely
    const allowVideoTracking = this.isTrackingPermitted() && !context?.isIncognito

    if (allowVideoTracking && metadata) {
      const allRules = this.getRules({ includeDeleted: true })

      // Helper to check if rule was effective at the query timestamp
      const isEffectiveAtTime = (rule: YouTubeRule): boolean => {
        const effectiveMs = Date.parse(rule.effectiveFrom)
        if (!Number.isFinite(effectiveMs) || effectiveMs > timestampMs) return false
        if (rule.effectiveTo) {
          const endMs = Date.parse(rule.effectiveTo)
          if (Number.isFinite(endMs) && endMs <= timestampMs) return false
        }
        return true
      }

      const resolveTier = (
        ruleType: YouTubeRuleType,
        rawTargetId: string
      ): ResolvedYouTubeClassification | null => {
        const normTarget = this.normalizeCanonicalId(ruleType, rawTargetId)
        if (!normTarget || this.conflictingDuplicateKeys.has(this.getCanonicalIdentityKey(ruleType, normTarget))) {
          return null
        }
        const matchingRules = allRules
          .filter(
            (r) =>
              (r.ruleType || 'video') === ruleType &&
              this.isSameCanonicalTarget(ruleType, r.targetId, normTarget) &&
              isEffectiveAtTime(r)
          )
          .sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom))

        if (matchingRules.length === 0) return null

        const rule = matchingRules[0]
        const targets = this.getHistoryTargets(ruleType, normTarget)
        const histRule =
          classificationHistoryService.getEffectiveRule('website', targets[0], timestampMs) ||
          (targets[1] ? classificationHistoryService.getEffectiveRule('website', targets[1], timestampMs) : null)

        if (histRule && histRule.isDeleted) {
          return null
        }
        // If no historical window exists and rule is currently disabled, do not apply
        if (!histRule && !rule.isEnabled) {
          return null
        }

        const rawClass =
          histRule && !histRule.isDeleted && histRule.classification !== 'Undefined'
            ? histRule.classification
            : rule.classification
        const rawStudy =
          histRule && !histRule.isDeleted && histRule.isStudy !== undefined
            ? Boolean(histRule.isStudy)
            : rule.isStudy !== undefined
              ? Boolean(rule.isStudy)
              : rule.classification === 'Study'

        const isStudy = rawClass === 'Study' || rawStudy
        const classification: ClassificationType = isStudy ? 'Study' : rawClass
        const category =
          histRule && !histRule.isDeleted && histRule.category
            ? (histRule.category as ActivityCategory)
            : rule.category

        return {
          classification,
          category,
          isStudy,
          matchedRule: rule,
          matchLevel: ruleType,
        }
      }

      // 1. Level 1: Individual Video Rule
      if (metadata.videoId) {
        const match = resolveTier('video', metadata.videoId)
        if (match) return match
      }

      // 2. Level 2: Verified Playlist Rule
      if (metadata.playlistId) {
        const match = resolveTier('playlist', metadata.playlistId)
        if (match) return match
      }

      // 3. Level 3: Verified Channel Rule (supports canonical UC... channelId and/or verified @handle)
      if (metadata.channelHandle) {
        const handleMatch = resolveTier('channel', metadata.channelHandle)
        if (handleMatch) return handleMatch
      }
      if (metadata.channelId) {
        const match = resolveTier('channel', metadata.channelId)
        if (match) return match
      }
    }

    // 4. Level 4: YouTube Website Rule Fallback
    const domainRule = classificationHistoryService.getEffectiveRule('website', 'youtube.com', timestampMs)
    if (domainRule && !domainRule.isDeleted && domainRule.classification !== 'Undefined') {
      const isStudy = domainRule.classification === 'Study' || Boolean(domainRule.isStudy)
      const classification: ClassificationType = isStudy ? 'Study' : domainRule.classification
      return {
        classification,
        category: (domainRule.category as ActivityCategory) || 'Entertainment',
        isStudy,
        matchedRule: null,
        matchLevel: 'website_youtube',
      }
    }

    if (context?.websiteClassification && context.websiteClassification !== 'Undefined') {
      const isStudy = context.websiteClassification === 'Study'
      return {
        classification: context.websiteClassification,
        category: 'Entertainment',
        isStudy,
        matchedRule: null,
        matchLevel: 'website_youtube',
      }
    }

    // 5. Level 5: Parent Browser Classification Fallback
    if (context?.browserClassification && context.browserClassification !== 'Undefined') {
      const isStudy = context.browserClassification === 'Study'
      return {
        classification: context.browserClassification,
        category: 'Browsing',
        isStudy,
        matchedRule: null,
        matchLevel: 'browser_default',
      }
    }

    // 6. Level 6: General YouTube Default Fallback
    const isStudy = settings.defaultClassification === 'Study'
    return {
      classification: settings.defaultClassification,
      category: settings.defaultCategory,
      isStudy,
      matchedRule: null,
      matchLevel: 'unclassified',
    }
  }
}

export const youtubeClassificationService = YouTubeClassificationService.getInstance()

export function getEffectiveRuleClassification(rule: YouTubeRule): ClassificationType {
  return youtubeClassificationService.getEffectiveRuleClassification(rule)
}
