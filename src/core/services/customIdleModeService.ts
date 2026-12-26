import { FACTORY_IDLE_MODES, type CustomIdleMode, type IdleModeResource, type IdleModeResourceType } from '../models/idle.model'
import { getStoredItem, setStoredItem } from '../utils/storage'
import { dataModeService } from './dataModeService'
import { resolveEffectiveIdleThreshold, resourceKey, validateModeThreshold, validateResourceValue } from '../utils/customIdleMode'
import { desktopBridge } from '../desktop/desktopBridge'

const defaults = () => structuredClone([...FACTORY_IDLE_MODES])

export class CustomIdleModeService {
  private cachedModes: CustomIdleMode[] | null = null
  private listeners = new Set<() => void>()
  private pending: Promise<unknown> = Promise.resolve()
  private hydrated = false

  constructor() {
    dataModeService.subscribe(() => {
      this.cachedModes = null
      this.hydrated = false
      this.notify()
      void this.reconcileWithDesktop().catch(console.warn)
    })
    if (typeof window !== 'undefined') {
      for (const delay of [50, 250, 750, 2000]) {
        setTimeout(() => void this.reconcileWithDesktop().catch(console.warn), delay)
      }
    }
  }

  private storageKey() {
    return dataModeService.isDemoMode() ? 'custom-idle-modes-demo' : 'custom-idle-modes'
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.pending.then(operation)
    this.pending = next.catch(() => {})
    return next
  }

  getModes(): CustomIdleMode[] {
    return this.cachedModes ??= getStoredItem<CustomIdleMode[] | null>(this.storageKey(), null) ?? defaults()
  }

  private publish(key: string, modes: CustomIdleMode[]) {
    setStoredItem(key, modes)
    if (key === this.storageKey()) {
      this.cachedModes = modes
      this.notify()
    }
  }

  private async hydrate(key: string) {
    if (this.hydrated || key.endsWith('-demo') || !desktopBridge.isRunningInDesktop()) return
    const native = await desktopBridge.getCustomIdleModes()
    const legacy = getStoredItem<CustomIdleMode[] | null>(key, null)
    // Older builds saved UI edits locally while their duplicate IPC fields were rejected.
    // Recover those settings once. Native empty arrays represent intentional deletion.
    const recover = Array.isArray(legacy) && native.length > 0 &&
      native.every(mode => mode.createdAt === undefined) && !getStoredItem(key + '-reconciled', false)
    const modes = recover ? legacy : native.map(mode => ({
      ...mode, createdAt: mode.createdAt ?? '', updatedAt: mode.updatedAt ?? '',
    }))
    if (recover) await desktopBridge.syncCustomIdleModes(modes)
    setStoredItem(key + '-reconciled', true)
    this.hydrated = key === this.storageKey()
    this.publish(key, modes)
  }

  reconcileWithDesktop() {
    const key = this.storageKey()
    return this.enqueue(() => this.hydrate(key))
  }

  private edit<T>(apply: (modes: CustomIdleMode[]) => T): Promise<T> {
    const key = this.storageKey()
    return this.enqueue(async () => {
      if (key !== this.storageKey()) throw new Error('Tracking profile changed. Retry this edit.')
      await this.hydrate(key)
      if (key !== this.storageKey()) throw new Error('Tracking profile changed. Retry this edit.')
      const modes = structuredClone(this.getModes())
      const result = apply(modes)
      if (key === 'custom-idle-modes' && desktopBridge.isRunningInDesktop()) {
        await desktopBridge.syncCustomIdleModes(modes)
      }
      this.publish(key, modes)
      return result
    })
  }

  private mode(modes: CustomIdleMode[], id: string) {
    const mode = modes.find(m => m.id === id)
    if (!mode) throw new Error('This mode no longer exists.')
    return mode
  }

  private validate(name: string, minutes: number) {
    if (!name.trim()) throw new Error('Mode name cannot be empty.')
    const validation = validateModeThreshold(minutes)
    if (!validation.valid) throw new Error(validation.error)
  }

  createModeAsync(name: string, thresholdMinutes: number, description = '', resources: IdleModeResource[] = []) {
    return this.edit(modes => {
      this.validate(name, thresholdMinutes)
      const now = new Date().toISOString()
      const preferredFor: string[] = []
      for (const r of resources) {
        const key = resourceKey(r.type, r.value)
        for (const m of modes) {
          if (m.preferredFor?.includes(key)) {
            m.preferredFor = m.preferredFor.filter(k => k !== key)
          }
        }
        preferredFor.push(key)
      }
      const mode = { id: crypto.randomUUID(), name: name.trim(), thresholdMinutes, description: description.trim(),
        isEnabled: true, resources, preferredFor: preferredFor.length ? preferredFor : undefined, createdAt: now, updatedAt: now }
      modes.push(mode)
      return mode
    })
  }

