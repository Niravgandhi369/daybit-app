import test from "node:test"
import assert from "node:assert/strict"
import { MockClassificationService } from "../../src/core/services/mock/mockClassificationService"
import { studyService } from "../../src/core/services/mock/mockStudyService"
import { classificationHistoryService } from "../../src/core/services/classificationHistoryService"
import { youtubeClassificationService } from "../../src/core/services/youtubeClassificationService"
import { dataModeService } from "../../src/core/services/dataModeService"
import { storageAdapter } from "../../src/core/services/storage/storageRegistry"
import { getStoredItem, setStoredItem } from "../../src/core/utils/storage"
import {
  findBestTargetMatch,
  isTargetStudyResource,
  targetsMatch,
} from "../../src/core/utils/targetAliases"
import type {
  ClassificationRule,
  ClassificationType,
  WebsiteUsageSummary,
} from "../../src/core/models"

const ALL_CATEGORIES: ClassificationType[] = [
  "Study",
  "Productive",
  "Unproductive",
  "Neutral",
  "Ambiguous",
  "Undefined",
]

function simulateWebsiteUsageResolution(
  service: MockClassificationService,
  summaries: WebsiteUsageSummary[],
  domain: string,
): ClassificationType {
  const cleanDomain = domain.toLowerCase().trim()
  const allClassifications = service.getItems()
  const studyResources = studyService.getResources()
  const studyEnabledNames = new Set(
    studyResources
      .filter((r) => r.isStudyEnabled && !r.deletedAt)
      .map((r) => r.name.toLowerCase().trim()),
  )
  const sum = summaries.find((s) => targetsMatch(s.domain, cleanDomain))
  const userItem = findBestTargetMatch(
    allClassifications,
    (item) => item.name,
    cleanDomain,
  )
  const isStudy = userItem
    ? userItem.category === "Study" || Boolean(userItem.isStudy)
    : isTargetStudyResource(studyEnabledNames, cleanDomain)
  return (
    isStudy
      ? "Study"
      : userItem
        ? userItem.category
        : sum?.classification || "Neutral"
  ) as ClassificationType
}

/**
 * Installs an in-memory storageAdapter shim reproducing Rust SQLite
 * `classification_rules` encoding/decoding semantics (Study -> Productive+Study,
 * Ambiguous -> Neutral+Ambiguous, non-Study/non-Ambiguous resets category to Other).
 */
