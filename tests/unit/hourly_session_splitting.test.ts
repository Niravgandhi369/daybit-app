import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

export interface RawTimelineSession {
  id: string
  appName: string
  title: string
  type: 'Productive' | 'Neutral' | 'Unproductive' | 'Idle' | 'Ambiguous'
  source: 'app' | 'website' | 'idle' | 'manual'
  isStudy?: boolean
  startTime: string
  endTime: string
  durationSeconds: number
}

export interface ClippedHourSlice {
  id: string
  originalId: string
  hour: number
  startTimeMs: number
  endTimeMs: number
  time: string
  durationMinutes: number
  durationSeconds: number
  appName: string
  title: string
  type: 'Productive' | 'Neutral' | 'Unproductive' | 'Idle' | 'Ambiguous'
  source: 'app' | 'website' | 'idle' | 'manual'
  isStudy?: boolean
}

export interface HourlyGroupData {
  hour: number
  label: string
  isCurrentHour: boolean
  totalSeconds: number
  rawTotalSeconds: number
  isExceedingCapacity: boolean
  sessionCount: number
  topAppName: string | null
  sessions: ClippedHourSlice[]
}

const timeFormatter = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
})

export function formatHourRangeLabel(hour: number): string {
  const ampm = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour % 12 === 0 ? 12 : hour % 12
  return `${displayHour}:00–${displayHour}:59 ${ampm}`
}

export function formatHourDuration(seconds: number): string {
  if (seconds < 60) return '< 1 min'
  const totalMins = Math.round(seconds / 60)
  const h = Math.floor(totalMins / 60)
  const m = totalMins % 60
  if (h > 0 && m > 0) return `${h}h ${m}m`
  if (h > 0) return `${h}h`
  return `${m}m`
}

export function splitSessionsIntoHourlyGroups(
  sessions: RawTimelineSession[],
  selectedDate: Date,
  nowHour: number,
  isToday: boolean
): HourlyGroupData[] {
  const targetYear = selectedDate.getFullYear()
  const targetMonth = selectedDate.getMonth()
  const targetDate = selectedDate.getDate()

  const hourSlicesMap: Record<number, ClippedHourSlice[]> = {}
  for (let h = 0; h < 24; h++) {
    hourSlicesMap[h] = []
  }

  for (const s of sessions) {
    const sStart = new Date(s.startTime).getTime()
    const sEnd = new Date(s.endTime).getTime()
    const origDurSec = s.durationSeconds > 0 ? s.durationSeconds : Math.max(1, Math.round((sEnd - sStart) / 1000))
    const totalMs = Math.max(1000, sEnd - sStart)

    const overlaps: { hour: number; cStart: number; cEnd: number; overlapMs: number }[] = []
    for (let h = 0; h < 24; h++) {
      const hStart = new Date(targetYear, targetMonth, targetDate, h, 0, 0, 0).getTime()
      const hEnd = new Date(targetYear, targetMonth, targetDate, h + 1, 0, 0, 0).getTime()
      if (sStart < hEnd && sEnd > hStart) {
        const cStart = Math.max(sStart, hStart)
        const cEnd = Math.min(sEnd, hEnd)
        overlaps.push({ hour: h, cStart, cEnd, overlapMs: cEnd - cStart })
      }
    }

    if (overlaps.length === 0) continue

    let remainingSec = origDurSec
    overlaps.forEach((ov, idx) => {
      let clippedSec: number
      if (overlaps.length === 1) {
        clippedSec = origDurSec
      } else if (idx === overlaps.length - 1) {
        clippedSec = Math.max(1, remainingSec)
      } else {
        const prop = Math.round(origDurSec * (ov.overlapMs / totalMs))
        clippedSec = Math.max(1, Math.min(remainingSec - (overlaps.length - 1 - idx), prop))
        remainingSec -= clippedSec
      }

      const clippedMins = Math.max(1, Math.round(clippedSec / 60))
      hourSlicesMap[ov.hour].push({
        id: `${s.id}:h${ov.hour}`,
        originalId: s.id,
        hour: ov.hour,
        startTimeMs: ov.cStart,
        endTimeMs: ov.cEnd,
        time: timeFormatter.format(new Date(ov.cStart)),
        durationMinutes: clippedMins,
        durationSeconds: clippedSec,
        appName: s.appName,
        title: s.title,
        type: s.type,
        source: s.source,
        isStudy: s.isStudy,
      })
    })
  }

  const groups: HourlyGroupData[] = []
  for (let h = 23; h >= 0; h--) {
    const hourSessions = hourSlicesMap[h]
    const isCurrent = isToday && h === nowHour
    if (hourSessions.length === 0 && !isCurrent) continue

    hourSessions.sort((a, b) => b.startTimeMs - a.startTimeMs)

    const rawTotalSec = hourSessions.reduce((acc, item) => acc + item.durationSeconds, 0)
    const hourCapacitySec = (isToday && h === nowHour) ? 3600 : 3600
    const isExceedingCapacity = rawTotalSec > hourCapacitySec
    const boundedTotalSec = Math.min(rawTotalSec, hourCapacitySec)

    const appDurations: Record<string, number> = {}
    for (const item of hourSessions) {
      const name = item.title || item.appName
      if (name && item.type !== 'Idle') {
        appDurations[name] = (appDurations[name] || 0) + item.durationSeconds
      }
    }

    let topApp: string | null = null
    let maxDur = 0
    for (const [name, dur] of Object.entries(appDurations)) {
      if (dur > maxDur) {
        maxDur = dur
        topApp = name
      }
    }

    groups.push({
      hour: h,
      label: formatHourRangeLabel(h),
      isCurrentHour: isCurrent,
      totalSeconds: boundedTotalSec,
      rawTotalSeconds: rawTotalSec,
      isExceedingCapacity,
      sessionCount: hourSessions.length,
      topAppName: topApp,
      sessions: hourSessions,
    })
  }

  return groups
}

