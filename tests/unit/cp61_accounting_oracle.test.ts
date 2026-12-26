import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateAuthoritativeStudyMetrics } from '../../src/core/utils/authoritativeStudyCalculation'
import type { ActivitySession, IdleSession, StudyResource, StudySession } from '../../src/core/models'

const cycleConfig = { resetTime: '00:30', timezone: 'UTC', weekStartDay: 'monday' as const }

test('1. Independent Oracle: Cross-cycle manual session with boundary-crossing sleep, idle & asymmetric non-Study exclusions', () => {
  // Manual session: 22:00 Nov 27 -> 03:00 Nov 28 (300 min = 18000s gross)
  // Cycle reset at 00:30 UTC:
  //   Cycle A (2026-11-27): 22:00..00:30 (150 min)
  //   Cycle B (2026-11-28): 00:30..03:00 (150 min)
  // Boundary-crossing Sleep/Lock: 00:15..00:45 (15m in A, 15m in B)
  // Boundary-crossing Awake Idle: 00:10..00:50 (overlaps sleep 00:15..00:45 -> 5m awake in A [00:10..00:15], 5m awake in B [00:45..00:50])
  // Asymmetric Unproductive app: 22:30..23:15 (45m in A), 01:00..01:15 (15m in B)
  // Expected Cycle A net (deductSleep=true, deductIdle=true): 150 - 15 - 5 - 45 = 85 min = 5100s
  // Expected Cycle B net (deductSleep=true, deductIdle=true): 150 - 15 - 5 - 15 = 115 min = 6900s
  const trackingSessions: ActivitySession[] = [
    {
      id: 'u-a', userId: 'u1', deviceId: 'd1', source: 'desktop_agent', sourceType: 'app',
      appName: 'discord.exe', startTime: '2026-11-27T22:30:00.000Z', endTime: '2026-11-27T23:15:00.000Z',
      durationSeconds: 2700, detailLevel: 'detailed', classification: 'Unproductive', category: 'Entertainment',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-27T22:30:00.000Z', updatedAt: '2026-11-27T23:15:00.000Z', deletedAt: null,
    },
    {
      id: 'u-b', userId: 'u1', deviceId: 'd1', source: 'desktop_agent', sourceType: 'app',
      appName: 'discord.exe', startTime: '2026-11-28T01:00:00.000Z', endTime: '2026-11-28T01:15:00.000Z',
      durationSeconds: 900, detailLevel: 'detailed', classification: 'Unproductive', category: 'Entertainment',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T01:00:00.000Z', updatedAt: '2026-11-28T01:15:00.000Z', deletedAt: null,
    },
  ]
  const idleSessions: IdleSession[] = [
    {
      id: 'sleep-cross', userId: 'u1', deviceId: 'd1',
      startTime: '2026-11-28T00:15:00.000Z', endTime: '2026-11-28T00:45:00.000Z',
      durationSeconds: 1800, status: 'Confirmed', context: 'Windows Lock',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T00:15:00.000Z', updatedAt: '2026-11-28T00:45:00.000Z', deletedAt: null,
    },
    {
      id: 'idle-cross', userId: 'u1', deviceId: 'd1',
      startTime: '2026-11-28T00:10:00.000Z', endTime: '2026-11-28T00:50:00.000Z',
      durationSeconds: 2400, status: 'Confirmed', context: 'Awake idle',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T00:10:00.000Z', updatedAt: '2026-11-28T00:50:00.000Z', deletedAt: null,
    },
  ]
  const studySessions: StudySession[] = [
    {
      id: 'manual-cross', userId: 'u1', deviceId: 'd1', source: 'manual', title: 'Overnight Cross-Cycle',
      startTime: '2026-11-27T22:00:00.000Z', endTime: '2026-11-28T03:00:00.000Z',
      durationSeconds: 12000, grossDurationSeconds: 18000, status: 'confirmed',
      review: {
        grossDurationSeconds: 18000, nonStudyAppSeconds: 3600, awakeIdleSeconds: 600, sleepLockedSeconds: 1800,
        resourceOverlapSeconds: 0, unattributedSeconds: 12000, deductIdle: true, deductSleep: true,
        netContributionSeconds: 12000, totalStudyIncrementSeconds: 12000, confirmed: true,
      },
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T03:00:00.000Z', updatedAt: '2026-11-28T03:00:00.000Z', deletedAt: null,
    },
  ]

  const dayA = calculateAuthoritativeStudyMetrics({
    trackingSessions, idleSessions, studySessions, studyResources: [],
    selectedDate: new Date('2026-11-27T12:00:00.000Z'), period: 'Daily', cycleConfig,
  })
  const dayB = calculateAuthoritativeStudyMetrics({
    trackingSessions, idleSessions, studySessions, studyResources: [],
    selectedDate: new Date('2026-11-28T12:00:00.000Z'), period: 'Daily', cycleConfig,
  })

  assert.equal(dayA.reviewedManualStudySeconds, 5100, 'Cycle A must receive exactly 85m (5100s)')
  assert.equal(dayB.reviewedManualStudySeconds, 6900, 'Cycle B must receive exactly 115m (6900s)')
  assert.equal(dayA.totalStudySeconds + dayB.totalStudySeconds, 12000, 'Sum across cycles must conserve net 200m (12000s)')
})

