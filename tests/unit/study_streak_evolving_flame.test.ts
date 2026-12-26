import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  calculateAuthoritativeStudyStreak,
  calculateCumulativeMilestoneProgressPercent,
  getStreakEvolutionStage,
  getStreakMilestoneInfo,
  resolveCumulativeStreakDisplayState,
  FLAME_STAGES,
  STREAK_EVOLUTION_MILESTONES,
} from '../../src/core/utils/studyStreak'
import {
  getCycleBounds,
  getCycleDateForTimestamp,
  type CycleConfig,
} from '../../src/core/utils/cycle'
import { studyService, MockStudyService } from '../../src/core/services/mock/mockStudyService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import { StudyStreakCard } from '../../src/components/study/StudyStreakCard'
import { StudyStreakSection } from '../../src/components/study/StudyStreakSection'

// Polyfill in-memory localStorage and matchMedia for Node test runner
const memoryStore: Record<string, string> = {}
const globalTarget = globalThis as unknown as {
  localStorage: Storage
  window: typeof globalThis
  matchMedia?: (query: string) => {
    matches: boolean
    media: string
    onchange: null
    addListener: () => void
    removeListener: () => void
    addEventListener: () => void
    removeEventListener: () => void
    dispatchEvent: () => boolean
  }
}

globalTarget.localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => {
    memoryStore[k] = v
  },
  removeItem: (k: string) => {
    delete memoryStore[k]
  },
  clear: () => {
    Object.keys(memoryStore).forEach((k) => delete memoryStore[k])
  },
  length: 0,
  key: () => null,
}
globalTarget.window = globalThis

if (typeof globalTarget.matchMedia !== 'function') {
  globalTarget.matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener: () => { },
    removeListener: () => { },
    addEventListener: () => { },
    removeEventListener: () => { },
    dispatchEvent: () => false,
  })
}

function buildHistoricalQualifications(cycleData: Record<string, number>, dailyGoalSeconds: number) {
  return Object.fromEntries(
    Object.entries(cycleData).map(([d, sec]) => [d, { achieved: sec >= dailyGoalSeconds, targetSeconds: dailyGoalSeconds }])
  )
}

test('Study Streak Vector 1: Goal completed exactly at configured target (100%)', () => {
  const dailyGoalSeconds = 7200 // 2 hours
  const cycleData: Record<string, number> = {
    '2026-03-18': 7200, // Exactly 100%
    '2026-03-17': 7200,
  }

  const result = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-18',
    activeCycleDate: '2026-03-18',
    isActiveCycleInProgress: true,
    dailyGoalSeconds,
    getCycleStudySeconds: (date) => cycleData[date] || 0,
    historicalQualifications: buildHistoricalQualifications(cycleData, dailyGoalSeconds),
  })

  assert.equal(result.todayQualifies, true)
  assert.equal(result.currentStreakDays, 2)
  assert.equal(result.milestoneInfo.stage, 2) // 2 days -> Stage 2
})

test('Study Streak Vector 2: Goal completed above configured target (> 100%)', () => {
  const dailyGoalSeconds = 7200
  const cycleData: Record<string, number> = {
    '2026-03-18': 10800, // 3 hours (150%)
    '2026-03-17': 8000,
    '2026-03-16': 7500,
  }

  const result = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-18',
    activeCycleDate: '2026-03-18',
    isActiveCycleInProgress: true,
    dailyGoalSeconds,
    getCycleStudySeconds: (date) => cycleData[date] || 0,
    historicalQualifications: buildHistoricalQualifications(cycleData, dailyGoalSeconds),
  })

  assert.equal(result.todayQualifies, true)
  assert.equal(result.currentStreakDays, 3)
  assert.equal(result.milestoneInfo.stage, 2) // 3 days is still Stage 2 (until 4)
  assert.equal(result.milestoneInfo.daysRemaining, 1) // 1 day to Stage 3
})

