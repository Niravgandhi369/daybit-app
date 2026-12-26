import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
  calculateScreenTimeAccounting,
  isDesktopSession,
  formatAccountingDuration,
} from '../../src/core/utils/screenTimeAccounting'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'

describe('DAYBIT — Total Screen Time Accounting Unit Tests', () => {
  it('Scenario 1: 60m Brave with 20m idle -> 40m active, 20m idle, 60m total screen time', () => {
    const baseDate = '2026-11-22'
    const sessions = [
      {
        id: 'sess_brave_1',
        appName: 'Brave',
        category: 'Browsing',
        classification: 'Neutral',
        startTime: `${baseDate}T10:00:00.000Z`,
        endTime: `${baseDate}T11:00:00.000Z`,
        durationSeconds: 3600, // 60 minutes
      },
    ]

    const idleSessions = [
      {
        id: 'idle_1',
        context: 'Away from desk',
        startTime: `${baseDate}T10:20:00.000Z`,
        endTime: `${baseDate}T10:40:00.000Z`,
        durationSeconds: 1200, // 20 minutes
      },
    ]

    const result = calculateScreenTimeAccounting({ sessions, idleSessions })

    assert.strictEqual(result.activeAppMinutes, 40, 'Active App Time should be 40m (60m Brave - 20m idle)')
    assert.strictEqual(result.awakeIdleMinutes, 20, 'Awake Idle Time should be 20m')
    assert.strictEqual(result.otherAwakeMinutes, 0, 'Other Awake Time should be 0m')
    assert.strictEqual(result.totalScreenTimeMinutes, 60, 'Total Screen Time should be exactly 60m (40m + 20m)')
    assert.strictEqual(result.activeAppPercent, 67, 'Active App should be ~67%')
    assert.strictEqual(result.awakeIdlePercent, 33, 'Awake Idle should be ~33%')
    assert.strictEqual(result.otherAwakePercent, 0, 'Other Awake should be 0%')
    assert.strictEqual(result.totalScreenTimeFormatted, '1h')
    assert.strictEqual(result.activeAppFormatted, '40m')
    assert.strictEqual(result.awakeIdleFormatted, '20m')
  })

  it('Scenario 2: Desktop interval with no app active -> Other Awake Time', () => {
    const baseDate = '2026-11-22'
    const sessions = [
      {
        id: 'sess_code_1',
        appName: 'Code',
        category: 'Development',
        classification: 'Productive',
        startTime: `${baseDate}T09:00:00.000Z`,
        endTime: `${baseDate}T09:45:00.000Z`,
        durationSeconds: 2700, // 45 minutes
      },
      {
        id: 'sess_desktop_1',
        appName: 'Windows Desktop',
        category: 'System',
        classification: 'Other',
        startTime: `${baseDate}T09:45:00.000Z`,
        endTime: `${baseDate}T10:00:00.000Z`,
        durationSeconds: 900, // 15 minutes
      },
    ]

    const idleSessions: any[] = []

    const result = calculateScreenTimeAccounting({ sessions, idleSessions })

    assert.strictEqual(result.activeAppMinutes, 45, 'Active App Time should be 45m')
    assert.strictEqual(result.awakeIdleMinutes, 0, 'Awake Idle Time should be 0m')
    assert.strictEqual(result.otherAwakeMinutes, 15, 'Other Awake Time should be 15m')
    assert.strictEqual(result.totalScreenTimeMinutes, 60, 'Total Screen Time should be 60m (45 + 0 + 15)')
    assert.strictEqual(result.activeAppPercent, 75, 'Active App should be 75%')
    assert.strictEqual(result.otherAwakePercent, 25, 'Other Awake should be 25%')
    assert.strictEqual(result.totalScreenTimeFormatted, '1h')
    assert.strictEqual(result.activeAppFormatted, '45m')
    assert.strictEqual(result.otherAwakeFormatted, '15m')
  })

  it('Scenario 3: Workstation locked (Win + L) and suspension -> strictly excluded Sleep Time', () => {
    const baseDate = '2026-11-22'
    const sessions = [
      {
        id: 'sess_figma_1',
        appName: 'Figma',
        category: 'Design',
        classification: 'Productive',
        startTime: `${baseDate}T14:00:00.000Z`,
        endTime: `${baseDate}T15:00:00.000Z`,
        durationSeconds: 3600, // 60 minutes
      },
    ]

    const idleSessions = [
      {
        id: 'lock_1',
        context: 'Windows Lock (Win + L)',
        startTime: `${baseDate}T15:00:00.000Z`,
        endTime: `${baseDate}T16:30:00.000Z`,
        durationSeconds: 5400, // 90 minutes (1h 30m)
      },
    ]

    const result = calculateScreenTimeAccounting({ sessions, idleSessions })

    assert.strictEqual(result.activeAppMinutes, 60, 'Active App Time should be 60m')
    assert.strictEqual(result.awakeIdleMinutes, 0, 'Awake Idle Time should be 0m')
    assert.strictEqual(result.otherAwakeMinutes, 0, 'Other Awake Time should be 0m')
    assert.strictEqual(result.totalScreenTimeMinutes, 60, 'Total Screen Time must EXCLUDE locked sleep time (60m)')
    assert.strictEqual(result.sleepLockedMinutes, 90, 'Sleep Time should be 90m (1h 30m)')
    assert.strictEqual(result.sleepLockedFormatted, '1h 30m')
  })

  it('Scenario 4: Machine sleeps while locked -> combined union counted once as Sleep Time', () => {
    const baseDate = '2026-11-22'
    const sessions = [
      {
        id: 'sess_1',
        appName: 'Obsidian',
        category: 'Study',
        classification: 'Productive',
        startTime: `${baseDate}T10:00:00.000Z`,
        endTime: `${baseDate}T11:00:00.000Z`,
        durationSeconds: 3600,
      },
    ]

    // Locked from 11:00 to 13:00 (120m), with verified sleep gap between 11:30 and 13:00 (90m)
    const idleSessions = [
      {
        id: 'lock_with_sleep',
        context: 'Windows Lock (Win + L) (Slept 1h 30m while locked)',
        startTime: `${baseDate}T11:00:00.000Z`,
        endTime: `${baseDate}T13:00:00.000Z`,
        durationSeconds: 7200, // 120 minutes
      },
    ]

    const result = calculateScreenTimeAccounting({ sessions, idleSessions })

    assert.strictEqual(result.activeAppMinutes, 60, 'Active App Time is 60m')
    assert.strictEqual(result.sleepLockedMinutes, 120, 'Combined sleep & lock counted once (120m)')
    assert.strictEqual(result.totalScreenTimeMinutes, 60, 'Total Screen Time is 60m')
  })

  it('Scenario 5: Website duration is a subset of browser usage, never added separately', () => {
    const baseDate = '2026-11-22'
    // Brave open for 60 minutes. Within Brave, 25m on github.com and 15m on youtube.com
    const sessions = [
      {
        id: 'sess_browser_1',
        appName: 'Brave',
        category: 'Browsing',
        classification: 'Neutral',
        startTime: `${baseDate}T13:00:00.000Z`,
        endTime: `${baseDate}T14:00:00.000Z`,
        durationSeconds: 3600, // 60 minutes
      },
    ]

    const idleSessions: any[] = []

    const result = calculateScreenTimeAccounting({ sessions, idleSessions })

    // Total Screen Time must equal the browser time (60m), not 60m + 25m + 15m = 100m!
    assert.strictEqual(result.activeAppMinutes, 60)
    assert.strictEqual(result.totalScreenTimeMinutes, 60, 'Website time must NOT inflate Total Screen Time')
  })

  it('Scenario 6: Missing historical records -> does NOT invent time from gaps', () => {
    const baseDate = '2026-11-20'
    // User only used app for 30 minutes in the morning, and 30 minutes in the evening.
    // 8-hour gap in between with NO records.
    const sessions = [
      {
        id: 'sess_morning',
        appName: 'VS Code',
        category: 'Development',
        classification: 'Productive',
        startTime: `${baseDate}T08:00:00.000Z`,
        endTime: `${baseDate}T08:30:00.000Z`,
        durationSeconds: 1800, // 30 minutes
      },
      {
        id: 'sess_evening',
        appName: 'VS Code',
        category: 'Development',
        classification: 'Productive',
        startTime: `${baseDate}T17:00:00.000Z`,
        endTime: `${baseDate}T17:30:00.000Z`,
        durationSeconds: 1800, // 30 minutes
      },
    ]

    const idleSessions: any[] = []

    const result = calculateScreenTimeAccounting({ sessions, idleSessions })

    assert.strictEqual(result.activeAppMinutes, 60, 'Active App Time should be 60m')
    assert.strictEqual(result.otherAwakeMinutes, 0, 'Other Awake Time must NOT be invented from gaps (must be 0m)')
    assert.strictEqual(result.totalScreenTimeMinutes, 60, 'Total Screen Time should be exactly 60m')
  })

  it('Scenario 7: Zero activity day -> all metrics zero and formatted properly', () => {
    const result = calculateScreenTimeAccounting({ sessions: [], idleSessions: [] })

    assert.strictEqual(result.totalScreenTimeMinutes, 0)
    assert.strictEqual(result.activeAppMinutes, 0)
    assert.strictEqual(result.awakeIdleMinutes, 0)
    assert.strictEqual(result.otherAwakeMinutes, 0)
    assert.strictEqual(result.sleepLockedMinutes, 0)
    assert.strictEqual(result.activeAppPercent, 0)
    assert.strictEqual(result.awakeIdlePercent, 0)
    assert.strictEqual(result.otherAwakePercent, 0)
    assert.strictEqual(result.totalScreenTimeFormatted, '0m')
    assert.strictEqual(result.activeAppFormatted, '0m')
    assert.strictEqual(result.awakeIdleFormatted, '0m')
    assert.strictEqual(result.otherAwakeFormatted, '0m')
    assert.strictEqual(result.sleepLockedFormatted, '0m')
  })

  it('Scenario 8: Overlapping app sessions -> interval union prevents double counting', () => {
    const baseDate = '2026-11-22'
    const sessions = [
      {
        id: 'sess_app1',
        appName: 'AppOne',
        category: 'Tools',
        startTime: `${baseDate}T10:00:00.000Z`,
        endTime: `${baseDate}T10:30:00.000Z`,
        durationSeconds: 1800, // 30 minutes
      },
      {
        id: 'sess_app2',
        appName: 'AppTwo',
        category: 'Tools',
        startTime: `${baseDate}T10:15:00.000Z`,
        endTime: `${baseDate}T10:45:00.000Z`,
        durationSeconds: 1800, // 30 minutes
      },
    ]

    const result = calculateScreenTimeAccounting({ sessions, idleSessions: [] })

    // [10:00, 10:30] union [10:15, 10:45] = [10:00, 10:45] = 45 minutes
    assert.strictEqual(result.activeAppMinutes, 45, 'Overlapping app sessions union must be 45m, not 60m')
    assert.strictEqual(result.totalScreenTimeMinutes, 45)
  })

  it('Scenario 9: Precedence order (Sleep > Awake Idle > Active App > Other Awake)', () => {
    const baseDate = '2026-11-22'
    // Simultaneous overlap test:
    // User had Brave open [10:00 - 11:00] (60m)
    // Awake idle occurred [10:20 - 10:50] (30m)
    // Windows locked [10:40 - 11:00] (20m)
    const sessions = [
      {
        id: 'sess_brave',
        appName: 'Brave',
        category: 'Browsing',
        startTime: `${baseDate}T10:00:00.000Z`,
        endTime: `${baseDate}T11:00:00.000Z`,
        durationSeconds: 3600,
      },
    ]

    const idleSessions = [
      {
        id: 'idle_awake',
        context: 'Away from desk',
        startTime: `${baseDate}T10:20:00.000Z`,
        endTime: `${baseDate}T10:50:00.000Z`,
        durationSeconds: 1800, // 30m
      },
      {
        id: 'idle_lock',
        context: 'Windows Lock (Win + L)',
        startTime: `${baseDate}T10:40:00.000Z`,
        endTime: `${baseDate}T11:00:00.000Z`,
        durationSeconds: 1200, // 20m
      },
    ]

    const result = calculateScreenTimeAccounting({ sessions, idleSessions })

    // Breakdown:
    // Sleep [10:40 - 11:00]: 20m
    // Awake Idle [10:20 - 10:40]: 20m (since 10:40-10:50 is locked sleep)
    // Active App [10:00 - 10:20]: 20m (since 10:20-11:00 is idle/sleep)
    assert.strictEqual(result.sleepLockedMinutes, 20, 'Sleep Time should be 20m')
    assert.strictEqual(result.awakeIdleMinutes, 20, 'Awake Idle Time should be 20m')
    assert.strictEqual(result.activeAppMinutes, 20, 'Active App Time should be 20m')
    assert.strictEqual(result.totalScreenTimeMinutes, 40, 'Total Screen Time should be 40m (20m App + 20m Idle)')
  })

  it('Scenario 10: Non-overlapping additivity invariant', () => {
    const baseDate = '2026-11-22'
    const sessions = [
      {
        id: 'sess_1',
        appName: 'VS Code',
        category: 'Development',
        startTime: `${baseDate}T09:00:00.000Z`,
        endTime: `${baseDate}T10:00:00.000Z`,
        durationSeconds: 3600,
      },
      {
        id: 'sess_desktop',
        appName: 'Windows Desktop',
        category: 'System',
        startTime: `${baseDate}T10:30:00.000Z`,
        endTime: `${baseDate}T10:50:00.000Z`,
        durationSeconds: 1200,
      },
    ]

    const idleSessions = [
      {
        id: 'idle_1',
        context: 'Away from desk',
        startTime: `${baseDate}T10:00:00.000Z`,
        endTime: `${baseDate}T10:30:00.000Z`,
        durationSeconds: 1800,
      },
      {
        id: 'idle_lock',
        context: 'Windows Lock',
        startTime: `${baseDate}T11:00:00.000Z`,
        endTime: `${baseDate}T11:30:00.000Z`,
        durationSeconds: 1800,
      },
    ]

    const result = calculateScreenTimeAccounting({ sessions, idleSessions })

    // Total Screen Time = Active App + Awake Idle + Other Awake
    assert.strictEqual(
      result.totalScreenTimeMinutes,
      result.activeAppMinutes + result.awakeIdleMinutes + result.otherAwakeMinutes,
      'Reconciliation invariant must hold exactly'
    )
    assert.strictEqual(
      result.activeAppPercent + result.awakeIdlePercent + result.otherAwakePercent,
      100,
      'Percentages must sum to exactly 100%'
    )
  })

  it('Scenario 11: Top Apps leaderboard excludes Windows Desktop', () => {
    const topApps = trackingService.getTopApps('Daily')
    const hasDesktop = topApps.some((app) => isDesktopSession({ appName: app.name }))
    assert.strictEqual(hasDesktop, false, 'Top Apps leaderboard MUST NOT contain Windows Desktop')
  })

  it('Scenario 12: isDesktopSession detection helper accuracy', () => {
    assert.strictEqual(isDesktopSession({ appName: 'Windows Desktop' }), true)
    assert.strictEqual(isDesktopSession({ appName: 'Desktop' }), true)
    assert.strictEqual(isDesktopSession({ appName: 'windows shell' }), true)
    assert.strictEqual(isDesktopSession({ appName: 'explorer.exe', category: 'System' }), true)
    assert.strictEqual(isDesktopSession({ appName: 'explorer.exe', category: 'Other' }), true)

    assert.strictEqual(isDesktopSession({ appName: 'explorer.exe', category: 'Productive' }), false)
    assert.strictEqual(isDesktopSession({ appName: 'code.exe' }), false)
    assert.strictEqual(isDesktopSession({ appName: 'brave.exe' }), false)
    assert.strictEqual(isDesktopSession({ appName: 'chrome.exe' }), false)
  })

  it('Scenario 13: Duration formatting helpers', () => {
    assert.strictEqual(formatAccountingDuration(0), '0m')
    assert.strictEqual(formatAccountingDuration(45), '45m')
    assert.strictEqual(formatAccountingDuration(60), '1h')
    assert.strictEqual(formatAccountingDuration(75), '1h 15m')
    assert.strictEqual(formatAccountingDuration(150), '2h 30m')
  })
})
