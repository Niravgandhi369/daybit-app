import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { calculateProductivityDistribution } from '../../src/core/utils/productivityDistribution'
import { normalizeBrowserAppName } from '../../src/core/services/mock/mockTrackingService'
import { classificationHistoryService } from '../../src/core/services/classificationHistoryService'
import { resolveTargetAliases, getOverrideForTarget, isTargetStudyResource } from '../../src/core/utils/targetAliases'
import { classificationService } from '../../src/core/services'
import { calculateAuthoritativeStudyMetrics } from '../../src/core/utils/authoritativeStudyCalculation'
import type { ActivitySession } from '../../src/core/models/activity.model'
import type { IdleSession } from '../../src/core/models/idle.model'
import type { StudyResource } from '../../src/core/models/study.model'

describe('Critical Classification-to-Dashboard Accuracy Suite', () => {
  const baseDate = new Date('2026-11-22T00:00:00.000Z')
  const cycleConfig = { resetTime: '00:00', timezone: 'UTC', weekStartDay: 'monday' as const }

  test('1. Normalizes browser application names across native executables, friendly names, and extension labels', () => {
    assert.equal(normalizeBrowserAppName('Google Chrome'), 'chrome')
    assert.equal(normalizeBrowserAppName('chrome.exe'), 'chrome')
    assert.equal(normalizeBrowserAppName('Browser (chrome)'), 'chrome')
    assert.equal(normalizeBrowserAppName('Microsoft Edge'), 'edge')
    assert.equal(normalizeBrowserAppName('msedge.exe'), 'edge')
    assert.equal(normalizeBrowserAppName('Browser (edge)'), 'edge')
    assert.equal(normalizeBrowserAppName('Brave Browser'), 'brave')
    assert.equal(normalizeBrowserAppName('brave.exe'), 'brave')
    assert.equal(normalizeBrowserAppName('Browser (brave)'), 'brave')
    assert.equal(normalizeBrowserAppName('Mozilla Firefox'), 'firefox')
    assert.equal(normalizeBrowserAppName('firefox.exe'), 'firefox')
    assert.equal(normalizeBrowserAppName('Browser (firefox)'), 'firefox')
    assert.equal(normalizeBrowserAppName('Opera'), 'opera')
    assert.equal(normalizeBrowserAppName('Browser (opera)'), 'opera')
  })

  test('2. Resolves target aliases for applications (executable name <-> friendly name)', () => {
    const codeAliases = resolveTargetAliases('code.exe')
    assert.ok(codeAliases.includes('code.exe'))
    assert.ok(codeAliases.includes('code'))
    assert.ok(codeAliases.includes('vs code'))
    assert.ok(codeAliases.includes('visual studio code'))

    const vsCodeAliases = resolveTargetAliases('VS Code')
    assert.ok(vsCodeAliases.includes('code.exe'))
    assert.ok(vsCodeAliases.includes('code'))
    assert.ok(vsCodeAliases.includes('vs code'))

    const slackAliases = resolveTargetAliases('slack.exe')
    assert.ok(slackAliases.includes('slack'))
  })

  test('3. Resolves target aliases for website domains (www. prefix)', () => {
    const ytAliases = resolveTargetAliases('youtube.com')
    assert.ok(ytAliases.includes('youtube.com'))
    assert.ok(ytAliases.includes('www.youtube.com'))

    const wwwYtAliases = resolveTargetAliases('www.youtube.com')
    assert.ok(wwwYtAliases.includes('youtube.com'))
    assert.ok(wwwYtAliases.includes('www.youtube.com'))
  })

  test('4. Eliminates double counting between desktop browser and browser companion extension', () => {
    const desktopChrome: ActivitySession = {
      id: 'desk-chrome-1',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Google Chrome',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T09:00:00.000Z',
      endTime: '2026-11-22T10:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Neutral',
      category: 'Browsing',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T09:00:00Z',
      updatedAt: '2026-11-22T10:00:00Z',
      deletedAt: null,
    }

    const extYouTube: ActivitySession = {
      id: 'ext-yt-1',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Browser (chrome)',
      domain: 'youtube.com',
      source: 'browser_extension',
      sourceType: 'website',
      startTime: '2026-11-22T09:00:00.000Z',
      endTime: '2026-11-22T10:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Unproductive',
      category: 'Entertainment',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T09:00:00Z',
      updatedAt: '2026-11-22T10:00:00Z',
      deletedAt: null,
    }

    const dist = calculateProductivityDistribution({
      sessions: [desktopChrome, extYouTube],
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: {},
    })

    // Total active screen time must be exactly 60 minutes, not 120 minutes!
    assert.equal(dist.totalMinutes, 60)
    const unprodGroup = dist.groups.find((g) => g.key === 'unproductive')
    assert.equal(unprodGroup?.minutes, 60)
    const otherGroup = dist.groups.find((g) => g.key === 'other')
    assert.equal(otherGroup?.minutes, 0)
  })

  test('5. Reclassifying website from Unproductive to Study updates Overview distribution', () => {
    const desktopChrome: ActivitySession = {
      id: 'desk-chrome-2',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Google Chrome',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T09:00:00.000Z',
      endTime: '2026-11-22T10:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Neutral',
      category: 'Browsing',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T09:00:00Z',
      updatedAt: '2026-11-22T10:00:00Z',
      deletedAt: null,
    }

    const extYouTube: ActivitySession = {
      id: 'ext-yt-2',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Browser (chrome)',
      domain: 'youtube.com',
      source: 'browser_extension',
      sourceType: 'website',
      startTime: '2026-11-22T09:00:00.000Z',
      endTime: '2026-11-22T10:00:00.000Z',
      durationSeconds: 3600,
      classification: 'Unproductive',
      category: 'Entertainment',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T09:00:00Z',
      updatedAt: '2026-11-22T10:00:00Z',
      deletedAt: null,
    }

    // Overriding youtube.com to Study
    const dist = calculateProductivityDistribution({
      sessions: [desktopChrome, extYouTube],
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: { 'youtube.com': 'Study' },
    })

    assert.equal(dist.totalMinutes, 60)
    const studyGroup = dist.groups.find((g) => g.key === 'study')
    assert.equal(studyGroup?.minutes, 60)
    const unprodGroup = dist.groups.find((g) => g.key === 'unproductive')
    assert.equal(unprodGroup?.minutes, 0)
  })

  test('6. Matching process name code.exe when rule is defined on friendly name VS Code', () => {
    classificationHistoryService.recordRuleChange('app', 'VS Code', 'Study', true, '2026-11-22T00:00:00.000Z')

    const codeSession: ActivitySession = {
      id: 'desk-code-1',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'code.exe',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T13:00:00.000Z',
      endTime: '2026-11-22T14:30:00.000Z',
      durationSeconds: 5400, // 90 min
      classification: 'Other',
      category: 'Development',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T13:00:00Z',
      updatedAt: '2026-11-22T14:30:00Z',
      deletedAt: null,
    }

    const dist = calculateProductivityDistribution({
      sessions: [codeSession],
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: { 'VS Code': 'Study' },
    })

    assert.equal(dist.totalMinutes, 90)
    const studyGroup = dist.groups.find((g) => g.key === 'study')
    assert.equal(studyGroup?.minutes, 90)
    assert.equal(dist.groups.find((g) => g.key === 'other')?.minutes, 0)
  })

  test('7. Same website domain across multiple browsers (Chrome and Brave)', () => {
    const desktopChrome: ActivitySession = {
      id: 'desk-ch-3',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'chrome.exe',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T10:30:00.000Z',
      durationSeconds: 1800, // 30 min
      classification: 'Other',
      category: 'Browsing',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00Z',
      updatedAt: '2026-11-22T10:30:00Z',
      deletedAt: null,
    }

    const extChromeChatGPT: ActivitySession = {
      id: 'ext-ch-gpt',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Browser (chrome)',
      domain: 'chatgpt.com',
      source: 'browser_extension',
      sourceType: 'website',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T10:30:00.000Z',
      durationSeconds: 1800, // 30 min
      classification: 'Productive',
      category: 'AI & Research',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00Z',
      updatedAt: '2026-11-22T10:30:00Z',
      deletedAt: null,
    }

    const desktopBrave: ActivitySession = {
      id: 'desk-br-1',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Brave Browser',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T11:00:00.000Z',
      endTime: '2026-11-22T11:30:00.000Z',
      durationSeconds: 1800, // 30 min
      classification: 'Other',
      category: 'Browsing',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:00:00Z',
      updatedAt: '2026-11-22T11:30:00Z',
      deletedAt: null,
    }

    const extBraveChatGPT: ActivitySession = {
      id: 'ext-br-gpt',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Browser (brave)',
      domain: 'chatgpt.com',
      source: 'browser_extension',
      sourceType: 'website',
      startTime: '2026-11-22T11:00:00.000Z',
      endTime: '2026-11-22T11:30:00.000Z',
      durationSeconds: 1800, // 30 min
      classification: 'Productive',
      category: 'AI & Research',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:00:00Z',
      updatedAt: '2026-11-22T11:30:00Z',
      deletedAt: null,
    }

    const dist = calculateProductivityDistribution({
      sessions: [desktopChrome, extChromeChatGPT, desktopBrave, extBraveChatGPT],
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: { 'chatgpt.com': 'Study' },
    })

    // Total must be 30m + 30m = 60m (zero double counting!)
    assert.equal(dist.totalMinutes, 60)
    assert.equal(dist.groups.find((g) => g.key === 'study')?.minutes, 60)
    assert.equal(dist.groups.find((g) => g.key === 'other')?.minutes, 0)
  })

  test('8. Idle and lock intervals are strictly excluded before classification allocation', () => {
    const desktopChrome: ActivitySession = {
      id: 'desk-ch-4',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'chrome.exe',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T10:00:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      durationSeconds: 3600, // 60 min
      classification: 'Productive',
      category: 'Browsing',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:00:00Z',
      updatedAt: '2026-11-22T11:00:00Z',
      deletedAt: null,
    }

    // 20 minutes of Lock/Sleep inside the hour
    const idleSession: IdleSession = {
      id: 'idle-1',
      userId: 'u1',
      deviceId: 'd1',
      startTime: '2026-11-22T10:20:00.000Z',
      endTime: '2026-11-22T10:40:00.000Z',
      durationSeconds: 1200, // 20 min
      status: 'Away',
      context: 'Windows Lock Screen',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:20:00Z',
      updatedAt: '2026-11-22T10:40:00Z',
      deletedAt: null,
    }

    const dist = calculateProductivityDistribution({
      sessions: [desktopChrome],
      studySessions: [],
      studyResources: [],
      idleSessions: [idleSession],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: {},
    })

    // 60 min - 20 min lock = 40 min active screen time
    assert.equal(dist.totalMinutes, 40)
    assert.equal(dist.groups.find((g) => g.key === 'productive')?.minutes, 40)
  })

  test('9. Prospective change preserves older activity while routing new usage to both Overview charts', () => {
    // 1. Prior activity: 09:00 - 09:30 under initial Productive rule
    classificationHistoryService.recordRuleChange('app', 'VS Code', 'Productive', false, '2026-11-22T08:00:00.000Z')

    // 2. Prospective rule change at 09:30 to Study
    classificationHistoryService.recordRuleChange('app', 'VS Code', 'Study', true, '2026-11-22T09:30:00.000Z')

    const morningSession: ActivitySession = {
      id: 's-code-prior',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'code.exe',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T09:00:00.000Z',
      endTime: '2026-11-22T09:30:00.000Z',
      durationSeconds: 1800, // 30 min
      classification: 'Productive',
      category: 'Development',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T09:00:00Z',
      updatedAt: '2026-11-22T09:30:00Z',
      deletedAt: null,
    }

    const newSession: ActivitySession = {
      id: 's-code-new',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'code.exe',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T09:30:00.000Z',
      endTime: '2026-11-22T10:00:00.000Z',
      durationSeconds: 1800, // 30 min
      classification: 'Study',
      category: 'Development',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T09:30:00Z',
      updatedAt: '2026-11-22T10:00:00Z',
      deletedAt: null,
    }

    const dist = calculateProductivityDistribution({
      sessions: [morningSession, newSession],
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: { 'VS Code': 'Study' },
    })

    // Total active screen time = 60m
    assert.equal(dist.totalMinutes, 60)

    // Breakdown bar chart groups
    const prodGroup = dist.groups.find((g) => g.key === 'productive')
    const studyGroup = dist.groups.find((g) => g.key === 'study')
    assert.equal(prodGroup?.minutes, 30, 'Older activity strictly retains 30m Productive')
    assert.equal(studyGroup?.minutes, 30, 'New activity reaches 30m Study')

    // Donut chart slices
    const prodDonut = dist.donutData.find((d) => d.name === 'Productive')
    const studyDonut = dist.donutData.find((d) => d.name === 'Study')
    assert.equal(prodDonut?.minutes, 30, 'Donut slice reflects 30m Productive')
    assert.equal(prodDonut?.value, 50, 'Donut percentage reflects 50% Productive')
    assert.equal(studyDonut?.minutes, 30, 'Donut slice reflects 30m Study')
    assert.equal(studyDonut?.value, 50, 'Donut percentage reflects 50% Study')
  })

  test('10. Complete propagation flow for application classification', () => {
    // 1. Initial rule at 08:00 - Slack is Productive
    classificationHistoryService.recordRuleChange('app', 'Slack', 'Productive', false, '2026-11-22T08:00:00.000Z')

    // 2. User changes application classification to Study at 10:00
    const changeTimestampMs = Date.parse('2026-11-22T10:00:00.000Z')
    classificationService.updateCategory('Slack', 'Study', changeTimestampMs)

    // 3. Classification is saved correctly in overrides
    const item = classificationService.getItems().find((i) => i.name.toLowerCase() === 'slack')
    assert.equal(item?.category, 'Study', 'Saved category must be Study')

    // 4. Effective-dated history records change timestamp
    const history = classificationHistoryService.getHistory('app', 'Slack')
    assert.ok(history.length > 0, 'History entry recorded')
    const activeEntry = history.find((e) => e.effectiveTo === null && !e.isDeleted)
    assert.ok(activeEntry, 'Active history entry exists')
    assert.equal(activeEntry?.classification, 'Study')
    assert.equal(activeEntry?.effectiveFrom, new Date(changeTimestampMs).toISOString())

    // 5. Tracking records match correct executable name via target aliases
    const aliases = resolveTargetAliases('slack.exe')
    assert.ok(aliases.includes('slack'), 'Alias mapping bridges slack.exe to Slack')

    // 6. New eligible usage (10:15 - 11:00 = 45m)
    const newSession: ActivitySession = {
      id: 'sess-slack-prop-1',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'slack.exe',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T10:15:00.000Z',
      endTime: '2026-11-22T11:00:00.000Z',
      durationSeconds: 2700, // 45 min
      classification: 'Other',
      category: 'Communication',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T10:15:00Z',
      updatedAt: '2026-11-22T11:00:00Z',
      deletedAt: null,
    }

    const dist = calculateProductivityDistribution({
      sessions: [newSession],
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: { 'Slack': 'Study' },
    })

    // 7. Overview Productivity Distribution updates
    const studyDonut = dist.donutData.find((d) => d.name === 'Study')
    assert.equal(studyDonut?.minutes, 45, 'Overview Donut has 45m Study')
    assert.equal(studyDonut?.value, 100, 'Overview Donut has 100% Study')

    // 8. Overview Daily Productivity Breakdown updates
    const studyGroup = dist.groups.find((g) => g.key === 'study')
    assert.equal(studyGroup?.minutes, 45, 'Breakdown group has 45m Study')

    // 9. Study Resource and Total Study Time calculations update
    const studyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: [newSession],
      studySessions: [],
      studyResources: [{ id: 'sr-slack', userId: 'u1', name: 'Slack', type: 'Application', isStudyEnabled: true, category: 'Online Course', syncStatus: 'local_only', version: 1, createdAt: '2026-11-22T10:00:00Z', updatedAt: '2026-11-22T10:00:00Z', deletedAt: null }],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
    })
    assert.equal(studyMetrics.studyResourcesScreenSeconds, 2700, 'Metric A = 45m (2700s)')
    assert.equal(studyMetrics.totalStudySeconds, 2700, 'Total Study Time = 45m (2700s)')
  })

  test('11. Complete propagation flow for website classification', () => {
    // 1. User changes website classification to Study
    const changeTimestampMs = Date.parse('2026-11-22T11:00:00.000Z')
    classificationService.updateCategory('khanacademy.org', 'Study', changeTimestampMs)

    // 2. Classification is saved correctly in overrides
    const item = classificationService.getItems().find((i) => i.name.toLowerCase() === 'khanacademy.org')
    assert.equal(item?.category, 'Study', 'Saved category must be Study')

    // 3. Effective-dated history records change timestamp
    const history = classificationHistoryService.getHistory('website', 'khanacademy.org')
    assert.ok(history.length > 0, 'History entry recorded')
    const activeEntry = history.find((e) => e.effectiveTo === null && !e.isDeleted)
    assert.ok(activeEntry, 'Active history entry exists')
    assert.equal(activeEntry?.classification, 'Study')
    assert.equal(activeEntry?.effectiveFrom, new Date(changeTimestampMs).toISOString())

    // 4. Target aliases match www. prefix
    const aliases = resolveTargetAliases('www.khanacademy.org')
    assert.ok(aliases.includes('khanacademy.org'), 'Alias bridges www.khanacademy.org to khanacademy.org')

    // 5. Parent browser + website sessions (Brave + khanacademy.org, 11:15 - 12:00 = 45m)
    const browserSession: ActivitySession = {
      id: 'sess-br-prop',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'brave.exe',
      source: 'desktop_agent',
      sourceType: 'app',
      startTime: '2026-11-22T11:15:00.000Z',
      endTime: '2026-11-22T12:00:00.000Z',
      durationSeconds: 2700,
      classification: 'Neutral',
      category: 'Browsing',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:15:00Z',
      updatedAt: '2026-11-22T12:00:00Z',
      deletedAt: null,
    }

    const websiteSession: ActivitySession = {
      id: 'sess-web-prop',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Browser (brave)',
      domain: 'khanacademy.org',
      source: 'browser_extension',
      sourceType: 'website',
      startTime: '2026-11-22T11:15:00.000Z',
      endTime: '2026-11-22T12:00:00.000Z',
      durationSeconds: 2700,
      classification: 'Study',
      category: 'Online Learning',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T11:15:00Z',
      updatedAt: '2026-11-22T12:00:00Z',
      deletedAt: null,
    }

    const dist = calculateProductivityDistribution({
      sessions: [browserSession, websiteSession],
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: { 'khanacademy.org': 'Study' },
    })

    // 6. Total screen time = 45m (zero double counting!)
    assert.equal(dist.totalMinutes, 45)

    // 7. Both Overview charts agree
    assert.equal(dist.donutData.find((d) => d.name === 'Study')?.minutes, 45)
    assert.equal(dist.groups.find((g) => g.key === 'study')?.minutes, 45)

    // 8. Study metrics update
    const studyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: [browserSession, websiteSession],
      studySessions: [],
      studyResources: [{ id: 'sr-khan', userId: 'u1', name: 'khanacademy.org', type: 'Website', isStudyEnabled: true, category: 'Online Learning', syncStatus: 'local_only', version: 1, createdAt: '2026-11-22T11:00:00Z', updatedAt: '2026-11-22T11:00:00Z', deletedAt: null }],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
    })
    assert.equal(studyMetrics.studyResourcesScreenSeconds, 2700)
    assert.equal(studyMetrics.totalStudySeconds, 2700)
  })

  test('12. Controlled prospective-only history for website reclassification', () => {
    // 1. Initial rule at 09:00 - practicepaper.in is Productive
    classificationHistoryService.recordRuleChange('website', 'practicepaper.in', 'Productive', false, '2026-11-22T09:00:00.000Z')

    // 2. Prospective rule change at 09:30 - practicepaper.in becomes Study
    classificationHistoryService.recordRuleChange('website', 'practicepaper.in', 'Study', true, '2026-11-22T09:30:00.000Z')

    // Prior session (09:00 - 09:30 = 30 min)
    const priorWebSession: ActivitySession = {
      id: 'sess-web-prior',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Browser (chrome)',
      domain: 'practicepaper.in',
      source: 'browser_extension',
      sourceType: 'website',
      startTime: '2026-11-22T09:00:00.000Z',
      endTime: '2026-11-22T09:30:00.000Z',
      durationSeconds: 1800, // 30 min
      classification: 'Productive',
      category: 'Education',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T09:00:00Z',
      updatedAt: '2026-11-22T09:30:00Z',
      deletedAt: null,
    }

    // New session (09:30 - 10:00 = 30 min)
    const newWebSession: ActivitySession = {
      id: 'sess-web-new',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Browser (chrome)',
      domain: 'practicepaper.in',
      source: 'browser_extension',
      sourceType: 'website',
      startTime: '2026-11-22T09:30:00.000Z',
      endTime: '2026-11-22T10:00:00.000Z',
      durationSeconds: 1800, // 30 min
      classification: 'Study',
      category: 'Education',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T09:30:00Z',
      updatedAt: '2026-11-22T10:00:00Z',
      deletedAt: null,
    }

    const dist = calculateProductivityDistribution({
      sessions: [priorWebSession, newWebSession],
      studySessions: [],
      studyResources: [],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: { 'practicepaper.in': 'Study' },
    })

    // Expected Results:
    // Total Active App Time: 60 minutes
    assert.equal(dist.totalMinutes, 60, 'Total eligible Active App Time must be 60 minutes')

    // Productive: 30 minutes (50%)
    const prodGroup = dist.groups.find((g) => g.key === 'productive')
    const prodDonut = dist.donutData.find((d) => d.name === 'Productive')
    assert.equal(prodGroup?.minutes, 30, 'Breakdown group shows 30m Productive')
    assert.equal(prodDonut?.minutes, 30, 'Donut slice shows 30m Productive')
    assert.equal(prodDonut?.value, 50, 'Donut percentage shows 50% Productive')

    // Study: 30 minutes (50%)
    const studyGroup = dist.groups.find((g) => g.key === 'study')
    const studyDonut = dist.donutData.find((d) => d.name === 'Study')
    assert.equal(studyGroup?.minutes, 30, 'Breakdown group shows 30m Study')
    assert.equal(studyDonut?.minutes, 30, 'Donut slice shows 30m Study')
    assert.equal(studyDonut?.value, 50, 'Donut percentage shows 50% Study')

    // Both Overview charts strictly agree
    assert.equal(prodDonut?.minutes, prodGroup?.minutes, 'Donut and Breakdown agree on Productive minutes')
    assert.equal(studyDonut?.minutes, studyGroup?.minutes, 'Donut and Breakdown agree on Study minutes')
  })

  test('13. Study Time invariants: Metric A, Metric B, pending review exclusion, and offline study isolation', () => {
    // 1. Resource activity (Metric A): 60m LeetCode
    const leetCodeSession: ActivitySession = {
      id: 'sess-leet-1',
      userId: 'u1',
      deviceId: 'd1',
      appName: 'Browser (chrome)',
      domain: 'leetcode.com',
      source: 'browser_extension',
      sourceType: 'website',
      startTime: '2026-11-22T14:00:00.000Z',
      endTime: '2026-11-22T15:00:00.000Z',
      durationSeconds: 3600, // 60 min
      classification: 'Study',
      category: 'Online Learning',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T14:00:00Z',
      updatedAt: '2026-11-22T15:00:00Z',
      deletedAt: null,
    }

    const studyResource: StudyResource = {
      id: 'sr-leet',
      userId: 'u1',
      name: 'leetcode.com',
      type: 'Website',
      isStudyEnabled: true,
      category: 'Online Learning',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-22T14:00:00Z',
      updatedAt: '2026-11-22T14:00:00Z',
      deletedAt: null,
    }

    // 2. Pending manual session: 45m (15:00 - 15:45)
    const pendingManualSession = {
      id: 'sess-manual-pending',
      userId: 'u1',
      startTime: '2026-11-22T15:00:00.000Z',
      endTime: '2026-11-22T15:45:00.000Z',
      durationSeconds: 2700,
      status: 'pending_review' as const,
      source: 'stopwatch' as const,
      isManual: true,
      syncStatus: 'local_only' as const,
      version: 1,
      createdAt: '2026-11-22T15:45:00Z',
      updatedAt: '2026-11-22T15:45:00Z',
      deletedAt: null,
    }

    // With session pending review: pending manual study must be STRICTLY EXCLUDED
    const pendingMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: [leetCodeSession],
      studySessions: [pendingManualSession],
      studyResources: [studyResource],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
    })
    assert.equal(pendingMetrics.reviewedManualStudySeconds, 0, 'Pending manual session excluded from Metric B')
    assert.equal(pendingMetrics.totalStudySeconds, 3600, 'Total Study Time equals Metric A only (3600s)')

    // 3. Confirm manual session with offline study retained
    const confirmedManualSession = {
      ...pendingManualSession,
      status: 'confirmed' as const,
      review: {
        id: 'rev-1',
        studySessionId: 'sess-manual-pending',
        reviewedAt: '2026-11-22T15:31:00.000Z',
        untrackedOfflineSeconds: 900, // 15 min retained offline study
        retainedOfflineSeconds: 900,
        confirmedStudySeconds: 2700, // 30m active + 15m offline = 45m
        topNonStudyApps: [],
        topNonStudyWebsites: [],
        status: 'confirmed' as const,
        deductIdle: true,
        deductSleep: true,
        version: 1,
      },
    }

    const confirmedMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions: [leetCodeSession],
      studySessions: [confirmedManualSession],
      studyResources: [studyResource],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
    })
    // 60m resource study (3600s) + 45m reviewed manual study (2700s) = 105m (6300s)
    assert.equal(confirmedMetrics.reviewedManualStudySeconds, 2700, 'Metric B = 45m (2700s)')
    assert.equal(confirmedMetrics.totalStudySeconds, 6300, 'Authoritative Total Study Time = 105m (6300s)')

    // 4. Invariant: Retained offline study must NEVER inflate Active App Time in productivity charts
    const dist = calculateProductivityDistribution({
      sessions: [leetCodeSession],
      studySessions: [confirmedManualSession],
      studyResources: [studyResource],
      idleSessions: [],
      selectedDate: baseDate,
      period: 'Daily',
      cycleConfig,
      overrides: { 'leetcode.com': 'Study' },
    })
    // Total active screen time must remain strictly 60 minutes of real screen time
    assert.equal(dist.totalMinutes, 60, 'Active App Time denominator remains strictly 60 min, not inflated by offline study')
  })
})
