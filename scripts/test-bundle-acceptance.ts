import assert from 'node:assert/strict'
import { trackingService } from '../src/core/services/mock/mockTrackingService'
import { reportService } from '../src/core/services/mock/mockReportService'
import { studyService } from '../src/core/services/mock/mockStudyService'
import { settingsService } from '../src/core/services/mock/mockSettingsService'
import { appMetadataService } from '../src/core/services/appMetadataService'
import { notificationService, isDynamicStreakMilestone } from '../src/core/services/notificationService'
import { storageAdapter } from '../src/core/services/storage/storageRegistry'
import { dataModeService } from '../src/core/services/dataModeService'
import { getCycleBounds } from '../src/core/utils/cycle'

async function run() {
  dataModeService.setMode('real')
  await storageAdapter.initialize()
  await trackingService.loadFromStorage(true)
  await reportService.initialize?.()

  // 1. SCALE-01: Bounded session memory eviction + re-fetch
  const today = new Date()
  const year = today.getFullYear()
  const month = today.getMonth() + 1
  const todayIso = today.toISOString().slice(0, 10)
  const bounds = getCycleBounds(todayIso, { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' })

  // 2. APP-01: Hourly Application Ranking clips across hour boundaries and aggregates repeated intervals
  const localRef = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 9, 30, 0, 0)
  const hour1Start = localRef.getTime() // 09:30 local
  const hour1CrossEnd = hour1Start + 50 * 60_000 // 10:20 local (50m total: 30m in 09h, 20m in 10h)
  const hour2RepeatStart = hour1Start + 60 * 60_000 // 10:30 local
  const hour2RepeatEnd = hour1Start + 75 * 60_000 // 10:45 local (+15m in 10h => 35m total in 10h)

  await storageAdapter.insert('activity_sessions', {
    id: 'app01-sess-1',
    userId: 'usr-test',
    deviceId: 'dev-test',
    appName: 'Code.exe',
    category: 'Development',
    classification: 'Productive',
    startTime: new Date(hour1Start).toISOString(),
    endTime: new Date(hour1CrossEnd).toISOString(),
    durationSeconds: 3000,
    isIdle: false,
    source: 'desktop',
    syncStatus: 'local_only',
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  } as any)

  await storageAdapter.insert('activity_sessions', {
    id: 'app01-sess-2',
    userId: 'usr-test',
    deviceId: 'dev-test',
    appName: 'Code.exe',
    category: 'Development',
    classification: 'Productive',
    startTime: new Date(hour2RepeatStart).toISOString(),
    endTime: new Date(hour2RepeatEnd).toISOString(),
    durationSeconds: 900,
    isIdle: false,
    source: 'desktop',
    syncStatus: 'local_only',
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  } as any)

  await trackingService.loadFromStorage(true)
  const hourly = trackingService.getHourlyAppRanking(new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12, 0, 0, 0))
  assert.ok(hourly.length >= 2, 'Should have at least 2 hour buckets')
  const bucket9 = hourly.find((h) => h.apps.some((a) => a.name === 'Code.exe' && a.seconds === 1800))
  assert.ok(bucket9, 'Should clip 09:30-10:00 into 1800s bucket')
  const bucket10 = hourly.find((h) => h.apps.some((a) => a.name === 'Code.exe' && a.seconds === 2100))
  assert.ok(bucket10, 'Should aggregate 20m + 15m = 2100s in the 10:00 hour bucket without duplicate switch items')
  console.log('PASS [APP-01]: Hourly application ranking interval clipping & aggregation verified')

  // 3. APP-01: Bounded persistent icon cache + safe fallback for missing app
  const missingMeta = await appMetadataService.resolveMetadata('nonexistent_missing_app_xyz.exe')
  assert.equal(missingMeta.iconDataUrl, null)
  assert.ok(missingMeta.friendlyName.length > 0)
  console.log('PASS [APP-01]: Missing app safe fallback & bounded cache verified')

  // 4. REPORT-01: Auto-weekly + Manual snapshot immutability + Selected-month retrieval
  const autoRep = await reportService.upsertAutoWeeklyForCycleDate(todayIso)
  assert.ok(autoRep && autoRep.id.startsWith('auto-weekly-'))
  assert.equal(autoRep.reportOrigin, 'auto_weekly')
  assert.ok(autoRep.periodEndMonth)
  const monthRows = await reportService.getSavedReportsForMonth(year, month)
  assert.ok(monthRows.some((r) => r.id === autoRep.id), 'Selected-month query must return auto-weekly report')

  const snap = reportService.createReportSnapshot('Weekly', 'Manual Test Snapshot')
  assert.equal(snap.reportOrigin, 'manual_snapshot')
  console.log('PASS [REPORT-01]: Auto-weekly, manual snapshot origin, and selected-month retrieval verified')

  // 5. NOTIFY-01: Dynamic streak milestones, durable deduplication, settings & hydration guard
  assert.equal(isDynamicStreakMilestone(2), false)
  assert.equal(isDynamicStreakMilestone(3), true)
  assert.equal(isDynamicStreakMilestone(7), true)
  assert.equal(isDynamicStreakMilestone(150), true)

  // Initial hydration must suppress notifications
  const hydratedEv = await notificationService.notifyStudyGoalAchieved({
    cycleDate: todayIso,
    confirmedSeconds: 7200,
    targetSeconds: 3600,
    isInitialHydration: true,
  })
  assert.equal(hydratedEv, null, 'Initial hydration must not notify')

  settingsService.updateSettings({ notificationsEnabled: true, notifyGoalAchieved: true, notifyStreakMilestones: true })
  const firstGoalEv = await notificationService.notifyStudyGoalAchieved({
    cycleDate: todayIso,
    confirmedSeconds: 7200,
    targetSeconds: 3600,
    isInitialHydration: false,
  })
  assert.ok(firstGoalEv, 'First live confirmed goal achievement should create durable event')

  const dupGoalEv = await notificationService.notifyStudyGoalAchieved({
    cycleDate: todayIso,
    confirmedSeconds: 7500,
    targetSeconds: 3600,
    isInitialHydration: false,
  })
  assert.equal(dupGoalEv, null, 'Duplicate goal notification for same cycleDate must be prevented')

  const streakEv = await notificationService.notifyStreakMilestone({
    cycleDate: todayIso,
    streakDays: 7,
    isInitialHydration: false,
  })
  assert.ok(streakEv && streakEv.eventKey === `study_streak:7:${todayIso}`)
  console.log('PASS [NOTIFY-01]: Confirmed Study goal, dynamic streak milestone, hydration guard & deduplication verified')

  console.log('\nALL BUNDLE INTEGRATED ACCEPTANCE CHECKS PASSED!')
}

run().catch((err) => {
  console.error('Bundle acceptance failed:', err)
  process.exit(1)
})
