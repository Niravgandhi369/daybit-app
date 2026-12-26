import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { trackingService } from '../../src/core/services/mock/mockTrackingService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { setStoredItem } from '../../src/core/utils/storage'
import type { ActivitySession } from '../../src/core/models'

describe('Recent Activity Timeline & Foreground Tracking Integration', () => {
  beforeEach(() => {
    dataModeService.setMode('real')
  })

  it('1. Real Mode produces an honest empty state when no activity is recorded for today', () => {
    // Set to a date with zero sessions
    const emptyDate = new Date('2026-11-20T12:00:00.000Z')
    const recent = trackingService.getRecentActivity(emptyDate)

    assert.ok(Array.isArray(recent), 'Recent activity returns an array')
    assert.equal(recent.length, 0, 'Real Mode must return empty array when no sessions exist for date (no silent March 18 fallback)')
  })

  it('2. Real Mode never silently displays synthetic VLC, Brave, or Telegram placeholder entries', () => {
    const today = new Date()
    const recent = trackingService.getRecentActivity(today)

    const hasSyntheticVlc = recent.some(
      (r) => r.app === 'VLC media player' && r.detail.includes('Concert Recording 2026.mp4')
    )
    const hasSyntheticBrave = recent.some(
      (r) => r.app === 'Brave' && r.detail.includes('Hacker News')
    )
    const hasSyntheticTelegram = recent.some(
      (r) => r.app === 'Telegram' && r.detail.includes('Friends & Family')
    )

    assert.equal(hasSyntheticVlc, false, 'Must not return synthetic VLC placeholder')
    assert.equal(hasSyntheticBrave, false, 'Must not return synthetic Brave placeholder')
    assert.equal(hasSyntheticTelegram, false, 'Must not return synthetic Telegram placeholder')
  })

  it('3. Formats sub-second and brief sessions with accurate duration strings', () => {
    const testSessionSubsecond: ActivitySession = {
      id: 'sess_test_subsecond',
      userId: 'usr_test',
      deviceId: 'dev_test',
      source: 'desktop_agent',
      sourceType: 'app',
      appName: 'code.exe',
      startTime: '2026-11-20T10:00:00.000Z',
      endTime: '2026-11-20T10:00:00.400Z',
      durationSeconds: 0,
      detailLevel: 'detailed',
      classification: 'Productive',
      category: 'Development',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-20T10:00:00.400Z',
      updatedAt: '2026-11-20T10:00:00.400Z',
    }

    const testSessionBrief: ActivitySession = {
      id: 'sess_test_brief',
      userId: 'usr_test',
      deviceId: 'dev_test',
      source: 'desktop_agent',
      sourceType: 'app',
      appName: 'chrome.exe',
      startTime: '2026-11-20T10:00:01.000Z',
      endTime: '2026-11-20T10:00:16.000Z',
      durationSeconds: 15,
      detailLevel: 'detailed',
      classification: 'Neutral',
      category: 'Browsing',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-20T10:00:16.000Z',
      updatedAt: '2026-11-20T10:00:16.000Z',
    }

    setStoredItem('tracking-sessions', [testSessionSubsecond, testSessionBrief]);
    (trackingService as any).cachedSessions = [testSessionSubsecond, testSessionBrief]

    const date = new Date('2026-11-20T12:00:00.000Z')
    const recent = trackingService.getRecentActivity(date)

    assert.ok(recent.length >= 2, 'Recent activity returns the recorded sessions')

    const sub = recent.find((r) => r.id === 'sess_test_subsecond')
    assert.ok(sub, 'Subsecond session is present')
    assert.equal(sub?.duration, '< 1s', '0s duration formats as < 1s')
    assert.equal(sub?.durationSeconds, 0)

    const brief = recent.find((r) => r.id === 'sess_test_brief')
    assert.ok(brief, 'Brief session is present')
    assert.equal(brief?.duration, '15s', '15s duration formats as 15s')
    assert.equal(brief?.durationSeconds, 15)
  })

  it('4. Demo Mode returns labeled sample activity when explicitly enabled', () => {
    dataModeService.setMode('demo')
    assert.equal(dataModeService.getMode(), 'demo')

    const demoRecent = trackingService.getRecentActivity(new Date())
    assert.ok(demoRecent.length > 0, 'Demo Mode returns demonstration sessions')
  })
})
