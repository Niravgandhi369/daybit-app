import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { CustomIdleModeService } from '../../src/core/services/customIdleModeService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { desktopBridge } from '../../src/core/desktop/desktopBridge'
import { getStoredItem } from '../../src/core/utils/storage'
import type { CustomIdleMode } from '../../src/core/models/idle.model'

describe('DAYBIT — Custom Idle Modes Single-Toggle & Bulk Controls Acceptance Suite', () => {
  let service: CustomIdleModeService

  beforeEach(async () => {
    dataModeService.setMode('real')
    service = new CustomIdleModeService()
    await service.resetToFactoryDefaultsAsync()
  })

  describe('1. Individual Authoritative Toggle (ON / OFF)', () => {
    it('individual toggle OFF immediately disables mode and persists to storage', async () => {
      const initialModes = service.getModes()
      const lecture = initialModes.find((m) => m.presetKey === 'lecture')!
      assert.strictEqual(lecture.isEnabled, true)

      // Toggle lecture mode OFF
      const toggled = await service.toggleModeAsync(lecture.id, false)
      assert.strictEqual(toggled.isEnabled, false)

      // Verify in-memory service state
      const current = service.getModes().find((m) => m.id === lecture.id)!
      assert.strictEqual(current.isEnabled, false)

      // Verify persistence in stored item
      const stored = getStoredItem<CustomIdleMode[]>('custom-idle-modes', [])
      const storedLecture = stored.find((m) => m.id === lecture.id)!
      assert.ok(storedLecture, 'Stored mode must exist')
      assert.strictEqual(storedLecture.isEnabled, false)
    })

    it('individual toggle ON immediately enables mode and persists to storage', async () => {
      const initialModes = service.getModes()
      const reading = initialModes.find((m) => m.presetKey === 'reading')!

      // First ensure it's OFF
      await service.toggleModeAsync(reading.id, false)
      assert.strictEqual(service.getModes().find((m) => m.id === reading.id)!.isEnabled, false)

      // Now toggle ON
      const toggledOn = await service.toggleModeAsync(reading.id, true)
      assert.strictEqual(toggledOn.isEnabled, true)

      // Verify persistence
      const stored = getStoredItem<CustomIdleMode[]>('custom-idle-modes', [])
      const storedReading = stored.find((m) => m.id === reading.id)!
      assert.ok(storedReading, 'Stored mode must exist')
      assert.strictEqual(storedReading.isEnabled, true)
    })

    it('toggling one mode never alters unrelated modes or their enabled states', async () => {
      const modes = service.getModes()
      const lecture = modes.find((m) => m.presetKey === 'lecture')!
      const reading = modes.find((m) => m.presetKey === 'reading')!
      const presentation = modes.find((m) => m.presetKey === 'presentation')!

      assert.strictEqual(lecture.isEnabled, true)
      assert.strictEqual(reading.isEnabled, true)
      assert.strictEqual(presentation.isEnabled, true)

      // Toggle ONLY lecture OFF
      await service.toggleModeAsync(lecture.id, false)

      const after = service.getModes()
      assert.strictEqual(after.find((m) => m.id === lecture.id)!.isEnabled, false)
      // Reading & Presentation remain untouched and enabled
      assert.strictEqual(after.find((m) => m.id === reading.id)!.isEnabled, true)
      assert.strictEqual(after.find((m) => m.id === presentation.id)!.isEnabled, true)
    })
  })

  describe('2. Bulk Controls (Turn All On / Turn All Off)', () => {
    it('turnAllOffAsync() disables every mode and updates updatedAt timestamp', async () => {
      const beforeModes = service.getModes()
      assert.ok(beforeModes.some((m) => m.isEnabled))

      const beforeTime = new Date().toISOString()
      await service.turnAllOffAsync()

      const afterModes = service.getModes()
      assert.strictEqual(afterModes.length, beforeModes.length)
      for (const mode of afterModes) {
        assert.strictEqual(mode.isEnabled, false, `Mode ${mode.name} should be disabled`)
        assert.ok(mode.updatedAt >= beforeTime, `Mode ${mode.name} updatedAt should be updated`)
      }

      // Verify persistence
      const stored = getStoredItem<CustomIdleMode[]>('custom-idle-modes', [])
      assert.ok(stored.every((m) => m.isEnabled === false))
    })

    it('turnAllOnAsync() enables every mode and updates updatedAt timestamp', async () => {
      // First turn all off
      await service.turnAllOffAsync()
      assert.ok(service.getModes().every((m) => !m.isEnabled))

      const beforeTime = new Date().toISOString()
      await service.turnAllOnAsync()

      const afterModes = service.getModes()
      for (const mode of afterModes) {
        assert.strictEqual(mode.isEnabled, true, `Mode ${mode.name} should be enabled`)
        assert.ok(mode.updatedAt >= beforeTime, `Mode ${mode.name} updatedAt should be updated`)
      }

      // Verify persistence
      const stored = getStoredItem<CustomIdleMode[]>('custom-idle-modes', [])
      assert.ok(stored.every((m) => m.isEnabled === true))
    })

    it('evaluates dynamic button disable conditions correctly', async () => {
      // Initial state: all factory presets enabled
      let modes = service.getModes()
      assert.strictEqual(modes.some((m) => !m.isEnabled), false, 'Turn All On should be disabled when all are ON')
      assert.strictEqual(modes.some((m) => m.isEnabled), true, 'Turn All Off should be enabled when any is ON')

      // Turn one off
      await service.toggleModeAsync(modes[0].id, false)
      modes = service.getModes()
      assert.strictEqual(modes.some((m) => !m.isEnabled), true, 'Turn All On should be active when at least one is OFF')
      assert.strictEqual(modes.some((m) => m.isEnabled), true, 'Turn All Off should be active when at least one is ON')

      // Turn all off
      await service.turnAllOffAsync()
      modes = service.getModes()
      assert.strictEqual(modes.some((m) => !m.isEnabled), true, 'Turn All On should be active when all are OFF')
      assert.strictEqual(modes.some((m) => m.isEnabled), false, 'Turn All Off should be disabled when all are OFF')
    })
  })

  describe('3. Dynamic Resolution & Simultaneous Operation', () => {
    it('multiple enabled modes operate simultaneously without interfering', async () => {
      // In factory defaults:
      // Lecture (60m) has youtube.com, coursera.org, etc. Add VLC app resource.
      const lecture = service.getModes().find((m) => m.presetKey === 'lecture')!
      await service.addResource(lecture.id, 'app', 'vlc.exe')

      // Reading (45m) has chrome.exe, wikipedia.org, etc.
      // Presentation (30m) has POWERPNT.EXE, Zoom.exe, Teams.exe

      const resVlc = service.resolveEffective('vlc.exe', null, 5)
      assert.strictEqual(resVlc.matchType, 'app')
      assert.strictEqual(resVlc.effectiveThresholdMinutes, 60)

      const resCoursera = service.resolveEffective('chrome.exe', 'coursera.org', 5)
      assert.strictEqual(resCoursera.matchType, 'domain')
      assert.strictEqual(resCoursera.effectiveThresholdMinutes, 60)

      const resReadingChrome = service.resolveEffective('chrome.exe', null, 5)
      assert.strictEqual(resReadingChrome.matchType, 'app')
      assert.strictEqual(resReadingChrome.effectiveThresholdMinutes, 45)

      const resPowerPoint = service.resolveEffective('POWERPNT.EXE', null, 5)
      assert.strictEqual(resPowerPoint.matchType, 'app')
      assert.strictEqual(resPowerPoint.effectiveThresholdMinutes, 30)
    })

    it('disabled modes are completely bypassed during authoritative resolution', async () => {
      const lecture = service.getModes().find((m) => m.presetKey === 'lecture')!
      await service.addResource(lecture.id, 'app', 'vlc.exe')

      // When enabled, VLC resolves to 60m
      let res = service.resolveEffective('vlc.exe', null, 5)
      assert.strictEqual(res.effectiveThresholdMinutes, 60)

      // Disable lecture mode
      await service.toggleModeAsync(lecture.id, false)

      // When disabled, VLC resolution bypasses lecture mode and falls back to general 5m
      res = service.resolveEffective('vlc.exe', null, 5)
      assert.strictEqual(res.matchType, 'fallback')
      assert.strictEqual(res.effectiveThresholdMinutes, 5)
    })
  })

  describe('4. Permanent State Persistence & Decoupling (Enabled != Currently Applied)', () => {
    it('resource closure or backgrounding does NOT alter the saved isEnabled state', async () => {
      const lecture = service.getModes().find((m) => m.presetKey === 'lecture')!
      assert.strictEqual(lecture.isEnabled, true)

      // Simulate foreground app switching to unrelated notepad.exe (lecture resources closed/unfocused)
      const resNotepad = service.resolveEffective('notepad.exe', null, 5)
      assert.strictEqual(resNotepad.matchType, 'fallback')

      // Lecture mode MUST remain enabled in configuration
      const currentLecture = service.getModes().find((m) => m.id === lecture.id)!
      assert.strictEqual(currentLecture.isEnabled, true, 'Enabled state must not be modified when app is inactive')

      // Verify persisted storage is also unaffected
      const stored = getStoredItem<CustomIdleMode[]>('custom-idle-modes', [])
      const storedLecture = stored.find((m) => m.id === lecture.id)!
      assert.ok(storedLecture)
      assert.strictEqual(storedLecture.isEnabled, true)
    })

    it('matching resources reuse saved threshold upon reopening / returning to foreground', async () => {
      const lecture = service.getModes().find((m) => m.presetKey === 'lecture')!
      await service.addResource(lecture.id, 'app', 'vlc.exe')

      // 1. User tunes lecture threshold to 4 minutes
      await service.updateModeAsync(lecture.id, { thresholdMinutes: 4 })
      assert.strictEqual(service.getModes().find((m) => m.id === lecture.id)!.thresholdMinutes, 4)

      // 2. Active app is VLC -> resolves to 4 minutes
      let res = service.resolveEffective('vlc.exe', null, 5)
      assert.strictEqual(res.effectiveThresholdMinutes, 4)

      // 3. User closes VLC, works on something else
      res = service.resolveEffective('notepad.exe', null, 5)
      assert.strictEqual(res.effectiveThresholdMinutes, 5)

      // 4. User re-opens VLC -> resolves immediately back to saved 4 minutes
      res = service.resolveEffective('vlc.exe', null, 5)
      assert.strictEqual(res.matchType, 'app')
      assert.strictEqual(res.effectiveThresholdMinutes, 4)
    })

    it('user-configured threshold minutes survive toggling ON and OFF', async () => {
      const presentation = service.getModes().find((m) => m.presetKey === 'presentation')!

      // Custom threshold: 48 minutes
      await service.updateModeAsync(presentation.id, { thresholdMinutes: 48 })
      assert.strictEqual(service.getModes().find((m) => m.id === presentation.id)!.thresholdMinutes, 48)

      // Toggle OFF
      await service.toggleModeAsync(presentation.id, false)
      assert.strictEqual(service.getModes().find((m) => m.id === presentation.id)!.isEnabled, false)
      assert.strictEqual(service.getModes().find((m) => m.id === presentation.id)!.thresholdMinutes, 48)

      // Toggle ON
      await service.toggleModeAsync(presentation.id, true)
      assert.strictEqual(service.getModes().find((m) => m.id === presentation.id)!.isEnabled, true)
      assert.strictEqual(service.getModes().find((m) => m.id === presentation.id)!.thresholdMinutes, 48)
    })
  })

  describe('5. Concurrency & IPC Failure Safety', () => {
    it('rapid sequential toggle calls execute in FIFO order without stale overwrite', async () => {
      const modes = service.getModes()
      const m1 = modes[0].id
      const m2 = modes[1].id
      const m3 = modes[2].id

      // Launch rapid concurrent operations without awaiting between them
      const p1 = service.toggleModeAsync(m1, false)
      const p2 = service.toggleModeAsync(m2, false)
      const p3 = service.toggleModeAsync(m3, false)
      const p4 = service.toggleModeAsync(m1, true) // Turn m1 back ON

      await Promise.all([p1, p2, p3, p4])

      const finalModes = service.getModes()
      assert.strictEqual(finalModes.find((m) => m.id === m1)!.isEnabled, true)
      assert.strictEqual(finalModes.find((m) => m.id === m2)!.isEnabled, false)
      assert.strictEqual(finalModes.find((m) => m.id === m3)!.isEnabled, false)
    })

    it('failure during native IPC sync safely rejects without corrupting state', async () => {
      const modes = service.getModes()
      const mode = modes[0]
      const originalState = mode.isEnabled

      // Mock desktopBridge methods
      const originalIsRunning = desktopBridge.isRunningInDesktop
      const originalGet = desktopBridge.getCustomIdleModes
      const originalSync = desktopBridge.syncCustomIdleModes

      try {
        desktopBridge.isRunningInDesktop = () => true
        desktopBridge.getCustomIdleModes = async () => modes
        desktopBridge.syncCustomIdleModes = async () => {
          throw new Error('Tauri IPC IPC_DISCONNECTED')
        }

        // Attempting to toggle should throw error from IPC
        await assert.rejects(
          async () => {
            await service.toggleModeAsync(mode.id, !originalState)
          },
          /Tauri IPC IPC_DISCONNECTED/,
        )

        // Cached modes and storage should NOT have been updated with failed operation
        const currentMode = service.getModes().find((m) => m.id === mode.id)!
        assert.strictEqual(currentMode.isEnabled, originalState, 'Mode state must not be corrupted after failed sync')
      } finally {
        desktopBridge.isRunningInDesktop = originalIsRunning
        desktopBridge.getCustomIdleModes = originalGet
        desktopBridge.syncCustomIdleModes = originalSync
      }
    })
  })
})