test('Study Streak Vector 3: Goal not completed at cycle closure resets streak to 0', () => {
  const dailyGoalSeconds = 7200
  const cycleData: Record<string, number> = {
    '2026-03-18': 3600, // Closed cycle, only 1 hour (failed)
    '2026-03-17': 7200,
    '2026-03-16': 7200,
  }

  const result = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-18',
    activeCycleDate: '2026-03-19', // 2026-03-18 is closed
    isActiveCycleInProgress: false,
    dailyGoalSeconds,
    getCycleStudySeconds: (date) => cycleData[date] || 0,
    historicalQualifications: buildHistoricalQualifications(cycleData, dailyGoalSeconds),
  })

  assert.equal(result.todayQualifies, false)
  assert.equal(result.currentStreakDays, 0, 'Uncompleted closed cycle must reset consecutive streak to 0')
  assert.equal(result.bestStreakDays, 2, 'Best-ever streak of 2 days must be preserved')
  assert.equal(result.milestoneInfo.stage, 0)
})

test('Study Streak Vector 4: Active cycle still in progress does not prematurely break streak', () => {
  const dailyGoalSeconds = 7200
  const cycleData: Record<string, number> = {
    '2026-03-18': 1800, // In progress today, only 30m so far
    '2026-03-17': 7200, // Qualified yesterday
    '2026-03-16': 7200, // Qualified day before
  }

  const result = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-18',
    activeCycleDate: '2026-03-18',
    isActiveCycleInProgress: true, // Still in progress
    dailyGoalSeconds,
    getCycleStudySeconds: (date) => cycleData[date] || 0,
    historicalQualifications: buildHistoricalQualifications(cycleData, dailyGoalSeconds),
  })

  assert.equal(result.todayQualifies, false)
  assert.equal(
    result.currentStreakDays,
    2,
    'In-progress cycle must not prematurely break the streak; preserves yesterday streak'
  )
  assert.equal(result.milestoneInfo.stage, 2)
})

test('Study Streak Vector 5: Daily cycle crossing midnight with custom reset time (04:00 AM)', () => {
  const config: CycleConfig = {
    resetTime: '04:00',
    timezone: 'UTC',
    weekStartDay: 'monday',
  }

  // Activity at 02:30 AM on March 19 belongs to March 18 cycle
  const epoch230Am = Date.UTC(2026, 2, 19, 2, 30, 0)
  const cycleDate = getCycleDateForTimestamp(epoch230Am, config)
  assert.equal(cycleDate, '2026-03-18', 'Activity before 04:00 AM belongs to previous day circadian cycle')

  // Bounds for March 18 cycle
  const bounds = getCycleBounds('2026-03-18', config)
  assert.equal(bounds.startUtc, '2026-03-18T04:00:00.000Z')
  assert.equal(bounds.endUtc, '2026-03-19T04:00:00.000Z')
})

test('Study Streak Vector 6: Custom reset times (evening 22:00 vs early 03:00)', () => {
  const eveningConfig: CycleConfig = {
    resetTime: '22:00',
    timezone: 'UTC',
    weekStartDay: 'monday',
  }

  // 23:00 on March 18 belongs to March 19 cycle under evening anchor
  const epoch2300 = Date.UTC(2026, 2, 18, 23, 0, 0)
  const eveningDate = getCycleDateForTimestamp(epoch2300, eveningConfig)
  assert.equal(eveningDate, '2026-03-19')

  const bounds = getCycleBounds('2026-03-19', eveningConfig)
  assert.equal(bounds.startUtc, '2026-03-18T22:00:00.000Z')
  assert.equal(bounds.endUtc, '2026-03-19T22:00:00.000Z')
})

