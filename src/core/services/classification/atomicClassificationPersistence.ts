import type { ClassificationRule, StudyResource } from '../../models'
import type { IStorageTransaction } from '../contracts/IStorageAdapter'
import { storageAdapter } from '../storage/storageRegistry'
import { targetsMatch } from '../../utils/targetAliases'

const REAL_CLASSIFICATION_CACHE_KEYS = [
  'study-resources',
  'classification-overrides',
  'classification-previous-category',
  'classification-study-designations',
  'classification-custom-items',
  'classification-deleted-items',
  'classification-history',
] as const

export interface ClassificationCacheSnapshot {
  entries: Array<[string, string | null]>
}

export function captureClassificationCacheSnapshot(): ClassificationCacheSnapshot {
  if (typeof localStorage === 'undefined') {
    return { entries: [] }
  }
  const entries: Array<[string, string | null]> = []
  for (const key of REAL_CLASSIFICATION_CACHE_KEYS) {
    entries.push([`daybit-${key}`, localStorage.getItem(`daybit-${key}`)])
    entries.push([`tempo-${key}`, localStorage.getItem(`tempo-${key}`)])
  }
  return { entries }
}

export function restoreClassificationCacheSnapshot(snapshot: ClassificationCacheSnapshot): void {
  if (typeof localStorage === 'undefined') return
  for (const [key, value] of snapshot.entries) {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  }
}

export type StudyResourceTxOp =
  | { kind: 'none' }
  | { kind: 'insert'; record: StudyResource }
  | { kind: 'update'; id: string; patch: Partial<StudyResource> }
  | { kind: 'softDelete'; id: string }
  | { kind: 'restore'; id: string }

export type ClassificationRuleTxOp =
  | { kind: 'none' }
  | {
      kind: 'upsert'
      ruleId: string
      matchPattern: string
      isSameTarget: (a: string, b: string) => boolean
      patch: Partial<ClassificationRule>
      createRecord: ClassificationRule
    }
  | {
      kind: 'softDelete'
      ruleId: string
      matchPattern: string
      isSameTarget: (a: string, b: string) => boolean
    }

let sharedClassificationQueue: Promise<void> = Promise.resolve()

export function enqueueAtomicClassificationWrite(op: () => Promise<void>): Promise<void> {
  const next = sharedClassificationQueue.then(op, op)
  sharedClassificationQueue = next.catch(() => {})
  return next
}

export function flushAtomicClassificationWrites(): Promise<void> {
  return sharedClassificationQueue
}

async function applyStudyResourceOpInTx(tx: IStorageTransaction, op: StudyResourceTxOp): Promise<void> {
  if (op.kind === 'none') return
  if (op.kind === 'insert') {
    const existing = await tx.getById('study_resources', op.record.id)
    if (existing) {
      await tx.update('study_resources', op.record.id, op.record)
    } else {
      await tx.insert('study_resources', op.record)
    }
    return
  }
  if (op.kind === 'update') {
    const existing = await tx.getById('study_resources', op.id)
    if (existing) {
      await tx.update('study_resources', op.id, op.patch)
    }
    return
  }
  if (op.kind === 'softDelete') {
    const existing = await tx.getById('study_resources', op.id)
    if (existing) {
      await tx.softDelete('study_resources', op.id)
    }
    return
  }
  if (op.kind === 'restore') {
    const existing = await tx.getById('study_resources', op.id)
    if (existing) {
      await tx.restore('study_resources', op.id)
    }
  }
}

async function applyClassificationRuleOpInTx(
  tx: IStorageTransaction,
  op: ClassificationRuleTxOp,
  prequeriedRules: ClassificationRule[]
): Promise<void> {
  if (op.kind === 'none') return
  if (op.kind === 'upsert') {
    const matched = prequeriedRules.find(
      (r) => r.id === op.ruleId || (r.matchPattern && op.isSameTarget(r.matchPattern, op.matchPattern))
    )
    const targetId = matched?.id || op.ruleId
    const existingInTx = await tx.getById('classification_rules', targetId)
    if (existingInTx) {
      await tx.update('classification_rules', targetId, op.patch)
    } else {
      await tx.insert('classification_rules', { ...op.createRecord, id: targetId })
    }
    return
  }

  if (op.kind === 'softDelete') {
    const matches = prequeriedRules.filter(
      (r) =>
        !r.deletedAt &&
        (r.id === op.ruleId ||
          (r.matchPattern && (op.isSameTarget(r.matchPattern, op.matchPattern) || targetsMatch(r.matchPattern, op.matchPattern))))
    )
    const idsToDelete = matches.length > 0 ? matches.map((m) => m.id) : [op.ruleId]
    for (const id of idsToDelete) {
      const existingInTx = await tx.getById('classification_rules', id)
      if (existingInTx && !existingInTx.deletedAt) {
        await tx.softDelete('classification_rules', id)
      }
    }
  }
}

/**
 * Atomically persists study_resources and classification_rules inside a single
 * storageAdapter.transaction(), rolling back localStorage/in-memory caches on failure.
 */
export function persistClassificationAndStudyAtomically(params: {
  studyOp: StudyResourceTxOp
  ruleOp: ClassificationRuleTxOp
  snapshot: ClassificationCacheSnapshot
  onRollback?: () => void
}): Promise<void> {
  return enqueueAtomicClassificationWrite(async () => {
    try {
      const prequeriedRules =
        params.ruleOp.kind === 'none'
          ? []
          : await storageAdapter.query('classification_rules', { includeDeleted: true }).catch(() => [])

      await storageAdapter.transaction(async (tx) => {
        await applyStudyResourceOpInTx(tx, params.studyOp)
        await applyClassificationRuleOpInTx(tx, params.ruleOp, prequeriedRules || [])
      })
    } catch (err) {
      restoreClassificationCacheSnapshot(params.snapshot)
      params.onRollback?.()
      throw err
    }
  })
}
