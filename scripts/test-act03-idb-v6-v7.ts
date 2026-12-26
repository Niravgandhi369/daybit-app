import assert from 'node:assert/strict'
import { IndexedDbStorageAdapter, DB_VERSION } from '../src/core/services/storage/IndexedDbStorageAdapter'

// Minimal IDBFactory simulating an existing V6 database upgrading to V7
function createMockIdbFactory(initialOldVersion: number) {
  const stores = new Map<string, { keyPath: string; indexes: Set<string>; records: Map<string, any> }>()
  if (initialOldVersion >= 6) {
    for (const name of [
      'users', 'devices', 'tracking_settings', 'classification_rules',
      'activity_sessions', 'idle_sessions', 'study_resources', 'study_sessions',
      'study_goals', 'goal_achievement_events', 'saved_reports',
      'daily_app_aggregates', 'daily_idle_aggregates', 'daily_domain_observations',
      'daily_website_usage', 'daily_youtube_usage', 'classification_rule_history',
      'study_timer_state', 'sync_queue',
    ]) {
      stores.set(name, { keyPath: 'id', indexes: new Set(), records: new Map() })
    }
    stores.get('saved_reports')!.records.set('rep-v6-1', {
      id: 'rep-v6-1',
      title: 'Legacy V6 Report',
      createdAt: '2026-11-15T10:00:00.000Z',
      deletedAt: null,
    })
  }

  const makeStoreHandle = (s: { keyPath: string; indexes: Set<string>; records: Map<string, any> }) => ({
    indexNames: { contains: (n: string) => s.indexes.has(n) },
    createIndex: (n: string) => { s.indexes.add(n) },
    count: () => {
      const req: any = { result: s.records.size }
      queueMicrotask(() => req.onsuccess?.({ target: req }))
      return req
    },
    getAll: () => {
      const req: any = { result: Array.from(s.records.values()) }
      queueMicrotask(() => req.onsuccess?.({ target: req }))
      return req
    },
    get: (k: string) => {
      const req: any = { result: s.records.get(k) }
      queueMicrotask(() => req.onsuccess?.({ target: req }))
      return req
    },
    put: (v: any) => {
      s.records.set(v.id, v)
      const req: any = { result: v.id }
      queueMicrotask(() => req.onsuccess?.({ target: req }))
      return req
    },
    add: (v: any) => {
      s.records.set(v.id, v)
      const req: any = { result: v.id }
      queueMicrotask(() => req.onsuccess?.({ target: req }))
      return req
    },
    delete: (k: string) => {
      s.records.delete(k)
      const req: any = {}
      queueMicrotask(() => req.onsuccess?.({ target: req }))
      return req
    },
  })

  const db: any = {
    version: initialOldVersion,
    objectStoreNames: { contains: (n: string) => stores.has(n) },
    createObjectStore: (n: string, opts: { keyPath: string }) => {
      const s = { keyPath: opts?.keyPath || 'id', indexes: new Set<string>(), records: new Map<string, any>() }
      stores.set(n, s)
      return makeStoreHandle(s)
    },
    transaction: (names: string | string[]) => {
      const list = Array.isArray(names) ? names : [names]
      const tx: any = {
        objectStore: (n: string) => makeStoreHandle(stores.get(n)!),
        oncomplete: null as any,
        onerror: null as any,
      }
      queueMicrotask(() => tx.oncomplete?.())
      return tx
    },
  }

  const factory: any = {
    open: (_name: string, version?: number) => {
      const req: any = { result: db, transaction: { objectStore: (n: string) => makeStoreHandle(stores.get(n)!) } }
      queueMicrotask(() => {
        const targetV = version ?? DB_VERSION
        if (db.version < targetV) {
          const oldV = db.version
          db.version = targetV
          req.onupgradeneeded?.({ oldVersion: oldV, newVersion: targetV, target: req })
        }
        req.onsuccess?.({ target: req })
      })
      return req
    },
  }
  return { factory, stores }
}

async function main() {
  assert.equal(DB_VERSION, 7)
  const { factory, stores } = createMockIdbFactory(6)
  ;(globalThis as any).indexedDB = factory
  ;(globalThis as any).window = { ...(globalThis as any).window, indexedDB: factory }

  const adapter = IndexedDbStorageAdapter.getInstance()
  ;(adapter as any).isInitialized = false
  ;(adapter as any).db = null
  await adapter.initialize()

  assert.ok(stores.has('notification_events'), 'V6->V7 upgrade must create notification_events store')
  const preserved = await adapter.getById('saved_reports', 'rep-v6-1')
  assert.equal(preserved?.title, 'Legacy V6 Report', 'V6 saved_reports must survive V6->V7 upgrade')

  await adapter.insert('notification_events' as any, {
    id: 'notif-v7-1',
    eventKey: 'study_goal:2026-12-02',
    eventType: 'study_goal',
    cycleDate: '2026-12-02',
    title: 'Goal Reached',
    body: 'Completed',
    deliveryStatus: 'delivered',
    createdAt: new Date().toISOString(),
    deliveredAt: new Date().toISOString(),
  } as any)
  const evs = await adapter.query('notification_events' as any)
  assert.equal(evs.length, 1)
  console.log('PASS [ACT-03 IDB V6->V7]: Upgraded V6->V7, preserved V6 records, persisted notification_events')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