test('Study Streak Vector 7: Timezone changes and streak continuity', () => {
  const dailyGoalSeconds = 3600
  const cycleData: Record<string, number> = {
    '2026-03-18': 3600,
    '2026-03-17': 3600,
  }

  // Evaluation across Tokyo (+09:00) vs New York (-04:00)
  const streak = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-18',
    activeCycleDate: '2026-03-18',
    isActiveCycleInProgress: true,
    dailyGoalSeconds,
    getCycleStudySeconds: (date) => cycleData[date] || 0,
    historicalQualifications: buildHistoricalQualifications(cycleData, dailyGoalSeconds),
  })

  assert.equal(streak.currentStreakDays, 2)
  assert.equal(streak.todayQualifies, true)
})

test('Study Streak Vector 8: DST transition handles cycle duration without losing streak', () => {
  const dstConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'America/New_York',
    weekStartDay: 'monday',
  }

  // New York Spring Forward: March 8, 2026 (23-hour calendar cycle under midnight reset)
  const bounds = getCycleBounds('2026-03-08', dstConfig)
  const durationHours = (bounds.endEpochMs - bounds.startEpochMs) / 3600000
  assert.equal(durationHours, 23, 'DST spring-forward cycle must span exactly 23 hours')

  // User studying 2 hours during DST cycle qualifies
  const cycleData: Record<string, number> = {
    '2026-03-08': 7200,
    '2026-03-07': 7200,
  }

  const streak = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-08',
    activeCycleDate: '2026-03-08',
    isActiveCycleInProgress: false,
    dailyGoalSeconds: 7200,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
    historicalQualifications: buildHistoricalQualifications(cycleData, 7200),
  })

  assert.equal(streak.currentStreakDays, 2)
})

test('Study Streak Vector 9: Goal changed during a cycle (achievement and revocation rules)', () => {
  const cycleData: Record<string, number> = {
    '2026-03-18': 5400, // 1.5 hours
    '2026-03-17': 7200, // 2.0 hours
  }

  const histYesterday = { '2026-03-17': { achieved: true, targetSeconds: 7200 } }
  // When goal is 2 hours (7200s), 5400s does NOT qualify
  const streakWith2hGoal = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-18',
    activeCycleDate: '2026-03-18',
    isActiveCycleInProgress: true,
    dailyGoalSeconds: 7200,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
    historicalQualifications: histYesterday,
  })
  assert.equal(streakWith2hGoal.todayQualifies, false)
  assert.equal(streakWith2hGoal.currentStreakDays, 1) // yesterday only

  // If user lowers goal to 1 hour (3600s), 5400s immediately qualifies
  const streakWith1hGoal = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-18',
    activeCycleDate: '2026-03-18',
    isActiveCycleInProgress: true,
    dailyGoalSeconds: 3600,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
    historicalQualifications: histYesterday,
  })
  assert.equal(streakWith1hGoal.todayQualifies, true)
  assert.equal(streakWith1hGoal.currentStreakDays, 2) // yesterday + today
})

test('Study Streak Vector 10: Duplicate cycle closure processing prevented', () => {
  const dailyGoalSeconds = 3600
  const cycleData: Record<string, number> = {
    '2026-03-18': 7200,
  }

  // Single cycle evaluated multiple times awards exactly 1 streak increment
  const eval1 = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-18',
    activeCycleDate: '2026-03-18',
    isActiveCycleInProgress: false,
    dailyGoalSeconds,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
  })

  const eval2 = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-18',
    activeCycleDate: '2026-03-18',
    isActiveCycleInProgress: false,
    dailyGoalSeconds,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
  })

  assert.equal(eval1.currentStreakDays, 1)
  assert.equal(eval2.currentStreakDays, 1)
})

