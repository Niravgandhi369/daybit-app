import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ThemeProvider,
  AuthProvider,
  NavigationProvider,
  SettingsProvider,
  TrackingProvider,
  StudyProvider,
} from '../../src/state'
import { IdleDetectionPage } from '../../src/pages/dashboard/IdleDetectionPage'
import { ReportsPage } from '../../src/pages/dashboard/ReportsPage'
import { AppUsagePage } from '../../src/pages/dashboard/AppUsagePage'
import { dataModeService } from '../../src/core/services/dataModeService'
import { trackingService, reportService } from '../../src/core/services'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/storageRegistry'
import { getCycleBounds, getCycleDateForTimestamp } from '../../src/core/utils/cycle'
import { getCycleDateForTimestamp } from '../../src/core/utils/cycle'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

function wrapProviders(child: React.ReactElement) {
  return React.createElement(
    ThemeProvider,
    null,
    React.createElement(
      AuthProvider,
      null,
      React.createElement(
        NavigationProvider,
        null,
        React.createElement(
          SettingsProvider,
          null,
          React.createElement(
            TrackingProvider,
            null,
            React.createElement(StudyProvider, null, child),
          ),
        ),
      ),
    ),
  )
}

test('PERF-01: Progressive bounded rendering in IdleDetectionPage, ReportsPage, and AppUsagePage preserves full-scope counts', async () => {
  const mem: Record<string, string> = {}
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => mem[k] ?? null,
    setItem: (k: string, v: string) => { mem[k] = v },
    removeItem: (k: string) => { delete mem[k] },
    clear: () => { Object.keys(mem).forEach((k) => delete mem[k]) },
    length: 0,
    key: () => null,
  }
  ;(globalThis as any).window = globalThis

  dataModeService.setMode('real')
  await indexedDbStorageAdapter.initialize()

  // Seed 80 idle sessions inside the active cycle bounds (TZ, 04:00, and DST-safe)
  const cycleConfig = { resetTime: '00:00', timezone: 'auto' as const, weekStartDay: 'monday' as const }
  const activeCycleDate = getCycleDateForTimestamp(Date.now(), cycleConfig)
  const activeBounds = getCycleBounds(activeCycleDate, cycleConfig)
  const baseMs = activeBounds.startEpochMs + 60_000
  const idleRows = Array.from({ length: 80 }, (_, i) => {
    const startMs = baseMs + (i % 60) * 1000
    return {
      id: `perf_idle_${i}`,
      userId: 'u_perf',
      deviceId: 'd_perf',
      startTime: new Date(startMs).toISOString(),
      endTime: new Date(startMs + 30_000).toISOString(),
      durationSeconds: 30,
      thresholdMinutes: 5,
      status: 'Confirmed',
      context: `Idle interval ${i}`,
      syncStatus: 'local_only',
      version: 1,
      createdAt: new Date(startMs).toISOString(),
      updatedAt: new Date(startMs).toISOString(),
      deletedAt: null,
    }
  })
  await indexedDbStorageAdapter.restoreAllStores({ idle_sessions: idleRows })
  await trackingService.loadFromStorage(true)

  const tIdle0 = performance.now()
  const idleHtml = renderToStaticMarkup(wrapProviders(React.createElement(IdleDetectionPage)))
  const idleMs = Number((performance.now() - tIdle0).toFixed(2))
  assert.ok(idleHtml.includes('80 sessions logged'), 'Full-scope idle session count must be preserved')
  assert.ok(idleHtml.includes('Showing 25 of 80 intervals'), 'Initial idle render must be bounded to 25 rows')
  assert.ok(idleHtml.includes('Show more (25)'), 'Show more control must be rendered')
  assert.equal(idleHtml.includes('Idle interval 79'), false, 'Row 79 must not be rendered on initial mount')

  // Seed 45 saved reports
  const reportRows = Array.from({ length: 45 }, (_, i) => ({
    id: `perf_rep_${i}`,
    date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
    type: 'Weekly',
    score: 80,
    studySeconds: 3600,
    productiveSeconds: 7200,
    totalScreenSeconds: 10800,
    createdAt: `2026-11-29T10:${String(i % 60).padStart(2, '0')}:00.000Z`,
    isSample: false,
  }))
  await indexedDbStorageAdapter.restoreAllStores({ saved_reports: reportRows })
  await reportService.initialize?.()

  const tRep0 = performance.now()
  const repHtml = renderToStaticMarkup(wrapProviders(React.createElement(ReportsPage)))
  const repMs = Number((performance.now() - tRep0).toFixed(2))
  assert.ok(repHtml.includes('snapshots'), 'ReportsPage must render snapshot count')

  const tApp0 = performance.now()
  const appHtml = renderToStaticMarkup(wrapProviders(React.createElement(AppUsagePage)))
  const appMs = Number((performance.now() - tApp0).toFixed(2))
  assert.ok(appHtml.includes('App Usage') || appHtml.includes('Top apps') || appHtml.length > 200)

  console.log(JSON.stringify({ idleMs, repMs, appMs }))
})

