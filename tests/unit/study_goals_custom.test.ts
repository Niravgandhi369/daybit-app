import { test } from 'node:test'
import assert from 'node:assert/strict'

// ---------------------------------------------------------------------------
// Study Goal Duration & Formatting Helpers (matching StudyPage and Feedback)
// ---------------------------------------------------------------------------

function formatDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const hrs = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return remainder > 0 ? `${hrs} hr ${remainder} min` : `${hrs} hr`
}

function formatGoalDuration(hours: number | '', mins: number | ''): string {
  const h = Number(hours) || 0
  const m = Number(mins) || 0
  if (h === 0 && m === 0) return '0 min'
  if (hours !== '' && Number(hours) === 0 && m > 0) return `0 hr ${m} min`
  if (h > 0 && m > 0) return `${h} hr ${m} min`
  if (h > 0) return `${h} hr`
  return `${m} min`
}

function formatDurationSeconds(totalSeconds: number): string {
  const minutes = Math.round(totalSeconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hrs = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return remainder > 0 ? `${hrs} hr ${remainder} min` : `${hrs} hr`
}

// ---------------------------------------------------------------------------
// Study Goal Input & Slider Synchronization Logic (matching StudyPage)
// ---------------------------------------------------------------------------

function calculateTotalMinutes(hours: number | '', mins: number | ''): number {
  return (Number(hours) || 0) * 60 + (Number(mins) || 0)
}

function toInternalDurationSeconds(totalMinutes: number): number {
  return totalMinutes * 60
}

function restoreGoalsFromSeconds(dailyGoalSeconds: number, weeklyGoalSeconds: number) {
  const dMin = Math.round(dailyGoalSeconds / 60)
  const wMin = Math.round(weeklyGoalSeconds / 60)
  return {
    dailyHours: Math.floor(dMin / 60),
    dailyMins: dMin % 60,
    weeklyHours: Math.floor(wMin / 60),
    weeklyMins: wMin % 60,
  }
}

function handleDailyHoursChange(val: string, currentMins: number | '') {
  if (val === '') return { hours: '' as const, mins: currentMins }
  const num = parseInt(val, 10)
  if (isNaN(num)) return { hours: '' as const, mins: currentMins }
  const h = Math.max(0, Math.min(24, num))
  const nextMins = h === 24 && Number(currentMins) > 0 ? 0 : currentMins
  return { hours: h, mins: nextMins }
}

function handleDailyMinsChange(val: string, currentHours: number | '') {
  if (val === '') return { hours: currentHours, mins: '' as const }
  const num = parseInt(val, 10)
  if (isNaN(num)) return { hours: currentHours, mins: '' as const }
  const m = Math.max(0, Math.min(59, num))
  const nextHours = Number(currentHours) === 24 && m > 0 ? 23 : currentHours
  return { hours: nextHours, mins: m }
}

function handleWeeklyHoursChange(val: string, currentMins: number | '') {
  if (val === '') return { hours: '' as const, mins: currentMins }
  const num = parseInt(val, 10)
  if (isNaN(num)) return { hours: '' as const, mins: currentMins }
  const h = Math.max(0, Math.min(168, num))
  const nextMins = h === 168 && Number(currentMins) > 0 ? 0 : currentMins
  return { hours: h, mins: nextMins }
}

function handleWeeklyMinsChange(val: string, currentHours: number | '') {
  if (val === '') return { hours: currentHours, mins: '' as const }
  const num = parseInt(val, 10)
  if (isNaN(num)) return { hours: currentHours, mins: '' as const }
  const m = Math.max(0, Math.min(59, num))
  const nextHours = Number(currentHours) === 168 && m > 0 ? 167 : currentHours
  return { hours: nextHours, mins: m }
}

function handleDailySliderChange(totalMinutes: number) {
  const safe = Math.max(0, Math.min(1440, totalMinutes))
  return {
    hours: Math.floor(safe / 60),
    mins: safe % 60,
  }
}

function handleWeeklySliderChange(totalMinutes: number) {
  const safe = Math.max(0, Math.min(10080, totalMinutes))
  return {
    hours: Math.floor(safe / 60),
    mins: safe % 60,
  }
}

function validateGoals(dailyMinutes: number, weeklyMinutes: number): { valid: boolean; error?: string } {
  if (dailyMinutes <= 0 || dailyMinutes > 1440) {
    return { valid: false, error: 'Daily study goal must be between 1 minute and 24 hours.' }
  }
  if (weeklyMinutes <= 0 || weeklyMinutes > 10080) {
    return { valid: false, error: 'Weekly study goal must be between 1 minute and 168 hours.' }
  }
  return { valid: true }
}

function calculateProgress(loggedSeconds: number, goalSeconds: number) {
  const percent = goalSeconds > 0 ? Math.min(100, Math.round((loggedSeconds / goalSeconds) * 100)) : 100
  const remainingSeconds = Math.max(0, goalSeconds - loggedSeconds)
  return { percent, remainingSeconds }
}

// ---------------------------------------------------------------------------
// Unit Tests
// ---------------------------------------------------------------------------

test('Study Goals: Vector 1 - Daily 12 hr 2 min custom duration', () => {
  const hours = 12
  const mins = 2
  const totalMinutes = calculateTotalMinutes(hours, mins)
  assert.equal(totalMinutes, 722)

  const seconds = toInternalDurationSeconds(totalMinutes)
  assert.equal(seconds, 43320)

  // Label formatting
  assert.equal(formatGoalDuration(hours, mins), '12 hr 2 min')
  assert.equal(formatDurationLabel(totalMinutes), '12 hr 2 min')
  assert.equal(formatDurationSeconds(seconds), '12 hr 2 min')

  // Slider value maps exactly to 722
  const slider = handleDailySliderChange(722)
  assert.equal(slider.hours, 12)
  assert.equal(slider.mins, 2)

  // Restoration
  const restored = restoreGoalsFromSeconds(seconds, 43200)
  assert.equal(restored.dailyHours, 12)
  assert.equal(restored.dailyMins, 2)
})

test('Study Goals: Vector 2 - Daily 5 hr 37 min custom duration', () => {
  const hours = 5
  const mins = 37
  const totalMinutes = calculateTotalMinutes(hours, mins)
  assert.equal(totalMinutes, 337)

  const seconds = toInternalDurationSeconds(totalMinutes)
  assert.equal(seconds, 20220)

  // Label formatting
  assert.equal(formatGoalDuration(hours, mins), '5 hr 37 min')
  assert.equal(formatDurationLabel(totalMinutes), '5 hr 37 min')
  assert.equal(formatDurationSeconds(seconds), '5 hr 37 min')

  // Slider value maps exactly to 337
  const slider = handleDailySliderChange(337)
  assert.equal(slider.hours, 5)
  assert.equal(slider.mins, 37)

  // Restoration
  const restored = restoreGoalsFromSeconds(seconds, 43200)
  assert.equal(restored.dailyHours, 5)
  assert.equal(restored.dailyMins, 37)
})

test('Study Goals: Vector 3 - Daily 0 hr 30 min zero-hour custom duration', () => {
  const hours = 0
  const mins = 30
  const totalMinutes = calculateTotalMinutes(hours, mins)
  assert.equal(totalMinutes, 30)

  const seconds = toInternalDurationSeconds(totalMinutes)
  assert.equal(seconds, 1800)

  // Label formatting
  assert.equal(formatGoalDuration(hours, mins), '0 hr 30 min')
  assert.equal(formatDurationLabel(totalMinutes), '30 min')
  assert.equal(formatDurationSeconds(seconds), '30 min')

  // Slider value maps exactly to 30
  const slider = handleDailySliderChange(30)
  assert.equal(slider.hours, 0)
  assert.equal(slider.mins, 30)

  // Restoration ensures 0 hours and 30 mins are accurately restored without defaulting to 2h
  const restored = restoreGoalsFromSeconds(seconds, 43200)
  assert.equal(restored.dailyHours, 0)
  assert.equal(restored.dailyMins, 30)
})

test('Study Goals: Vector 4 - Weekly 100 hr 23 min custom duration', () => {
  const hours = 100
  const mins = 23
  const totalMinutes = calculateTotalMinutes(hours, mins)
  assert.equal(totalMinutes, 6023)

  const seconds = toInternalDurationSeconds(totalMinutes)
  assert.equal(seconds, 361380)

  // Label formatting
  assert.equal(formatGoalDuration(hours, mins), '100 hr 23 min')
  assert.equal(formatDurationLabel(totalMinutes), '100 hr 23 min')
  assert.equal(formatDurationSeconds(seconds), '100 hr 23 min')

  // Slider value maps exactly to 6023
  const slider = handleWeeklySliderChange(6023)
  assert.equal(slider.hours, 100)
  assert.equal(slider.mins, 23)

  // Restoration
  const restored = restoreGoalsFromSeconds(7200, seconds)
  assert.equal(restored.weeklyHours, 100)
  assert.equal(restored.weeklyMins, 23)
})

test('Study Goals: Vector 5 - Weekly 37 hr 45 min custom duration', () => {
  const hours = 37
  const mins = 45
  const totalMinutes = calculateTotalMinutes(hours, mins)
  assert.equal(totalMinutes, 2265)

  const seconds = toInternalDurationSeconds(totalMinutes)
  assert.equal(seconds, 135900)

  // Label formatting
  assert.equal(formatGoalDuration(hours, mins), '37 hr 45 min')
  assert.equal(formatDurationLabel(totalMinutes), '37 hr 45 min')
  assert.equal(formatDurationSeconds(seconds), '37 hr 45 min')

  // Slider value maps exactly to 2265
  const slider = handleWeeklySliderChange(2265)
  assert.equal(slider.hours, 37)
  assert.equal(slider.mins, 45)

  // Restoration
  const restored = restoreGoalsFromSeconds(7200, seconds)
  assert.equal(restored.weeklyHours, 37)
  assert.equal(restored.weeklyMins, 45)
})

test('Study Goals: Bounds & Validation rules', () => {
  // Valid boundaries
  assert.equal(validateGoals(1, 1).valid, true)
  assert.equal(validateGoals(1440, 10080).valid, true) // 24 hr daily, 168 hr weekly

  // Invalid daily zero or negative
  assert.equal(validateGoals(0, 60).valid, false)
  assert.match(validateGoals(0, 60).error!, /Daily study goal must be between 1 minute and 24 hours/)

  // Invalid daily exceeding 24 hours
  assert.equal(validateGoals(1441, 60).valid, false)
  assert.match(validateGoals(1441, 60).error!, /Daily study goal must be between 1 minute and 24 hours/)

  // Invalid weekly zero
  assert.equal(validateGoals(60, 0).valid, false)
  assert.match(validateGoals(60, 0).error!, /Weekly study goal must be between 1 minute and 168 hours/)

  // Invalid weekly exceeding 168 hours
  assert.equal(validateGoals(60, 10081).valid, false)
  assert.match(validateGoals(60, 10081).error!, /Weekly study goal must be between 1 minute and 168 hours/)
})

test('Study Goals: Input ceiling clamping and free editing flow', () => {
  // 1. User sets daily hours to 24 while minutes is 30 -> minutes clamped to 0
  const r1 = handleDailyHoursChange('24', 30)
  assert.equal(r1.hours, 24)
  assert.equal(r1.mins, 0)

  // 2. User sets daily minutes to 45 while hours is 24 -> hours adjusted to 23
  const r2 = handleDailyMinsChange('45', 24)
  assert.equal(r2.hours, 23)
  assert.equal(r2.mins, 45)

  // 3. User sets weekly hours to 168 while minutes is 15 -> minutes clamped to 0
  const r3 = handleWeeklyHoursChange('168', 15)
  assert.equal(r3.hours, 168)
  assert.equal(r3.mins, 0)

  // 4. User sets weekly minutes to 50 while hours is 168 -> hours adjusted to 167
  const r4 = handleWeeklyMinsChange('50', 168)
  assert.equal(r4.hours, 167)
  assert.equal(r4.mins, 50)

  // 5. User backspaces input completely -> produces empty string '' without crash
  const r5 = handleDailyHoursChange('', 30)
  assert.equal(r5.hours, '')
  assert.equal(r5.mins, 30)
})

test('Study Goals: Presets and Slider step=1 precision', () => {
  // Presets
  const dailyPresets = [60, 120, 180, 240] // 1 hr, 2 hr, 3 hr, 4 hr
  dailyPresets.forEach((mins) => {
    const h = Math.floor(mins / 60)
    const m = mins % 60
    assert.equal(calculateTotalMinutes(h, m), mins)
    assert.equal(handleDailySliderChange(mins).hours, h)
    assert.equal(handleDailySliderChange(mins).mins, m)
  })

  const weeklyPresets = [300, 600, 900, 1200] // 5 hr, 10 hr, 15 hr, 20 hr
  weeklyPresets.forEach((mins) => {
    const h = Math.floor(mins / 60)
    const m = mins % 60
    assert.equal(calculateTotalMinutes(h, m), mins)
    assert.equal(handleWeeklySliderChange(mins).hours, h)
    assert.equal(handleWeeklySliderChange(mins).mins, m)
  })
})

test('Study Goals: Progress calculation and remaining time recalculation', () => {
  // Case A: 12 hr 2 min daily goal (43320 sec) with 1 hr (3600 sec) logged study
  const dailyGoalA = 43320
  const loggedA = 3600
  const progA = calculateProgress(loggedA, dailyGoalA)
  assert.equal(progA.percent, 8) // Math.round((3600 / 43320) * 100) = 8%
  assert.equal(progA.remainingSeconds, 39720) // 43320 - 3600 = 39720 sec (11 hr 2 min)
  assert.equal(formatDurationSeconds(progA.remainingSeconds), '11 hr 2 min')

  // Case B: 0 hr 30 min daily goal (1800 sec) with 45 min (2700 sec) logged study -> 100% achieved
  const dailyGoalB = 1800
  const loggedB = 2700
  const progB = calculateProgress(loggedB, dailyGoalB)
  assert.equal(progB.percent, 100)
  assert.equal(progB.remainingSeconds, 0)

  // Case C: 100 hr 23 min weekly goal (361380 sec) with 25 hr (90000 sec) logged
  const weeklyGoalC = 361380
  const loggedC = 90000
  const progC = calculateProgress(loggedC, weeklyGoalC)
  assert.equal(progC.percent, 25) // Math.round((90000 / 361380) * 100) = 25%
  assert.equal(progC.remainingSeconds, 271380)
  assert.equal(formatDurationSeconds(progC.remainingSeconds), '75 hr 23 min')
})