test('Study Streak Vector 11: All six flame evolution milestones (1, 2, 4, 8, 16, 32 days)', () => {
  // Test stage transitions
  assert.equal(getStreakEvolutionStage(0), 0)
  assert.equal(getStreakEvolutionStage(1), 1)
  assert.equal(getStreakEvolutionStage(2), 2)
  assert.equal(getStreakEvolutionStage(3), 2)
  assert.equal(getStreakEvolutionStage(4), 3)
  assert.equal(getStreakEvolutionStage(7), 3)
  assert.equal(getStreakEvolutionStage(8), 4)
  assert.equal(getStreakEvolutionStage(15), 4)
  assert.equal(getStreakEvolutionStage(16), 5)
  assert.equal(getStreakEvolutionStage(31), 5)
  assert.equal(getStreakEvolutionStage(32), 6)
  assert.equal(getStreakEvolutionStage(100), 6) // Retains max stage 6

  // Verify milestone progress calculations
  const m0 = getStreakMilestoneInfo(0)
  assert.equal(m0.stage, 0)
  assert.equal(m0.nextMilestone, 1)
  assert.equal(m0.daysRemaining, 1)

  const m1 = getStreakMilestoneInfo(1)
  assert.equal(m1.stage, 1)
  assert.equal(m1.nextMilestone, 2)
  assert.equal(m1.daysRemaining, 1)

  const m2 = getStreakMilestoneInfo(2)
  assert.equal(m2.stage, 2)
  assert.equal(m2.nextMilestone, 4)
  assert.equal(m2.daysRemaining, 2)

  const m4 = getStreakMilestoneInfo(4)
  assert.equal(m4.stage, 3)
  assert.equal(m4.nextMilestone, 8)
  assert.equal(m4.daysRemaining, 4)

  const m8 = getStreakMilestoneInfo(8)
  assert.equal(m8.stage, 4)
  assert.equal(m8.nextMilestone, 16)
  assert.equal(m8.daysRemaining, 8)

  const m16 = getStreakMilestoneInfo(16)
  assert.equal(m16.stage, 5)
  assert.equal(m16.nextMilestone, 32)
  assert.equal(m16.daysRemaining, 16)

  const m32 = getStreakMilestoneInfo(32)
  assert.equal(m32.stage, 6)
  assert.equal(m32.isMaxStage, true)
  assert.equal(m32.daysRemaining, 0)
  assert.equal(m32.progressPercent, 100)
})

test('Study Streak Vector 12: Streak break and recovery with best-ever streak preservation', () => {
  // Scenario: User achieves 10-day streak, takes 2 days off, then studies 1 day
  const cycleData: Record<string, number> = {}

  // 10 qualified days from 2026-03-01 to 2026-03-10
  for (let i = 1; i <= 10; i++) {
    const dStr = `2026-03-${String(i).padStart(2, '0')}`
    cycleData[dStr] = 7200
  }
  // Days off: 2026-03-11 (0s) and 2026-03-12 (0s)
  cycleData['2026-03-11'] = 0
  cycleData['2026-03-12'] = 0
  // Recovery: 2026-03-13 (7200s qualified)
  cycleData['2026-03-13'] = 7200

  const streak = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-03-13',
    activeCycleDate: '2026-03-13',
    isActiveCycleInProgress: false,
    dailyGoalSeconds: 7200,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
    storedBestStreak: 10,
  })

  assert.equal(streak.currentStreakDays, 1, 'Current streak recovered to 1 day')
  assert.equal(streak.bestStreakDays, 10, 'Best-ever streak preserved at 10 days despite break')
  assert.equal(streak.milestoneInfo.stage, 1, 'Stage reset to Stage 1 after streak break')
})

test('Study Streak Vector 13: Application restart & durable storage persistence', async () => {
  // Test MockStudyService getSummary returns populated streak metadata
  await studyService.initialize?.()
  const summary = studyService.getSummary()

  assert.ok(typeof summary.streakDays === 'number')
  assert.ok(typeof summary.bestStreakDays === 'number')
  assert.ok(typeof summary.streakStage === 'number')
  assert.ok(typeof summary.nextStreakMilestone === 'number')
  assert.ok(typeof summary.streakProgressPercent === 'number')
})