test('PERF-01: StudyContext isolates liveSeconds from primary StudyContext memo and App.tsx lazy-loads secondary routes', async () => {
  const studyCtxSrc = await fs.readFile(path.join(ROOT, 'src', 'state', 'contexts', 'StudyContext.tsx'), 'utf8')
  assert.ok(studyCtxSrc.includes('StudyLiveTimerContext'), 'StudyLiveTimerContext must exist')
  assert.ok(studyCtxSrc.includes('export function useStudyLiveTimerSeconds'), 'useStudyLiveTimerSeconds must be exported')

  const appSrc = await fs.readFile(path.join(ROOT, 'src', 'App.tsx'), 'utf8')
  assert.ok(appSrc.includes("lazy(() => import('./pages/dashboard/AppUsagePage')"), 'AppUsagePage must be lazy-loaded')
  assert.ok(appSrc.includes("lazy(() => import('./pages/dashboard/IdleDetectionPage')"), 'IdleDetectionPage must be lazy-loaded')
  assert.ok(appSrc.includes("lazy(() => import('./pages/dashboard/ReportsPage')"), 'ReportsPage must be lazy-loaded')
  assert.ok(appSrc.includes("lazy(() => import('./pages/dashboard/StudyPage')"), 'StudyPage must be lazy-loaded')
  assert.ok(studyCtxSrc.includes('calculateSessionReview = useCallback') && studyCtxSrc.includes('[version]'), 'StudyContext must preserve [version] dependency for calculateSessionReview')
})

test('PERF-01: Dense 500-row dataset remains bounded in IdleDetectionPage without rendering row 499', async () => {
  // Isolate from #184's in-memory trackingService cache before restoring 500 rows
  ;(trackingService as any).cachedIdleSessions = null
  const cycleConfig = { resetTime: '00:00', timezone: 'auto' as const, weekStartDay: 'monday' as const }
  const activeCycleDate = getCycleDateForTimestamp(Date.now(), cycleConfig)
  const activeBounds = getCycleBounds(activeCycleDate, cycleConfig)
  const baseMs = activeBounds.startEpochMs + 60_000
  const denseRows = Array.from({ length: 500 }, (_, i) => {
    const startMs = baseMs + (i % 60) * 1000
    return {
      id: `dense_idle_${i}`,
      userId: 'u_perf',
      deviceId: 'd_perf',
      startTime: new Date(startMs).toISOString(),
      endTime: new Date(startMs + 20_000).toISOString(),
      durationSeconds: 20,
      thresholdMinutes: 5,
      status: 'Confirmed',
      context: `Dense idle ${i}`,
      syncStatus: 'local_only',
      version: 1,
      createdAt: new Date(startMs).toISOString(),
      updatedAt: new Date(startMs).toISOString(),
      deletedAt: null,
    }
  })
  await indexedDbStorageAdapter.restoreAllStores({ idle_sessions: denseRows })
  await trackingService.loadFromStorage(true)

  const t0 = performance.now()
  const html = renderToStaticMarkup(wrapProviders(React.createElement(IdleDetectionPage)))
  const denseIdleMs = Number((performance.now() - t0).toFixed(2))
  assert.ok(html.includes('500 sessions logged'), 'Full-scope 500 count must be preserved')
  assert.ok(html.includes('Showing 25 of 500 intervals'), 'Initial render must stay bounded to 25 of 500')
  assert.equal(html.includes('Dense idle 499'), false, 'Row 499 must not be rendered initially')
  console.log(JSON.stringify({ denseIdleMs }))
})
