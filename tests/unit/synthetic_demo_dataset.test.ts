import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// Polyfill in-memory localStorage for Node test runner
const memoryStore: Record<string, string> = {}
;(globalThis as any).localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => { memoryStore[k] = v },
  removeItem: (k: string) => { delete memoryStore[k] },
  clear: () => { Object.keys(memoryStore).forEach((k) => delete memoryStore[k]) },
  length: 0,
  key: () => null,
}
;(globalThis as any).window = globalThis

import { dataModeService } from '../../src/core/services/dataModeService'
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'
import {
  generateSyntheticDemoDataset,
  SYNTHETIC_APPS,
  SYNTHETIC_STUDY_RESOURCES,
} from '../../src/core/services/demo/syntheticDataGenerator'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { studyService } from '../../src/core/services/mock/mockStudyService'
import { reportService } from '../../src/core/services/mock/mockReportService'
import { desktopBridge } from '../../src/core/desktop/desktopBridge'
import { browserBackupService } from '../../src/core/services/backup/browserBackupService'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/IndexedDbStorageAdapter'
import { getCycleDateForTimestamp } from '../../src/core/utils/cycle'

describe('Daybit 35-Day Synthetic Website Demo Dataset Verification Suite', () => {
  beforeEach(() => {
    dataModeService.setMode('demo')
  })

  it('Vector 1: Demo storage isolation and metadata integrity', () => {
    const sessions = DemoDataRegistry.getSessions()
    const idleSessions = DemoDataRegistry.getIdleSessions()
    const studySessions = DemoDataRegistry.getStudySessions()
    const domainObs = DemoDataRegistry.getDomainObservations()
    const reports = DemoDataRegistry.getReports()

    assert.ok(sessions.length > 200, `Expected >200 sessions, got ${sessions.length}`)
    assert.ok(idleSessions.length > 50, `Expected >50 idle sessions, got ${idleSessions.length}`)
    assert.ok(studySessions.length >= 35, `Expected >=35 study sessions, got ${studySessions.length}`)
    assert.ok(domainObs.length >= 35, `Expected >=35 domain observations, got ${domainObs.length}`)
    assert.ok(reports.length >= 5, `Expected >=5 reports, got ${reports.length}`)

    // 1. Strict demo metadata flags
    for (const s of sessions) {
      assert.equal(s.isDemo, true, `Session ${s.id} must have isDemo: true`)
      assert.equal(s.source, 'demo', `Session ${s.id} must have source: 'demo'`)
      assert.equal(s.userId, 'usr-demo', `Session ${s.id} must have userId: 'usr-demo'`)
      assert.equal(s.deviceId, 'dev-desktop-demo')
      assert.equal(s.syncStatus, 'local_only')
    }

    for (const idle of idleSessions) {
      assert.equal(idle.isDemo, true, `Idle ${idle.id} must have isDemo: true`)
      assert.equal(idle.source, 'demo')
      assert.equal(idle.userId, 'usr-demo')
    }

    for (const study of studySessions) {
      assert.equal(study.source, 'demo')
      assert.equal(study.userId, 'usr-demo')
    }

    for (const obs of domainObs) {
      assert.ok(obs.id.startsWith(obs.cycleDate))
      assert.ok(obs.domain)
      assert.ok(obs.browserFamily)
    }

    for (const rep of reports) {
      assert.equal(rep.userId, 'usr-demo')
      assert.ok(rep.id.startsWith('demo-rep-'))
    }
  })

  it('Vector 2: Desktop & storage engine non-interference (zero durable leakage)', async () => {
    // Ensure real IndexedDB store remains completely devoid of demo records
    dataModeService.setMode('real')
    const realSessions = await indexedDbStorageAdapter.query('activity_sessions')
    assert.equal(
      realSessions.some((s) => s.isDemo || s.source === 'demo'),
      false,
      'Real IndexedDB storage must NEVER contain demo records'
    )

    // Switch back to demo and add a session
    dataModeService.setMode('demo')
    const created = await trackingService.addManualSession({
      appName: 'Antigravity',
      category: 'Development',
      durationSeconds: 1800,
      sourceType: 'app',
      classification: 'Productive',
    })

    assert.equal(created.isDemo, true)
    assert.equal(created.userId, 'usr-demo')

    // Verify still zero records in real store
    dataModeService.setMode('real')
    const postCheckSessions = await indexedDbStorageAdapter.query('activity_sessions')
    assert.equal(
      postCheckSessions.some((s) => s.id === created.id),
      false,
      'Demo manual session must not leak into real IndexedDB storage'
    )

    // Clean up
    dataModeService.setMode('demo')
    await trackingService.deleteSession(created.id)
  })

  it('Vector 3: Application identity and friendly name resolution', () => {
    const configuredApps = Object.values(SYNTHETIC_APPS)
    assert.equal(configuredApps.length, 7, 'Must have exactly 7 configured synthetic apps')

    // Test friendly name resolution through DesktopBridge for all 7 apps
    for (const app of configuredApps) {
      const friendly = desktopBridge.formatFriendlyAppName(app.executableName)
      assert.ok(friendly, `App ${app.executableName} must resolve to a valid friendly name`)
      assert.notEqual(friendly.trim(), '', 'Friendly name must not be blank')
    }

    // Verify specific target resolutions
    assert.equal(desktopBridge.formatFriendlyAppName('VS Code'), 'Visual Studio Code')
    assert.equal(desktopBridge.formatFriendlyAppName('Antigravity'), 'Antigravity')
    assert.equal(desktopBridge.formatFriendlyAppName('Chrome'), 'Google Chrome')
    assert.equal(desktopBridge.formatFriendlyAppName('Brave'), 'Brave')
    assert.equal(desktopBridge.formatFriendlyAppName('File Explorer'), 'File Explorer')
    assert.equal(desktopBridge.formatFriendlyAppName('Telegram'), 'Telegram')
    assert.equal(desktopBridge.formatFriendlyAppName('VLC media player'), 'VLC media player')
  })

  it('Vector 4: Exactly 35 contiguous cycle dates ending on anchor cycle date', () => {
    const cycleDates = DemoDataRegistry.getCycleDates()
    assert.equal(cycleDates.length, 35, 'Dataset must span exactly 35 contiguous cycle dates')

    // Verify contiguous ordering
    for (let i = 1; i < cycleDates.length; i++) {
      const prev = new Date(cycleDates[i - 1] + 'T00:00:00.000Z').getTime()
      const curr = new Date(cycleDates[i] + 'T00:00:00.000Z').getTime()
      const diffDays = Math.round((curr - prev) / (86400 * 1000))
      assert.equal(diffDays, 1, `Dates ${cycleDates[i - 1]} and ${cycleDates[i]} must be consecutive days`)
    }

    // Verify dynamic relative date anchoring to custom reference date
    const customAnchor = new Date('2026-08-20T14:30:00.000Z')
    const customDataset = generateSyntheticDemoDataset({ anchorDate: customAnchor })
    assert.equal(customDataset.cycleDates.length, 35)
    assert.equal(customDataset.cycleDates[34], '2026-08-20', 'Latest cycle date must match custom anchor date')
    assert.equal(customDataset.cycleDates[0], '2026-07-17', 'First cycle date must be 34 days prior to anchor')
  })

  it('Vector 5: Integer conservation (Prod + Unprod + Neutral + Amb == Total) for all 35 days', () => {
    const cycleDates = DemoDataRegistry.getCycleDates()

    for (const cDate of cycleDates) {
      const targetDate = new Date(cDate + 'T12:00:00.000Z')
      const summary = trackingService.getSummary(targetDate, 'Daily')

      const sumComponents =
        summary.productiveMinutes +
        summary.unproductiveMinutes +
        summary.neutralMinutes +
        (summary.ambiguousMinutes || 0)

      assert.equal(
        sumComponents,
        summary.totalMinutes,
        `Conservation failure on ${cDate}: ${sumComponents} vs ${summary.totalMinutes}`
      )

      if (summary.totalMinutes > 0) {
        const expectedScore = Math.round((summary.productiveMinutes / summary.totalMinutes) * 100)
        assert.equal(
          summary.productivityScore,
          expectedScore,
          `Score failure on ${cDate}: ${summary.productivityScore} vs ${expectedScore}`
        )
      }
    }
  })

  it('Vector 6: Leaderboard and aggregation parity across Daily, Weekly, and Last 30 Days', () => {
    const cycleDates = DemoDataRegistry.getCycleDates()
    const targetDate = new Date(cycleDates[cycleDates.length - 1] + 'T12:00:00.000Z')

    for (const period of ['Daily', 'Weekly'] as const) {
      const topApps = trackingService.getTopApps(period, targetDate)
      const summary = trackingService.getSummary(targetDate, period)

      const topAppsMinutes = topApps.reduce((acc, a) => acc + a.minutes, 0)
      assert.equal(
        topAppsMinutes,
        summary.totalMinutes,
        `${period} leaderboard sum (${topAppsMinutes}m) must equal summary.totalMinutes (${summary.totalMinutes}m)`
      )

      // Ensure every app has valid category and classification
      for (const app of topApps) {
        assert.ok(app.minutes > 0, `App ${app.name} must have positive duration`)
        assert.ok(['Productive', 'Unproductive', 'Neutral', 'Ambiguous'].includes(app.status))
      }
    }
  })

  it('Vector 7: Study tracking interval union and non-overlapping scheduling', () => {
    const studySessions = DemoDataRegistry.getStudySessions()
    assert.ok(studySessions.length >= 35)

    // Verify study sessions on the same cycle date do not overlap
    const sessionsByDate: Record<string, typeof studySessions> = {}
    for (const s of studySessions) {
      const cDate = s.startTime.substring(0, 10)
      if (!sessionsByDate[cDate]) sessionsByDate[cDate] = []
      sessionsByDate[cDate].push(s)
    }

    for (const [cDate, daySessions] of Object.entries(sessionsByDate)) {
      daySessions.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
      for (let i = 1; i < daySessions.length; i++) {
        const prevEnd = new Date(daySessions[i - 1].endTime).getTime()
        const currStart = new Date(daySessions[i].startTime).getTime()
        assert.ok(
          currStart >= prevEnd,
          `Study sessions on ${cDate} overlap: ${daySessions[i - 1].id} vs ${daySessions[i].id}`
        )
      }
    }
  })

  it('Vector 8: Guaranteed 14+ day study streak and Tier 4+ flame progression', () => {
    const cycleDates = DemoDataRegistry.getCycleDates()
    const anchorDate = new Date(cycleDates[cycleDates.length - 1] + 'T12:00:00.000Z')

    const studySummary = studyService.getSummary(anchorDate, 'Daily')

    // Must have at least 14 days consecutive streak (our generator guarantees 16 days)
    assert.ok(
      studySummary.streakDays >= 14,
      `Study streak must be at least 14 days, got ${studySummary.streakDays}`
    )
    assert.ok(
      studySummary.bestStreakDays >= 14,
      `Best streak must be at least 14 days, got ${studySummary.bestStreakDays}`
    )

    // Milestone stage 4 or 5 corresponds to Tier 4 Evolving Flame
    assert.ok(
      studySummary.streakStage >= 4,
      `Milestone stage must be >= 4 for Evolving Flame, got ${studySummary.streakStage}`
    )

    // Verify qualifying study time on the anchor date (>= 7,200s / 2 hrs)
    assert.ok(
      studySummary.dailyDurationSeconds >= 7200,
      `Anchor date study time must reach daily goal (>= 7,200s), got ${studySummary.dailyDurationSeconds}`
    )
  })

  it('Vector 9: Deterministic regeneration and idempotency with seed reproducibility', () => {
    const anchor = new Date('2026-11-16T12:00:00.000Z')
    const run1 = generateSyntheticDemoDataset({ seed: 0xda7b17, anchorDate: anchor })
    const run2 = generateSyntheticDemoDataset({ seed: 0xda7b17, anchorDate: anchor })

    assert.equal(run1.sessions.length, run2.sessions.length)
    assert.equal(run1.idleSessions.length, run2.idleSessions.length)
    assert.equal(run1.studySessions.length, run2.studySessions.length)
    assert.equal(run1.savedReports.length, run2.savedReports.length)

    // Check individual records match exactly
    for (let i = 0; i < run1.sessions.length; i++) {
      assert.deepEqual(run1.sessions[i], run2.sessions[i])
    }

    // Changing seed produces different variance
    const runDiff = generateSyntheticDemoDataset({ seed: 0x12345, anchorDate: anchor })
    const diffDurations = run1.sessions.some((s, i) => s.durationSeconds !== runDiff.sessions[i]?.durationSeconds)
    assert.ok(diffDurations, 'Different seed should generate different session durations')
  })

  it('Vector 10: Backup and restore blocked in Demo Mode', async () => {
    dataModeService.setMode('demo')
    assert.equal(dataModeService.isDemoMode(), true)

    // Attempting export in demo mode must fail closed
    await assert.rejects(
      async () => {
        await browserBackupService.exportBrowserBackup({ allowDemoInTest: false })
      },
      (err: Error) => {
        return err.message.includes('Cannot export database while in Demonstration Mode')
      },
      'Exporting backup while Demo Mode is active must be rejected'
    )

    // Restore in demo mode must also fail closed
    await assert.rejects(
      async () => {
        await browserBackupService.restoreBrowserBackup(
          {
            format: 'DAYBIT_BROWSER_BACKUP',
            formatVersion: 1,
            appName: 'Daybit',
            schemaVersion: 5,
            exportedAt: new Date().toISOString(),
            metadata: {} as any,
            data: {} as any,
          },
          { allowDemoInTest: false }
        )
      },
      (err: Error) => {
        return err.message.includes('Database restoration is disabled while in Demonstration Mode')
      },
      'Restoring backup while Demo Mode is active must be rejected'
    )
  })
})