function installSqliteRuleBackingMock() {
  const rows = new Map<string, ClassificationRule>()

  const encodeRow = (r: ClassificationRule): ClassificationRule => {
    if (r.classification === "Study") {
      return {
        ...structuredClone(r),
        classification: "Productive",
        category: "Study" as any,
        isStudy: undefined,
      }
    }
    if (r.classification === "Ambiguous") {
      return {
        ...structuredClone(r),
        classification: "Neutral",
        category: "Ambiguous",
        isStudy: undefined,
      }
    }
    const nextCat =
      !r.category ||
      r.category as string === "Study" ||
      r.category === "Ambiguous"
        ? "Other"
        : r.category
    return { ...structuredClone(r), category: nextCat, isStudy: undefined }
  }

  const decodeRow = (raw: ClassificationRule): ClassificationRule => {
    const r = structuredClone(raw)
    if (r.category as string === "Study") {
      return { ...r, classification: "Study", isStudy: true }
    }
    if (r.category === "Ambiguous") {
      return { ...r, classification: "Ambiguous" }
    }
    return r
  }

  const origQuery = storageAdapter.query.bind(storageAdapter)
  const origInsert = storageAdapter.insert.bind(storageAdapter)
  const origUpdate = storageAdapter.update.bind(storageAdapter)
  const origSoftDelete = storageAdapter.softDelete.bind(storageAdapter)
  const origTransaction = storageAdapter.transaction.bind(storageAdapter)
  ;(storageAdapter as any).query = async (
    entity: string,
    spec?: { includeDeleted?: boolean },
  ) => {
    if (entity === "classification_rules") {
      const list = Array.from(rows.values()).filter(
        (r) =>
          spec?.includeDeleted ||
          r.deletedAt === null ||
          r.deletedAt === undefined,
      )
      return list.map(decodeRow)
    }
    return origQuery(entity as any, spec as any)
  }
  ;(storageAdapter as any).insert = async (
    entity: string,
    record: ClassificationRule,
  ) => {
    if (entity === "classification_rules") {
      if (rows.has(record.id)) {
        throw new Error(
          `UNIQUE constraint failed: classification_rules.id (${record.id})`,
        )
      }
      const stored = encodeRow(record)
      rows.set(record.id, stored)
      return decodeRow(stored)
    }
    return origInsert(entity as any, record as any)
  }
  ;(storageAdapter as any).update = async (
    entity: string,
    id: string,
    patch: Partial<ClassificationRule>,
  ) => {
    if (entity === "classification_rules") {
      const existing = rows.get(id)
      if (!existing) throw new Error(`Record ${id} not found`)
      const merged: ClassificationRule = {
        ...existing,
        ...patch,
      }
      if (
        patch.classification &&
        patch.classification !== "Study" &&
        patch.classification !== "Ambiguous" &&
        patch.category === undefined &&
        (existing.category as string === "Study" ||
          existing.category === "Ambiguous")
      ) {
        merged.category = "Other"
      }
      const encoded = encodeRow(merged)
      rows.set(id, encoded)
      return decodeRow(encoded)
    }
    return origUpdate(entity as any, id, patch as any)
  }
  ;(storageAdapter as any).softDelete = async (entity: string, id: string) => {
    if (entity === "classification_rules") {
      const existing = rows.get(id)
      if (existing) {
        rows.set(id, { ...existing, deletedAt: new Date().toISOString() })
      }
      return
    }
    return origSoftDelete(entity as any, id)
  }

  ;(storageAdapter as any).transaction = async (fn: (tx: any) => Promise<any>) => {
    return origTransaction(async (tx: any) => {
      const wrappedTx = {
        ...tx,
        getById: async (entity: string, id: string) => {
          if (entity === "classification_rules") {
            const raw = rows.get(id)
            return raw ? decodeRow(raw) : null
          }
          return tx.getById(entity, id)
        },
        insert: async (entity: string, record: any) => {
          if (entity === "classification_rules") {
            return (storageAdapter as any).insert(entity, record)
          }
          return tx.insert(entity, record)
        },
        update: async (entity: string, id: string, patch: any) => {
          if (entity === "classification_rules") {
            return (storageAdapter as any).update(entity, id, patch)
          }
          return tx.update(entity, id, patch)
        },
        softDelete: async (entity: string, id: string) => {
          if (entity === "classification_rules") {
            return (storageAdapter as any).softDelete(entity, id)
          }
          return tx.softDelete(entity, id)
        },
      }
      return fn(wrappedTx)
    })
  }

  return {
    rows,
    restore() {
      ;(storageAdapter as any).query = origQuery
      ;(storageAdapter as any).insert = origInsert
      ;(storageAdapter as any).update = origUpdate
      ;(storageAdapter as any).softDelete = origSoftDelete
      ;(storageAdapter as any).transaction = origTransaction
    },
  }
}

function resetLocalClassificationState() {
  for (const suffix of ["", "-demo"]) {
    setStoredItem(`classification-overrides${suffix}`, {})
    setStoredItem(`classification-previous-category${suffix}`, {})
    setStoredItem(`classification-custom-items${suffix}`, [])
    setStoredItem(`classification-study-designations${suffix}`, {})
    setStoredItem(`classification-deleted-items${suffix}`, [])
    setStoredItem(`classification-rules${suffix}`, [])
    setStoredItem(`classification-history${suffix}`, null)
  }
  setStoredItem("study-resources", [])
  classificationHistoryService.clearHistory()
}

