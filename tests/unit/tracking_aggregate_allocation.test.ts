import assert from 'node:assert/strict'
import test from 'node:test'
import type { ActivitySession, DailyAppAggregate, DailyIdleAggregate, IdleSession } from '../../src/core/models'
import { dataModeService } from '../../src/core/services/dataModeService'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'
import { MockTrackingService, trackingService } from '../../src/core/services/mock/mockTrackingService'
import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import type { StorageEntityMap } from '../../src/core/services/contracts/IStorageAdapter'

test('mixed-mode history merges across a custom cycle reset with bounded timezone formatting', async (t) => {
  dataModeService.setMode('real')
  await trackingService.initialize()
  const startTime = '2026-11-21T20:00:00Z'
  const endTime = '2026-11-21T20:01:00Z'
  const cycleDate = '2026-11-22'
  const previousCycle = '2026-11-21' // 01:30 in Kolkata still belongs to the previous cycle.
  const record = {
    userId: 'test-user',
    deviceId: 'test-device',
    createdAt: startTime,
    updatedAt: startTime,
    deletedAt: null,
    syncStatus: 'local_only',
    version: 1,
  } as const
  const classification = { classification: 'Productive', category: 'Development' } as const
  const detail: ActivitySession = {
    ...record,
    ...classification,
    id: 'detail',
    appName: 'Code.exe',
    source: 'desktop_agent',
    sourceType: 'app',
    startTime,
    endTime,
    durationSeconds: 60,
    detailLevel: 'detailed',
  }
  const activity = [
    ...Array.from({ length: 40 }, (_, i) => ({ ...detail, id: 'row-' + i })),
    { ...detail, id: 'manual', appName: 'manual.exe', source: 'manual' as const },
    { ...detail, id: 'invalid', appName: 'old.exe', startTime: '' },
    { ...detail, id: 'deleted', appName: 'deleted.exe', deletedAt: endTime },
  ]
  const appAggregates: DailyAppAggregate[] = [
    { ...record, ...classification, id: 'code', appName: 'code.EXE', date: previousCycle, totalSeconds: 600 },
    { ...record, ...classification, id: 'other-date', appName: 'code.exe', date: cycleDate, totalSeconds: 120 },
    { ...record, ...classification, id: 'manual', appName: 'manual.exe', date: previousCycle, totalSeconds: 60 },
    { ...record, ...classification, id: 'invalid', appName: 'old.exe', date: previousCycle, totalSeconds: 180 },
    { ...record, ...classification, id: 'deleted', appName: 'deleted.exe', date: previousCycle, totalSeconds: 240 },
  ]
  const idleSessions: IdleSession[] = [{
    ...record,
    id: 'idle-detail',
    startTime,
    endTime,
    durationSeconds: 60,
    status: 'Auto-detected',
    thresholdMinutes: 5,
  }]
  const idleAggregates: DailyIdleAggregate[] = [
    { ...record, id: 'idle-matched', date: previousCycle, totalIdleSeconds: 500, thresholdMinutes: 5 },
    { ...record, id: 'idle-next', date: cycleDate, totalIdleSeconds: 120, thresholdMinutes: 5 },
  ]

  const fixture: Partial<{ [K in keyof StorageEntityMap]: StorageEntityMap[K][] }> = {
    activity_sessions: activity,
    idle_sessions: idleSessions,
    daily_app_aggregates: appAggregates,
    daily_idle_aggregates: idleAggregates,
  }
  t.mock.method(storageAdapter, 'query', async (entity: keyof StorageEntityMap) => fixture[entity] ?? [])
  const settings = settingsService.getSettings()
  t.mock.method(settingsService, 'getSettings', () => ({
    ...settings, cycleTimezone: 'Asia/Kolkata', cycleResetTime: '03:00',
  }))
  const service = new MockTrackingService()
  await service.initialize()

  const dateTimeFormat = Intl.DateTimeFormat
  let formatterCount = 0
  Intl.DateTimeFormat = new Proxy(dateTimeFormat, {
    apply(target, receiver, args) {
      formatterCount++
      return Reflect.apply(target, receiver, args)
    },
    construct(target, args, newTarget) {
      formatterCount++
      return Reflect.construct(target, args, newTarget)
    },
  })
  try {
    assert.deepEqual(
      service.getSessions().filter((session) => session.isSynthetic).map((session) => [session.id, session.durationSeconds]),
      [['agg_synth_other-date', 120], ['agg_synth_manual', 60], ['agg_synth_invalid', 180], ['agg_synth_deleted', 240]],
    )
    assert.deepEqual(
      service.getIdleSessions().filter((session) => session.isSynthetic).map((session) => [session.id, session.durationSeconds]),
      [['agg_synth_idle_idle-next', 120]],
    )
    assert.ok(formatterCount <= 4, 'both batches should reuse their timezone formatters')
  } finally {
    Intl.DateTimeFormat = dateTimeFormat
  }

  assert.ok(!service.getSessions({ includeDeleted: true }).some((session) => session.id === 'agg_synth_deleted'))
  const summary = service.getSummary(new Date('2026-11-22T12:00:00Z'), 'Daily')
  assert.equal(summary.totalMinutes, 2)
  assert.equal(summary.idleMinutes, 2)
})
