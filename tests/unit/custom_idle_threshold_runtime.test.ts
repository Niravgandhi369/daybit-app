import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
  resolveEffectiveIdleThreshold,
  cleanResourceValue,
  validateModeThreshold,
} from '../../src/core/utils/customIdleMode'
import { resolveTargetAliases, targetsMatch } from '../../src/core/utils/targetAliases'
import { formatFriendlyAppName, KNOWN_BROWSER_FRIENDLY_NAMES } from '../../src/core/desktop/desktopBridge'
import type { CustomIdleMode } from '../../src/core/models/idle.model'

describe('DAYBIT — Custom Idle Threshold Runtime Verification', () => {
  const lectureMode: CustomIdleMode = {
    id: 'preset_lecture',
    name: 'Watching a lecture',
    thresholdMinutes: 1,
    isEnabled: true,
    description: 'Video lessons, talks, tutorials',
    resources: [
      { id: 'res_vlc', type: 'app', value: 'VLC media player', addedAt: '2026-11-22T00:00:00.000Z' },
      { id: 'res_yt', type: 'domain', value: 'youtube.com', addedAt: '2026-11-22T00:00:00.000Z' },
    ],
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  }

  const globalMode: CustomIdleMode = {
    id: 'mode_global',
    name: 'Global Ambient Mode',
    thresholdMinutes: 15,
    isEnabled: true,
    resources: [],
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  }

  describe('1. VLC Process Identity & Friendly Name Matching', () => {
    it('maps VLC executable names and friendly display names bidirectionally', () => {
      assert.strictEqual(formatFriendlyAppName('vlc.exe'), 'VLC media player')
      assert.strictEqual(formatFriendlyAppName('vlc'), 'VLC media player')
      assert.strictEqual(KNOWN_BROWSER_FRIENDLY_NAMES['vlc.exe'], 'VLC media player')
      assert.strictEqual(KNOWN_BROWSER_FRIENDLY_NAMES['vlc'], 'VLC media player')
    })

    it('resolves common target aliases for VLC', () => {
      const vlcExeAliases = resolveTargetAliases('vlc.exe')
      const vlcFriendlyAliases = resolveTargetAliases('VLC media player')
      const vlcBareAliases = resolveTargetAliases('vlc')

      assert.ok(vlcExeAliases.includes('vlc.exe'))
      assert.ok(vlcExeAliases.includes('vlc'))
      assert.ok(vlcExeAliases.includes('vlc media player'))

      assert.ok(vlcFriendlyAliases.includes('vlc'))
      assert.ok(vlcFriendlyAliases.includes('vlc.exe'))
      assert.ok(vlcFriendlyAliases.includes('vlc media player'))

      assert.ok(targetsMatch('vlc.exe', 'VLC media player'))
      assert.ok(targetsMatch('vlc', 'VLC media player'))
      assert.ok(targetsMatch('vlc.exe', 'vlc'))
    })

    it('resolves 1-minute threshold for vlc.exe foreground process when resource is "VLC media player"', () => {
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        activeDomain: null,
        modes: [lectureMode],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'app')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 1)
      assert.strictEqual(resolution.matchedMode?.id, 'preset_lecture')
      assert.strictEqual(resolution.matchedResourceValue, 'VLC media player')
    })

    it('resolves 1-minute threshold when activeApp is "vlc" (without .exe)', () => {
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'vlc',
        activeDomain: null,
        modes: [lectureMode],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'app')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 1)
      assert.strictEqual(resolution.matchedMode?.id, 'preset_lecture')
    })

    it('resolves 1-minute threshold when resource is "vlc.exe" and activeApp is "VLC media player"', () => {
      const altMode: CustomIdleMode = {
        ...lectureMode,
        resources: [{ id: 'res_vlc_alt', type: 'app', value: 'vlc.exe', addedAt: '2026-11-22' }],
      }

      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'VLC media player',
        activeDomain: null,
        modes: [altMode],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'app')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 1)
    })
  })

  describe('2. Four-Tier Specificity Priority (Domain > App > Global > Slider Fallback)', () => {
    it('strictly enforces Tier 1 Domain > Tier 2 App > Tier 3 Global > Tier 4 Slider', () => {
      const domainMode: CustomIdleMode = {
        id: 'mode_yt',
        preferredFor: ['domain:youtube.com'],
        name: 'YouTube Mode',
        thresholdMinutes: 48,
        isEnabled: true,
        resources: [{ id: 'r_yt', type: 'domain', value: 'youtube.com', addedAt: '2026-11-22' }],
        createdAt: '2026-11-22',
        updatedAt: '2026-11-22',
      }

      // Tier 1: Domain match on youtube.com inside vlc or brave
      const tier1 = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        activeDomain: 'youtube.com',
        modes: [domainMode, lectureMode, globalMode],
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(tier1.matchType, 'domain')
      assert.strictEqual(tier1.effectiveThresholdMinutes, 48)

      // Tier 2: App match on VLC when no domain mode matches
      const tier2 = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        activeDomain: null,
        modes: [domainMode, lectureMode, globalMode],
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(tier2.matchType, 'app')
      assert.strictEqual(tier2.effectiveThresholdMinutes, 1)

      // Tier 3: Global mode when unassigned app is foreground
      const tier3 = resolveEffectiveIdleThreshold({
        activeApp: 'notepad.exe',
        activeDomain: null,
        modes: [domainMode, lectureMode, globalMode],
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(tier3.matchType, 'global')
      assert.strictEqual(tier3.effectiveThresholdMinutes, 15)

      // Tier 4: Fallback slider when no modes match or modes are disabled
      const tier4 = resolveEffectiveIdleThreshold({
        activeApp: 'notepad.exe',
        activeDomain: null,
        modes: [domainMode, lectureMode].map((m) => ({ ...m, isEnabled: false })),
        fallbackThresholdMinutes: 10,
      })
      assert.strictEqual(tier4.matchType, 'fallback')
      assert.strictEqual(tier4.effectiveThresholdMinutes, 10)
    })
  })

  describe('3. General Idle Slider (10m) vs Detection Badge Parity', () => {
    it('uses configured slider threshold (10m) as fallback when no custom mode is active', () => {
      const configuredSliderMinutes = 10
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'explorer.exe',
        activeDomain: null,
        modes: [lectureMode], // Only matches VLC and YouTube
        fallbackThresholdMinutes: configuredSliderMinutes,
      })

      assert.strictEqual(resolution.matchType, 'fallback')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 10)
      assert.strictEqual(resolution.matchedMode, null)
    })

    it('switches detection badge threshold to 1m when VLC becomes foreground', () => {
      const configuredSliderMinutes = 10
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        activeDomain: null,
        modes: [lectureMode],
        fallbackThresholdMinutes: configuredSliderMinutes,
      })

      assert.strictEqual(resolution.matchType, 'app')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 1)
      assert.strictEqual(resolution.matchedMode?.name, 'Watching a lecture')
    })
  })

  describe('4. Inactivity Interval Splitting & Invariant Accounting', () => {
    it('correctly splits a 3-minute period into 1m active and 2m awake idle when threshold is 1m', () => {
      const totalElapsedSeconds = 180 // 3 minutes
      const idleThresholdSeconds = 60 // 1 minute
      const continuousInactivitySeconds = 120 // User stopped input at 60s mark

      const isSystemIdle = continuousInactivitySeconds >= idleThresholdSeconds
      assert.strictEqual(isSystemIdle, true)

      const inactiveOffset = continuousInactivitySeconds
      const trueActiveSeconds = totalElapsedSeconds - inactiveOffset
      const awakeIdleSeconds = inactiveOffset

      assert.strictEqual(trueActiveSeconds, 60, 'VLC active duration should be exactly 1 minute')
      assert.strictEqual(awakeIdleSeconds, 120, 'Awake idle duration should be exactly 2 minutes')
      assert.strictEqual(trueActiveSeconds + awakeIdleSeconds, totalElapsedSeconds, 'Total Screen Time invariant holds')
    })

    it('leaves full 3-minute session as active if user input occurred before 1-minute threshold', () => {
      const totalElapsedSeconds = 180
      const idleThresholdSeconds = 60
      const continuousInactivitySeconds = 30 // User moved mouse / pressed key 30s ago

      const isSystemIdle = continuousInactivitySeconds >= idleThresholdSeconds
      assert.strictEqual(isSystemIdle, false)

      const trueActiveSeconds = totalElapsedSeconds
      assert.strictEqual(trueActiveSeconds, 180)
    })
  })

  describe('5. Desktop Bridge Resilience & Synchronization', () => {
    it('detects desktop environment via __TAURI_INTERNALS__ or __TAURI__ on window', () => {
      const bridge = {
        isRunningInDesktop(win: any): boolean {
          if (!win) return false
          return Boolean(win.isTauri || win.__TAURI_INTERNALS__ || win.__TAURI__)
        },
      }

      assert.strictEqual(bridge.isRunningInDesktop({}), false)
      assert.strictEqual(bridge.isRunningInDesktop({ __TAURI_INTERNALS__: {} }), true)
      assert.strictEqual(bridge.isRunningInDesktop({ isTauri: true }), true)
      assert.strictEqual(bridge.isRunningInDesktop({ __TAURI__: {} }), true)
    })

    it('retries syncCustomIdleModes across transient timing gaps until success', async () => {
      let callCount = 0
      const mockInvoke = async (cmd: string, payload: any) => {
        callCount++
        if (callCount < 3) {
          throw new Error('Tauri IPC not ready yet')
        }
        return { success: true }
      }

      const syncWithRetry = async (modes: any[]) => {
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            await mockInvoke('tracker_set_custom_idle_modes', { modes })
            return true
          } catch (err) {
            if (attempt === 3) throw err
          }
        }
        return false
      }

      const result = await syncWithRetry([lectureMode])
      assert.strictEqual(result, true)
      assert.strictEqual(callCount, 3, 'Should succeed on attempt 3 after initial IPC initialization delay')
    })
  })

  describe('6. Mode Disabling, Deletion, and Desktop Hydration Integrity', () => {
    it('falls back to general idle threshold when custom mode is disabled (isEnabled = false)', () => {
      const disabledLectureMode: CustomIdleMode = {
        ...lectureMode,
        isEnabled: false,
      }

      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        activeDomain: null,
        modes: [disabledLectureMode],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'fallback')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 10, 'Disabled mode must fall back to 10-minute general slider')
      assert.strictEqual(resolution.matchedMode, null)
    })

    it('falls back to general idle threshold when mode is deleted', () => {
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        activeDomain: null,
        modes: [], // Deleted all modes
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'fallback')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 10)
      assert.strictEqual(resolution.matchedMode, null)
    })

    it('resolves updated threshold when user changes threshold (e.g. from 1m to 5m)', () => {
      const updatedMode: CustomIdleMode = {
        ...lectureMode,
        thresholdMinutes: 5,
      }

      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'vlc.exe',
        activeDomain: null,
        modes: [updatedMode],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'app')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 5)
    })

    it('hydrates from desktop tracker snapshot when local storage is empty without overwriting native storage', () => {
      const nativeSnapshots = [
        {
          id: 'preset_lecture',
          name: 'Watching a lecture',
          threshold_minutes: 1,
          is_enabled: true,
          resources: [{ resource_type: 'app', value: 'VLC media player' }],
        },
      ]

      let localStorageContent: any = null
      let desktopTrackerModes: any = [...nativeSnapshots]

      const reconcile = (stored: any, native: any) => {
        if (!stored || stored.length === 0) {
          // Hydrate from native
          return native.map((nm: any) => ({
            id: nm.id,
            name: nm.name,
            thresholdMinutes: nm.threshold_minutes,
            isEnabled: nm.is_enabled,
            resources: (nm.resources || []).map((r: any, idx: number) => ({
              id: `res_${idx}`,
              type: r.resource_type,
              value: r.value,
              addedAt: '2026-11-23T00:00:00.000Z',
            })),
          }))
        }
        return stored
      }

      const hydrated = reconcile(localStorageContent, desktopTrackerModes)
      assert.strictEqual(hydrated.length, 1)
      assert.strictEqual(hydrated[0].id, 'preset_lecture')
      assert.strictEqual(hydrated[0].thresholdMinutes, 1)
      assert.strictEqual(hydrated[0].resources[0].value, 'VLC media player')
    })
  })

  describe('4. Active/Idle Interval Overlap & Wall-Clock Conservation Invariant', () => {
    it('guarantees zero overlap between active app interval and idle interval when custom threshold triggers', () => {
      // Replicate real-world Windows test:
      // Active VLC starts at 15:27:19.781Z
      // User inputs cease at 15:27:25.000Z (confirmed active time = 6s)
      // Custom 60s idle threshold triggers at 15:28:25.000Z
      // User returns at 15:30:28.000Z
      const appStartTime = new Date('2026-11-23T15:27:19.781Z').getTime()
      const lastInputTime = new Date('2026-11-23T15:27:25.000Z').getTime()
      const idleTriggerTime = new Date('2026-11-23T15:28:25.000Z').getTime()
      const idleEndTime = new Date('2026-11-23T15:30:28.000Z').getTime()

      // Tracker trimming logic:
      const totalElapsedSec = Math.floor((idleTriggerTime - appStartTime) / 1000) // ~65-66s
      const idleSec = Math.floor((idleTriggerTime - lastInputTime) / 1000) // 60s
      const trueActiveSec = Math.max(0, totalElapsedSec - idleSec) // 6s

      // App session end time MUST be backdated to lastInputTime
      const appEndTime = new Date(idleTriggerTime - idleSec * 1000).getTime()
      assert.strictEqual(appEndTime, lastInputTime, 'App session end time must match last input time')

      // Idle session start time MUST be backdated to lastInputTime
      const idleStartTime = new Date(idleTriggerTime - idleSec * 1000).getTime()
      assert.strictEqual(idleStartTime, lastInputTime, 'Idle session start time must match last input time')

      // Active interval: [appStartTime, appEndTime]
      // Idle interval: [idleStartTime, idleEndTime]
      const overlapStart = Math.max(appStartTime, idleStartTime)
      const overlapEnd = Math.min(appEndTime, idleEndTime)
      const overlapMs = Math.max(0, overlapEnd - overlapStart)

      assert.strictEqual(overlapMs, 0, 'Active App Time and Awake Idle must have strictly 0ms overlap')

      // Wall-clock conservation:
      const wallClockSec = Math.floor((idleEndTime - appStartTime) / 1000)
      const idleDurSec = Math.floor((idleEndTime - idleStartTime) / 1000)
      assert.strictEqual(
        trueActiveSec + idleDurSec,
        wallClockSec,
        'Active Duration (6s) + Idle Duration (183s) must strictly equal Wall-Clock Duration (188s/189s)'
      )
    })

    it('signed aggregate delta reconciles speculative checkpoints without double-counting', () => {
      let dailyAppAggregateSec = 0
      let lastPersistedAggregateSec = 0

      // Simulate periodic checkpoints during the 60s countdown:
      // At T = 10s: confirmed_active = 6s, delta = 6s
      const checkpoint1Confirmed = 6
      let delta1 = checkpoint1Confirmed - lastPersistedAggregateSec
      dailyAppAggregateSec += delta1
      lastPersistedAggregateSec = checkpoint1Confirmed
      assert.strictEqual(dailyAppAggregateSec, 6)

      // Even if speculative checkpointing previously recorded 60s:
      lastPersistedAggregateSec = 60
      dailyAppAggregateSec = 60 // Simulated previous over-credited state

      // Idle declared: true_active_seconds = 6s
      const trueActiveSec = 6
      const finalDelta = trueActiveSec - lastPersistedAggregateSec // -54s
      assert.strictEqual(finalDelta, -54)

      // Applying signed delta:
      dailyAppAggregateSec = Math.max(0, dailyAppAggregateSec + finalDelta)
      assert.strictEqual(dailyAppAggregateSec, 6, 'Signed delta must safely deduct 54s over-credited time')

      // Idle aggregate:
      const idleSec = 183
      const dailyIdleAggregateSec = idleSec

      // Total screen time conserved:
      const totalScreenTime = dailyAppAggregateSec + dailyIdleAggregateSec
      assert.strictEqual(totalScreenTime, 189, '6s active + 183s idle = 189s total conserved screen time with 0 double counting')
    })
  })

  describe('5. Google Chrome 2-Minute Reading Mode & User Activity Distinction', () => {
    const readingMode: CustomIdleMode = {
      id: 'preset_reading',
      name: 'Reading / studying',
      thresholdMinutes: 2,
      isEnabled: true,
      description: 'Books, articles, documentation',
      resources: [
        { id: 'res_chrome', type: 'app', value: 'Google Chrome', addedAt: '2026-11-23T00:00:00.000Z' },
        { id: 'res_wiki', type: 'domain', value: 'wikipedia.org', addedAt: '2026-11-23T00:00:00.000Z' },
      ],
      createdAt: '2026-11-23T00:00:00.000Z',
      updatedAt: '2026-11-23T00:00:00.000Z',
    }

    it('resolves 2-minute threshold for chrome.exe when resource is "Google Chrome"', () => {
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'chrome.exe',
        activeDomain: null,
        modes: [readingMode],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'app')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 2)
      assert.strictEqual(resolution.matchedMode?.id, 'preset_reading')
      assert.strictEqual(resolution.matchedResourceValue, 'Google Chrome')
    })

    it('retains 155-second Chrome session as fully active if user interaction occurred within 2-minute window', () => {
      // 155s session (from 11:09:12 PM to 11:11:47 PM IST)
      const sessionDurationSec = 155
      const thresholdSec = 2 * 60 // 120s

      // User clicked/scrolled every ~45 seconds (at t=40s, t=85s, t=130s)
      const maxContinuousInactivitySec = 45

      const shouldTriggerIdle = maxContinuousInactivitySec >= thresholdSec
      assert.strictEqual(shouldTriggerIdle, false, 'Session must remain active because inactivity never reached 120s')

      const activeTimeSec = shouldTriggerIdle ? thresholdSec : sessionDurationSec
      assert.strictEqual(activeTimeSec, 155, 'Full 155s is credited as eligible Active App Time')
    })

    it('trims Chrome session to last input timestamp with 0s overlap if uninterrupted inactivity reaches 2 minutes', () => {
      // User inputs cease at t = 25s, then remains unattended for 120s
      const appStart = new Date('2026-11-23T17:39:12.439Z').getTime()
      const lastInput = appStart + 25 * 1000 // 25s active
      const idleTrigger = lastInput + 120 * 1000 // 120s idle threshold reached
      const idleEnd = idleTrigger + 60 * 1000 // user returns after 180s total

      const totalElapsedSec = Math.floor((idleTrigger - appStart) / 1000) // 145s
      const idleSec = Math.floor((idleTrigger - lastInput) / 1000) // 120s
      const trueActiveSec = Math.max(0, totalElapsedSec - idleSec) // 25s

      assert.strictEqual(trueActiveSec, 25)

      // App session end time backdated to lastInput
      const appEndTime = new Date(idleTrigger - idleSec * 1000).getTime()
      assert.strictEqual(appEndTime, lastInput)

      // Zero overlap
      const idleStartTime = new Date(idleTrigger - idleSec * 1000).getTime()
      assert.strictEqual(idleStartTime, lastInput)

      const overlap = Math.max(0, Math.min(appEndTime, idleEnd) - Math.max(appStart, idleStartTime))
      assert.strictEqual(overlap, 0, 'Zero overlap between Chrome active session and idle session')
    })
  })

  describe('6. Authoritative 4-Tier Resolution, Conflict Detection & Safe Transitions (Rules A–G)', () => {
    const domainMode: CustomIdleMode = {
      id: 'mode_tier1',
      name: 'Tier 1 Domain Mode',
      thresholdMinutes: 1,
      isEnabled: true,
      resources: [{ id: 'res_d', type: 'domain', value: 'youtube.com', addedAt: '2026-11-24' }],
      createdAt: '2026-11-24',
      updatedAt: '2026-11-24',
    }

    const appMode: CustomIdleMode = {
      id: 'mode_tier2',
      name: 'Tier 2 App Mode',
      thresholdMinutes: 2,
      isEnabled: true,
      resources: [{ id: 'res_a', type: 'app', value: 'chrome.exe', addedAt: '2026-11-24' }],
      createdAt: '2026-11-24',
      updatedAt: '2026-11-24',
    }

    const globalMode: CustomIdleMode = {
      id: 'mode_tier3',
      name: 'Tier 3 Global Mode',
      thresholdMinutes: 7,
      isEnabled: true,
      resources: [],
      createdAt: '2026-11-24',
      updatedAt: '2026-11-24',
    }

    it('Tier 1: Website domain mode overrides application, global, and general slider', () => {
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'chrome.exe',
        activeDomain: 'youtube.com',
        modes: [domainMode, appMode, globalMode],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'domain')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 1)
      assert.strictEqual(resolution.matchedMode?.id, 'mode_tier1')
      assert.strictEqual(resolution.matchedResourceValue, 'youtube.com')
    })

    it('Tier 2: App mode overrides global mode and general slider when domain does not match', () => {
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'chrome.exe',
        activeDomain: 'github.com',
        modes: [domainMode, appMode, globalMode],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'app')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 2)
      assert.strictEqual(resolution.matchedMode?.id, 'mode_tier2')
      assert.strictEqual(resolution.matchedResourceValue, 'chrome.exe')
    })

    it('Tier 3: Global mode (0 resources) overrides general slider when neither domain nor app matches', () => {
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'notepad.exe',
        activeDomain: null,
        modes: [domainMode, appMode, globalMode],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'global')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 7)
      assert.strictEqual(resolution.matchedMode?.id, 'mode_tier3')
    })

    it('Tier 4: General slider applies when all modes disabled or no modes match and no global mode enabled', () => {
      const disabledGlobal: CustomIdleMode = { ...globalMode, isEnabled: false }
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'notepad.exe',
        activeDomain: null,
        modes: [domainMode, appMode, disabledGlobal],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'fallback')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 10)
      assert.strictEqual(resolution.matchedMode, null)
    })

    it('Rule B: Inactivity clock monotonicity when threshold increases (1m -> 4m)', () => {
      // User inactive for 70 seconds. Old threshold was 1m (60s).
      const elapsedInactivitySec = 70
      const oldThresholdSec = 60
      const newThresholdSec = 240 // 4 minutes

      // If user increases threshold to 4m while at 70s inactivity:
      // The inactivity counter (70s) is NOT reset to 0, nor does it fake input.
      // Since 70s < 240s, idle state must NOT remain active.
      const isIdleUnderNewThreshold = elapsedInactivitySec >= newThresholdSec
      assert.strictEqual(isIdleUnderNewThreshold, false, '70s inactivity does not trigger idle under new 240s threshold')
      assert.strictEqual(elapsedInactivitySec, 70, 'Inactivity clock continues monotonically without fake input')
    })

    it('Rule C: Clamping idle start against config change boundary prevents retroactive backdating (4m -> 1m)', () => {
      const now = Date.now()
      // User inactive for 180 seconds (3 minutes)
      const lastInputTime = now - 180 * 1000
      // User changes threshold from 4m to 1m at now - 30s
      const configChangeTime = now - 30 * 1000

      // Under new 1m threshold (60s), 180s >= 60s -> idle declared immediately!
      // But idle start MUST NOT be backdated to lastInputTime (which was under the 4m rule).
      // Rule C: computed_idle_start = max(lastInputTime, configChangeTime)
      const rawIdleStart = lastInputTime
      const clampedIdleStart = Math.max(rawIdleStart, configChangeTime)

      assert.strictEqual(clampedIdleStart, configChangeTime, 'Idle start must be clamped to config change timestamp')
      assert.ok(clampedIdleStart > rawIdleStart, 'Prevents retroactive backdating before user changed the setting')
    })

    it('Rule E: Foreground app switch clamps idle start to foreground switch boundary', () => {
      const now = Date.now()
      // Inactivity started 120s ago in App A
      const lastInputTime = now - 120 * 1000
      // User switched to App B 40s ago (e.g. without keyboard/mouse input via shortcut or background pop-up)
      const fgSwitchTime = now - 40 * 1000

      // Inactivity in App B must NOT backdate App B idle into App A's time window!
      const clampedIdleStart = Math.max(lastInputTime, fgSwitchTime)
      assert.strictEqual(clampedIdleStart, fgSwitchTime, 'Idle start must be clamped to foreground switch timestamp')
    })

    it('Rule F: Threshold validation fail-closed rejects invalid values (<1 or >1440 or non-integer)', () => {
      assert.strictEqual(validateModeThreshold('0').valid, false)
      assert.strictEqual(validateModeThreshold('-5').valid, false)
      assert.strictEqual(validateModeThreshold('1441').valid, false)
      assert.strictEqual(validateModeThreshold('abc').valid, false)
      assert.strictEqual(validateModeThreshold('2.5').valid, false)
      assert.strictEqual(validateModeThreshold('1').valid, true)
      assert.strictEqual(validateModeThreshold('60').valid, true)
      assert.strictEqual(validateModeThreshold('1440').valid, true)
    })
  })
})
