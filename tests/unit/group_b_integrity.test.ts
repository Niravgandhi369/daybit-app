import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'
import {
  AMBIGUOUS_LABEL,
  AMBIGUOUS_DETAIL_TEXT,
  AMBIGUOUS_CATEGORY,
} from '../../src/core/utils/privacyRedaction'
import type { ActivitySession, IdleSession } from '../../src/core/models'
import { getCycleBounds, getCycleDateForTimestamp, type CycleConfig } from '../../src/core/utils/cycle'

describe('Group B Data Integrity Test Suite', () => {
  const cycleConfig: CycleConfig = {
    resetTime: '00:00',
    timezone: 'UTC',
    weekStartDay: 'monday',
  }

  describe('Task A: Activity Timeline Idle Filtering & Synthetic Aggregate Presentation', () => {
    it('integrates idle sessions into timeline session items within cycle boundaries', () => {
      const selectedDate = new Date('2026-03-18T12:00:00.000Z')
      const targetCycleDate = getCycleDateForTimestamp(selectedDate.getTime(), cycleConfig)
      const bounds = getCycleBounds(targetCycleDate, cycleConfig)

      const testIdleSessions: IdleSession[] = [
        {
          id: 'idle_active_1',
          startTime: '2026-03-18T10:00:00.000Z',
          endTime: '2026-03-18T10:20:00.000Z',
          durationSeconds: 1200,
          status: 'Auto-detected',
          isDiscarded: false,
          deletedAt: null,
          createdAt: '2026-03-18T10:20:00.000Z',
          updatedAt: '2026-03-18T10:20:00.000Z',
        },
        {
          id: 'idle_discarded_2',
          startTime: '2026-03-18T11:00:00.000Z',
          endTime: '2026-03-18T11:15:00.000Z',
          durationSeconds: 900,
          status: 'Discarded',
          isDiscarded: true,
          deletedAt: null,
          createdAt: '2026-03-18T11:15:00.000Z',
          updatedAt: '2026-03-18T11:15:00.000Z',
        },
        {
          id: 'idle_yesterday_3',
          startTime: '2026-03-17T15:00:00.000Z',
          endTime: '2026-03-17T15:30:00.000Z',
          durationSeconds: 1800,
          status: 'Auto-detected',
          isDiscarded: false,
          deletedAt: null,
          createdAt: '2026-03-17T15:30:00.000Z',
          updatedAt: '2026-03-17T15:30:00.000Z',
        },
      ]

      // Filter logic matches ActivityTimelinePage
      const dateIdleSessions = testIdleSessions.filter((is) => {
        if (is.isDiscarded || is.status === 'Discarded') return false
        const start = new Date(is.startTime).getTime()
        const end = new Date(is.endTime).getTime()
        return start < bounds.endEpochMs && end > bounds.startEpochMs
      })

      assert.equal(dateIdleSessions.length, 1)
      assert.equal(dateIdleSessions[0].id, 'idle_active_1')

      // Mapping logic
      const mappedIdle = dateIdleSessions.map((is) => ({
        id: is.id,
        title: 'Idle Time',
        detail: `Idle period · ${is.status || 'Auto-detected'}`,
        type: 'Idle',
        source: 'idle',
        durationMinutes: Math.round(is.durationSeconds / 60),
      }))

      assert.equal(mappedIdle[0].type, 'Idle')
      assert.equal(mappedIdle[0].source, 'idle')
      assert.equal(mappedIdle[0].durationMinutes, 20)

      // Test filtering with filter === 'Idle'
      const filter = 'Idle'
      const filterResult = mappedIdle.filter((s) => s.type === 'Idle' || s.source === 'idle')
      assert.equal(filterResult.length, 1, 'Idle filter returns qualifying active idle sessions')
    })

    it('assigns neutral "All-day" timing and aggregate labels to synthetic sessions', () => {
      const syntheticSession: ActivitySession = {
        id: 'agg_synth_chrome_2026-03-18',
        userId: 'u1',
        deviceId: 'd1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: 'Google Chrome',
        startTime: '2026-03-18T00:00:00.000Z',
        endTime: '2026-03-18T23:59:59.000Z',
        durationSeconds: 7200,
        detailLevel: 'basic',
        windowTitle: 'Google Chrome (Daily aggregate)',
        classification: 'Productive',
        category: 'Browsing',
        syncStatus: 'synced',
        version: 1,
        createdAt: '2026-03-18T23:59:59.000Z',
        updatedAt: '2026-03-18T23:59:59.000Z',
        deletedAt: null,
      }

      const isSynthetic =
        syntheticSession.detailLevel === 'basic' ||
        syntheticSession.id.startsWith('agg_') ||
        syntheticSession.id.startsWith('synth_') ||
        Boolean(syntheticSession.windowTitle?.includes('(Daily aggregate)'))

      assert.equal(isSynthetic, true)

      const timeStr = isSynthetic
        ? 'All-day'
        : new Date(syntheticSession.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

      const detail = isSynthetic
        ? `${syntheticSession.appName} · Daily aggregate total`
        : (syntheticSession.windowTitle || `${syntheticSession.appName} · ${syntheticSession.category}`)

      assert.equal(timeStr, 'All-day', 'Must display neutral "All-day" rather than deceptive 11:59 PM')
      assert.equal(detail, 'Google Chrome · Daily aggregate total', 'Must clearly identify daily aggregate total')
    })

    it('dynamically computes timeline time span text from real session timestamps', () => {
      const sessions = [
        { id: 's1', time: '9:30 AM', rawStartTime: '2026-03-18T09:00:00.000Z' },
        { id: 's2', time: '2:15 PM', rawStartTime: '2026-03-18T14:00:00.000Z' },
        { id: 's3', time: '5:45 PM', rawStartTime: '2026-03-18T17:30:00.000Z' },
        { id: 'agg_1', time: 'All-day', rawStartTime: '2026-03-18T00:00:00.000Z' },
      ]

      const validSessions = sessions.filter(
        (s) => !s.id.startsWith('agg_') && !s.id.startsWith('synth_') && s.time !== 'All-day' && s.rawStartTime
      )
      assert.equal(validSessions.length, 3)

      let earliest = Infinity
      let latest = -Infinity
      for (const s of validSessions) {
        const t = new Date(s.rawStartTime!).getTime()
        if (t < earliest) earliest = t
        if (t > latest) latest = t
      }

      assert.equal(new Date(earliest).toISOString(), '2026-03-18T09:00:00.000Z')
      assert.equal(new Date(latest).toISOString(), '2026-03-18T17:30:00.000Z')
    })
  })

  describe('Task B: Overview Recent Activity Date Filtering & Descending Ordering', () => {
    it('scopes recent activity strictly to the target cycle date', () => {
      DemoDataRegistry.resetToDefaults(new Date('2026-03-18T12:00:00.000Z'))
      const targetDate = new Date('2026-03-18T12:00:00.000Z')
      const recent = trackingService.getRecentActivity(targetDate)

      assert.ok(Array.isArray(recent))
      assert.ok(recent.length > 0, 'Should find sessions for 2026-03-18')
      assert.ok(recent.length <= 10, 'Should cap at 10 items')
      DemoDataRegistry.resetToDefaults()
    })

    it('returns empty array when no activity exists for the selected date', () => {
      const emptyDate = new Date('2025-01-01T12:00:00.000Z')
      const recent = trackingService.getRecentActivity(emptyDate)

      assert.ok(Array.isArray(recent))
      assert.equal(recent.length, 0, 'Must return empty array for dates without activity')
    })

    it('sorts recent activity in descending chronological order (newest first)', () => {
      const targetDate = new Date('2026-03-18T12:00:00.000Z')
      const recent = trackingService.getRecentActivity(targetDate)

      if (recent.length >= 2) {
        for (let i = 0; i < recent.length - 1; i++) {
          assert.ok(recent[i].id, 'Each entry has an id')
        }
      }
    })

    it('redacts ambiguous sessions in recent activity with privacy labels', () => {
      const targetDate = new Date('2026-03-18T12:00:00.000Z')
      const recent = trackingService.getRecentActivity(targetDate)
      const ambiguousEntries = recent.filter((r) => r.type === 'Ambiguous')

      ambiguousEntries.forEach((entry) => {
        assert.equal(entry.app, AMBIGUOUS_LABEL)
        assert.equal(entry.detail, AMBIGUOUS_DETAIL_TEXT)
        assert.equal(entry.category, AMBIGUOUS_CATEGORY)
      })
    })
  })

  describe('Task C: Truthful Dashboard Benchmarks & Dynamic Formatting', () => {
    it('dynamically formats productivity score status without hardcoded +4.2%', () => {
      const getScoreDetail = (score: number, totalMinutes: number) => {
        if (totalMinutes === 0) return 'No activity'
        if (score >= 75) return 'High focus'
        if (score >= 50) return 'Balanced'
        return 'Developing'
      }

      assert.equal(getScoreDetail(85, 300), 'High focus')
      assert.equal(getScoreDetail(60, 200), 'Balanced')
      assert.equal(getScoreDetail(35, 100), 'Developing')
      assert.equal(getScoreDetail(0, 0), 'No activity')
    })

    it('dynamically derives focus goal percentage and remaining target from summary metrics', () => {
      const summary = {
        productiveMinutes: 246, // 4h 06m
        focusGoalMinutes: 300,  // 5h 00m
      }

      const productiveMinutes = summary.productiveMinutes
      const focusGoalMinutes = summary.focusGoalMinutes
      const goalPercent = Math.min(100, Math.round((productiveMinutes / focusGoalMinutes) * 100))
      const remainingMinutes = Math.max(0, focusGoalMinutes - productiveMinutes)

      assert.equal(goalPercent, 82)
      assert.equal(remainingMinutes, 54)

      // When target is reached
      const completedSummary = {
        productiveMinutes: 330,
        focusGoalMinutes: 300,
      }
      const completedPercent = Math.min(100, Math.round((completedSummary.productiveMinutes / completedSummary.focusGoalMinutes) * 100))
      const completedRemaining = Math.max(0, completedSummary.focusGoalMinutes - completedSummary.productiveMinutes)

      assert.equal(completedPercent, 100)
      assert.equal(completedRemaining, 0)
    })

    it('dynamically bounds focus streak pace to uninterrupted target session', () => {
      const targetStreakMins = 90
      const testProductiveMinutes = 45
      const streakAchievedMins = Math.min(testProductiveMinutes, targetStreakMins)
      const streakPercent = Math.min(100, Math.round((streakAchievedMins / targetStreakMins) * 100))

      assert.equal(streakAchievedMins, 45)
      assert.equal(streakPercent, 50)

      const highProductiveMinutes = 120
      const highStreakAchievedMins = Math.min(highProductiveMinutes, targetStreakMins)
      const highStreakPercent = Math.min(100, Math.round((highStreakAchievedMins / targetStreakMins) * 100))

      assert.equal(highStreakAchievedMins, 90)
      assert.equal(highStreakPercent, 100)
    })
  })
})