test("DAYBIT — Real-Pipeline Website Classification Refresh & Restart Persistence Regression Suite", async (t) => {
  await t.test(
    "1. Exact regression repro: deleted-items cannot mask Website Overview classification across refresh",
    async () => {
      const dbMock = installSqliteRuleBackingMock()
      try {
        dataModeService.setMode("real")
        resetLocalClassificationState()
        // Seed exact WebView2 failure precondition observed in real dev profile: default items in deleted-items
        setStoredItem("classification-deleted-items", [
          "VS Code",
          "github.com",
          "youtube.com",
          "Slack",
          "reddit.com",
          "Linear",
          "WhatsApp",
        ])

        const beforeRefresh = new MockClassificationService()
        await beforeRefresh.initialize()

        // Historical SQLite summary row still stores Neutral at collection time
        const staleDbSummaries: WebsiteUsageSummary[] = [
          {
            domain: "youtube.com",
            totalSeconds: 1409,
            category: "Browsing",
            classification: "Neutral",
            byBrowser: [{ browserFamily: "brave", seconds: 1409 }],
          },
          {
            domain: "wikipedia.org",
            totalSeconds: 420,
            category: "Browsing",
            classification: "Neutral",
            byBrowser: [{ browserFamily: "chrome", seconds: 420 }],
          },
        ]

        // User changes Neutral -> Unproductive (youtube.com) and Neutral -> Productive (wikipedia.org)
        beforeRefresh.updateCategory("youtube.com", "Unproductive")
        beforeRefresh.updateCategory("wikipedia.org", "Productive")
        await beforeRefresh.flushPersistence()

        assert.equal(
          simulateWebsiteUsageResolution(
            beforeRefresh,
            staleDbSummaries,
            "youtube.com",
          ),
          "Unproductive",
        )
        assert.equal(
          simulateWebsiteUsageResolution(
            beforeRefresh,
            staleDbSummaries,
            "wikipedia.org",
          ),
          "Productive",
        )

        // Simulate browser/WebView2 refresh: new service instance + fresh summaries fetched from SQLite (still 'Neutral')
        const afterRefresh = new MockClassificationService()
        await afterRefresh.initialize()

        assert.equal(
          simulateWebsiteUsageResolution(
            afterRefresh,
            staleDbSummaries,
            "youtube.com",
          ),
          "Unproductive",
          "youtube.com must retain Unproductive after refresh when SQLite aggregate still stores Neutral",
        )
        assert.equal(
          simulateWebsiteUsageResolution(
            afterRefresh,
            staleDbSummaries,
            "wikipedia.org",
          ),
          "Productive",
          "unrelated domain wikipedia.org must retain Productive after refresh",
        )
        assert.ok(
          !getStoredItem<string[]>("classification-deleted-items", []).includes(
            "youtube.com",
          ),
          "youtube.com must be cleared from deleted-items once classified",
        )
      } finally {
        dbMock.restore()
      }
    },
  )

  await t.test(
    "2. SQLite backing store overrides stale localStorage cache, handles cold-start empty localStorage, and notifies UI subscribers",
    async () => {
      const dbMock = installSqliteRuleBackingMock()
      try {
        dataModeService.setMode("real")
        resetLocalClassificationState()

        // Populate authoritative SQLite rule directly
        dbMock.rows.set("rule-arxiv_org", {
          id: "rule-arxiv_org",
          userId: "usr-local-demo",
          targetType: "domain",
          matchPattern: "arxiv.org",
          classification: "Productive",
          category: "Other",
          priority: 10,
          isEnabled: true,
          syncStatus: "local_only",
          version: 1,
          createdAt: "2026-11-26T06:00:00.000Z",
          updatedAt: "2026-11-26T06:02:00.000Z",
          deletedAt: null,
        })

        // Case A: Stale localStorage says 'Neutral' & stale study designation says true
        setStoredItem("classification-overrides", { "arxiv.org": "Neutral" })
        setStoredItem("classification-study-designations", {
          "arxiv.org": true,
        })
        setStoredItem("classification-deleted-items", ["arxiv.org"])

        const svcStale = new MockClassificationService()
        let notifyCount = 0
        svcStale.subscribe(() => {
          notifyCount++
        })
        await svcStale.initialize()

        assert.ok(
          notifyCount >= 1,
          "initialize() must notify subscribers after SQLite rehydration",
        )
        assert.equal(
          simulateWebsiteUsageResolution(svcStale, [], "arxiv.org"),
          "Productive",
          "Authoritative SQLite Productive must win over stale localStorage Neutral & study true",
        )

        // Case B: Cold start with completely wiped localStorage (only SQLite DB remains)
        resetLocalClassificationState()
        const svcColdRestart = new MockClassificationService()
        let coldNotified = 0
        svcColdRestart.subscribe(() => {
          coldNotified++
        })
        await svcColdRestart.initialize()

        assert.ok(
          coldNotified >= 1,
          "Cold restart must notify mounted components when SQLite loads",
        )
        assert.equal(
          simulateWebsiteUsageResolution(svcColdRestart, [], "arxiv.org"),
          "Productive",
          "Cold restart must rehydrate arxiv.org rule purely from SQLite",
        )
      } finally {
        dbMock.restore()
      }
    },
  )

  await t.test(
    "3. Full 6-category matrix + Study -> non-Study + Ambiguous -> non-Ambiguous transitions survive cold SQLite restart",
    async () => {
      const dbMock = installSqliteRuleBackingMock()
      try {
        dataModeService.setMode("real")
        const targets = [
          "youtube.com",
          "khanacademy.org",
          "news.ycombinator.com",
        ]

        for (const domain of targets) {
          for (const category of ALL_CATEGORIES) {
            resetLocalClassificationState()
            const svcWriter = new MockClassificationService()
            await svcWriter.initialize()

            // First place through Study or Ambiguous if testing leaving them cleanly
            if (category !== "Study") {
              svcWriter.updateCategory(domain, "Study")
            }
            if (category !== "Ambiguous") {
              svcWriter.updateCategory(domain, "Ambiguous")
            }
            svcWriter.updateCategory(domain, category)
            await svcWriter.flushPersistence()

            // Wipe localStorage caches to prove cold restart rehydrates true category from SQLite
            resetLocalClassificationState()
            const svcReader = new MockClassificationService()
            await svcReader.initialize()

            const staleNeutralSummary: WebsiteUsageSummary[] = [
              {
                domain,
                totalSeconds: 600,
                category: "Browsing",
                classification: "Neutral",
                byBrowser: [{ browserFamily: "chrome", seconds: 600 }],
              },
            ]
            const resolved = simulateWebsiteUsageResolution(
              svcReader,
              staleNeutralSummary,
              domain,
            )
            assert.equal(
              resolved,
              category,
              `${domain} -> ${category} must survive SQLite roundtrip & cold restart (after Study & Ambiguous)`,
            )
          }
          dbMock.rows.clear()
        }
      } finally {
        dbMock.restore()
      }
    },
  )

  await t.test(
    "4. Rapid sequential switches + removeAmbiguous + deleteItem soft-delete & reclassify work cleanly",
    async () => {
      const dbMock = installSqliteRuleBackingMock()
      try {
        dataModeService.setMode("real")
        resetLocalClassificationState()

        const svc = new MockClassificationService()
        await svc.initialize()

        // Rapid burst of transitions
        svc.updateCategory("docs.rs", "Study")
        svc.updateCategory("docs.rs", "Unproductive")
        svc.updateCategory("docs.rs", "Productive")
        await svc.flushPersistence()

        const cold1 = new MockClassificationService()
        await cold1.initialize()
        assert.equal(
          simulateWebsiteUsageResolution(cold1, [], "docs.rs"),
          "Productive",
        )

        // Ambiguous -> removeAmbiguous restores previous classification and persists to SQLite
        cold1.markAmbiguous("docs.rs")
        await cold1.flushPersistence()
        assert.equal(
          simulateWebsiteUsageResolution(cold1, [], "docs.rs"),
          "Ambiguous",
        )

        cold1.removeAmbiguous("docs.rs")
        await cold1.flushPersistence()
        resetLocalClassificationState()
        const cold2 = new MockClassificationService()
        await cold2.initialize()
        assert.equal(
          simulateWebsiteUsageResolution(cold2, [], "docs.rs"),
          "Productive",
          "removeAmbiguous must persist restored category to SQLite",
        )

        // Delete item -> persists soft delete in SQLite; subsequent Website Overview re-classify resurrects cleanly
        cold2.deleteItem("docs.rs")
        await cold2.flushPersistence()
        assert.equal(
          cold2.getItems().find((i) => targetsMatch(i.name, "docs.rs")),
          undefined,
          "Deleted rule must be absent from active items",
        )

        const coldAfterDelete = new MockClassificationService()
        await coldAfterDelete.initialize()
        assert.equal(
          coldAfterDelete
            .getItems()
            .find((i) => targetsMatch(i.name, "docs.rs")),
          undefined,
          "Deleted rule must remain deleted across refresh",
        )

        coldAfterDelete.updateCategory("docs.rs", "Study")
        await coldAfterDelete.flushPersistence()
        const coldAfterResurrect = new MockClassificationService()
        await coldAfterResurrect.initialize()
        assert.equal(
          simulateWebsiteUsageResolution(coldAfterResurrect, [], "docs.rs"),
          "Study",
          "Re-classifying a deleted domain from Website Overview must resurrect it across refresh",
        )
      } finally {
        dbMock.restore()
      }
    },
  )

  await t.test(
    "5. Unrelated domains sharing stems never falsely alias, explicit domain beats app alias, Demo/Real stay isolated, video rules & prospective history stay intact",
    async () => {
      const dbMock = installSqliteRuleBackingMock()
      try {
        dataModeService.setMode("real")
        resetLocalClassificationState()

        const svc = new MockClassificationService()
        await svc.initialize()

        // Distinct TLDs sharing bare stem ('example', 'docs')
        svc.updateCategory("example.com", "Productive")
        svc.updateCategory("example.org", "Unproductive")
        svc.updateCategory("docs.rs", "Study")
        svc.updateCategory("docs.com", "Neutral")
        // App vs domain coexistence ('ChatGPT' vs 'chatgpt.com')
        svc.updateCategory("ChatGPT", "Study")
        svc.updateCategory("chatgpt.com", "Productive")
        await svc.flushPersistence()

        assert.equal(targetsMatch("example.com", "example.org"), false)
        assert.equal(targetsMatch("docs.rs", "docs.com"), false)

        const refreshed = new MockClassificationService()
        await refreshed.initialize()
        assert.equal(
          simulateWebsiteUsageResolution(refreshed, [], "example.com"),
          "Productive",
        )
        assert.equal(
          simulateWebsiteUsageResolution(refreshed, [], "example.org"),
          "Unproductive",
        )
        assert.equal(
          simulateWebsiteUsageResolution(refreshed, [], "docs.rs"),
          "Study",
        )
        assert.equal(
          simulateWebsiteUsageResolution(refreshed, [], "docs.com"),
          "Neutral",
        )
        assert.equal(
          simulateWebsiteUsageResolution(refreshed, [], "chatgpt.com"),
          "Productive",
        )
        assert.equal(
          refreshed.getItems().find((i) => i.name.toLowerCase() === "chatgpt")
            ?.category,
          "Study",
        )

        // Demo mode isolation & refresh persistence
        dataModeService.setMode("demo")
        setStoredItem("classification-deleted-items-demo", ["youtube.com"])
        const demoSvc = new MockClassificationService()
        await demoSvc.initialize()
        demoSvc.updateCategory("youtube.com", "Unproductive")
        const demoRefreshed = new MockClassificationService()
        await demoRefreshed.initialize()
        assert.equal(
          simulateWebsiteUsageResolution(demoRefreshed, [], "youtube.com"),
          "Unproductive",
        )

        dataModeService.setMode("real")
        await new Promise((r) => setTimeout(r, 10))
        // Switching back to Real mode rehydrates Real rules cleanly
        assert.equal(
          simulateWebsiteUsageResolution(refreshed, [], "example.org"),
          "Unproductive",
        )

        // Prospective history & Video rule > Website rule precedence remain intact
        const tBefore = Date.parse("2026-11-26T08:00:00.000Z")
        const tBoundary = Date.parse("2026-11-26T09:00:00.000Z")
        const tAfter = Date.parse("2026-11-26T09:30:00.000Z")

        refreshed.updateCategory("youtube.com", "Neutral", tBefore)
        refreshed.updateCategory("youtube.com", "Unproductive", tBoundary)
        await refreshed.flushPersistence()

        assert.equal(
          classificationHistoryService.getEffectiveClassification(
            "youtube.com",
            tBefore + 1000,
          ),
          "Neutral",
          "Historical interval before change must remain Neutral (not retroactively rewritten)",
        )
        assert.equal(
          classificationHistoryService.getEffectiveClassification(
            "youtube.com",
            tAfter,
          ),
          "Unproductive",
          "Interval after change must resolve Unproductive",
        )

        youtubeClassificationService.clearAllRules()
        youtubeClassificationService.setConsent("granted")
        youtubeClassificationService.addRule({
          ruleType: "video",
          targetId: "vidPers12345",
          classification: "Study",
          category: "Productivity",
          isEnabled: true,
          title: "Systems Design Lecture",
          effectiveFrom: new Date(tBoundary).toISOString(),
        })

        const vidRes = youtubeClassificationService.resolveVideoClassification(
          { videoId: "vidPers12345" },
          tAfter,
        )
        assert.equal(vidRes.classification, "Study")
        assert.equal(vidRes.matchLevel, "video")
      } finally {
        dbMock.restore()
      }
    },
  )
})