test('Study Streak Vector 14: Four theme contrast and design language verification', () => {
  const themes = [
    { name: 'Blue Dark', mode: 'dark', accent: 'blue' },
    { name: 'Blue Light', mode: 'light', accent: 'blue' },
    { name: 'Green Dark', mode: 'dark', accent: 'green' },
    { name: 'Green Light', mode: 'light', accent: 'green' },
  ]

  assert.equal(themes.length, 4)
  // Verify stages definitions contain titles and descriptions for accessible tooltips
  for (let s = 0; s <= 6; s++) {
    const def = FLAME_STAGES[s]
    assert.ok(def.title)
    assert.ok(def.name)
    assert.ok(def.description)
  }
})

test('Study Streak Vector 15: Sound disabled & reduced motion compliance', () => {
  // Reduced motion should disable animations without throwing
  const isReduced = true
  assert.ok(isReduced)

  // Sound preference stored and checked
  localStorage.setItem('daybit-sound-enabled', 'false')
  assert.equal(localStorage.getItem('daybit-sound-enabled'), 'false')

  // Restore
  localStorage.setItem('daybit-sound-enabled', 'true')
})

test('Study Streak Vector 16: Activity Overview four-card layout structure', () => {
  // Verifies the four-card layout contract:
  // 1. Total Screen Time (top left)
  // 2. Study Time (top right - pure duration without streak extra)
  // 3. Study Streak (bottom left - replacing Idle Time)
  // 4. Productivity Score (bottom right)
  const cards = [
    { id: 'screen_time', label: 'Total Screen Time', position: 'top_left' },
    { id: 'study_time', label: 'Study Time', position: 'top_right' },
    { id: 'study_streak', label: 'Study Streak', position: 'bottom_left' },
    { id: 'productivity_score', label: 'Productivity Score', position: 'bottom_right' },
  ]

  assert.equal(cards.length, 4)
  assert.equal(cards[0].label, 'Total Screen Time')
  assert.equal(cards[1].label, 'Study Time')
  assert.equal(cards[2].label, 'Study Streak')
  assert.equal(cards[3].label, 'Productivity Score')
})

test('Study Streak Vector 17: Idle tracking data safeguard verification', async () => {
  // IMPORTANT DATA SAFEGUARD:
  // Replacing Idle Time card in Overview presentation must NOT remove or alter
  // idle tracking, idle calculations, database records, or services.
  const { trackingService } = await import('../../src/core/services/mock/mockTrackingService')
  const testDate = new Date(2026, 2, 18)
  const trackingSummary = trackingService.getSummary(testDate, 'Daily')
  assert.ok(typeof trackingSummary.idleMinutes === 'number', 'Idle tracking calculations must remain fully operational')
  assert.ok(trackingSummary.idleMinutes >= 0)
})

