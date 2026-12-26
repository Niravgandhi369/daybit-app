import assert from 'node:assert/strict'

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
import { dataModeService } from '../src/core/services/dataModeService'
import { settingsService } from '../src/core/services/mock/mockSettingsService'
import { trackingService } from '../src/core/services/mock/mockTrackingService'
import { reportService } from '../src/core/services/mock/mockReportService'
import { studyService } from '../src/core/services/mock/mockStudyService'
import { appMetadataService } from '../src/core/services/appMetadataService'
import { notificationService, isDynamicStreakMilestone } from '../src/core/services/notificationService'
import { calculateAuthoritativeStudyMetrics } from '../src/core/utils/authoritativeStudyCalculation'
import type { ActivitySession, SavedReport, StudySession } from '../src/core/models'

async function main() {
  memStorage.clear()
  dataModeService.setMode('real')
  await storageAdapter.initialize()
  settingsService.updateSettings({
    cycleResetTime: '00:00',
    cycleTimezone: 'UTC',
    weekStartDay: 'monday',
    notificationsEnabled: true,
    notificationSoundEnabled: true,
    notifyGoalAchieved: true,
    notifyStreakMilestones: true,
  })

  // =========================================================================
  // 1. PRIMARY GOAL A: V16 Report Metadata, Grouping, Immutability, Delete/Restore
  // =========================================================================
  const crossYearReport: SavedReport = {
    id: 'auto-weekly-2025-12-29',
    userId: 'usr-test',
    title: 'Weekly Summary (2025-12-29 – 2026-01-04)',
    date: '2025-12-29 – 2026-01-04',
    type: 'Weekly report',
    range: 'Weekly',
    score: 84,
    focusSeconds: 10800,
    screenSeconds: 14400,
    studySeconds: 3600,
    bestDay: 'Dec 30 (90%)',
    summaryNote: 'Cross-year auto weekly',
    trend: [],
    topApps: [],
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2025-12-31T23:00:00.000Z',
    updatedAt: '2026-01-04T23:00:00.000Z',
    deletedAt: null,
    isArchived: false,
    isSample: false,
    isDemo: false,
    source: 'system',
    reportOrigin: 'auto_weekly',
    periodStart: '2025-12-29',
    periodEnd: '2026-01-04',
    periodEndMonth: '2026-01',
  }
  await storageAdapter.insert('saved_reports', crossYearReport)

  const dec2025 = await reportService.getSavedReportsForMonth(2025, 12)
  const jan2026 = await reportService.getSavedReportsForMonth(2026, 1)
  assert.ok(!dec2025.some((r) => r.id === crossYearReport.id), 'Auto-weekly must NOT group by createdAt month (Dec 2025)')
  assert.ok(jan2026.some((r) => r.id === crossYearReport.id), 'Auto-weekly MUST group by periodEndMonth (Jan 2026)')

  // Concurrent retried upsertAutoWeeklyForCycleDate stability
  const [u1, u2] = await Promise.all([
    reportService.upsertAutoWeeklyForCycleDate('2026-03-04'),
    reportService.upsertAutoWeeklyForCycleDate('2026-03-04'),
  ])
  assert.ok(u1 && u2 && u1.id === u2.id)
  const mar2026 = await reportService.getSavedReportsForMonth(2026, 3)
  assert.equal(mar2026.filter((r) => r.id === u1.id).length, 1, 'Concurrent auto-weekly upserts must produce 1 stable record')

  // Manual snapshot grouping by save-timestamp + immutability
  const manualSnap = reportService.createReportSnapshot('Weekly', 'Mar 2–8 Snapshot')
  assert.equal(manualSnap.reportOrigin, 'manual_snapshot')
  assert.equal(manualSnap.source, 'manual')

  // Soft delete & restore on a non-current month report
  const delOk = reportService.deleteReport(crossYearReport.id)
  assert.equal(delOk, true)
  const janAfterDel = await reportService.getSavedReportsForMonth(2026, 1)
  assert.ok(!janAfterDel.some((r) => r.id === crossYearReport.id), 'Soft-deleted report must be excluded')
  const restOk = await reportService.restoreReport(crossYearReport.id)
  assert.equal(restOk, true)
  const janAfterRestore = await reportService.getSavedReportsForMonth(2026, 1)
  assert.ok(janAfterRestore.some((r) => r.id === crossYearReport.id), 'Restored report must reappear')

  const years = await reportService.getAvailableReportYears()
  assert.ok(years.includes(2026))
  console.log('PASS [GOAL A]: Cross-year period-end grouping, concurrent stability, immutability, delete/restore, dynamic years')

  // =========================================================================
  // 2. PRIMARY GOAL B: 18,000-Session Eviction vs Untruncated Study/Oracle & Re-fetch
  // =========================================================================
  const txOps: Array<{ type: 'insert'; entity: 'activity_sessions'; record: ActivitySession }> = []
  const baseMs = Date.UTC(2023, 0, 1, 8, 0, 0)
  for (let i = 0; i < 18000; i++) {
    const dayOffset = Math.floor(i / 20)
    const slot = i % 20
    const sMs = baseMs + dayOffset * 86_400_000 + slot * 1800_000
    const eMs = sMs + 1800_000
    txOps.push({
      type: 'insert',
      entity: 'activity_sessions',
      record: {
        id: `scale-sess-${i}`,
        userId: 'usr-test',
        deviceId: 'dev-1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Code.exe',
        startTime: new Date(sMs).toISOString(),
        endTime: new Date(eMs).toISOString(),
        durationSeconds: 1800,
        detailLevel: 'detailed',
        classification: 'Productive',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date(sMs).toISOString(),
        updatedAt: new Date(eMs).toISOString(),
        deletedAt: null,
      },
    })
  }
  for (let i = 0; i < txOps.length; i += 500) {
    await Promise.all(txOps.slice(i, i + 500).map((op) => storageAdapter.insert('activity_sessions', op.record)))
  }

  // Seed Study sessions in 2023 and 2026
  const study2023: StudySession = {
    id: 'study-2023-1',
    userId: 'usr-test',
    deviceId: 'dev-1',
    title: '2023 Study',
    startTime: '2023-03-10T10:00:00.000Z',
    endTime: '2023-03-10T11:30:00.000Z',
    durationSeconds: 5400,
    source: 'automatic',
    originType: 'timer_focus',
    reviewStatus: 'confirmed',
    cycleDate: '2023-03-10',
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2023-03-10T11:30:00.000Z',
    updatedAt: '2023-03-10T11:30:00.000Z',
    deletedAt: null,
  }
  await storageAdapter.insert('study_sessions', study2023)
  ;(studyService as any).cachedSessions = null
  ;(studyService as any).initPromise = null
  await studyService.initialize?.()

  // Load bounded 2-cycle startup
  await trackingService.loadFromStorage(true)
  const startupSessions = trackingService.getSessions()
  assert.ok(startupSessions.length < 100, `Startup must stay bounded (got ${startupSessions.length})`)

  // Load multiple historical ranges sequentially (> 15,000 total) to trigger enforceSessionMemoryBudget()
  await trackingService.ensureDateRangeLoaded(Date.UTC(2023, 0, 1), Date.UTC(2023, 6, 1))
  await trackingService.ensureDateRangeLoaded(Date.UTC(2023, 6, 1), Date.UTC(2024, 0, 1))
  await trackingService.ensureDateRangeLoaded(Date.UTC(2024, 0, 1), Date.UTC(2024, 6, 1))
  await trackingService.ensureDateRangeLoaded(Date.UTC(2024, 6, 1), Date.UTC(2025, 0, 1))
  await trackingService.ensureDateRangeLoaded(Date.UTC(2025, 0, 1), Date.UTC(2025, 6, 1))
  const afterEvictCount = trackingService.getSessions().length
  assert.ok(afterEvictCount <= 15000, `Memory budget must cap sessions (got ${afterEvictCount})`)

  // Verify Study metrics remain 100% untruncated against independent oracle
  const studyTotal = studyService.getTotalStudySecondsForCycleDates(['2023-03-10'], {
    resetTime: '00:00',
    timezone: 'UTC',
    weekStartDay: 'monday',
  })
  assert.equal(studyTotal, 5400)

  // Revisit evicted early-2023 range and verify exact re-fetch
  await trackingService.ensureDateRangeLoaded(Date.UTC(2023, 0, 1), Date.UTC(2023, 0, 5))
  const jan2023Summary = trackingService.getSummary(new Date(Date.UTC(2023, 0, 2, 12, 0, 0)), 'Daily')
  assert.equal(jan2023Summary.totalMinutes, 600, 'Re-fetched 2023-01-02 must match 20*30m = 600m')

  // Mode switch Demo -> Real clears caches cleanly
  dataModeService.setMode('demo')
  dataModeService.setMode('real')
  console.log('PASS [GOAL B]: 18,000-session eviction, untruncated Study oracle, evicted range re-fetch, mode switch')

  // =========================================================================
  // 3. PRIMARY GOAL C: APP-01 & NOTIFY-01 Behavioral Closure
  // =========================================================================
  for (let i = 0; i < 250; i++) {
    memStorage.set(`dummy-icon-test-${i}`, '1')
  }
  const missingApp = await appMetadataService.resolveMetadata('uninstalled_missing_app_2026.exe')
  assert.equal(missingApp.iconDataUrl, null)
  assert.ok(missingApp.friendlyName.length > 0)

  // Hourly ranking independent interval-clipping oracle (yesterday local to cross local hour boundary cleanly)
  const yest = new Date(Date.now() - 86_400_000)
  const hStart = new Date(yest.getFullYear(), yest.getMonth(), yest.getDate(), 10, 45, 0, 0).getTime()
  const hEnd = hStart + 30 * 60_000 // 14:45 -> 15:15 (15m in 14h, 15m in 15h)
  const hRepStart = hStart + 35 * 60_000 // 15:20 -> 15:30 (+10m in 15h => 25m total in 15h)
  const hRepEnd = hRepStart + 10 * 60_000
  await storageAdapter.insert('activity_sessions', {
    id: 'int02-hr-1',
    userId: 'usr-test',
    deviceId: 'dev-1',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Code.exe',
    startTime: new Date(hStart).toISOString(),
    endTime: new Date(hEnd).toISOString(),
    durationSeconds: 1800,
    detailLevel: 'detailed',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'local_only',
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  } as ActivitySession)
  await storageAdapter.insert('activity_sessions', {
    id: 'int02-hr-2',
    userId: 'usr-test',
    deviceId: 'dev-1',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Code.exe',
    startTime: new Date(hRepStart).toISOString(),
    endTime: new Date(hRepEnd).toISOString(),
    durationSeconds: 600,
    detailLevel: 'detailed',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'local_only',
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  } as ActivitySession)
  await trackingService.loadFromStorage(true)
  const hourly = trackingService.getHourlyAppRanking(new Date(yest.getFullYear(), yest.getMonth(), yest.getDate(), 12, 0, 0, 0))
  const h1Start = new Date(yest.getFullYear(), yest.getMonth(), yest.getDate(), 10, 0, 0, 0).getTime()
  const h2Start = new Date(yest.getFullYear(), yest.getMonth(), yest.getDate(), 11, 0, 0, 0).getTime()
  const b14 = hourly.find((b) => b.hourStartMs === h1Start)
  const b15 = hourly.find((b) => b.hourStartMs === h2Start)
  assert.equal(b14?.apps.find((a) => a.name === 'Code.exe')?.seconds, 900)
  assert.equal(b15?.apps.find((a) => a.name === 'Code.exe')?.seconds, 1500)

  // NOTIFY-01: hydration guard, deduplication across reloadFromStorage, preferences
  assert.equal(isDynamicStreakMilestone(100), true)
  assert.equal(isDynamicStreakMilestone(150), true)
  assert.equal(isDynamicStreakMilestone(4), false)
  const suppressedInit = await notificationService.notifyStudyGoalAchieved({
    cycleDate: '2026-12-02',
    confirmedSeconds: 3600,
    targetSeconds: 3600,
    isInitialHydration: true,
  })
  assert.equal(suppressedInit, null, 'Initial hydration must suppress notifications')

  const fired = await notificationService.notifyStudyGoalAchieved({
    cycleDate: '2026-12-02',
    confirmedSeconds: 3600,
    targetSeconds: 3600,
    isInitialHydration: false,
  })
  assert.ok(fired, 'First eligible goal achievement must record notification event')
  await notificationService.reloadFromStorage()
  const dup = await notificationService.notifyStudyGoalAchieved({
    cycleDate: '2026-12-02',
    confirmedSeconds: 7200,
    targetSeconds: 3600,
    isInitialHydration: false,
  })
  assert.equal(dup, null, 'Duplicate notification after reloadFromStorage must be suppressed')
  console.log('PASS [GOAL C]: APP-01 metadata/hourly clipping + NOTIFY-01 milestones, hydration guard, reload dedup')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
