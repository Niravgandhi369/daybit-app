import { test } from "node:test"
import assert from "node:assert/strict"

const memoryStore: Record<string, string> = {}
const globalTarget = globalThis as unknown as {
  localStorage: Storage
  window: typeof globalThis
}
globalTarget.localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => {
    memoryStore[k] = v
  },
  removeItem: (k: string) => {
    delete memoryStore[k]
  },
  clear: () => {
    Object.keys(memoryStore).forEach((k) => delete memoryStore[k])
  },
  length: 0,
  key: () => null,
}
globalTarget.window = globalThis

import { YouTubeClassificationService } from "../../src/core/services/youtubeClassificationService"
import { classificationHistoryService } from "../../src/core/services/classificationHistoryService"
import { dataModeService } from "../../src/core/services/dataModeService"
import { storageAdapter } from "../../src/core/services/storage/storageRegistry"

function resetMemoryStore() {
  globalTarget.localStorage.clear()
  dataModeService.setMode("real")
}

test("YouTubeClassificationService adopts existing persisted rule ID, updates target/category, and deletes durable ID", async () => {
  resetMemoryStore()

  const origQuery = storageAdapter.query.bind(storageAdapter)
  const origInsert = storageAdapter.insert.bind(storageAdapter)
  const origUpdate = storageAdapter.update.bind(storageAdapter)
  const origSoftDelete = storageAdapter.softDelete.bind(storageAdapter)

  const persistedRules: Array<Record<string, unknown>> = [
    {
      id: "durable-existing-rule-42",
      targetType: "url_pattern",
      matchPattern: "youtube:channel:UCabc123456789012345678",
      classification: "Productive",
      category: "Study",
      isEnabled: true,
      priority: 10,
      createdAt: "2026-11-30T08:00:00.000Z",
      updatedAt: "2026-11-30T08:00:00.000Z",
      deletedAt: null,
    },
  ]
  const updateCalls: Array<{ id: string; patch: Record<string, unknown> }> = []
  const deleteCalls: string[] = []

  storageAdapter.query = (async (collection: string) => {
    if (collection === "classification_rules") return persistedRules as never
    return [] as never
  }) as typeof storageAdapter.query
  storageAdapter.insert = (async () => {
    throw new Error("insert should not be called when equivalent persisted rule exists")
  }) as typeof storageAdapter.insert
  storageAdapter.update = (async (_collection: string, id: string, patch: Record<string, unknown>) => {
    updateCalls.push({ id, patch })
    const idx = persistedRules.findIndex((r) => r.id === id)
    if (idx >= 0) {
      persistedRules[idx] = { ...persistedRules[idx], ...patch }
      return persistedRules[idx] as never
    }
    throw new Error(`Rule ${id} not found`)
  }) as typeof storageAdapter.update
  storageAdapter.softDelete = (async (_collection: string, id: string) => {
    deleteCalls.push(id)
    const idx = persistedRules.findIndex((r) => r.id === id)
    if (idx >= 0) {
      persistedRules[idx].deletedAt = "2026-11-30T08:05:00.000Z"
    }
  }) as typeof storageAdapter.softDelete

  try {
    const svc = new YouTubeClassificationService()
    await svc.syncWithStorageAdapter()
    const created = svc.addRule({
      ruleType: "channel",
      targetId: "UCabc123456789012345678",
      title: "Channel 42",
      classification: "Productive",
      category: "Study",
    })
    await svc.flushPersistence()
    assert.equal(svc.getLastPersistenceError(), null)
    assert.equal(updateCalls.length, 1)
    assert.equal(updateCalls[0].id, "durable-existing-rule-42")

    // Category-only update must preserve classification and record category in history
    svc.updateRule(created.id, { category: "Development" })
    await svc.flushPersistence()
    assert.equal(svc.getLastPersistenceError(), null)
    assert.equal(updateCalls[1].id, "durable-existing-rule-42")
    assert.equal(updateCalls[1].patch.category, "Development")

    const histEntries = classificationHistoryService.getHistory("website", "youtube:channel:UCabc123456789012345678")
    assert.equal(histEntries.length > 0, true)
    assert.equal(histEntries[histEntries.length - 1].category, "Development")

    // Target change must update durable matchPattern and record deletion of old target
    svc.updateRule(created.id, { targetId: "UCxyz987654321098765432" })
    await svc.flushPersistence()
    assert.equal(svc.getLastPersistenceError(), null)
    assert.equal(updateCalls[2].id, "durable-existing-rule-42")
    assert.equal(updateCalls[2].patch.matchPattern, "youtube:channel:UCxyz987654321098765432")

    // Delete must target the adopted durable ID
    svc.deleteRule(created.id, false)
    await svc.flushPersistence()
    assert.equal(svc.getLastPersistenceError(), null)
    assert.deepEqual(deleteCalls, ["durable-existing-rule-42"])
  } finally {
    storageAdapter.query = origQuery
    storageAdapter.insert = origInsert
    storageAdapter.update = origUpdate
    storageAdapter.softDelete = origSoftDelete
  }
})

