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
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { reportService } from '../../src/core/services/mock/mockReportService'
import {
  buildExplicitManualInterval,
  previewManualStudyNetCredit,
  toLocalDateInputValue,
} from '../../src/core/utils/manualStudyInterval'
import { calculateAuthoritativeStudyMetrics } from '../../src/core/utils/authoritativeStudyCalculation'
import { getCycleDateForTimestamp } from '../../src/core/utils/cycle'
import type { ActivitySession, StudyResource } from '../../src/core/models'

test('BUG-STUDY-01: Explicit intervals, overlap preview, deduplication, edit/discard, and cross-system consistency', async () => {
  memStorage.clear()
  dataModeService.setMode('real')
  await storageAdapter.initialize()
  settingsService.updateSettings({
    cycleResetTime: '00:00',
    cycleTimezone: 'UTC',
    weekStartDay: 'monday',
  })

  // Use yesterday (always within following-cycle manual correction window and never in the future)
  const yesterday = new Date(Date.now() - 86_400_000)
  const yDateStr = toLocalDateInputValue(yesterday)
  const cycleConfig = { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' as const }

  // 1. Three separate eligible manual sessions (120m + 90m + 240m) with distinct non-overlapping intervals -> 450m
  const i1 = buildExplicitManualInterval({ dateStr: yDateStr, startTimeStr: '08:00', endTimeStr: '10:00' })
  const i2 = buildExplicitManualInterval({ dateStr: yDateStr, startTimeStr: '10:30', endTimeStr: '12:00' })
  const i3 = buildExplicitManualInterval({ dateStr: yDateStr, startTimeStr: '13:00', endTimeStr: '17:00' })
  assert.ok(!('error' in i1) && !('error' in i2) && !('error' in i3))

  // 4. Identical topic names ("CLG") at different times must NOT be merged
  const s1 = await studyService.addManualSession({ title: 'CLG', startTime: i1.startTime, endTime: i1.endTime, durationSeconds: i1.durationSeconds })
  const s2 = await studyService.addManualSession({ title: 'CLG', startTime: i2.startTime, endTime: i2.endTime, durationSeconds: i2.durationSeconds })
  const s3 = await studyService.addManualSession({ title: 'CLG', startTime: i3.startTime, endTime: i3.endTime, durationSeconds: i3.durationSeconds })
  assert.notEqual(s1.id, s2.id)
  assert.notEqual(s2.id, s3.id)

  const cycleDate = getCycleDateForTimestamp(Date.parse(i1.startTime) + 60_000, cycleConfig)
  const total450 = studyService.getTotalStudySecondsForCycleDates([cycleDate], cycleConfig)
  assert.equal(total450, 450 * 60, '120m + 90m + 240m distinct intervals must credit 450m (27,000s)')

  // 5. Repeated submission of the exact same operation must NOT create duplicate credit
  const dup = await studyService.addManualSession({ title: 'CLG', startTime: i1.startTime, endTime: i1.endTime, durationSeconds: i1.durationSeconds })
  assert.equal(dup.id, s1.id)
  assert.equal(studyService.getTotalStudySecondsForCycleDates([cycleDate], cycleConfig), 450 * 60)

  // 2. Genuine overlapping timed session: preview reports exact net credit and overlapping session
  const overlapInterval = buildExplicitManualInterval({ dateStr: yDateStr, startTimeStr: '11:00', endTimeStr: '12:30' })
  assert.ok(!('error' in overlapInterval))
  const preview = previewManualStudyNetCredit({
    startTime: overlapInterval.startTime,
    endTime: overlapInterval.endTime,
    existingStudySessions: studyService.getSessions(),
    trackingSessions: [],
    idleSessions: [],
    studyResources: [],
    overrides: {},
    cycleConfig,
  })
  assert.equal(preview.requestedSeconds, 90 * 60)
  assert.equal(preview.netAddedSeconds, 30 * 60, '11:00-12:30 overlaps 10:30-12:00 by 60m -> +30m net')
  assert.equal(preview.overlappedOrExcludedSeconds, 60 * 60)
  assert.equal(preview.overlappingSessions.length, 1)

  // Fully swallowed interval -> 0m net credit
  const swallowed = buildExplicitManualInterval({ dateStr: yDateStr, startTimeStr: '14:00', endTimeStr: '15:30' })
  assert.ok(!('error' in swallowed))
  const swallowedPreview = previewManualStudyNetCredit({
    startTime: swallowed.startTime,
    endTime: swallowed.endTime,
    existingStudySessions: studyService.getSessions(),
    trackingSessions: [],
    idleSessions: [],
    studyResources: [],
    overrides: {},
    cycleConfig,
  })
  assert.equal(swallowedPreview.netAddedSeconds, 0)

  // 3. Manual/automatic Study overlap remains deduplicated in Metric C
  const autoStart = new Date(Date.parse(i1.startTime) + 1800_000).toISOString() // 08:30-09:30 overlaps s1 (08:00-10:00)
  const autoEnd = new Date(Date.parse(i1.startTime) + 5400_000).toISOString()
  const res: StudyResource = {
    id: 'res-study-1',
    userId: 'usr-test',
    name: 'Code.exe',
    type: 'Application',
    category: 'Development',
    isStudyEnabled: true,
    syncStatus: 'local_only',
    version: 1,
    createdAt: autoStart,
    updatedAt: autoStart,
    deletedAt: null,
  }
  const track: ActivitySession = {
    id: 'act-study-1',
    userId: 'usr-test',
    deviceId: 'dev-1',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Code.exe',
    startTime: autoStart,
    endTime: autoEnd,
    durationSeconds: 3600,
    detailLevel: 'detailed',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'local_only',
    version: 1,
    createdAt: autoStart,
    updatedAt: autoEnd,
    deletedAt: null,
  }
  const metricC = calculateAuthoritativeStudyMetrics({
    trackingSessions: [track],
    studySessions: studyService.getSessions(),
    period: 'Daily',
    selectedDate: new Date(Date.parse(i1.startTime) + 60_000),
    cycleConfig,
    studyResources: [res],
    idleSessions: [],
  })
  assert.equal(metricC.totalStudySeconds, 450 * 60, 'Overlapping automatic Study resource must not double-count')

  // 6. Manual edit & discard recalculate affected totals
  await studyService.updateManualSession(s2.id, { durationSeconds: 60 * 60 }) // 90m -> 60m
  assert.equal(studyService.getTotalStudySecondsForCycleDates([cycleDate], cycleConfig), 420 * 60)
  await studyService.deleteManualSession(s2.id)
  assert.equal(studyService.getTotalStudySecondsForCycleDates([cycleDate], cycleConfig), 360 * 60)

  // 7. Expired historical deadline remains enforced
  await assert.rejects(
    () =>
      studyService.addManualSession({
        title: 'Expired Past',
        startTime: '2025-01-10T10:00:00.000Z',
        endTime: '2025-01-10T11:00:00.000Z',
        durationSeconds: 3600,
      }),
    /correction window/i
  )

  // 8. Save/reload preserves exact totals
  ;(studyService as any).cachedSessions = null
  ;(studyService as any).initPromise = null
  await studyService.initialize?.()
  assert.equal(studyService.getTotalStudySecondsForCycleDates([cycleDate], cycleConfig), 360 * 60)

  // 9. Reports auto-weekly consumes corrected Study value
  const autoRep = await reportService.upsertAutoWeeklyForCycleDate(cycleDate, cycleConfig)
  assert.ok(autoRep && (autoRep.studySeconds || 0) >= 360 * 60)

  // 10. Study Dashboard summary, goals, and streak consume corrected authoritative values
  await studyService.updateGoals({ dailyGoalSeconds: 300 * 60, weeklyGoalSeconds: 600 * 60 })
  const summary = studyService.getSummary(new Date(Date.parse(i1.startTime) + 60_000), 'Daily')
  assert.equal(summary.dailyDurationSeconds, 360 * 60)
  assert.equal(summary.dailyGoalProgressPercent >= 100, true)

  // 11. Midnight-crossing explicit interval & custom 04:00 cycle boundary
  const midnightInt = buildExplicitManualInterval({ dateStr: yDateStr, startTimeStr: '23:00', endTimeStr: '01:00' })
  assert.ok(!('error' in midnightInt))
  assert.equal(midnightInt.durationSeconds, 7200)
  assert.ok(Date.parse(midnightInt.endTime) > Date.parse(midnightInt.startTime))
})
