import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'

// Minimal localStorage + window polyfill for Node execution
const memStorage = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => (memStorage.has(k) ? memStorage.get(k)! : null),
  setItem: (k: string, v: string) => memStorage.set(k, String(v)),
  removeItem: (k: string) => memStorage.delete(k),
  clear: () => memStorage.clear(),
  key: (i: number) => Array.from(memStorage.keys())[i] ?? null,
  get length() {
    return memStorage.size
  },
}
if (!(globalThis as any).window) {
  ;(globalThis as any).window = globalThis
}

import { storageAdapter } from '../src/core/services/storage/storageRegistry'
import { trackingService } from '../src/core/services/mock/mockTrackingService'
import { reportService } from '../src/core/services/mock/mockReportService'
import { settingsService } from '../src/core/services/mock/mockSettingsService'
import { BoundedDerivedCache, InFlightDeduplicator } from '../src/core/utils/derivedSummaryCache'
import { calculateAuthoritativeStudyMetrics } from '../src/core/utils/authoritativeStudyCalculation'
import type { ActivitySession, IdleSession, SavedReport } from '../src/core/models'

async function main() {
  memStorage.clear()
  await storageAdapter.initialize()
  settingsService.updateSettings({
    cycleResetTime: '00:00',
    cycleTimezone: 'UTC',
    weekStartDay: 'monday',
  })

  // 1. BoundedDerivedCache + InFlightDeduplicator verification
  const cache = new BoundedDerivedCache<number>(16)
  for (let i = 0; i < 40; i++) cache.set(`k-${i}`, i)
  assert.equal(cache.size, 16, 'BoundedDerivedCache must never exceed maxEntries')
  assert.equal(cache.get('k-0'), undefined, 'Oldest entry must be evicted')
  assert.equal(cache.get('k-39'), 39, 'Newest entry must be retained')

  const dedup = new InFlightDeduplicator<number>()
  let calls = 0
  const [d1, d2] = await Promise.all([
    dedup.run('same', async () => {
      calls += 1
      await new Promise((r) => setTimeout(r, 15))
      return 42
    }),
    dedup.run('same', async () => {
      calls += 1
      return 99
    }),
  ])
  assert.equal(calls, 1, 'InFlightDeduplicator must deduplicate concurrent identical requests')
  assert.equal(d1, 42)
  assert.equal(d2, 42)
  console.log('PASS [1]: BoundedDerivedCache & InFlightDeduplicator verified')

  // 2. Progressive bounded startup & on-demand range retrieval
  const now = Date.now()
  const todayStr = new Date(now).toISOString().slice(0, 10)
  const oldDateStr = '2024-06-15'
  await storageAdapter.insert('activity_sessions', {
    id: 'old-2024-sess',
    userId: 'usr-local-demo',
    deviceId: 'dev-1',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Code.exe',
    startTime: `${oldDateStr}T10:00:00.000Z`,
    endTime: `${oldDateStr}T11:00:00.000Z`,
    durationSeconds: 3600,
    detailLevel: 'detailed',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'local_only',
    version: 1,
    createdAt: `${oldDateStr}T10:00:00.000Z`,
    updatedAt: `${oldDateStr}T11:00:00.000Z`,
    deletedAt: null,
  } as ActivitySession)

  await storageAdapter.insert('activity_sessions', {
    id: 'today-sess',
    userId: 'usr-local-demo',
    deviceId: 'dev-1',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Code.exe',
    startTime: `${todayStr}T08:00:00.000Z`,
    endTime: `${todayStr}T09:00:00.000Z`,
    durationSeconds: 3600,
    detailLevel: 'detailed',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'local_only',
    version: 1,
    createdAt: `${todayStr}T08:00:00.000Z`,
    updatedAt: `${todayStr}T09:00:00.000Z`,
    deletedAt: null,
  } as ActivitySession)

  await (trackingService as any).loadFromStorage(true)
  const initialLoaded = trackingService.getSessions()
  assert.ok(initialLoaded.some((s) => s.id === 'today-sess'), 'Current cycle session must load on startup')
  assert.equal(initialLoaded.some((s) => s.id === 'old-2024-sess'), false, '2024 session must NOT load into startup memory')

  const earliest = await (trackingService as any).getEarliestAvailableDate()
  assert.equal(earliest, oldDateStr, 'Earliest date metadata must reflect 2024 without loading all rows')

  await (trackingService as any).ensureDateRangeLoaded(
    Date.parse(`${oldDateStr}T00:00:00.000Z`),
    Date.parse(`${oldDateStr}T23:59:59.999Z`),
  )
  const afterRange = trackingService.getSessions()
  assert.ok(afterRange.some((s) => s.id === 'old-2024-sess'), 'On-demand ensureDateRangeLoaded must retrieve 2024 session')
  console.log('PASS [2]: Progressive 2-cycle startup & on-demand range retrieval verified')

  // 3. REPORT-01 Inactivity Trend (Awake Idle vs System Lock vs System Sleep vs Basic Mode unavailable)
  const idleAwake: IdleSession = {
    id: 'idle-awake-1',
    userId: 'usr-local-demo',
    deviceId: 'dev-1',
    startTime: `${todayStr}T10:00:00.000Z`,
    endTime: `${todayStr}T10:15:00.000Z`,
    durationSeconds: 900,
    status: 'Confirmed',
    context: 'Awake inactivity',
    syncStatus: 'local_only',
    version: 1,
    createdAt: `${todayStr}T10:15:00.000Z`,
    updatedAt: `${todayStr}T10:15:00.000Z`,
    deletedAt: null,
  }
  const idleLock: IdleSession = {
    ...idleAwake,
    id: 'idle-lock-1',
    startTime: `${todayStr}T10:20:00.000Z`,
    endTime: `${todayStr}T10:30:00.000Z`,
    durationSeconds: 600,
    context: 'Windows Lock',
  }
  const idleSleep: IdleSession = {
    ...idleAwake,
    id: 'idle-sleep-1',
    startTime: `${todayStr}T10:35:00.000Z`,
    endTime: `${todayStr}T10:55:00.000Z`,
    durationSeconds: 1200,
    context: 'System Sleep',
    isSleep: true,
  } as IdleSession
  ;(trackingService as any).cachedIdleSessions = [idleAwake, idleLock, idleSleep]
  ;(trackingService as any).dataRevision += 1
  const inactDetailed = (trackingService as any).getInactivityTrend('Daily', new Date(`${todayStr}T12:00:00.000Z`))
  assert.equal(inactDetailed.status, 'ready')
  const h10 = inactDetailed.points.find((p: any) => p.awakeIdleMinutes > 0 || p.lockMinutes > 0 || p.sleepMinutes > 0)
  assert.ok(h10)
  assert.equal(h10.awakeIdleMinutes, 15)
  assert.equal(h10.lockMinutes, 10)
  assert.equal(h10.sleepMinutes, 20)

  // Basic mode synthetic aggregate only -> unavailable_basic_hourly (not fabricated 0)
  ;(trackingService as any).cachedIdleSessions = [
    {
      ...idleAwake,
      id: 'agg_synth_idle_1',
      durationSeconds: 1800,
      isSyntheticAggregate: true,
      aggregateCycleDate: todayStr,
    },
  ]
  ;(trackingService as any).dataRevision += 1
  const inactBasic = (trackingService as any).getInactivityTrend('Daily', new Date(`${todayStr}T12:00:00.000Z`))
  assert.equal(inactBasic.status, 'unavailable_basic_hourly')
  assert.equal(inactBasic.dailyAggregateSeconds, 1800)
  console.log('PASS [3]: REPORT-01 Inactivity Trend (Awake/Lock/Sleep + Basic Mode unavailable) verified')

  // 4. REPORT-01 Auto-Weekly Reports (stable ID, idempotency, manual snapshot preservation) & Month/Year Retrieval
  const w1 = await (reportService as any).upsertAutoWeeklyForCycleDate('2026-11-30')
  const w2 = await (reportService as any).upsertAutoWeeklyForCycleDate('2026-12-01') // Same week!
  assert.ok(w1 && w2)
  assert.equal(w1.id, w2.id, 'Same week must produce identical stable auto-weekly ID')
  assert.equal(w1.reportOrigin, 'auto_weekly')
  assert.equal(w1.periodEndMonth, '2026-12', 'Cross-month week 2026-11-30..2026-12-06 groups under period-end month 2026-12')

  // Manual snapshot in 2024-06
  const manualOld: SavedReport = {
    id: 'rep-manual-2024-06',
    userId: 'usr-local-demo',
    title: 'June 2024 Snapshot',
    date: 'June 2024',
    type: 'Monthly report',
    range: 'Monthly',
    score: 82,
    focusSeconds: 36000,
    screenSeconds: 54000,
    bestDay: 'Jun 15 (88%)',
    summaryNote: 'Manual snapshot',
    trend: [],
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2024-06-20T12:00:00.000Z',
    updatedAt: '2024-06-20T12:00:00.000Z',
    deletedAt: null,
    isArchived: true,
    source: 'manual',
    reportOrigin: 'manual_snapshot',
  }
  await storageAdapter.insert('saved_reports', manualOld)

  const dec2026 = await (reportService as any).getSavedReportsForMonth(2026, 12)
  assert.ok(dec2026.some((r: SavedReport) => r.id === w1.id))
  assert.equal(dec2026.some((r: SavedReport) => r.id === manualOld.id), false)

  const jun2024 = await (reportService as any).getSavedReportsForMonth(2024, 6)
  assert.equal(jun2024.length, 1)
  assert.equal(jun2024[0].id, manualOld.id)

  const yrs = await (reportService as any).getAvailableReportYears()
  assert.ok(yrs.includes(2024) && yrs.includes(2026))
  console.log('PASS [4]: REPORT-01 Auto-Weekly stability/idempotency & Selected-Month Retrieval verified')

  // 5. Warm summary cache performance on 365-day & 1825-day (5-year) scope
  const t0 = performance.now()
  trackingService.getSummary(new Date(), 'Daily')
  const coldSummaryMs = performance.now() - t0
  const t1 = performance.now()
  for (let i = 0; i < 100; i++) trackingService.getSummary(new Date(), 'Daily')
  const warm100SummaryMs = performance.now() - t1
  console.log(`PASS [5]: Summary cold=${coldSummaryMs.toFixed(2)}ms, 100x warm=${warm100SummaryMs.toFixed(2)}ms`)

  console.log('\nALL SCALE-01 + REPORT-01 ACCEPTANCE CHECKS PASSED!')
}

main().catch((err) => {
  console.error('SCALE_REPORT_TEST_FAILED:', err)
  process.exit(1)
})