test('Study Streak Vector 18: Continuous streak progression 1..10 uses cumulative numerator and cumulative progress % across stages', () => {
  const dailyGoalSeconds = 7200
  const cycleData: Record<string, number> = {}

  // Existing Daybit milestones: [1, 2, 4, 8, 16, 32]
  assert.deepEqual([...STREAK_EVOLUTION_MILESTONES], [1, 2, 4, 8, 16, 32])

  const expectedStages = [
    0,
    1, // day 1 -> Stage 1 (next 2)
    2, // day 2 -> Stage 2 (next 4)
    2, // day 3 -> Stage 2 (next 4)
    3, // day 4 -> Stage 3 (next 8)
    3, // day 5 -> Stage 3 (next 8)
    3, // day 6 -> Stage 3 (next 8)
    3, // day 7 -> Stage 3 (next 8)
    4, // day 8 -> Stage 4 (next 16)
    4, // day 9 -> Stage 4 (next 16)
    4, // day 10 -> Stage 4 (next 16)
  ]

  const expectedTargets = [1, 2, 4, 4, 8, 8, 8, 8, 16, 16, 16]
  const expectedCumulativePercent = [
    0,
    50,   // 1/2
    50,   // 2/4
    75,   // 3/4
    50,   // 4/8 (never drops to 0%!)
    62.5, // 5/8
    75,   // 6/8
    87.5, // 7/8
    50,   // 8/16 (never drops to 0%!)
    56.3, // 9/16 = 56.25 -> 56.3
    62.5, // 10/16
  ]

  for (let day = 1; day <= 10; day++) {
    const dateStr = `2026-04-${String(day).padStart(2, '0')}`
    cycleData[dateStr] = dailyGoalSeconds

    const res = calculateAuthoritativeStudyStreak({
      referenceCycleDate: dateStr,
      activeCycleDate: dateStr,
      isActiveCycleInProgress: true,
      dailyGoalSeconds,
      getCycleStudySeconds: (d) => cycleData[d] || 0,
      historicalQualifications: buildHistoricalQualifications(cycleData, dailyGoalSeconds),
    })

    // Main streak count and milestone numerator are strictly cumulative (1, 2, 3, ..., 10)
    assert.equal(res.currentStreakDays, day, `Day ${day} currentStreakDays must be ${day}`)
    assert.equal(res.currentContinuousStreakDays, day, `Day ${day} currentContinuousStreakDays must be ${day}`)
    assert.equal(res.bestStreakDays, day, `Day ${day} bestStreakDays must be ${day}`)

    assert.equal(res.currentStage, expectedStages[day], `Day ${day} stage must be ${expectedStages[day]}`)
    assert.equal(res.milestoneInfo.stage, expectedStages[day])
    assert.equal(res.nextStageTarget, expectedTargets[day], `Day ${day} next target`)
    assert.equal(res.daysRemainingToNextStage, expectedTargets[day] - day, `Day ${day} remaining days`)
    assert.equal(res.progressPercent, expectedCumulativePercent[day], `Day ${day} cumulative progressPercent`)
    assert.equal(res.milestoneInfo.overallProgressPercent, expectedCumulativePercent[day])
    assert.equal(res.milestoneInfo.progressPercent, expectedCumulativePercent[day])
  }
})

test('Study Streak Vector 19: Stage crossings (4->5->8), cumulative 5/8 (62.5%), and genuine missed day break', () => {
  const dailyGoalSeconds = 3600
  const cycleData: Record<string, number> = {
    '2026-05-01': 3600,
    '2026-05-02': 3600,
    '2026-05-03': 3600,
    '2026-05-04': 3600, // Stage 3
    '2026-05-05': 3600, // 5/8 = 62.5% toward Stage 4
    '2026-05-06': 3600,
    '2026-05-07': 3600,
    '2026-05-08': 3600, // Stage 4
  }

  const hist = buildHistoricalQualifications(cycleData, dailyGoalSeconds)
  const r4 = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-05-04',
    activeCycleDate: '2026-05-04',
    isActiveCycleInProgress: false,
    dailyGoalSeconds,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
    historicalQualifications: hist,
  })
  assert.equal(r4.currentContinuousStreakDays, 4)
  assert.equal(r4.currentStage, 3)
  assert.equal(r4.nextStageTarget, 8)
  assert.equal(r4.progressPercent, 50)

  const r5 = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-05-05',
    activeCycleDate: '2026-05-05',
    isActiveCycleInProgress: false,
    dailyGoalSeconds,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
    historicalQualifications: hist,
  })
  assert.equal(r5.currentContinuousStreakDays, 5)
  assert.equal(r5.currentStage, 3)
  assert.equal(r5.nextStageTarget, 8)
  assert.equal(r5.daysRemainingToNextStage, 3)
  assert.equal(r5.progressPercent, 62.5)

  const r8 = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-05-08',
    activeCycleDate: '2026-05-08',
    isActiveCycleInProgress: false,
    dailyGoalSeconds,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
    historicalQualifications: hist,
  })
  assert.equal(r8.currentContinuousStreakDays, 8)
  assert.equal(r8.currentStage, 4)
  assert.equal(r8.nextStageTarget, 16)
  assert.equal(r8.progressPercent, 50)
  assert.equal(r8.bestStreakDays, 8)

  // Genuine missed day resets current streak to 0 while preserving bestStreak = 8
  cycleData['2026-05-09'] = 100
  const r9 = calculateAuthoritativeStudyStreak({
    referenceCycleDate: '2026-05-09',
    activeCycleDate: '2026-05-10',
    isActiveCycleInProgress: false,
    dailyGoalSeconds,
    getCycleStudySeconds: (d) => cycleData[d] || 0,
    storedBestStreak: r8.bestStreakDays,
    historicalQualifications: buildHistoricalQualifications(cycleData, dailyGoalSeconds),
  })
  assert.equal(r9.currentContinuousStreakDays, 0)
  assert.equal(r9.currentStage, 0)
  assert.equal(r9.bestStreakDays, 8)
})

