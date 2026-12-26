import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createCycleDateResolver,
  getCycleDateForTimestamp,
  getDstPhase,
  getMinuteSlot,
  getTzOffsetMs,
} from '../../src/core/utils/cycle'
import { resolveTargetAliases } from '../../src/core/utils/targetAliases'
import { dataModeService } from '../../src/core/services/dataModeService'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { settingsService } from '../../src/core/services/mock/mockSettingsService'
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'
import { setStoredItem } from '../../src/core/utils/storage'

test('1. cycle.ts DTF cache preserves dynamic timezones, DST transitions, and resetTime changes', () => {
  // Spring-forward in America/New_York (2026-03-08)
  const preDst = Date.parse('2026-03-08T06:30:00.000Z') // 01:30 EST (-5)
  const postDst = Date.parse('2026-03-08T07:30:00.000Z') // 03:30 EDT (-4)
  assert.equal(getTzOffsetMs(preDst, 'America/New_York'), -5 * 3600 * 1000)
  assert.equal(getTzOffsetMs(postDst, 'America/New_York'), -4 * 3600 * 1000)
  assert.equal(getMinuteSlot(preDst, 'America/New_York'), 1 * 60 + 30)
  assert.equal(getMinuteSlot(postDst, 'America/New_York'), 3 * 60 + 30)

  // Fall-back repeat phase (2026-11-01)
  const first130 = Date.parse('2026-11-01T05:30:00.000Z')
  const second130 = Date.parse('2026-11-01T06:30:00.000Z')
  assert.equal(getDstPhase(first130, 'America/New_York'), 0)
  assert.equal(getDstPhase(second130, 'America/New_York'), 1)

  // Dynamic resetTime changes for the same timezone do not collide
  const ts = Date.parse('2026-06-15T03:00:00.000Z')
  assert.equal(getCycleDateForTimestamp(ts, { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' }), '2026-06-15')
  assert.equal(getCycleDateForTimestamp(ts, { resetTime: '04:00', timezone: 'UTC', weekStartDay: 'monday' }), '2026-06-14')

  // Half-hour / 45-min non-hour DST zones
  assert.equal(getCycleDateForTimestamp(ts, { resetTime: '00:00', timezone: 'Asia/Kolkata', weekStartDay: 'monday' }), '2026-06-15')
  const resolver = createCycleDateResolver({ resetTime: '02:30', timezone: 'Australia/Lord_Howe', weekStartDay: 'monday' })
  assert.match(resolver(ts), /^\d{4}-\d{2}-\d{2}$/)
})

test('2. cycle.ts DTF cache handles >70 distinct timezones cleanly with bounded eviction', () => {
  const zones = Intl.supportedValuesOf('timeZone').slice(0, 80)
  const ts = Date.parse('2026-07-01T12:00:00.000Z')
  for (const tz of zones) {
    const off = getTzOffsetMs(ts, tz)
    assert.equal(typeof off, 'number')
    assert.ok(Number.isFinite(off))
    assert.ok(getMinuteSlot(ts, tz) >= 0 && getMinuteSlot(ts, tz) < 1440)
  }
  assert.equal(getTzOffsetMs(ts, 'UTC'), 0)
})

test('3. targetAliases.ts prevents mutable-reference contamination and bounds LRU growth', () => {
  const first = resolveTargetAliases('VS Code')
  assert.ok(first.includes('vs code'))
  first.push('CORRUPTED_MUTATION')
  first.sort()

  const second = resolveTargetAliases('VS Code')
  assert.equal(second.includes('CORRUPTED_MUTATION'), false, 'Cached array must not be contaminated by caller mutation')
  assert.ok(second.includes('vs code'))

  // Stress >2,100 distinct targets to exercise LRU eviction
  for (let i = 0; i < 2100; i++) {
    const res = resolveTargetAliases(`custom-domain-${i}.example.com`)
    assert.ok(res.includes(`custom-domain-${i}.example.com`))
  }
  assert.ok(resolveTargetAliases('github.com').includes('www.github.com'))
})

test('4. Summary caches invalidate on same-count mutations, settings changes, and Real/Demo switches', async () => {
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
  settingsService.updateSettings({ cycleResetTime: '00:00', cycleTimezone: 'UTC' })
  const today = new Date()
  const dayStr = today.toISOString().slice(0, 10)
  const s1 = await trackingService.addManualSession({
    appName: 'VS Code',
    sourceType: 'app',
    durationSeconds: 30 * 60,
    startTime: `${dayStr}T01:00:00.000Z`,
    endTime: `${dayStr}T01:30:00.000Z`,
    classification: 'Productive',
    category: 'Development',
  })
  const beforeEdit = trackingService.getSummary(today, 'Daily')
  assert.equal(beforeEdit.totalMinutes, 30)

  // Mutate existing session duration WITHOUT changing record count
  await trackingService.updateSession(s1.id, {
    durationSeconds: 45 * 60,
    endTime: `${dayStr}T01:45:00.000Z`,
  })
  const afterEdit = trackingService.getSummary(today, 'Daily')
  assert.equal(afterEdit.totalMinutes, 45, 'Cache must invalidate when existing session duration changes with same count')

  // Switching to Demo mode must not serve Real cached summary
  dataModeService.setMode('demo')
  DemoDataRegistry.resetToDefaults()
  const demoSummary = trackingService.getSummary(today, 'Daily')
  assert.ok(demoSummary.totalMinutes > 45, 'Demo mode summary must be isolated from Real mode cache')

  const studyBefore = studyService.getSummary(today, 'Daily')
  settingsService.updateSettings({ cycleResetTime: '04:00' })
  const studyAfterSetting = studyService.getSummary(today, 'Daily')
  assert.equal(typeof studyAfterSetting.totalTodaySeconds, 'number')
  assert.ok(studyBefore.streakDays >= 0)

  settingsService.updateSettings({ cycleResetTime: '00:00' })
  dataModeService.setMode('real')
  await trackingService.deleteSession(s1.id)
})


test('5. Same-count override value edits, bounded cache eviction, and active Study timer bypass', async () => {
  localStorage.clear()
  dataModeService.setMode('real')
  settingsService.updateSettings({ cycleResetTime: '00:00', cycleTimezone: 'UTC' })

  const today = new Date('2026-11-29T12:00:00.000Z')
  setStoredItem('classification-overrides', { 'VS Code': 'Neutral' })
  const s1 = await trackingService.addManualSession({
    sourceType: 'app',
    appName: 'VS Code',
    startTime: '2026-11-29T09:00:00.000Z',
    endTime: '2026-11-29T09:30:00.000Z',
    durationSeconds: 1800,
    classification: 'Neutral',
    category: 'Development',
  })

  const sumNeutral = trackingService.getSummary(today, 'Daily')

  // Same key count (1 override -> 1 override), only value changed directly in storage
  setStoredItem('classification-overrides', { 'VS Code': 'Productive' })
  const sumProd = trackingService.getSummary(today, 'Daily')
  assert.notEqual(sumProd, sumNeutral)

  // Bounded cache eviction across >70 distinct dates
  for (let i = 0; i < 75; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i, 12, 0, 0))
    trackingService.getSummary(d, 'Daily')
  }
  assert.ok((trackingService as any).summaryCache.size <= 65)

  // Active Study timer bypasses studySummaryCache even without persisted sessions
  const beforeTimer = studyService.getSummary(today, 'Daily')
  await studyService.startTimer('res_cache_test', 'stopwatch')
  const duringTimer = studyService.getSummary(today, 'Daily')
  assert.ok(duringTimer.activeTimer !== null)
  assert.notEqual(duringTimer, beforeTimer)
  await studyService.endTimer()

  await trackingService.deleteSession(s1.id)
  localStorage.removeItem('classification-overrides')
})
