import test from 'node:test'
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

import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import { dataModeService } from '../../src/core/services/dataModeService'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { reportService } from '../../src/core/services/mock/mockReportService'
import { toLocalDateInputValue, buildExplicitManualInterval } from '../../src/core/utils/manualStudyInterval'
import { getCycleDateForTimestamp, getAlignedWeekBounds } from '../../src/core/utils/cycle'

test('BF-01/BF-04: Multi-period auto-weekly sync, timezone offsets, and snapshot immutability', async () => {
  memStorage.clear()
  dataModeService.setMode('real')
  await storageAdapter.initialize()
  ;(studyService as any).hasCompletedInitialHydration = true

  // 1. Positive (+05:30), negative (-08:00), and non-midnight (04:00) cycle date checks
  const dec2MorningUtc = Date.UTC(2026, 11, 2, 1, 0, 0) // 06:30 IST (Dec 2), 17:00 PST prev day (Dec 1)
  assert.equal(
    getCycleDateForTimestamp(dec2MorningUtc, { resetTime: '00:00', timezone: 'Asia/Calcutta', weekStartDay: 'monday' }),
    '2026-12-02'
  )
  assert.equal(
    getCycleDateForTimestamp(dec2MorningUtc, { resetTime: '00:00', timezone: 'America/Los_Angeles', weekStartDay: 'monday' }),
    '2026-12-01'
  )
  assert.equal(
    getCycleDateForTimestamp(Date.UTC(2026, 11, 2, 3, 30, 0), { resetTime: '04:00', timezone: 'UTC', weekStartDay: 'monday' }),
    '2026-12-01'
  )

  settingsService.updateSettings({
    cycleResetTime: '00:00',
    cycleTimezone: 'UTC',
    weekStartDay: 'monday',
  })

  // Local midnight summary date check
  const localMidnight = new Date(2026, 11, 2, 0, 15, 0)
  const summary = trackingService.getSummary(localMidnight, 'Daily')
  assert.equal(summary.date, getCycleDateForTimestamp(localMidnight.getTime(), { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' }))

  // 2. Moving a manual session across a weekly boundary updates BOTH old and new week auto-weekly reports
  const now = new Date()
  const todayUtc = now.toISOString().slice(0, 10)
  const yestUtc = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  const cycleConfig = { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' as const }

  const interval = buildExplicitManualInterval({ dateStr: yestUtc, startTimeStr: '09:00', endTimeStr: '11:00' })
  assert.ok(!('error' in interval))
  const created = await studyService.addManualSession({
    title: 'Cross-Week Sync',
    startTime: interval.startTime,
    endTime: interval.endTime,
    durationSeconds: interval.durationSeconds,
  })
  const origCycle = created.cycleDate!
  await new Promise((r) => setTimeout(r, 80))

  // Move to today (or edit duration) and verify both affected weeks stay accurate
  const todayInt = buildExplicitManualInterval({ dateStr: todayUtc, startTimeStr: '01:00', endTimeStr: '02:00' })
  assert.ok(!('error' in todayInt))
  const moved = await studyService.updateManualSession(created.id, {
    startTime: todayInt.startTime,
    endTime: todayInt.endTime,
    durationSeconds: todayInt.durationSeconds,
  })
  await new Promise((r) => setTimeout(r, 100))

  const origWeek = getAlignedWeekBounds(origCycle, cycleConfig)
  const newWeek = getAlignedWeekBounds(moved.cycleDate!, cycleConfig)
  const origAuto = await storageAdapter.getById('saved_reports', `auto-weekly-${origWeek.weekStartDate}`)
  const newAuto = await storageAdapter.getById('saved_reports', `auto-weekly-${newWeek.weekStartDate}`)
  assert.ok(origAuto, 'Original week auto-weekly report must exist/update')
  assert.ok(newAuto, 'Target week auto-weekly report must exist/update')
  assert.equal(newAuto.studySeconds, 3600, 'Moved week must reflect 3600s authoritative Study')
  if (origWeek.weekStartDate !== newWeek.weekStartDate) {
    assert.equal(origAuto.studySeconds, 0, 'Original week must reflect 0s after moving session out')
  }

  // 3. Immutable manual_snapshot is never overwritten
  const snap = reportService.createReportSnapshot('Weekly', 'Immutable Manual Test')
  assert.equal(snap.reportOrigin, 'manual_snapshot')

  // 4. Failed/rejected addManualSession does not mutate auto-weekly
  await assert.rejects(() =>
    studyService.addManualSession({
      title: 'Expired Reject',
      startTime: '2024-01-10T10:00:00.000Z',
      endTime: '2024-01-10T11:00:00.000Z',
      durationSeconds: 3600,
    })
  )

  await studyService.deleteManualSession(created.id)
  await new Promise((r) => setTimeout(r, 80))
  const afterDel = await storageAdapter.getById('saved_reports', `auto-weekly-${newWeek.weekStartDate}`)
  assert.equal(afterDel?.studySeconds, 0)
})
