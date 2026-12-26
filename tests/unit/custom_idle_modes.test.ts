import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import {
  validateModeThreshold,
  validateResourceValue,
  cleanResourceValue,
  findIdleModeConflicts,
  resolveEffectiveIdleThreshold,
} from '../../src/core/utils/customIdleMode'
import { CustomIdleModeService } from '../../src/core/services/customIdleModeService'
import { FACTORY_IDLE_MODES, type CustomIdleMode } from '../../src/core/models/idle.model'

describe('DAYBIT — Custom Idle Modes Suite', () => {
  describe('1. Threshold Validation and Formatting', () => {
    it('accepts standard and nonstandard positive integer durations like 21, 48, 60', () => {
      assert.strictEqual(validateModeThreshold(21).valid, true)
      assert.strictEqual(validateModeThreshold(21).minutes, 21)

      assert.strictEqual(validateModeThreshold('48').valid, true)
      assert.strictEqual(validateModeThreshold('48').minutes, 48)

      assert.strictEqual(validateModeThreshold(60).valid, true)
      assert.strictEqual(validateModeThreshold(60).minutes, 60)
    })

    it('rejects zero, negative, fractional, NaN, or non-numeric values', () => {
      assert.strictEqual(validateModeThreshold(0).valid, false)
      assert.strictEqual(validateModeThreshold(-15).valid, false)
      assert.strictEqual(validateModeThreshold(12.5).valid, false)
      assert.strictEqual(validateModeThreshold('abc').valid, false)
      assert.strictEqual(validateModeThreshold(NaN).valid, false)
      assert.strictEqual(validateModeThreshold(null).valid, false)
    })
  })

  describe('2. Resource Cleaning and Validation', () => {
    it('cleans website domains by stripping schemes, www, paths, queries', () => {
      assert.strictEqual(cleanResourceValue('https://www.youtube.com/watch?v=123', 'domain'), 'youtube.com')
      assert.strictEqual(cleanResourceValue('http://coursera.org/learn/ml', 'domain'), 'coursera.org')
      assert.strictEqual(cleanResourceValue('wikipedia.org', 'domain'), 'wikipedia.org')
    })

    it('validates domain formatting requiring dots', () => {
      assert.strictEqual(validateResourceValue('youtube.com', 'domain').valid, true)
      assert.strictEqual(validateResourceValue('invalid-domain-without-dot', 'domain').valid, false)
      assert.strictEqual(validateResourceValue('', 'domain').valid, false)
    })

    it('validates application executables and names', () => {
      assert.strictEqual(validateResourceValue('POWERPNT.EXE', 'app').valid, true)
      assert.strictEqual(validateResourceValue('Code.exe', 'app').valid, true)
      assert.strictEqual(validateResourceValue('   ', 'app').valid, false)
    })
  })

  describe('3. Deterministic Matching Priority (Domain > App > Global > Fallback)', () => {
    const modes: CustomIdleMode[] = [
      {
        id: 'mode_lecture',
        name: 'Lecture Mode',
        thresholdMinutes: 60,
        isEnabled: true,
        resources: [
          { id: 'r1', type: 'domain', value: 'youtube.com', addedAt: '2026-01-01' },
          { id: 'r2', type: 'domain', value: 'coursera.org', addedAt: '2026-01-01' },
        ],
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      {
        id: 'mode_browser_app',
        name: 'Browser Work Mode',
        thresholdMinutes: 30,
        isEnabled: true,
        resources: [
          { id: 'r3', type: 'app', value: 'Brave.exe', addedAt: '2026-01-01' },
          { id: 'r4', type: 'app', value: 'chrome.exe', addedAt: '2026-01-01' },
        ],
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      {
        id: 'mode_global',
        name: 'Global Ambient Mode',
        thresholdMinutes: 21,
        isEnabled: true,
        resources: [], // Resource-free = Global Mode
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ]

    const fallbackSliderMinutes = 5

    it('Priority 1: Domain-specific mode overrides application-specific mode', () => {
      // Brave open on youtube.com:
      // Brave matches 30m mode, but youtube.com matches 60m Lecture Mode.
      // Must deterministically choose 60m domain mode.
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'Brave.exe',
        activeDomain: 'youtube.com',
        modes,
        fallbackThresholdMinutes: fallbackSliderMinutes,
      })

      assert.strictEqual(resolution.matchType, 'domain')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 60)
      assert.strictEqual(resolution.matchedMode?.id, 'mode_lecture')
    })

    it('Priority 2: App-specific mode applies when domain has no specific mode', () => {
      // Brave open on github.com (no custom domain mode):
      // Inherits Brave's 30m app mode.
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'Brave.exe',
        activeDomain: 'github.com',
        modes,
        fallbackThresholdMinutes: fallbackSliderMinutes,
      })

      assert.strictEqual(resolution.matchType, 'app')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 30)
      assert.strictEqual(resolution.matchedMode?.id, 'mode_browser_app')
    })

    it('Priority 3: Global mode applies when neither domain nor app matches', () => {
      // Figma open without custom mode:
      // Falls through to Global Mode (21m).
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'Figma.exe',
        activeDomain: null,
        modes,
        fallbackThresholdMinutes: fallbackSliderMinutes,
      })

      assert.strictEqual(resolution.matchType, 'global')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 21)
      assert.strictEqual(resolution.matchedMode?.id, 'mode_global')
    })

    it('Priority 4: Fallback to unchanged slider threshold when all modes disabled or deleted', () => {
      const disabledModes = modes.map((m) => ({ ...m, isEnabled: false }))
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'Brave.exe',
        activeDomain: 'youtube.com',
        modes: disabledModes,
        fallbackThresholdMinutes: fallbackSliderMinutes,
      })

      assert.strictEqual(resolution.matchType, 'fallback')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 5)
      assert.strictEqual(resolution.matchedMode, null)
    })

    it('Priority 4: Fallback when mode list is completely empty', () => {
      const resolution = resolveEffectiveIdleThreshold({
        activeApp: 'Notepad.exe',
        activeDomain: null,
        modes: [],
        fallbackThresholdMinutes: 10,
      })

      assert.strictEqual(resolution.matchType, 'fallback')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 10)
      assert.strictEqual(resolution.matchedMode, null)
    })
  })

  describe('4. Conflict Detection and Multiple Global Modes', () => {
    it('detects duplicate domain and app assignments across multiple modes', () => {
      const conflictingModes: CustomIdleMode[] = [
        {
          id: 'm1',
          name: 'Mode A',
          thresholdMinutes: 45,
          isEnabled: true,
          resources: [{ id: 'r1', type: 'domain', value: 'youtube.com', addedAt: '' }],
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'm2',
          name: 'Mode B',
          thresholdMinutes: 60,
          isEnabled: true,
          resources: [{ id: 'r2', type: 'domain', value: 'youtube.com', addedAt: '' }],
          createdAt: '',
          updatedAt: '',
        },
      ]

      const conflicts = findIdleModeConflicts(conflictingModes)
      assert.strictEqual(conflicts.hasAnyConflict, true)
      assert.strictEqual(conflicts.duplicateResources.length, 1)
      assert.strictEqual(conflicts.duplicateResources[0].resourceValue, 'youtube.com')
      assert.deepStrictEqual(conflicts.duplicateResources[0].modeNames, ['Mode A', 'Mode B'])
    })

    it('detects competing enabled global modes', () => {
      const competingGlobals: CustomIdleMode[] = [
        { id: 'g1', name: 'Global 1', thresholdMinutes: 20, isEnabled: true, resources: [], createdAt: '', updatedAt: '' },
        { id: 'g2', name: 'Global 2', thresholdMinutes: 40, isEnabled: true, resources: [], createdAt: '', updatedAt: '' },
      ]

      const conflicts = findIdleModeConflicts(competingGlobals)
      assert.strictEqual(conflicts.hasAnyConflict, true)
      assert.strictEqual(conflicts.competingGlobalModes.length, 2)
      assert.strictEqual(conflicts.competingGlobalModes[0].modeName, 'Global 1')
      assert.strictEqual(conflicts.competingGlobalModes[1].modeName, 'Global 2')
    })
  })

  describe('5. CustomIdleModeService CRUD, Reset and Invariants', () => {
    let service: CustomIdleModeService

    beforeEach(async () => {
      service = new CustomIdleModeService()
      await service.resetToFactoryDefaultsAsync()
    })

    it('initializes with pristine factory presets (lecture: 60m, reading: 45m, presentation: 30m)', async () => {
      const modes = service.getModes()
      assert.strictEqual(modes.length, 3)

      const lecture = modes.find((m) => m.presetKey === 'lecture')
      assert.ok(lecture)
      assert.strictEqual(lecture.thresholdMinutes, 60)
      assert.strictEqual(lecture.name, 'Watching a lecture')

      const reading = modes.find((m) => m.presetKey === 'reading')
      assert.ok(reading)
      assert.strictEqual(reading.thresholdMinutes, 45)

      const presentation = modes.find((m) => m.presetKey === 'presentation')
      assert.ok(presentation)
      assert.strictEqual(presentation.thresholdMinutes, 30)
    })

    it('allows renaming default presets and editing thresholds to precise values like 48m', async () => {
      const modes = service.getModes()
      const lecture = modes.find((m) => m.presetKey === 'lecture')!

      await service.updateModeAsync(lecture.id, {
        name: 'Advanced University Lectures',
        thresholdMinutes: 48,
      })

      const updated = service.getModes().find((m) => m.id === lecture.id)!
      assert.strictEqual(updated.name, 'Advanced University Lectures')
      assert.strictEqual(updated.thresholdMinutes, 48)
      // Stable ID is preserved
      assert.strictEqual(updated.id, lecture.id)
    })

    it('allows adding and removing individual resources dynamically', async () => {
      const modes = service.getModes()
      const reading = modes.find((m) => m.presetKey === 'reading')!

      // Add new domain resource
      const addRes = await service.addResource(reading.id, 'domain', 'sublime.org')
      assert.ok(addRes.id)

      let updated = service.getModes().find((m) => m.id === reading.id)!
      assert.ok(updated.resources.some((r) => r.value === 'sublime.org'))

      // Remove individual resource
      await service.removeResource(reading.id, addRes.id)
      updated = service.getModes().find((m) => m.id === reading.id)!
      assert.strictEqual(updated.resources.some((r) => r.value === 'sublime.org'), false)
    })

    it('allows creating custom user modes with custom durations and resources', async () => {
      const newMode = await service.createModeAsync('Deep Research', 90, 'Long uninterrupted reading', [
        { id: 'res_arxiv', type: 'domain', value: 'arxiv.org', addedAt: '' },
      ])
      assert.strictEqual(newMode.name, 'Deep Research')
      assert.strictEqual(newMode.thresholdMinutes, 90)

      const modes = service.getModes()
      assert.strictEqual(modes.length, 4)
    })

    it('allows deleting any visible mode, including factory presets', async () => {
      const modes = service.getModes()
      const presentation = modes.find((m) => m.presetKey === 'presentation')!

      await service.deleteModeAsync(presentation.id)
      assert.strictEqual(service.getModes().length, 2)
      assert.strictEqual(service.getModes().some((m) => m.id === presentation.id), false)
    })

    it('allows deleting every visible mode; fallback operates cleanly without error', async () => {
      const modes = service.getModes()
      for (const m of modes) {
        await service.deleteModeAsync(m.id)
      }
      assert.strictEqual(service.getModes().length, 0)

      const resolution = service.resolveEffective('code.exe', null, 7)
      assert.strictEqual(resolution.matchType, 'fallback')
      assert.strictEqual(resolution.effectiveThresholdMinutes, 7)
    })

    it('Reset All Modes restores original factory presets, removing user-created modes and restoring preset names/values', async () => {
      // 1. Rename lecture mode & edit threshold to 120m
      const lecture = service.getModes().find((m) => m.presetKey === 'lecture')!
      await service.updateModeAsync(lecture.id, { name: 'Custom Lecture Name', thresholdMinutes: 120 })

      // 2. Delete presentation preset
      const presentation = service.getModes().find((m) => m.presetKey === 'presentation')!
      await service.deleteModeAsync(presentation.id)

      // 3. Add custom mode
      await service.createModeAsync('Custom Gaming Mode', 15)
      assert.strictEqual(service.getModes().length, 3)

      // 4. Perform Reset
      await service.resetToFactoryDefaultsAsync()

      // 5. Verify restored state
      const restoredModes = service.getModes()
      assert.strictEqual(restoredModes.length, 3)

      const restoredLecture = restoredModes.find((m) => m.presetKey === 'lecture')!
      assert.strictEqual(restoredLecture.name, 'Watching a lecture')
      assert.strictEqual(restoredLecture.thresholdMinutes, 60)

      const restoredPresentation = restoredModes.find((m) => m.presetKey === 'presentation')!
      assert.strictEqual(restoredPresentation.name, 'Presentation')
      assert.strictEqual(restoredPresentation.thresholdMinutes, 30)

      assert.strictEqual(restoredModes.some((m) => m.name === 'Custom Gaming Mode'), false)
    })
  })

  describe('6. Website-Specific Custom Mode ABC Verification & Preset Conflict Resolution', () => {
    let service: CustomIdleModeService

    beforeEach(async () => {
      service = new CustomIdleModeService()
      await service.resetToFactoryDefaultsAsync()
    })

    it('Mode ABC (1m) created for youtube.com supersedes Watching a lecture preset (60m) when both are enabled', async () => {
      // 1. Initial state: Watching a lecture has youtube.com with 60m threshold
      const initialRes = service.resolveEffective('brave.exe', 'youtube.com', 13)
      assert.strictEqual(initialRes.effectiveThresholdMinutes, 60)
      assert.strictEqual(initialRes.matchType, 'domain')

      // 2. User creates Mode ABC with 1m threshold and adds youtube.com
      const abcMode = await service.createModeAsync('ABC', 1, 'Owner test mode')
      await service.addResource(abcMode.id, 'domain', 'youtube.com')

      // 3. Both Watching a lecture (60m) and ABC (1m) are enabled
      // The user-created custom mode ABC must win over the factory preset without falling back to 13m!
      const resolved = service.resolveEffective('brave.exe', 'youtube.com', 13)
      assert.strictEqual(resolved.effectiveThresholdMinutes, 1, 'Effective threshold must be 1m, NOT fallback 13m!')
      assert.strictEqual(resolved.matchedMode?.name, 'ABC')
      assert.strictEqual(resolved.matchType, 'domain')
      assert.strictEqual(resolved.hasConflict, false, 'Tie with preset should be cleanly resolved in favor of user custom mode')
    })

    it('Explicit selection of Watching a lecture in preferredFor allows user to choose preset over custom mode', async () => {
      const abcMode = await service.createModeAsync('ABC', 1)
      await service.addResource(abcMode.id, 'domain', 'youtube.com')

      // User explicitly chooses Watching a lecture as preferred
      const lecture = service.getModes().find((m) => m.presetKey === 'lecture')!
      await service.chooseWinner('domain:youtube.com', lecture.id)

      const resolved = service.resolveEffective('brave.exe', 'youtube.com', 13)
      assert.strictEqual(resolved.effectiveThresholdMinutes, 60)
      assert.strictEqual(resolved.matchedMode?.id, lecture.id)
    })

    it('Disabling Watching a lecture ensures Mode ABC immediately applies 1m threshold', async () => {
      const abcMode = await service.createModeAsync('ABC', 1)
      await service.addResource(abcMode.id, 'domain', 'youtube.com')

      const lecture = service.getModes().find((m) => m.presetKey === 'lecture')!
      await service.toggleModeAsync(lecture.id, false)

      const resolved = service.resolveEffective('brave.exe', 'youtube.com', 13)
      assert.strictEqual(resolved.effectiveThresholdMinutes, 1)
      assert.strictEqual(resolved.matchedMode?.name, 'ABC')
    })

    it('Disabling Mode ABC restores Watching a lecture 60m threshold', async () => {
      const abcMode = await service.createModeAsync('ABC', 1)
      await service.addResource(abcMode.id, 'domain', 'youtube.com')

      await service.toggleModeAsync(abcMode.id, false)

      const resolved = service.resolveEffective('brave.exe', 'youtube.com', 13)
      assert.strictEqual(resolved.effectiveThresholdMinutes, 60)
      assert.strictEqual(resolved.matchedMode?.presetKey, 'lecture')
    })

    it('Subdomains of youtube.com correctly match Mode ABC', async () => {
      const abcMode = await service.createModeAsync('ABC', 1)
      await service.addResource(abcMode.id, 'domain', 'youtube.com')

      // m.youtube.com and music.youtube.com should match
      const mRes = service.resolveEffective('brave.exe', 'm.youtube.com', 13)
      assert.strictEqual(mRes.effectiveThresholdMinutes, 1)

      const musicRes = service.resolveEffective('brave.exe', 'music.youtube.com', 13)
      assert.strictEqual(musicRes.effectiveThresholdMinutes, 1)
    })
  })
})
