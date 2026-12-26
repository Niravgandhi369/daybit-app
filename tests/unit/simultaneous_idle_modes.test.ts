import { it } from 'node:test'
import assert from 'node:assert/strict'
import { customIdleModeService as modes } from '../../src/core/services/customIdleModeService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { getStoredItem, setStoredItem } from '../../src/core/utils/storage'
import { FACTORY_IDLE_MODES, type CustomIdleMode } from '../../src/core/models/idle.model'
import { findIdleModeConflicts, resolveEffectiveIdleThreshold } from '../../src/core/utils/customIdleMode'

it('recovers legacy UI edits, serializes changes, and publishes only acknowledged snapshots', async () => {
  const legacy = structuredClone([...FACTORY_IDLE_MODES])
  for (const [i, value] of ['VLC media player', 'Google Chrome', 'Teams.exe'].entries()) {
    Object.assign(legacy[i], {thresholdMinutes: [2, 3, 30][i], resources: [{type: 'app', id: value, value, addedAt: ''}]})
  }
  setStoredItem('custom-idle-modes', legacy)
  let native: any[] = [{id: 'old', name: 'Old preset', thresholdMinutes: 1, isEnabled: true, resources: []}]
  let reject = false
  const writes: any[][] = []
  Object.assign(globalThis, { window: { localStorage, __TAURI_INTERNALS__: {
    invoke: async (command: string, args?: {modes: any[]}) => {
      if (command === 'tracker_get_custom_idle_modes') return structuredClone(native)
      assert.equal(command, 'tracker_set_custom_idle_modes')
      if (reject) throw new Error('Disk write failed')
      const payload = args!.modes
      for (const mode of payload) {
        assert.ok(!('threshold_minutes' in mode) && !('is_enabled' in mode))
        for (const r of mode.resources) assert.ok(r.resourceType && !('type' in r) && !('resource_type' in r))
      }
      native = structuredClone(payload)
      writes.push(native)
    },
  } } })
  try {
    dataModeService.setMode('real')
    await modes.reconcileWithDesktop()
    assert.deepEqual(native.map(m => m.thresholdMinutes), [2, 3, 30])
    await Promise.all(legacy.map((m, i) => modes.updateModeAsync(m.id, {thresholdMinutes: [4, 5, 15][i]})))
    assert.deepEqual(native.map(m => m.thresholdMinutes), [4, 5, 15])
    reject = true
    await assert.rejects(modes.toggleModeAsync(legacy[0].id, false), /Disk write failed/)
    assert.equal(modes.getModes()[0].isEnabled, true)
    reject = false
    await modes.setEnabled(legacy.map(m => m.id), false)
    assert.deepEqual(native.map(m => m.isEnabled), [false, false, false])
    await modes.setEnabled([legacy[0].id, legacy[2].id], true)
    await modes.toggleModeAsync(legacy[1].id, true)
    assert.deepEqual(native.map(m => m.isEnabled), [true, true, true])
    const size = writes.length
    dataModeService.setMode('demo')
    await modes.resetToFactoryDefaultsAsync()
    assert.equal(writes.length, size)
    dataModeService.setMode('real')
    await modes.reconcileWithDesktop()
    assert.equal(modes.getModes()[1].thresholdMinutes, 5)
    assert.equal(modes.getModes()[1].resources[0].id, 'Google Chrome')
    for (const m of legacy) await modes.deleteModeAsync(m.id)
    assert.deepEqual(native, [])
    assert.deepEqual(getStoredItem('custom-idle-modes', null), [])
    await modes.reconcileWithDesktop()
    assert.deepEqual(modes.getModes(), [])
  } finally { Reflect.deleteProperty(globalThis, 'window') }
})

it('resolves aliases, nested sites and competing globals by resource-specific choices', () => {
  const mode = (id: string, type: 'app' | 'domain', value?: string): CustomIdleMode => ({
    id, name: id, thresholdMinutes: 15, isEnabled: true, createdAt: '', updatedAt: '',
    resources: value ? [{id: value, type, value, addedAt: ''}] : [],
  })
  const list = [mode('a','app','Google Chrome'),mode('b','app','chrome.exe'),mode('c','domain','example.org'),
    mode('d','domain','docs.example.org'),mode('e','app'),mode('f','app')]
  const resolve = (app: string, domain?: string) => resolveEffectiveIdleThreshold({
    activeApp: app, activeDomain: domain, modes: list, fallbackThresholdMinutes: 10,
  })
  const conflicts = findIdleModeConflicts(list)
  assert.deepEqual(conflicts.duplicateResources.map(c => c.key), ['app:google chrome','domain:docs.example.org'])
  assert.equal(resolve('chrome.exe','docs.example.org').matchType, 'fallback')
  list[5].preferredFor = ['global']
  assert.equal(resolve('chrome.exe','docs.example.org').matchedMode?.id, 'f')
  list[1].preferredFor = ['app:google chrome']
  list[2].preferredFor = ['domain:docs.example.org']
  list.reverse()
  assert.equal(resolve('chrome.exe','other.example.org').matchedMode?.id, 'c')
  assert.equal(resolve('chrome.exe','docs.example.org').matchedMode?.id, 'c')
  assert.equal(resolve('chrome.exe').matchedMode?.id, 'b')
  assert.equal(resolve('chrome-helper.exe').matchedMode?.id, 'f')
})
