import { performance } from 'node:perf_hooks'
import { generateEffectiveClassificationTimeline } from '../src/core/utils/effectiveClassificationTimeline'
import { calculateAuthoritativeStudyMetrics } from '../src/core/utils/authoritativeStudyCalculation'
import { calculateProductivityDistribution } from '../src/core/utils/productivityDistribution'
import { calculateAuthoritativeStudyStreak } from '../src/core/utils/studyStreak'
import type { ActivitySession, IdleSession, StudyResource, StudySession } from '../src/core/models'

function buildDataset(days: number) {
  const baseMs = Date.parse('2026-01-01T08:00:00.000Z')
  const sessions: ActivitySession[] = []
  const idleSessions: IdleSession[] = []
  const studySessions: StudySession[] = []
  const studyResources: StudyResource[] = [
    {
      id: 'sr-1',
      userId: 'u1',
      name: 'docs.rs',
      type: 'Website',
      isStudyEnabled: true,
      category: 'Online Learning',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2025-12-01T00:00:00.000Z',
      updatedAt: '2025-12-01T00:00:00.000Z',
      deletedAt: null,
    },
  ]

  const apps = ['code.exe', 'brave.exe', 'figma.exe', 'discord.exe']
  const domains = ['docs.rs', 'github.com', 'youtube.com', 'news.ycombinator.com']

  for (let d = 0; d < days; d++) {
    const dayStart = baseMs + d * 86400_000
    for (let k = 0; k < 40; k++) {
      const s = dayStart + k * 600_000
      const e = s + 540_000
      const app = apps[k % apps.length]
      sessions.push({
        id: `app-${d}-${k}`,
        userId: 'u1',
        deviceId: 'dev1',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: app,
        startTime: new Date(s).toISOString(),
        endTime: new Date(e).toISOString(),
        durationSeconds: 540,
        detailLevel: 'detailed',
        classification: app === 'code.exe' ? 'Productive' : app === 'discord.exe' ? 'Unproductive' : 'Neutral',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date(s).toISOString(),
        updatedAt: new Date(e).toISOString(),
        deletedAt: null,
      })
      if (app === 'brave.exe') {
        const dom = domains[k % domains.length]
        sessions.push({
          id: `web-${d}-${k}`,
          userId: 'u1',
          deviceId: 'dev1',
          source: 'browser_extension',
          sourceType: 'website',
          appName: 'brave.exe',
          domain: dom,
          startTime: new Date(s).toISOString(),
          endTime: new Date(e).toISOString(),
          durationSeconds: 540,
          detailLevel: 'detailed',
          classification: dom === 'docs.rs' ? 'Study' : 'Neutral',
          category: 'Browsing',
          syncStatus: 'local_only',
          version: 1,
          createdAt: new Date(s).toISOString(),
          updatedAt: new Date(e).toISOString(),
          deletedAt: null,
        })
      }
    }
    idleSessions.push({
      id: `idle-${d}`,
      userId: 'u1',
      deviceId: 'dev1',
      startTime: new Date(dayStart + 3600_000).toISOString(),
      endTime: new Date(dayStart + 3900_000).toISOString(),
      durationSeconds: 300,
      status: 'Confirmed',
      context: 'Awake idle',
      syncStatus: 'local_only',
      version: 1,
      createdAt: new Date(dayStart).toISOString(),
      updatedAt: new Date(dayStart).toISOString(),
      deletedAt: null,
    })
    studySessions.push({
      id: `stud-${d}`,
      userId: 'u1',
      deviceId: 'dev1',
      source: 'manual',
      title: `Study ${d}`,
      startTime: new Date(dayStart + 7200_000).toISOString(),
      endTime: new Date(dayStart + 9000_000).toISOString(),
      durationSeconds: 1800,
      grossDurationSeconds: 1800,
      status: 'confirmed',
      syncStatus: 'local_only',
      version: 1,
      createdAt: new Date(dayStart).toISOString(),
      updatedAt: new Date(dayStart).toISOString(),
      deletedAt: null,
    })
  }
  const targetDate = new Date(baseMs + Math.max(0, days - 1) * 86400_000)
  return { sessions, idleSessions, studySessions, studyResources, targetDate }
}

function median(vals: number[]) {
  const s = [...vals].sort((a, b) => a - b)
  return Number(s[Math.floor(s.length / 2)].toFixed(2))
}

const cycleConfig = { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' as const }

for (const days of [7, 30, 90, 365]) {
  const ds = buildDataset(days)
  const memBefore = process.memoryUsage().heapUsed
  const tTimeline: number[] = []
  const tStudy: number[] = []
  const tProd: number[] = []
  const tStreak: number[] = []

  for (let i = 0; i < 3; i++) {
    const a0 = performance.now()
    generateEffectiveClassificationTimeline({
      sessions: ds.sessions,
      idleSessions: ds.idleSessions,
      studyResources: ds.studyResources,
      selectedDate: ds.targetDate,
      period: 'Daily',
      cycleConfig,
    })
    tTimeline.push(performance.now() - a0)

    const b0 = performance.now()
    calculateAuthoritativeStudyMetrics({
      trackingSessions: ds.sessions,
      idleSessions: ds.idleSessions,
      studySessions: ds.studySessions,
      studyResources: ds.studyResources,
      selectedDate: ds.targetDate,
      period: 'Daily',
      cycleConfig,
    })
    tStudy.push(performance.now() - b0)

    const c0 = performance.now()
    calculateProductivityDistribution({
      sessions: ds.sessions,
      studySessions: ds.studySessions,
      studyResources: ds.studyResources,
      idleSessions: ds.idleSessions,
      selectedDate: ds.targetDate,
      period: 'Daily',
      cycleConfig,
    })
    tProd.push(performance.now() - c0)

    const d0 = performance.now()
    const refDate = ds.targetDate.toISOString().slice(0, 10)
    calculateAuthoritativeStudyStreak({
      referenceCycleDate: refDate,
      activeCycleDate: refDate,
      isActiveCycleInProgress: true,
      dailyGoalSeconds: 3600,
      goalAchievements: [],
      getCycleStudySeconds: (cycleDate: string) => {
        const parsed = new Date(`${cycleDate}T12:00:00.000Z`)
        return calculateAuthoritativeStudyMetrics({
          trackingSessions: ds.sessions,
          idleSessions: ds.idleSessions,
          studySessions: ds.studySessions,
          studyResources: ds.studyResources,
          selectedDate: Number.isNaN(parsed.getTime()) ? ds.targetDate : parsed,
          period: 'Daily',
          cycleConfig,
        }).totalStudySeconds
      },
    })
    tStreak.push(performance.now() - d0)
  }

  const memDeltaMB = Number(((process.memoryUsage().heapUsed - memBefore) / (1024 * 1024)).toFixed(2))
  console.log(
    JSON.stringify({
      days,
      sessionsCount: ds.sessions.length,
      timelineMs: median(tTimeline),
      studyMetricsMs: median(tStudy),
      prodDistMs: median(tProd),
      streakMs: median(tStreak),
      heapDeltaMB: memDeltaMB,
    })
  )
}