test("YouTubeClassificationService rolls back localStorage and exposes error when persistence fails", async () => {
  resetMemoryStore()

  const origQuery = storageAdapter.query.bind(storageAdapter)
  const origInsert = storageAdapter.insert.bind(storageAdapter)

  storageAdapter.query = (async () => [] as never) as typeof storageAdapter.query
  storageAdapter.insert = (async () => {
    throw new Error("simulated sqlite write failure")
  }) as typeof storageAdapter.insert

  try {
    const svc = new YouTubeClassificationService()
    await svc.syncWithStorageAdapter()
    const created = svc.addRule({
      ruleType: "video",
      targetId: "AbCdEfGhIjK",
      title: "Broken Persist Video",
      classification: "Productive",
      category: "Study",
    })
    assert.equal(svc.getRules().some((r) => r.id === created.id), true)

    await svc.flushPersistence()

    assert.match(svc.getLastPersistenceError() ?? "", /simulated sqlite write failure/)
    assert.equal(svc.getRules().some((r) => r.id === created.id), false)
  } finally {
    storageAdapter.query = origQuery
    storageAdapter.insert = origInsert
  }
})

test("YouTubeClassificationService isolates rollback when earlier mutation fails and later mutation succeeds, and preserves historical category", async () => {
  resetMemoryStore()

  const origQuery = storageAdapter.query.bind(storageAdapter)
  const origInsert = storageAdapter.insert.bind(storageAdapter)
  const origUpdate = storageAdapter.update.bind(storageAdapter)

  let insertAttempt = 0
  storageAdapter.query = (async () => [] as never) as typeof storageAdapter.query
  storageAdapter.insert = (async () => {
    insertAttempt++
    if (insertAttempt === 1) {
      throw new Error("first insert failed")
    }
    return {} as never
  }) as typeof storageAdapter.insert
  storageAdapter.update = (async () => ({}) as never) as typeof storageAdapter.update

  try {
    const svc = new YouTubeClassificationService()
    svc.setConsent("granted")
    svc.updateSettings({ enabled: true })
    await svc.syncWithStorageAdapter()

    const t1 = Date.parse("2026-11-30T08:00:00.000Z")
    const t2 = Date.parse("2026-11-30T08:05:00.000Z")

    // Queue M1 (will fail) and M2 (will succeed) rapidly before M1 finishes
    const r1 = svc.addRule({
      ruleType: "video",
      targetId: "FailVid0001",
      title: "Fail First",
      classification: "Productive",
      category: "Study",
      effectiveFrom: new Date(t1).toISOString(),
    })
    const r2 = svc.addRule({
      ruleType: "video",
      targetId: "KeepVid0002",
      title: "Keep Second",
      classification: "Productive",
      category: "Study",
      effectiveFrom: new Date(t1).toISOString(),
    })

    await svc.flushPersistence()

    // M1 must be rolled back, M2 must remain committed
    assert.equal(svc.getRules().some((r) => r.id === r1.id), false)
    assert.equal(svc.getRules().some((r) => r.id === r2.id), true)
    assert.equal(svc.getLastPersistenceError(), null)

    // Category-only edit at t2 must preserve historical category "Study" at t1
    svc.updateRule(r2.id, { category: "Development", effectiveFrom: new Date(t2).toISOString() })
    await svc.flushPersistence()

    const atT1 = svc.resolveVideoClassification({ videoId: "KeepVid0002" }, t1 + 1000)
    const atT2 = svc.resolveVideoClassification({ videoId: "KeepVid0002" }, t2 + 1000)
    assert.equal(atT1.category, "Study")
    assert.equal(atT2.category, "Development")

    // Target change at t2+10s must not retroactively match new target at t1
    const t3 = t2 + 10_000
    svc.updateRule(r2.id, { targetId: "NewTgt00003", effectiveFrom: new Date(t3).toISOString() })
    await svc.flushPersistence()

    const newTargetAtT1 = svc.resolveVideoClassification({ videoId: "NewTgt00003" }, t1 + 1000)
    const newTargetAtT3 = svc.resolveVideoClassification({ videoId: "NewTgt00003" }, t3 + 1000)
    assert.notEqual(newTargetAtT1.matchLevel, "video")
    assert.equal(newTargetAtT3.matchLevel, "video")
  } finally {
    storageAdapter.query = origQuery
    storageAdapter.insert = origInsert
    storageAdapter.update = origUpdate
  }
})

test("YouTubeClassificationService preserves later committed update when earlier rapid update on the SAME rule fails", async () => {
  resetMemoryStore()

  const origQuery = storageAdapter.query.bind(storageAdapter)
  const origInsert = storageAdapter.insert.bind(storageAdapter)
  const origUpdate = storageAdapter.update.bind(storageAdapter)

  let updateAttempt = 0
  storageAdapter.query = (async () => [] as never) as typeof storageAdapter.query
  storageAdapter.insert = (async () => ({}) as never) as typeof storageAdapter.insert
  storageAdapter.update = (async () => {
    updateAttempt++
    if (updateAttempt === 1) {
      throw new Error("first update on same rule failed")
    }
    return {} as never
  }) as typeof storageAdapter.update

  try {
    const svc = new YouTubeClassificationService()
    await svc.syncWithStorageAdapter()
    const created = svc.addRule({
      ruleType: "video",
      targetId: "SameRuleVid",
      title: "Same Rule",
      classification: "Productive",
      category: "Study",
    })
    await svc.flushPersistence()

    // Rapid same-rule M1 (fails) then M2 (succeeds)
    svc.updateRule(created.id, { category: "Development" })
    svc.updateRule(created.id, { category: "Entertainment" })

    await svc.flushPersistence()
    assert.equal(svc.getLastPersistenceError(), null)
    const finalRule = svc.getRules().find((r) => r.id === created.id)
    assert.equal(finalRule?.category, "Entertainment")
  } finally {
    storageAdapter.query = origQuery
    storageAdapter.insert = origInsert
    storageAdapter.update = origUpdate
  }
})