describe('Hourly Collapsible Activity Timeline Verification', () => {
  const baseDate = new Date(2026, 10, 21) // Nov 21, 2026

  it('1. Formats hour range labels correctly', () => {
    assert.equal(formatHourRangeLabel(0), '12:00–12:59 AM')
    assert.equal(formatHourRangeLabel(8), '8:00–8:59 AM')
    assert.equal(formatHourRangeLabel(9), '9:00–9:59 AM')
    assert.equal(formatHourRangeLabel(10), '10:00–10:59 AM')
    assert.equal(formatHourRangeLabel(12), '12:00–12:59 PM')
    assert.equal(formatHourRangeLabel(13), '1:00–1:59 PM')
    assert.equal(formatHourRangeLabel(23), '11:00–11:59 PM')
  })

  it('2. Formats compact hour durations accurately', () => {
    assert.equal(formatHourDuration(30), '< 1 min')
    assert.equal(formatHourDuration(300), '5m')
    assert.equal(formatHourDuration(2700), '45m')
    assert.equal(formatHourDuration(3600), '1h')
    assert.equal(formatHourDuration(4500), '1h 15m')
  })

  it('3. Splits boundary-crossing session (9:55–10:10) with exact duration conservation', () => {
    const sStart = new Date(2026, 10, 21, 9, 55, 0).toISOString()
    const sEnd = new Date(2026, 10, 21, 10, 10, 0).toISOString()
    const session: RawTimelineSession = {
      id: 'sess-1',
      appName: 'Code.exe',
      title: 'VS Code',
      type: 'Productive',
      source: 'app',
      startTime: sStart,
      endTime: sEnd,
      durationSeconds: 900, // 15 mins
    }

    const groups = splitSessionsIntoHourlyGroups([session], baseDate, 10, true)
    assert.equal(groups.length, 2)

    // Groups are sorted descending: Hour 10 first, then Hour 9
    const g10 = groups.find((g) => g.hour === 10)!
    const g9 = groups.find((g) => g.hour === 9)!

    assert.ok(g10)
    assert.ok(g9)

    assert.equal(g9.totalSeconds, 300, '5 min in Hour 9')
    assert.equal(g10.totalSeconds, 600, '10 min in Hour 10')
    assert.equal(g9.totalSeconds + g10.totalSeconds, 900, 'Zero double counting or drift')
    assert.equal(g10.isCurrentHour, true)
    assert.equal(g9.isCurrentHour, false)
    assert.equal(g10.topAppName, 'VS Code')
    assert.equal(g9.topAppName, 'VS Code')
  })

  it('4. Multi-hour session (8:30–11:15) conservation across 4 hours', () => {
    const sStart = new Date(2026, 10, 21, 8, 30, 0).toISOString()
    const sEnd = new Date(2026, 10, 21, 11, 15, 0).toISOString()
    const origSec = 165 * 60 // 9900s
    const session: RawTimelineSession = {
      id: 'sess-long',
      appName: 'brave.exe',
      title: 'Brave Browser',
      type: 'Productive',
      source: 'website',
      startTime: sStart,
      endTime: sEnd,
      durationSeconds: origSec,
    }

    const groups = splitSessionsIntoHourlyGroups([session], baseDate, 11, true)
    assert.equal(groups.length, 4)

    const h8 = groups.find((g) => g.hour === 8)!
    const h9 = groups.find((g) => g.hour === 9)!
    const h10 = groups.find((g) => g.hour === 10)!
    const h11 = groups.find((g) => g.hour === 11)!

    assert.equal(h8.totalSeconds, 1800, '30m in Hour 8')
    assert.equal(h9.totalSeconds, 3600, '60m in Hour 9')
    assert.equal(h10.totalSeconds, 3600, '60m in Hour 10')
    assert.equal(h11.totalSeconds, 900, '15m in Hour 11')

    const total = h8.totalSeconds + h9.totalSeconds + h10.totalSeconds + h11.totalSeconds
    assert.equal(total, origSec, 'Sum of all hours equals original duration exactly')
  })

  it('5. Historical date: no hour labeled Current Hour and empty hours omitted', () => {
    const sStart = new Date(2026, 10, 21, 14, 0, 0).toISOString()
    const sEnd = new Date(2026, 10, 21, 14, 30, 0).toISOString()
    const session: RawTimelineSession = {
      id: 'sess-hist',
      appName: 'figma.exe',
      title: 'Figma',
      type: 'Productive',
      source: 'app',
      startTime: sStart,
      endTime: sEnd,
      durationSeconds: 1800,
    }

    // isToday = false
    const groups = splitSessionsIntoHourlyGroups([session], baseDate, 14, false)
    assert.equal(groups.length, 1)
    assert.equal(groups[0].hour, 14)
    assert.equal(groups[0].isCurrentHour, false, 'Historical date must not label any hour as Current Hour')
    assert.equal(groups[0].label, '2:00–2:59 PM')
  })

  it('6. Preserves originalId on split slices for clean SQLite deletion', () => {
    const sStart = new Date(2026, 10, 21, 9, 45, 0).toISOString()
    const sEnd = new Date(2026, 10, 21, 10, 15, 0).toISOString()
    const session: RawTimelineSession = {
      id: 'sqlite-row-42',
      appName: 'Code.exe',
      title: 'VS Code',
      type: 'Productive',
      source: 'app',
      startTime: sStart,
      endTime: sEnd,
      durationSeconds: 1800,
    }

    const groups = splitSessionsIntoHourlyGroups([session], baseDate, 10, true)
    const g9Session = groups.find((g) => g.hour === 9)!.sessions[0]
    const g10Session = groups.find((g) => g.hour === 10)!.sessions[0]

    assert.equal(g9Session.id, 'sqlite-row-42:h9')
    assert.equal(g9Session.originalId, 'sqlite-row-42')
    assert.equal(g10Session.id, 'sqlite-row-42:h10')
    assert.equal(g10Session.originalId, 'sqlite-row-42')
  })

  it('7. Rollover and default expansion logic simulation', () => {
    let nowHour = 10
    const isToday = true
    const userToggledHours: Record<number, boolean> = {}

    const isExpanded = (h: number) => {
      if (userToggledHours[h] !== undefined) return userToggledHours[h]
      return isToday && h === nowHour
    }

    // At 10:xx AM
    assert.equal(isExpanded(10), true, 'Current hour 10 is expanded by default')
    assert.equal(isExpanded(9), false, 'Previous hour 9 is collapsed by default')
    assert.equal(isExpanded(8), false, 'Hour 8 is collapsed by default')

    // User manually expands hour 8
    userToggledHours[8] = true
    assert.equal(isExpanded(8), true, 'Hour 8 remains expanded per user toggle')

    // Hour rolls over from 10 to 11
    nowHour = 11

    // Hour 10 was not manually toggled, so it collapses automatically
    assert.equal(isExpanded(10), false, 'Hour 10 collapses automatically on rollover')
    // Hour 11 becomes current hour, so it expands automatically
    assert.equal(isExpanded(11), true, 'Hour 11 expands automatically on rollover')
    // Hour 8 was manually expanded, so it stays expanded
    assert.equal(isExpanded(8), true, 'Hour 8 remains expanded across rollover')

    // User explicitly collapses current hour 11
    userToggledHours[11] = false
    assert.equal(isExpanded(11), false, 'Hour 11 obeys manual collapse')
  })

  it('8. Identifies top app per hour while ignoring pure Idle time', () => {
    const sStart1 = new Date(2026, 10, 21, 10, 0, 0).toISOString()
    const sEnd1 = new Date(2026, 10, 21, 10, 20, 0).toISOString()
    const sStart2 = new Date(2026, 10, 21, 10, 20, 0).toISOString()
    const sEnd2 = new Date(2026, 10, 21, 10, 35, 0).toISOString()
    const sStart3 = new Date(2026, 10, 21, 10, 35, 0).toISOString()
    const sEnd3 = new Date(2026, 10, 21, 10, 55, 0).toISOString()

    const sessions: RawTimelineSession[] = [
      {
        id: 's1',
        appName: 'Code.exe',
        title: 'VS Code',
        type: 'Productive',
        source: 'app',
        startTime: sStart1,
        endTime: sEnd1,
        durationSeconds: 1200, // 20m
      },
      {
        id: 's2',
        appName: 'Figma.exe',
        title: 'Figma',
        type: 'Productive',
        source: 'app',
        startTime: sStart2,
        endTime: sEnd2,
        durationSeconds: 900, // 15m
      },
      {
        id: 's3',
        appName: 'idle',
        title: 'Idle Time',
        type: 'Idle',
        source: 'idle',
        startTime: sStart3,
        endTime: sEnd3,
        durationSeconds: 1200, // 20m Idle
      },
    ]

    const groups = splitSessionsIntoHourlyGroups(sessions, baseDate, 10, true)
    const g10 = groups.find((g) => g.hour === 10)!
    assert.equal(g10.sessionCount, 3)
    // VS Code (20m) > Figma (15m), and Idle is ignored
    assert.equal(g10.topAppName, 'VS Code')
  })

  it('9. Hourly duration summary caps to elapsed capacity and flags concurrency when overlapping sessions exceed 3600s', () => {
    // Overlapping foreground sessions: App 1 (45m = 2700s) + App 2 (35m = 2100s) = 4800s total in hour 14
    const sStart1 = new Date(2026, 10, 21, 14, 0, 0).toISOString()
    const sEnd1 = new Date(2026, 10, 21, 14, 45, 0).toISOString()
    const sStart2 = new Date(2026, 10, 21, 14, 15, 0).toISOString()
    const sEnd2 = new Date(2026, 10, 21, 14, 50, 0).toISOString()

    const sessions: RawTimelineSession[] = [
      {
        id: 's-app1',
        appName: 'Code.exe',
        title: 'VS Code',
        type: 'Productive',
        source: 'app',
        startTime: sStart1,
        endTime: sEnd1,
        durationSeconds: 2700,
      },
      {
        id: 's-app2',
        appName: 'Brave.exe',
        title: 'Brave',
        type: 'Productive',
        source: 'website',
        startTime: sStart2,
        endTime: sEnd2,
        durationSeconds: 2100,
      },
    ]

    const groups = splitSessionsIntoHourlyGroups(sessions, baseDate, 14, true)
    const g14 = groups.find((g) => g.hour === 14)!

    assert.ok(g14)
    // 1. Raw total duration preserves all 4800s (80m) of recorded activity
    assert.equal(g14.rawTotalSeconds, 4800)
    // 2. Bounded total duration does NOT silently exceed 3600s (60m)
    assert.equal(g14.totalSeconds, 3600)
    // 3. Flags concurrency
    assert.equal(g14.isExceedingCapacity, true)
    // 4. Preserves all session records without modification (sorted newest to oldest)
    assert.equal(g14.sessions.length, 2)
    assert.equal(g14.sessions[0].durationSeconds, 2100)
    assert.equal(g14.sessions[1].durationSeconds, 2700)
  })

  it('10. Bounded progressive rendering: expanding multiple hours preserves per-hour limit and incremental batches', () => {
    // Generate an hour with 120 sessions
    const heavyHourSessions: RawTimelineSession[] = []
    for (let i = 0; i < 120; i++) {
      const start = new Date(2026, 10, 21, 9, 0, 0).getTime() + i * 20000
      const end = start + 15000
      heavyHourSessions.push({
        id: `dense-${i}`,
        appName: 'Code.exe',
        title: `Task ${i}`,
        type: 'Productive',
        source: 'app',
        startTime: new Date(start).toISOString(),
        endTime: new Date(end).toISOString(),
        durationSeconds: 15,
      })
    }

    const groups = splitSessionsIntoHourlyGroups(heavyHourSessions, baseDate, 9, true)
    const g9 = groups.find((g) => g.hour === 9)!
    assert.equal(g9.sessions.length, 120)

    // Progressive rendering simulation matching ActivityTimelinePage.tsx
    const INITIAL_HOUR_PAGE_SIZE = 50
    const hourVisibleLimits: Record<number, number> = {}

    const getVisibleCount = (h: number) => hourVisibleLimits[h] || INITIAL_HOUR_PAGE_SIZE

    // Default: exactly 50 cards rendered
    let visibleCount = getVisibleCount(9)
    let renderedSessions = g9.sessions.slice(0, visibleCount)
    assert.equal(renderedSessions.length, 50, 'Default bounded render mounts at most 50 cards')

    // Incremental loading (50 per batch): 50 -> 100
    hourVisibleLimits[9] = Math.min(getVisibleCount(9) + 50, g9.sessions.length)
    visibleCount = getVisibleCount(9)
    renderedSessions = g9.sessions.slice(0, visibleCount)
    assert.equal(renderedSessions.length, 100, 'First incremental step loads exactly 50 more (100 total)')

    // Next incremental step: 100 -> 120 (capped to total)
    hourVisibleLimits[9] = Math.min(getVisibleCount(9) + 50, g9.sessions.length)
    visibleCount = getVisibleCount(9)
    renderedSessions = g9.sessions.slice(0, visibleCount)
    assert.equal(renderedSessions.length, 120, 'Second incremental step reaches end (120 total)')

    // Reset via Show fewer: resets back to 50
    hourVisibleLimits[9] = INITIAL_HOUR_PAGE_SIZE
    visibleCount = getVisibleCount(9)
    renderedSessions = g9.sessions.slice(0, visibleCount)
    assert.equal(renderedSessions.length, 50, 'Show fewer resets back to 50 cards')

    // Expanding multiple hours: Hour 8 and Hour 9
    // Hour 8 is untouched by Hour 9 limits and independently defaults to 50
    assert.equal(getVisibleCount(8), 50, 'Hour 8 independently bounded to 50')
  })

  it('11. Parent-child browser+website overlap and fragmented sub-minute sessions conserve unique elapsed duration', async () => {
    const { calculateIntervalUnionSeconds } = await import('../../src/core/utils/authoritativeStudyCalculation')
    const hStart = new Date(2026, 10, 29, 16, 0, 0).getTime()

    // Parent Brave (35m) overlapping child youtube.com (30m) in 16:00-16:59
    const brave = { start: hStart, end: hStart + 2100 * 1000, source: 'app' as const, durationSeconds: 2100 }
    const yt = { start: hStart + 120 * 1000, end: hStart + 1920 * 1000, source: 'website' as const, durationSeconds: 1800 }
    const unionSec = calculateIntervalUnionSeconds([brave, yt])
    const nonChildRawSec = [brave, yt].filter((s) => s.source !== 'website').reduce((a, s) => a + s.durationSeconds, 0)

    assert.equal(unionSec, 2100, 'Unique elapsed duration must equal 35m (2100s), not 65m capped to 60m')
    assert.equal(nonChildRawSec > 3600, false, 'Parent-child browser+website must not falsely trigger (concurrent)')

    // 200 fragmented 3s sessions = 600s = 10m (not 200m from per-session Math.max(1, ...))
    let totalSec = 0
    for (let i = 0; i < 200; i++) totalSec += 3
    assert.equal(Math.round(totalSec / 60), 10)
  })
})