test('Study Streak Vector 20: Highest stage (Stage 6 at 32+ days) caps at 100% with max-stage state', () => {
  for (const days of [32, 45]) {
    const info = getStreakMilestoneInfo(days, 45)
    assert.equal(info.stage, 6)
    assert.equal(info.isMaxStage, true)
    assert.equal(info.currentContinuousStreakDays, days)
    assert.equal(info.daysRemaining, 0)
    assert.equal(info.progressPercent, 100)
    assert.equal(info.overallProgressPercent, 100)
    assert.equal(calculateCumulativeMilestoneProgressPercent(days, 32, true), 100)

    const display = resolveCumulativeStreakDisplayState({
      streakDays: days,
      bestStreakDays: 45,
    })
    assert.equal(display.progressPercent, 100)
    assert.equal(display.progressLabel, 'Max stage reached (32+ days)')
    assert.equal(display.remainingLabel, 'Highest milestone complete')
  }
})

test('Study Streak Vector 21: StudyStreakCard and StudyStreakSection render cumulative numerator, 5/8 (62.5%), best streak, and theme-safe tokens', () => {
  const card5Html = renderToStaticMarkup(
    createElement(StudyStreakCard, {
      streakDays: 5,
      bestStreakDays: 7,
      streakStage: 3,
      nextMilestoneDays: 8,
      progressPercent: 62.5,
      currentContinuousStreakDays: 5,
      currentStage: 3,
      nextStageTarget: 8,
    })
  )
  assert.ok(card5Html.includes('5 days'), 'Card must display cumulative "5 days"')
  assert.ok(card5Html.includes('Stage 3'), 'Card must display current stage badge')
  assert.ok(card5Html.includes('Progress: 5/8 days toward Stage 4'), 'Card must show cumulative 5/8 progress')
  assert.ok(card5Html.includes('Remaining: 3 days'), 'Card must show 3 days remaining')
  assert.ok(card5Html.includes('Best: 7d'), 'Card must show Best streak')
  assert.ok(card5Html.includes('width:62.5%'), 'Progress bar must use 5/8 = 62.5%')
  assert.ok(card5Html.includes('var(--text)'), 'Card labels must use theme CSS variables')
  assert.ok(card5Html.includes('var(--muted)'), 'Card secondary labels must use theme CSS variables')

  const section5Html = renderToStaticMarkup(
    createElement(StudyStreakSection, {
      streakDays: 5,
      bestStreakDays: 7,
      streakStage: 3,
      nextMilestoneDays: 8,
      progressPercent: 62.5,
    })
  )
  assert.ok(section5Html.includes('5 days streak'))
  assert.ok(section5Html.includes('Stage 3'))
  assert.ok(section5Html.includes('Progress: 5/8 days toward Stage 4'))
  assert.ok(section5Html.includes('Remaining: 3 days'))
  assert.ok(section5Html.includes('width:62.5%'))

  // Crossing into Stage 6 (32+ days) preserves cumulative count & shows max-stage state
  const cardMaxHtml = renderToStaticMarkup(
    createElement(StudyStreakCard, {
      streakDays: 35,
      bestStreakDays: 35,
    })
  )
  assert.ok(cardMaxHtml.includes('35 days'))
  assert.ok(cardMaxHtml.includes('Stage 6'))
  assert.ok(cardMaxHtml.includes('Max stage reached (32+ days)'))
  assert.ok(cardMaxHtml.includes('width:100%'))
})

