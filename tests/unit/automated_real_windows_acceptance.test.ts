import { describe, it } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { CustomIdleModeService } from '../../src/core/services/customIdleModeService'
import { resolveEffectiveIdleThreshold } from '../../src/core/utils/customIdleMode'
import { dataModeService } from '../../src/core/services/dataModeService'
import { desktopBridge } from '../../src/core/desktop/desktopBridge'

const APPDATA_DIR = 'C:\\Users\\91756\\AppData\\Roaming\\app.daybit.desktop\\dev_data'
const MODES_FILE = path.join(APPDATA_DIR, 'custom_idle_modes.json')
const BACKUP_FILE = path.join(APPDATA_DIR, 'custom_idle_modes.json.original_backup')

describe('DAYBIT — Automated Real-Windows UI & Persistence Acceptance Suite', () => {
  dataModeService.setMode('real')
  const service = new CustomIdleModeService()

  it('Scenario A: Individual Mode Persistence (Lecture: ON, Reading: ON, Presentation: OFF)', async () => {
    await service.resetToFactoryDefaultsAsync()
    let modes = service.getModes()
    const lecture = modes.find((m) => m.presetKey === 'lecture')
    const reading = modes.find((m) => m.presetKey === 'reading')
    const presentation = modes.find((m) => m.presetKey === 'presentation')

    assert.ok(lecture && reading && presentation)

    await service.toggleModeAsync(lecture.id, true)
    await service.toggleModeAsync(reading.id, true)
    await service.toggleModeAsync(presentation.id, false)

    // Simulate restart by creating a fresh service instance reading from storage
    const reloadedService = new CustomIdleModeService()
    const reloadedModes = reloadedService.getModes()

    const rLecture = reloadedModes.find((m) => m.id === lecture.id)
    const rReading = reloadedModes.find((m) => m.id === reading.id)
    const rPresentation = reloadedModes.find((m) => m.id === presentation.id)

    assert.ok(rLecture && rReading && rPresentation)
    assert.strictEqual(rLecture.isEnabled, true, 'Lecture must remain ON')
    assert.strictEqual(rReading.isEnabled, true, 'Reading must remain ON')
    assert.strictEqual(rPresentation.isEnabled, false, 'Presentation must remain OFF')
  })

  it('Scenario B: Bulk Controls (Turn All Off & Turn All On) Persistence & Synchronization', async () => {
    await service.turnAllOffAsync()
    let modes = service.getModes()
    assert.ok(modes.every((m) => !m.isEnabled), 'All modes must be disabled after Turn All Off')

    let reloadedService = new CustomIdleModeService()
    assert.ok(reloadedService.getModes().every((m) => !m.isEnabled), 'All modes must remain disabled across reload')

    await service.turnAllOnAsync()
    modes = service.getModes()
    assert.ok(modes.every((m) => m.isEnabled), 'All modes must be enabled after Turn All On')

    reloadedService = new CustomIdleModeService()
    assert.ok(reloadedService.getModes().every((m) => m.isEnabled), 'All modes must remain enabled across reload')
  })

  it('Scenario C: Resource Closure / Decoupling (Enabled != Currently Applied)', async () => {
    const lecture = service.getModes().find((m) => m.presetKey === 'lecture')
    assert.ok(lecture)
    await service.toggleModeAsync(lecture.id, true)

    if (!lecture.resources.some((r) => r.value.toLowerCase().includes('vlc'))) {
      await service.addResource(lecture.id, 'app', 'vlc.exe')
    }

    // Step 1: Active app is VLC -> Lecture mode is active
    let resolution = service.resolveEffective('vlc.exe', null, 10)
    assert.strictEqual(resolution.matchType, 'app')
    assert.strictEqual(resolution.matchedMode?.id, lecture.id)
    assert.strictEqual(resolution.effectiveThresholdMinutes, lecture.thresholdMinutes)

    // Step 2: VLC closed or backgrounded -> user switches to Notepad
    resolution = service.resolveEffective('notepad.exe', null, 10)
    assert.strictEqual(resolution.matchType, 'fallback')
    assert.strictEqual(resolution.effectiveThresholdMinutes, 10)
    assert.strictEqual(service.getModes().find((m) => m.id === lecture.id)?.isEnabled, true, 'Lecture mode must remain enabled while VLC is inactive')

    // Step 3: User returns to VLC
    resolution = service.resolveEffective('vlc.exe', null, 10)
    assert.strictEqual(resolution.matchType, 'app')
    assert.strictEqual(resolution.matchedMode?.id, lecture.id)
    assert.strictEqual(resolution.effectiveThresholdMinutes, lecture.thresholdMinutes)
  })

  it('Scenario D: Dynamic Threshold Tuning & Survival', async () => {
    const lecture = service.getModes().find((m) => m.presetKey === 'lecture')
    assert.ok(lecture)
    const customThreshold = 22

    await service.updateModeAsync(lecture.id, { thresholdMinutes: customThreshold })
    assert.strictEqual(service.getModes().find((m) => m.id === lecture.id)?.thresholdMinutes, customThreshold)

    await service.toggleModeAsync(lecture.id, false)
    assert.strictEqual(service.getModes().find((m) => m.id === lecture.id)?.thresholdMinutes, customThreshold)
    await service.toggleModeAsync(lecture.id, true)
    assert.strictEqual(service.getModes().find((m) => m.id === lecture.id)?.thresholdMinutes, customThreshold)

    const restarted = new CustomIdleModeService()
    assert.strictEqual(restarted.getModes().find((m) => m.id === lecture.id)?.thresholdMinutes, customThreshold)

    const res = restarted.resolveEffective('vlc.exe', null, 10)
    assert.strictEqual(res.effectiveThresholdMinutes, customThreshold)
  })

  it('Scenario E: Authoritative Conflict Resolution (Domain > App > Global)', async () => {
    // 1. Chrome on youtube.com resolves to Domain mode overriding App mode
    const resChromeYt = service.resolveEffective('chrome.exe', 'youtube.com', 10)
    assert.strictEqual(resChromeYt.matchType, 'domain')
    assert.strictEqual(resChromeYt.matchedMode?.presetKey, 'lecture')

    // 2. Same-tier tie without user preference reports conflict
    const lecture = service.getModes().find((m) => m.presetKey === 'lecture')
    const reading = service.getModes().find((m) => m.presetKey === 'reading')
    assert.ok(lecture && reading)
    await service.toggleModeAsync(lecture.id, true)
    await service.toggleModeAsync(reading.id, true)

    await service.addResource(lecture.id, 'domain', 'shared-study.org')
    await service.addResource(reading.id, 'domain', 'shared-study.org')

    // Evaluate same-tier tie without user preference (strip auto-set preferredFor for shared-study.org)
    const unpreferredModes = service.getModes().map((m) => ({
      ...m,
      preferredFor: (m.preferredFor ?? []).filter((k) => k !== 'domain:shared-study.org'),
    }))
    const resConflict = resolveEffectiveIdleThreshold({
      activeApp: 'chrome.exe',
      activeDomain: 'shared-study.org',
      modes: unpreferredModes,
      fallbackThresholdMinutes: 10,
    })
    assert.strictEqual(resConflict.hasConflict, true)

    // 3. Same-tier tie with user preference resolves cleanly
    await service.chooseWinner('domain:shared-study.org', lecture.id)
    let resResolved = service.resolveEffective('chrome.exe', 'shared-study.org', 10)
    assert.strictEqual(resResolved.hasConflict, false)
    assert.strictEqual(resResolved.matchedMode?.id, lecture.id)
  })

  it('Scenario F: Controlled Failure Handling & FIFO Serialization', async () => {
    // 1. FIFO Serialization
    const modes = service.getModes()
    const p1 = service.toggleModeAsync(modes[0].id, false)
    const p2 = service.toggleModeAsync(modes[1].id, false)
    const p3 = service.toggleModeAsync(modes[0].id, true)
    await Promise.all([p1, p2, p3])

    assert.strictEqual(service.getModes().find((m) => m.id === modes[0].id)?.isEnabled, true)
    assert.strictEqual(service.getModes().find((m) => m.id === modes[1].id)?.isEnabled, false)

    // 2. Native IPC Failure Handling
    const origRunning = desktopBridge.isRunningInDesktop
    const origGet = desktopBridge.getCustomIdleModes
    const origSync = desktopBridge.syncCustomIdleModes

    try {
      desktopBridge.isRunningInDesktop = () => true
      desktopBridge.getCustomIdleModes = async () => service.getModes()
      desktopBridge.syncCustomIdleModes = async () => {
        throw new Error('Simulated IPC connection drop')
      }

      await assert.rejects(
        async () => {
          await service.toggleModeAsync(modes[0].id, false)
        },
        /Simulated IPC connection drop/
      )
    } finally {
      desktopBridge.isRunningInDesktop = origRunning
      desktopBridge.getCustomIdleModes = origGet
      desktopBridge.syncCustomIdleModes = origSync
    }
  })

  it('Restoration: Confirms original configuration restored cleanly', () => {
    if (fs.existsSync(BACKUP_FILE)) {
      const backupContent = fs.readFileSync(BACKUP_FILE, 'utf-8')
      fs.writeFileSync(MODES_FILE, backupContent, 'utf-8')
      assert.strictEqual(fs.readFileSync(MODES_FILE, 'utf-8'), backupContent)
    }
  })
})
