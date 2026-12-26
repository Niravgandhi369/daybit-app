import { describe, it } from 'node:test'
import assert from 'node:assert'
import { calculateStudyTimeComparison } from '../../src/components/study/StudyTimeSummaryCard'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import type { ActivitySession, OverrideRule, StudyResource } from '../../src/core/models'
import type { CycleConfig } from '../../src/core/utils/cycle'

const testCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

describe('StudyTimeSummaryCard - calculateStudyTimeComparison', () => {
  it('computes correct positive percentage when today > previous day (> 0)', () => {
    // 90 min (1 hr 30 min) today vs 60 min (1 hr) yesterday => +50%
    const result = calculateStudyTimeComparison(90, 60)
    assert.strictEqual(result.detail, '+50%')
    assert.strictEqual(result.direction, 'up')
    assert.strictEqual(result.todayText, '1 hr 30 min')
    assert.strictEqual(result.previousText, '1 hr')
    assert.strictEqual(result.isObserved, true)
  })

  it('computes correct negative percentage when today < previous day', () => {
    // 45 min today vs 60 min (1 hr) yesterday => -25%
    const result = calculateStudyTimeComparison(45, 60)
    assert.strictEqual(result.detail, '-25%')
    assert.strictEqual(result.direction, 'down')
    assert.strictEqual(result.todayText, '45 min')
    assert.strictEqual(result.previousText, '1 hr')
    assert.strictEqual(result.isObserved, true)
  })

  it('computes 0% neutral when today == previous day', () => {
    const result = calculateStudyTimeComparison(60, 60)
    assert.strictEqual(result.detail, '0%')
    assert.strictEqual(result.direction, 'neutral')
    assert.strictEqual(result.todayText, '1 hr')
    assert.strictEqual(result.previousText, '1 hr')
    assert.strictEqual(result.isObserved, true)
  })

  it('handles observed previous day with 0 minutes and today > 0 as "New"', () => {
    const result = calculateStudyTimeComparison(60, 0)
    assert.strictEqual(result.detail, 'New')
    assert.strictEqual(result.direction, 'up')
    assert.strictEqual(result.todayText, '1 hr')
    assert.strictEqual(result.previousText, '0 min')
    assert.strictEqual(result.isObserved, true)
  })

  it('handles observed previous day with 0 minutes and today = 0 as "0%"', () => {
    const result = calculateStudyTimeComparison(0, 0)
    assert.strictEqual(result.detail, '0%')
    assert.strictEqual(result.direction, 'neutral')
    assert.strictEqual(result.todayText, '0 min')
    assert.strictEqual(result.previousText, '0 min')
    assert.strictEqual(result.isObserved, true)
  })

  it('handles unobserved previous day (null) with today > 0 as "New" and "No prior data"', () => {
    const result = calculateStudyTimeComparison(90, null)
    assert.strictEqual(result.detail, 'New')
    assert.strictEqual(result.direction, 'up')
    assert.strictEqual(result.todayText, '1 hr 30 min')
    assert.strictEqual(result.previousText, 'No prior data')
    assert.strictEqual(result.isObserved, false)
  })

  it('handles unobserved previous day (null) with today = 0 as "—" and "No prior data"', () => {
    const result = calculateStudyTimeComparison(0, null)
    assert.strictEqual(result.detail, '—')
    assert.strictEqual(result.direction, 'neutral')
    assert.strictEqual(result.todayText, '0 min')
    assert.strictEqual(result.previousText, 'No prior data')
    assert.strictEqual(result.isObserved, false)
  })

  it('integrates unified productivity distribution for study website attribution without double-counting', () => {
    // Chrome running 10:00 to 11:30 (90 min). Inside it, 30 min on coursera.org classified as Study.
    // Plus a 60 min dedicated Anki app session classified as Study.
    // Total Study today = 30 min (website) + 60 min (Anki) = 90 min (1 hr 30 min).
    // Previous day had only a 60 min (1 hr) study session.
    const todayDate = new Date('2026-11-20T12:00:00.000Z')
    const prevDate = new Date('2026-11-19T12:00:00.000Z')

    const sessions: ActivitySession[] = [
      // Today: Chrome 10:00 - 11:30 (90m = 5400s)
      {
        id: 's_chrome_today',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        windowTitle: 'Coursera - Online Courses',
        durationSeconds: 5400,
        startTime: '2026-11-20T10:00:00.000Z',
        endTime: '2026-11-20T11:30:00.000Z',
        classification: 'Productive',
        category: 'Browsing',
        sourceType: 'app',
        source: 'desktop_agent',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
      },
      // Today: Coursera website slice 10:00 - 10:30 (30m = 1800s)
      {
        id: 's_web_coursera',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Google Chrome',
        windowTitle: 'Coursera',
        domain: 'coursera.org',
        durationSeconds: 1800,
        startTime: '2026-11-20T10:00:00.000Z',
        endTime: '2026-11-20T10:30:00.000Z',
        classification: 'Study',
        category: 'Browsing',
        sourceType: 'website',
        source: 'browser_extension',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
      },
      // Today: Anki 14:00 - 15:00 (60m = 3600s)
      {
        id: 's_anki_today',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Anki',
        windowTitle: 'Deck Study',
        durationSeconds: 3600,
        startTime: '2026-11-20T14:00:00.000Z',
        endTime: '2026-11-20T15:00:00.000Z',
        classification: 'Study',
        category: 'General',
        sourceType: 'app',
        source: 'desktop_agent',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
      },
      // Previous day: Anki 14:00 - 15:00 (60m = 3600s)
      {
        id: 's_anki_prev',
        userId: 'u1',
        deviceId: 'd1',
        appName: 'Anki',
        windowTitle: 'Deck Study',
        durationSeconds: 3600,
        startTime: '2026-11-19T14:00:00.000Z',
        endTime: '2026-11-19T15:00:00.000Z',
        classification: 'Study',
        category: 'General',
        sourceType: 'app',
        source: 'desktop_agent',
        detailLevel: 'detailed',
        syncStatus: 'local_only',
      },
    ]

    const overrides: Record<string, OverrideRule> = {
      'coursera.org': {
        identifier: 'coursera.org',
        targetType: 'domain',
        category: 'Study',
        userOverridden: true,
        updatedAt: '2026-11-20T00:00:00.000Z',
      },
    }

    const studyResources: StudyResource[] = [
      {
        id: 'sr-anki',
        userId: 'u1',
        name: 'Anki',
        type: 'Application',
        isStudyEnabled: true,
        category: 'Study',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
      },
      {
        id: 'sr-coursera',
        userId: 'u1',
        name: 'coursera.org',
        type: 'Website',
        isStudyEnabled: true,
        category: 'Study',
        syncStatus: 'local_only',
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
      },
    ]

    const todayDist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources,
      overrides,
      idleSessions: [],
      selectedDate: todayDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    const prevDist = calculateProductivityDistribution({
      sessions,
      studySessions: [],
      studyResources,
      overrides,
      idleSessions: [],
      selectedDate: prevDate,
      period: 'Daily',
      cycleConfig: testCycleConfig,
    })

    assert.strictEqual(todayDist.studyMinutes, 90) // 30m coursera + 60m anki
    assert.strictEqual(prevDist.studyMinutes, 60) // 60m anki

    const comparison = calculateStudyTimeComparison(todayDist.studyMinutes, prevDist.studyMinutes)
    assert.strictEqual(comparison.detail, '+50%')
    assert.strictEqual(comparison.direction, 'up')
    assert.strictEqual(comparison.todayText, '1 hr 30 min')
    assert.strictEqual(comparison.previousText, '1 hr')
  })

  it('updates dynamically when classification changes', () => {
    // If user changes Anki to "Productive", today's study minutes drop from 90 to 30.
    // Previous day study minutes drop from 60 to 0.
    const comparisonAfterEdit = calculateStudyTimeComparison(30, 0)
    assert.strictEqual(comparisonAfterEdit.detail, 'New')
    assert.strictEqual(comparisonAfterEdit.todayText, '30 min')
    assert.strictEqual(comparisonAfterEdit.previousText, '0 min')
  })
})

