import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
  resolveEffectiveIdleThreshold,
  findIdleModeConflicts,
  validateModeThreshold,
} from '../../src/core/utils/customIdleMode'
import type { CustomIdleMode } from '../../src/core/models/idle.model'

describe('DAYBIT — Simultaneous Custom Idle Modes & Dynamic Resolution Suite', () => {
  // Phase 2 Baseline Configuration:
  const lectureMode: CustomIdleMode = {
    id: 'preset_lecture',
    name: 'Watching a lecture',
    thresholdMinutes: 2,
    isEnabled: true,
    description: 'Video lessons, talks, tutorials',
    resources: [
      { id: 'res_vlc', type: 'app', value: 'VLC media player', addedAt: '2026-01-01' },
      { id: 'res_vlc_exe', type: 'app', value: 'vlc.exe', addedAt: '2026-01-01' },
      { id: 'res_yt', type: 'domain', value: 'youtube.com', addedAt: '2026-01-01' },
    ],
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  }

  const readingMode: CustomIdleMode = {
    id: 'preset_reading',
    name: 'Reading / studying',
    thresholdMinutes: 3,
    isEnabled: true,
    description: 'Textbooks, research papers, docs',
    resources: [
      { id: 'res_chrome', type: 'app', value: 'Google Chrome', addedAt: '2026-01-01' },
      { id: 'res_chrome_exe', type: 'app', value: 'chrome.exe', addedAt: '2026-01-01' },
      { id: 'res_wiki', type: 'domain', value: 'wikipedia.org', addedAt: '2026-01-01' },
    ],
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  }

  const presentationMode: CustomIdleMode = {
    id: 'preset_presentation',
    name: 'Presentation',
    thresholdMinutes: 30,
    isEnabled: true,
    description: 'Slideshows, meetings, demos',
    resources: [
      { id: 'res_zoom', type: 'app', value: 'Zoom.exe', addedAt: '2026-01-01' },
      { id: 'res_teams', type: 'app', value: 'Teams.exe', addedAt: '2026-01-01' },
    ],
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  }

  const modes = [lectureMode, readingMode, presentationMode]
  const generalSliderMinutes = 10

  describe('Phase 2 — Simultaneous Operation of Multiple Enabled Modes', () => {
    it('resolves VLC to Watching a lecture (2 minutes)', () => {
      const res = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        activeDomain: null,
        modes,
        fallbackThresholdMinutes: generalSliderMinutes,
      })
      assert.strictEqual(res.matchType, 'app')
      assert.strictEqual(res.effectiveThresholdMinutes, 2)
      assert.strictEqual(res.matchedMode?.id, 'preset_lecture')
    })

    it('resolves Google Chrome to Reading (3 minutes)', () => {
      const res = resolveEffectiveIdleThreshold({
        activeApp: 'chrome.exe',
        activeDomain: null,
        modes,
        fallbackThresholdMinutes: generalSliderMinutes,
      })
      assert.strictEqual(res.matchType, 'app')
      assert.strictEqual(res.effectiveThresholdMinutes, 3)
      assert.strictEqual(res.matchedMode?.id, 'preset_reading')
    })

    it('resolves Zoom and Teams to Presentation (30 minutes)', () => {
      const resZoom = resolveEffectiveIdleThreshold({
        activeApp: 'zoom.exe',
        activeDomain: null,
        modes,
        fallbackThresholdMinutes: generalSliderMinutes,
      })
      assert.strictEqual(resZoom.matchType, 'app')
      assert.strictEqual(resZoom.effectiveThresholdMinutes, 30)
      assert.strictEqual(resZoom.matchedMode?.id, 'preset_presentation')

      const resTeams = resolveEffectiveIdleThreshold({
        activeApp: 'teams.exe',
        activeDomain: null,
        modes,
        fallbackThresholdMinutes: generalSliderMinutes,
      })
      assert.strictEqual(resTeams.matchType, 'app')
      assert.strictEqual(resTeams.effectiveThresholdMinutes, 30)
      assert.strictEqual(resTeams.matchedMode?.id, 'preset_presentation')
    })

    it('resolves Daybit and unmatched applications to General slider (10 minutes)', () => {
      const resDaybit = resolveEffectiveIdleThreshold({
        activeApp: 'daybit-desktop.exe',
        activeDomain: null,
        modes,
        fallbackThresholdMinutes: generalSliderMinutes,
      })
      assert.strictEqual(resDaybit.matchType, 'fallback')
      assert.strictEqual(resDaybit.effectiveThresholdMinutes, 10)
      assert.strictEqual(resDaybit.matchedMode, null)

      const resNotepad = resolveEffectiveIdleThreshold({
        activeApp: 'notepad.exe',
        activeDomain: null,
        modes,
        fallbackThresholdMinutes: generalSliderMinutes,
      })
      assert.strictEqual(resNotepad.matchType, 'fallback')
      assert.strictEqual(resNotepad.effectiveThresholdMinutes, 10)
    })

    it('enabling or disabling one mode does not disable or override unrelated modes', () => {
      // Disable lecture mode
      const modified = modes.map(m => m.id === 'preset_lecture' ? { ...m, isEnabled: false } : m)
      
      // VLC now falls through to general slider
      const resVlc = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        modes: modified,
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(resVlc.effectiveThresholdMinutes, 10)

      // Unrelated Chrome mode is completely unaffected (still 3 minutes)
      const resChrome = resolveEffectiveIdleThreshold({
        activeApp: 'chrome.exe',
        modes: modified,
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(resChrome.effectiveThresholdMinutes, 3)

      // Unrelated Presentation mode is completely unaffected (still 30 minutes)
      const resZoom = resolveEffectiveIdleThreshold({
        activeApp: 'zoom.exe',
        modes: modified,
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(resZoom.effectiveThresholdMinutes, 30)
    })

    it('Stop All disables all modes and all apps fall back to General slider', () => {
      const stoppedAll = modes.map(m => ({ ...m, isEnabled: false }))
      for (const app of ['vlc.exe', 'chrome.exe', 'zoom.exe', 'daybit-desktop.exe']) {
        const res = resolveEffectiveIdleThreshold({
          activeApp: app,
          modes: stoppedAll,
          fallbackThresholdMinutes: 10,
        })
        assert.strictEqual(res.effectiveThresholdMinutes, 10, `App ${app} must fall back to 10m`)
        assert.strictEqual(res.matchType, 'fallback')
      }
    })
  })

  describe('Phase 3 — Dynamic Multi-Mode Updates', () => {
    it('applies simultaneous threshold updates: VLC 2m->4m, Chrome 3m->5m, Presentation 30m->15m', () => {
      const updated = [
        { ...lectureMode, thresholdMinutes: 4 },
        { ...readingMode, thresholdMinutes: 5 },
        { ...presentationMode, thresholdMinutes: 15 },
      ]

      assert.strictEqual(
        resolveEffectiveIdleThreshold({ activeApp: 'vlc.exe', modes: updated, fallbackThresholdMinutes: 10 }).effectiveThresholdMinutes,
        4
      )
      assert.strictEqual(
        resolveEffectiveIdleThreshold({ activeApp: 'chrome.exe', modes: updated, fallbackThresholdMinutes: 10 }).effectiveThresholdMinutes,
        5
      )
      assert.strictEqual(
        resolveEffectiveIdleThreshold({ activeApp: 'zoom.exe', modes: updated, fallbackThresholdMinutes: 10 }).effectiveThresholdMinutes,
        15
      )
    })

    it('disabling or deleting a mode makes resolver fall back cleanly to next applicable rule', () => {
      const globalMode: CustomIdleMode = {
        id: 'mode_global',
        name: 'Global Study',
        thresholdMinutes: 7,
        isEnabled: true,
        resources: [],
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      }
      const modesWithGlobal = [...modes, globalMode]

      // Delete lecture mode: VLC now falls back to Tier 3 Global Mode (7m)
      const withoutLecture = modesWithGlobal.filter(m => m.id !== 'preset_lecture')
      const resVlc = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        modes: withoutLecture,
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(resVlc.matchType, 'global')
      assert.strictEqual(resVlc.effectiveThresholdMinutes, 7)

      // Delete global mode: VLC falls back to Tier 4 General Slider (10m)
      const withoutGlobal = withoutLecture.filter(m => m.id !== 'mode_global')
      const resVlcFallback = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        modes: withoutGlobal,
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(resVlcFallback.matchType, 'fallback')
      assert.strictEqual(resVlcFallback.effectiveThresholdMinutes, 10)
    })
  })

  describe('Phase 4 — Foreground Transition Sequences', () => {
    it('evaluates transition sequence: VLC -> Chrome -> Daybit -> VLC with correct thresholds', () => {
      const sequence = [
        { app: 'vlc.exe', domain: null, expectedMinutes: 2, expectedMode: 'preset_lecture' },
        { app: 'chrome.exe', domain: null, expectedMinutes: 3, expectedMode: 'preset_reading' },
        { app: 'daybit-desktop.exe', domain: null, expectedMinutes: 10, expectedMode: null },
        { app: 'vlc.exe', domain: null, expectedMinutes: 2, expectedMode: 'preset_lecture' },
      ]

      for (const step of sequence) {
        const res = resolveEffectiveIdleThreshold({
          activeApp: step.app,
          activeDomain: step.domain,
          modes,
          fallbackThresholdMinutes: 10,
        })
        assert.strictEqual(res.effectiveThresholdMinutes, step.expectedMinutes, `Step ${step.app} threshold mismatch`)
        if (step.expectedMode) {
          assert.strictEqual(res.matchedMode?.id, step.expectedMode)
        } else {
          assert.strictEqual(res.matchedMode, null)
        }
      }
    })
  })

  describe('Phase 5 — Conflict Resolution & User-Persisted Preferences', () => {
    it('domain mode overrides application mode (Tier 1 > Tier 2)', () => {
      // User browsing youtube.com inside chrome.exe
      // youtube.com is in lectureMode (2m), chrome.exe is in readingMode (3m)
      const res = resolveEffectiveIdleThreshold({
        activeApp: 'chrome.exe',
        activeDomain: 'youtube.com',
        modes,
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(res.matchType, 'domain')
      assert.strictEqual(res.effectiveThresholdMinutes, 2)
      assert.strictEqual(res.matchedMode?.id, 'preset_lecture')
      assert.strictEqual(res.matchedResourceValue, 'youtube.com')
    })

    it('uses user-persisted preference when multiple modes match at the same priority', () => {
      const modeA: CustomIdleMode = {
        id: 'mode_a',
        name: 'Mode A',
        thresholdMinutes: 4,
        isEnabled: true,
        resources: [{ id: 'res_a', type: 'app', value: 'chrome.exe', addedAt: '2026-01-01' }],
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      }
      const modeB: CustomIdleMode = {
        id: 'mode_b',
        name: 'Mode B',
        thresholdMinutes: 6,
        isEnabled: true,
        preferredFor: ['app:google chrome'], // User selected Mode B as winner
        resources: [{ id: 'res_b', type: 'app', value: 'chrome.exe', addedAt: '2026-01-01' }],
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      }

      const res = resolveEffectiveIdleThreshold({
        activeApp: 'chrome.exe',
        modes: [modeA, modeB],
        fallbackThresholdMinutes: 10,
      })

      // Mode B must win because preferredFor contains 'app:google chrome'
      assert.strictEqual(res.effectiveThresholdMinutes, 6)
      assert.strictEqual(res.matchedMode?.id, 'mode_b')
    })

    it('falls back to next applicable rule when same-priority conflict has no user preference', () => {
      const modeA: CustomIdleMode = {
        id: 'mode_a',
        name: 'Mode A',
        thresholdMinutes: 4,
        isEnabled: true,
        resources: [{ id: 'res_a', type: 'app', value: 'chrome.exe', addedAt: '2026-01-01' }],
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      }
      const modeB: CustomIdleMode = {
        id: 'mode_b',
        name: 'Mode B',
        thresholdMinutes: 6,
        isEnabled: true,
        resources: [{ id: 'res_b', type: 'app', value: 'chrome.exe', addedAt: '2026-01-01' }],
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      }
      const globalMode: CustomIdleMode = {
        id: 'mode_g',
        name: 'Global Fallback',
        thresholdMinutes: 8,
        isEnabled: true,
        resources: [],
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      }

      const res = resolveEffectiveIdleThreshold({
        activeApp: 'chrome.exe',
        modes: [modeA, modeB, globalMode],
        fallbackThresholdMinutes: 10,
      })

      // Unresolved tie leaves lower rule running (Global Mode 8m)
      assert.strictEqual(res.matchType, 'global')
      assert.strictEqual(res.effectiveThresholdMinutes, 8)
      assert.strictEqual(res.hasConflict, true)
      assert.ok(res.conflictExplanation?.includes('Choose a mode for app:google chrome'))
    })
  })
})