test('2. Independent Oracle: Discarded, pending_review, legacy null status, explicit zero, A union B, and offline Study', () => {
  const studyResources: StudyResource[] = [
    {
      id: 'sr-1', userId: 'u1', name: 'docs.rs', type: 'Website', isStudyEnabled: true, category: 'Online Learning',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', deletedAt: null,
    },
  ]
  const trackingSessions: ActivitySession[] = [
    {
      id: 'app-b', userId: 'u1', deviceId: 'd1', source: 'desktop_agent', sourceType: 'app',
      appName: 'brave.exe', startTime: '2026-11-28T10:00:00.000Z', endTime: '2026-11-28T11:00:00.000Z',
      durationSeconds: 3600, detailLevel: 'detailed', classification: 'Neutral', category: 'Browsing',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T10:00:00.000Z', updatedAt: '2026-11-28T11:00:00.000Z', deletedAt: null,
    },
    {
      id: 'web-a', userId: 'u1', deviceId: 'd1', source: 'browser_extension', sourceType: 'website',
      appName: 'brave.exe', domain: 'docs.rs', startTime: '2026-11-28T10:00:00.000Z', endTime: '2026-11-28T11:00:00.000Z',
      durationSeconds: 3600, detailLevel: 'detailed', classification: 'Study', category: 'Online Learning',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T10:00:00.000Z', updatedAt: '2026-11-28T11:00:00.000Z', deletedAt: null,
    },
  ]
  const studySessions: StudySession[] = [
    // Overlapping confirmed manual: 10:30..11:30 (3600s) -> union with 10:00..11:00 = 5400s
    {
      id: 's-conf', userId: 'u1', deviceId: 'd1', source: 'manual', title: 'Confirmed Overlap',
      startTime: '2026-11-28T10:30:00.000Z', endTime: '2026-11-28T11:30:00.000Z',
      durationSeconds: 3600, grossDurationSeconds: 3600, status: 'confirmed',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T11:30:00.000Z', updatedAt: '2026-11-28T11:30:00.000Z', deletedAt: null,
    },
    // Discarded session with deletedAt: null -> 0 credit
    {
      id: 's-disc', userId: 'u1', deviceId: 'd1', source: 'manual', title: 'Discarded',
      startTime: '2026-11-28T12:00:00.000Z', endTime: '2026-11-28T12:30:00.000Z',
      durationSeconds: 1800, grossDurationSeconds: 1800, status: 'discarded',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T12:30:00.000Z', updatedAt: '2026-11-28T12:30:00.000Z', deletedAt: null,
    },
    // Pending review -> 0 credit, pendingReviewCount = 1
    {
      id: 's-pend', userId: 'u1', deviceId: 'd1', source: 'manual', title: 'Pending',
      startTime: '2026-11-28T13:00:00.000Z', endTime: '2026-11-28T13:30:00.000Z',
      durationSeconds: 1800, grossDurationSeconds: 1800, status: 'pending_review',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T13:30:00.000Z', updatedAt: '2026-11-28T13:30:00.000Z', deletedAt: null,
    },
    // Legacy null status -> treated as legacy confirmed (1800s)
    {
      id: 's-legacy', userId: 'u1', deviceId: 'd1', source: 'manual', title: 'Legacy Null Status',
      startTime: '2026-11-28T14:00:00.000Z', endTime: '2026-11-28T14:30:00.000Z',
      durationSeconds: 1800, status: null as any,
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T14:30:00.000Z', updatedAt: '2026-11-28T14:30:00.000Z', deletedAt: null,
    },
    // Explicit zero duration -> 0 credit
    {
      id: 's-zero', userId: 'u1', deviceId: 'd1', source: 'manual', title: 'Explicit Zero',
      startTime: '2026-11-28T15:00:00.000Z', endTime: '2026-11-28T15:30:00.000Z',
      durationSeconds: 0, grossDurationSeconds: 1800, status: 'confirmed',
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T15:30:00.000Z', updatedAt: '2026-11-28T15:30:00.000Z', deletedAt: null,
    },
    // Legitimate awake offline Study: 900s
    {
      id: 's-offline', userId: 'u1', deviceId: 'd1', source: 'manual', title: 'Textbook Offline',
      startTime: '2026-11-28T16:00:00.000Z', endTime: '2026-11-28T16:15:00.000Z',
      durationSeconds: 900, grossDurationSeconds: 900, status: 'confirmed',
      review: {
        grossDurationSeconds: 900, nonStudyAppSeconds: 0, awakeIdleSeconds: 0, sleepLockedSeconds: 0,
        resourceOverlapSeconds: 0, unattributedSeconds: 900, deductIdle: false, deductSleep: true,
        offlineStudySeconds: 900, netContributionSeconds: 900, totalStudyIncrementSeconds: 900, confirmed: true,
      },
      syncStatus: 'local_only', version: 1, createdAt: '2026-11-28T16:15:00.000Z', updatedAt: '2026-11-28T16:15:00.000Z', deletedAt: null,
    },
  ]

  const res = calculateAuthoritativeStudyMetrics({
    trackingSessions, idleSessions: [], studySessions, studyResources,
    selectedDate: new Date('2026-11-28T12:00:00.000Z'), period: 'Daily',
    cycleConfig: { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' },
  })

  assert.equal(res.studyResourcesScreenSeconds, 3600, 'Metric A = 3600s')
  assert.equal(res.reviewedManualStudySeconds, 6300, 'Metric B = 3600 (conf) + 1800 (legacy) + 900 (offline) = 6300s (discarded/pending/zero excluded)')
  assert.equal(res.totalStudySeconds, 8100, 'Metric C = union(3600, 3600@10:30..11:30) [5400] + 1800 + 900 = 8100s')
  assert.equal(res.pendingReviewCount, 1)
})
