import '../setup-mock-idb.mjs'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
  calculateAuthoritativeStudyMetrics,
  mergeDisjointIntervals,
} from '../../src/core/utils/authoritativeStudyCalculation'
import { MockTrackingService } from '../../src/core/services/mock/mockTrackingService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import type { ActivitySession, StudySession, StudyResource, CycleConfig } from '../../src/core/models'

const testCycleConfig: CycleConfig = {
  resetTime: '00:00',
  timezone: 'UTC',
  weekStartDay: 'monday',
}

const testDate = new Date('2026-11-22T12:00:00.000Z')

describe('DAYBIT — Study Indicators & 3-Metric Accounting Reconciliation', () => {
  describe('1. Study Indicator Rendering Alongside Productivity Statuses', () => {
    it('sets isStudy=true on designated study apps regardless of Neutral or Productive classification', async () => {
      dataModeService.setMode('real')
      setStoredItem('study-resources', [
        { id: 'res-vlc', name: 'VLC Media Player', isStudyEnabled: true, deletedAt: null },
      ])

      const testSessions: ActivitySession[] = [
        {
          id: 's1',
          appName: 'VLC Media Player',
          sourceType: 'desktop',
          classification: 'Neutral',
          category: 'Media',
          startTime: '2026-11-22T10:00:00.000Z',
          endTime: '2026-11-22T10:20:00.000Z',
          durationSeconds: 1200,
          syncStatus: 'local_only',
          version: 1,
          createdAt: '2026-11-22T10:20:00.000Z',
          updatedAt: '2026-11-22T10:20:00.000Z',
          deletedAt: null,
        },
        {
          id: 's2',
          appName: 'Visual Studio Code',
          sourceType: 'desktop',
          classification: 'Productive',
          category: 'Development',
          startTime: '2026-11-22T10:25:00.000Z',
          endTime: '2026-11-22T10:55:00.000Z',
          durationSeconds: 1800,
          syncStatus: 'local_only',
          version: 1,
          createdAt: '2026-11-22T10:55:00.000Z',
          updatedAt: '2026-11-22T10:55:00.000Z',
          deletedAt: null,
        },
        {
          id: 's3',
          appName: 'Steam',
          sourceType: 'desktop',
          classification: 'Unproductive',
          category: 'Gaming',
          startTime: '2026-11-22T11:00:00.000Z',
          endTime: '2026-11-22T11:10:00.000Z',
          durationSeconds: 600,
          syncStatus: 'local_only',
          version: 1,
          createdAt: '2026-11-22T11:10:00.000Z',
          updatedAt: '2026-11-22T11:10:00.000Z',
          deletedAt: null,
        },
      ]

      const service = new MockTrackingService()
      service.getSessions = () => testSessions

      const topApps = service.getTopApps('Daily', testDate)
      const vlc = topApps.find((a) => a.name === 'VLC Media Player')
      const vscode = topApps.find((a) => a.name === 'Visual Studio Code')
      const steam = topApps.find((a) => a.name === 'Steam')

      assert.ok(vlc, 'VLC must appear in topApps')
      assert.strictEqual(vlc.status, 'Study', 'VLC designated as active Study resource resolves exclusively to Study')
      assert.strictEqual(vlc.isStudy, true, 'VLC must be marked isStudy=true because it is designated as a study resource')

      assert.ok(vscode, 'VS Code must appear in topApps')
      assert.strictEqual(vscode.status, 'Productive')
      assert.strictEqual(vscode.isStudy, false, 'VS Code is not designated as study')

      assert.ok(steam, 'Steam must appear in topApps')
      assert.strictEqual(steam.status, 'Unproductive')
      assert.strictEqual(steam.isStudy, false)
    })
  })

  describe('2. 3-Metric Accounting Reconciliation (Metric A, B, C)', () => {
    it('Scenario 1: Complete Overlap — Metric C equals duration of single interval, avoiding double-counting', () => {
      // 30 min of VLC study resource screen time
      const t0 = new Date('2026-11-22T10:00:00.000Z').getTime()
      const tEnd = new Date('2026-11-22T10:30:00.000Z').getTime()

      const trackingSessions: ActivitySession[] = [
        {
          id: 'vlc-1',
          appName: 'vlc.exe',
          sourceType: 'desktop',
          classification: 'Neutral',
          category: 'Media',
          startTime: '2026-11-22T10:00:00.000Z',
          endTime: '2026-11-22T10:30:00.000Z',
          durationSeconds: 1800,
        },
      ]

      const studyResources: StudyResource[] = [
        {
          id: 'res-1',
          name: 'vlc.exe',
          type: 'app',
          isStudyEnabled: true,
          confidence: 1.0,
          detectedPatterns: [],
          firstDetected: '2026-11-22T00:00:00.000Z',
          lastUsed: '2026-11-22T10:30:00.000Z',
          totalTimeSpent: 1800,
          category: 'Media',
          deletedAt: null,
        },
      ]

      // Stopwatch session covering the exact same 30 minutes
      const studySessions: StudySession[] = [
        {
          id: 'stud-1',
          topic: 'Calculus Lecture',
          startTime: '2026-11-22T10:00:00.000Z',
          endTime: '2026-11-22T10:30:00.000Z',
          durationSeconds: 1800,
          status: 'reviewed',
          studyType: 'stopwatch',
          confirmedNonStudyDeductions: 0,
          deletedAt: null,
        },
      ]

      const metrics = calculateAuthoritativeStudyMetrics({
        trackingSessions,
        studySessions,
        studyResources,
        idleSessions: [],
        cycleConfig: testCycleConfig,
        selectedDate: testDate,
        period: 'Daily',
      })

      // Metric A: 1800s (30m)
      assert.strictEqual(metrics.studyResourcesScreenSeconds, 1800, 'Metric A must be 1800s')
      // Metric B: 1800s (30m)
      assert.strictEqual(metrics.reviewedManualStudySeconds, 1800, 'Metric B must be 1800s')
      // Metric C: Union is exactly 1800s, NOT 3600s
      assert.strictEqual(metrics.totalStudySeconds, 1800, 'Metric C must be 1800s (zero double-counting)')
      assert.strictEqual(metrics.totalStudyMinutes, 30)
      assert.strictEqual(metrics.unionIntervals.length, 1)
      assert.strictEqual(metrics.unionIntervals[0].start, t0)
      assert.strictEqual(metrics.unionIntervals[0].end, tEnd)
    })

    it('Scenario 2: Partial Overlap — Metric C equals exact continuous union', () => {
      // Metric A: VLC 10:00 to 10:20 (20 min = 1200s)
      // Metric B: Manual session 10:10 to 10:30 (20 min = 1200s)
      // Overlap: 10:10 to 10:20 (10 min)
      // Union: 10:00 to 10:30 (30 min = 1800s)
      const t10_00 = new Date('2026-11-22T10:00:00.000Z').getTime()
      const t10_30 = new Date('2026-11-22T10:30:00.000Z').getTime()

      const trackingSessions: ActivitySession[] = [
        {
          id: 'vlc-partial',
          appName: 'vlc.exe',
          sourceType: 'desktop',
          classification: 'Neutral',
          category: 'Media',
          startTime: '2026-11-22T10:00:00.000Z',
          endTime: '2026-11-22T10:20:00.000Z',
          durationSeconds: 1200,
        },
      ]

      const studyResources: StudyResource[] = [
        {
          id: 'res-vlc',
          name: 'vlc.exe',
          type: 'app',
          isStudyEnabled: true,
          confidence: 1.0,
          detectedPatterns: [],
          firstDetected: '2026-11-22T00:00:00.000Z',
          lastUsed: '2026-11-22T10:20:00.000Z',
          totalTimeSpent: 1200,
          category: 'Media',
          deletedAt: null,
        },
      ]

      const studySessions: StudySession[] = [
        {
          id: 'stud-partial',
          topic: 'Calculus Notes',
          startTime: '2026-11-22T10:10:00.000Z',
          endTime: '2026-11-22T10:30:00.000Z',
          durationSeconds: 1200,
          status: 'reviewed',
          studyType: 'stopwatch',
          confirmedNonStudyDeductions: 0,
          deletedAt: null,
        },
      ]

      const metrics = calculateAuthoritativeStudyMetrics({
        trackingSessions,
        studySessions,
        studyResources,
        idleSessions: [],
        cycleConfig: testCycleConfig,
        selectedDate: testDate,
        period: 'Daily',
      })

      assert.strictEqual(metrics.studyResourcesScreenSeconds, 1200, 'Metric A: 1200s')
      assert.strictEqual(metrics.reviewedManualStudySeconds, 1200, 'Metric B: 1200s')
      assert.strictEqual(metrics.totalStudySeconds, 1800, 'Metric C: Union must be exactly 1800s')
      assert.strictEqual(metrics.totalStudyMinutes, 30)
      assert.strictEqual(metrics.unionIntervals.length, 1)
      assert.strictEqual(metrics.unionIntervals[0].start, t10_00)
      assert.strictEqual(metrics.unionIntervals[0].end, t10_30)
    })

    it('Scenario 3: Disjoint Intervals — Metric C equals sum of disjoint intervals', () => {
      // Metric A: VLC 10:00 to 10:15 (900s)
      // Metric B: Offline Book Study 14:00 to 14:15 (900s)
      // Total Study Time: 1800s across 2 disjoint intervals
      const trackingSessions: ActivitySession[] = [
        {
          id: 'vlc-disjoint',
          appName: 'vlc.exe',
          sourceType: 'desktop',
          classification: 'Neutral',
          category: 'Media',
          startTime: '2026-11-22T10:00:00.000Z',
          endTime: '2026-11-22T10:15:00.000Z',
          durationSeconds: 900,
        },
      ]

      const studyResources: StudyResource[] = [
        {
          id: 'res-vlc',
          name: 'vlc.exe',
          type: 'app',
          isStudyEnabled: true,
          confidence: 1.0,
          detectedPatterns: [],
          firstDetected: '2026-11-22T00:00:00.000Z',
          lastUsed: '2026-11-22T10:15:00.000Z',
          totalTimeSpent: 900,
          category: 'Media',
          deletedAt: null,
        },
      ]

      const studySessions: StudySession[] = [
        {
          id: 'stud-offline',
          topic: 'Paper Textbook Reading',
          startTime: '2026-11-22T14:00:00.000Z',
          endTime: '2026-11-22T14:15:00.000Z',
          durationSeconds: 900,
          status: 'reviewed',
          studyType: 'manual',
          confirmedNonStudyDeductions: 0,
          deletedAt: null,
        },
      ]

      const metrics = calculateAuthoritativeStudyMetrics({
        trackingSessions,
        studySessions,
        studyResources,
        idleSessions: [],
        cycleConfig: testCycleConfig,
        selectedDate: testDate,
        period: 'Daily',
      })

      assert.strictEqual(metrics.studyResourcesScreenSeconds, 900, 'Metric A: 900s')
      assert.strictEqual(metrics.reviewedManualStudySeconds, 900, 'Metric B: 900s')
      assert.strictEqual(metrics.totalStudySeconds, 1800, 'Metric C: 1800s')
      assert.strictEqual(metrics.unionIntervals.length, 2)
    })
  })
})