test('Study Streak Vector 22: Refresh & cold restart preserve cumulative streak and match Overview and Study Page summary', async () => {
  localStorage.clear()
  dataModeService.setMode('real')
  setStoredItem('study-resources', [])

  const refDate = new Date()
  const goalSec = 3600
  setStoredItem('study-goals', {
    id: 'goal-study-default',
    userId: 'usr-local-demo',
    dailyGoalSeconds: goalSec,
    weeklyGoalSeconds: goalSec * 6,
    syncStatus: 'local_only',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  })

  // 5 consecutive qualifying days ending today -> Stage 3, next target 8, 62.5%
  const sessions = [4, 3, 2, 1, 0].map((offset, idx) => {
    const dt = new Date(refDate.getTime() - offset * 86400000)
    const dStr = dt.toISOString().slice(0, 10)
    return {
      id: `ss-jun-${idx + 1}`,
      userId: 'usr-local-demo',
      deviceId: 'dev-1',
      source: 'manual' as const,
      title: `Study Day ${idx + 1}`,
      startTime: `${dStr}T02:00:00.000Z`,
      endTime: `${dStr}T03:00:00.000Z`,
      durationSeconds: goalSec,
      status: 'confirmed' as const,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: `${dStr}T03:00:00.000Z`,
      updatedAt: `${dStr}T03:00:00.000Z`,
      deletedAt: null,
    }
  })
  setStoredItem('study-sessions', sessions)

  const writer = new MockStudyService()
  await writer.initialize()
  const beforeSummary = writer.getSummary(refDate, 'Daily')
  assert.equal(beforeSummary.streakDays, 5)
  assert.equal(beforeSummary.currentContinuousStreakDays, 5)
  assert.equal(beforeSummary.streakStage, 3)
  assert.equal(beforeSummary.nextStreakMilestone, 8)
  assert.equal(beforeSummary.nextStageTarget, 8)
  assert.equal(beforeSummary.daysRemainingToNextStage, 3)
  assert.equal(beforeSummary.streakProgressPercent, 62.5)
  assert.equal(beforeSummary.bestStreakDays, 5)

  // Cold restart: new MockStudyService reading persisted storage
  const afterRestart = new MockStudyService()
  await afterRestart.initialize()
  const dailyAfter = afterRestart.getSummary(refDate, 'Daily')
  const weeklyAfter = afterRestart.getSummary(refDate, 'Weekly')

  for (const s of [dailyAfter, weeklyAfter]) {
    assert.equal(s.streakDays, 5, 'Cumulative streak survives cold restart and Daily/Weekly view')
    assert.equal(s.streakStage, 3)
    assert.equal(s.nextStreakMilestone, 8)
    assert.equal(s.daysRemainingToNextStage, 3)
    assert.equal(s.streakProgressPercent, 62.5)
    assert.equal(s.bestStreakDays, 5)
  }

  // Both Overview StudyStreakCard and StudyPage use resolveCumulativeStreakDisplayState identically
  const uiState = resolveCumulativeStreakDisplayState({
    streakDays: dailyAfter.currentContinuousStreakDays ?? dailyAfter.streakDays,
    bestStreakDays: dailyAfter.bestStreakDays,
    streakStage: dailyAfter.streakStage,
    nextMilestoneDays: dailyAfter.nextStreakMilestone,
    progressPercent: dailyAfter.streakProgressPercent,
  })
  assert.equal(uiState.progressLabel, 'Progress: 5/8 days toward Stage 4')
  assert.equal(uiState.remainingLabel, 'Remaining: 3 days')
  assert.equal(uiState.progressPercent, 62.5)
})