  updateModeAsync(id: string, patch: Partial<Pick<CustomIdleMode, 'name' | 'thresholdMinutes' | 'description'>>) {
    return this.edit(modes => {
      const mode = this.mode(modes, id)
      this.validate(patch.name ?? mode.name, patch.thresholdMinutes ?? mode.thresholdMinutes)
      return Object.assign(mode, patch, { name: (patch.name ?? mode.name).trim(), updatedAt: new Date().toISOString() })
    })
  }

  toggleModeAsync(id: string, enabled?: boolean) {
    return this.edit(modes => {
      const mode = this.mode(modes, id)
      mode.isEnabled = enabled ?? !mode.isEnabled
      mode.updatedAt = new Date().toISOString()
      return mode
    })
  }

  setEnabled(ids: string[], enabled: boolean) {
    return this.edit(modes => {
      for (const mode of modes.filter(m => ids.includes(m.id))) {
        mode.isEnabled = enabled
        mode.updatedAt = new Date().toISOString()
      }
    })
  }

  turnAllOnAsync(): Promise<void> {
    return this.edit(modes => {
      const now = new Date().toISOString()
      for (const mode of modes) {
        mode.isEnabled = true
        mode.updatedAt = now
      }
    })
  }

  turnAllOffAsync(): Promise<void> {
    return this.edit(modes => {
      const now = new Date().toISOString()
      for (const mode of modes) {
        mode.isEnabled = false
        mode.updatedAt = now
      }
    })
  }

  chooseWinner(key: string, id: string) {
    return this.edit(modes => {
      const winner = this.mode(modes, id)
      for (const mode of modes) {
        if (mode.preferredFor?.includes(key)) mode.preferredFor = mode.preferredFor.filter(k => k !== key)
      }
      winner.preferredFor = [...winner.preferredFor ?? [], key]
    })
  }

  deleteModeAsync(id: string) {
    return this.edit(modes => { modes.splice(modes.indexOf(this.mode(modes, id)), 1) })
  }

  resetToFactoryDefaultsAsync() {
    return this.edit(modes => { modes.splice(0, modes.length, ...defaults()) })
  }

  addResource(modeId: string, type: IdleModeResourceType, rawValue: string) {
    return this.edit(modes => {
      const { valid, cleaned, error } = validateResourceValue(rawValue, type)
      if (!valid) throw new Error(error)
      const mode = this.mode(modes, modeId)
      if (mode.resources.some(r => r.type === type && r.value.toLowerCase() === cleaned.toLowerCase())) {
        throw new Error('This resource is already assigned to this mode.')
      }
      const resource = { id: crypto.randomUUID(), type, value: cleaned, addedAt: new Date().toISOString() }
      mode.resources.push(resource)
      mode.updatedAt = resource.addedAt
      const key = resourceKey(type, cleaned)
      for (const m of modes) {
        if (m.id !== modeId && m.preferredFor?.includes(key)) {
          m.preferredFor = m.preferredFor.filter(k => k !== key)
        }
      }
      mode.preferredFor = [...(mode.preferredFor ?? []).filter(k => k !== key), key]
      return resource
    })
  }

  removeResource(modeId: string, resourceId: string) {
    return this.edit(modes => {
      const mode = this.mode(modes, modeId)
      const removed = mode.resources.find(r => r.id === resourceId)
      mode.resources = mode.resources.filter(r => r.id !== resourceId)
      if (removed) {
        const key = resourceKey(removed.type, removed.value)
        if (mode.preferredFor?.includes(key)) {
          mode.preferredFor = mode.preferredFor.filter(k => k !== key)
        }
      }
      mode.updatedAt = new Date().toISOString()
    })
  }

  resolveEffective(activeApp?: string | null, activeDomain?: string | null, fallbackThresholdMinutes = 5) {
    return resolveEffectiveIdleThreshold({ activeApp, activeDomain, modes: this.getModes(), fallbackThresholdMinutes })
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify() {
    this.listeners.forEach(listener => listener())
  }
}

export const customIdleModeService = new CustomIdleModeService()
