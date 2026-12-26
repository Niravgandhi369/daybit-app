import type {
  CustomIdleMode,
  EffectiveIdleModeResolution,
  IdleModeResource,
  IdleModeResourceType,
} from '../models/idle.model'
import { formatFriendlyAppName } from '../desktop/desktopBridge'

/**
 * Validates an inactivity threshold duration.
 * Must be a positive whole number of minutes (e.g., 21, 48, 60).
 * Prevents zero, negative, fractional, NaN, or non-numeric entries.
 */
export function validateModeThreshold(value: unknown): {
  valid: boolean
  minutes: number
  error?: string
} {
  const num = typeof value === 'number' ? value : Number(String(value ?? '').trim())
  if (!Number.isFinite(num) || isNaN(num)) {
    return { valid: false, minutes: 0, error: 'Inactivity threshold must be a valid number.' }
  }
  if (!Number.isInteger(num)) {
    return { valid: false, minutes: 0, error: 'Inactivity threshold must be a whole number of minutes.' }
  }
  if (num <= 0) {
    return { valid: false, minutes: 0, error: 'Inactivity threshold must be greater than zero.' }
  }
  if (num > 1440) {
    return { valid: false, minutes: 0, error: 'Inactivity threshold cannot exceed 24 hours (1440 minutes).' }
  }
  return { valid: true, minutes: num }
}

/**
 * Cleans and validates a resource identifier (domain or application executable).
 */
export function cleanResourceValue(value: string, type: IdleModeResourceType): string {
  let cleaned = (value || '').trim()
  if (type === 'domain') {
    // Strip scheme, path, query, hash
    cleaned = cleaned.replace(/^[a-zA-Z]+:\/\//, '')
    cleaned = cleaned.split('/')[0]
    cleaned = cleaned.split('?')[0]
    cleaned = cleaned.split('#')[0]
    cleaned = cleaned.replace(/^www\./i, '')
    cleaned = cleaned.trim().toLowerCase()
  } else {
    // Application
    cleaned = cleaned.trim()
  }
  return cleaned
}

export function validateResourceValue(
  value: string,
  type: IdleModeResourceType
): { valid: boolean; cleaned: string; error?: string } {
  const cleaned = cleanResourceValue(value, type)
  if (!cleaned) {
    return {
      valid: false,
      cleaned: '',
      error: type === 'domain' ? 'Please enter a valid website domain.' : 'Please enter a valid application name.',
    }
  }

  if (type === 'domain') {
    if (!cleaned.includes('.') || cleaned.startsWith('.') || cleaned.endsWith('.')) {
      return {
        valid: false,
        cleaned,
        error: 'Please enter a valid domain (e.g. youtube.com or coursera.org).',
      }
    }
  }

  return { valid: true, cleaned }
}

export function resourceKey(type: IdleModeResourceType, value: string): string {
  return type + ':' + identity(type, value)
}

export function identity(type: IdleModeResourceType, value: string) {
  return type === 'app' ? formatFriendlyAppName(value).toLowerCase() : cleanResourceValue(value, type)
}

function matchingResource(mode: CustomIdleMode, type: IdleModeResourceType, value: string) {
  let best: IdleModeResource | undefined
  for (const resource of mode.resources) {
    if (resource.type !== type) continue
    const target = identity(type, resource.value)
    if (value !== target && !(type === 'domain' && value.endsWith('.' + target))) continue
    if (!best || resource.value.length > best.value.length) best = resource
  }
  return best
}

export function findIdleModeConflicts(modes: CustomIdleMode[]) {
  const enabled = modes.filter(m => m.isEnabled)
  const resources = new Map<string, IdleModeResource>()
  for (const mode of enabled) {
    for (const r of mode.resources) resources.set(r.type + ':' + identity(r.type, r.value), r)
  }
  const duplicateResources = []
  for (const [key, r] of resources) {
    const value = identity(r.type, r.value)
    const matches = enabled.filter(m => matchingResource(m, r.type, value))
    if (matches.length > 1) duplicateResources.push({
      key, resourceValue: r.value, resourceType: r.type, modeNames: matches.map(m => m.name),
      modeIds: matches.map(m => m.id),
    })
  }
  const globals = enabled.filter(m => !m.resources.length).map(m => ({modeId: m.id, modeName: m.name}))
  const competingGlobalModes = globals.length > 1 ? globals : []
  return { duplicateResources, competingGlobalModes, hasAnyConflict: duplicateResources.length > 0 || competingGlobalModes.length > 0 }
}

export function isPresetMode(mode: CustomIdleMode): boolean {
  return Boolean(mode.isPreset) || mode.id.startsWith('preset_')
}

export function resolveEffectiveIdleThreshold(params: {
  activeApp?: string | null
  activeDomain?: string | null
  modes: CustomIdleMode[]
  fallbackThresholdMinutes: number
}): EffectiveIdleModeResolution {
  const { activeApp, activeDomain, modes, fallbackThresholdMinutes } = params
  const enabled = modes.filter(m => m.isEnabled)
  let conflictExplanation: string | undefined
  for (const type of ['domain', 'app', 'global'] as const) {
    const value = type === 'domain' ? identity(type, activeDomain ?? '') :
      type === 'app' ? identity(type, activeApp ?? '') : ''
    const matches = enabled.flatMap(mode => {
      const resource = type === 'global' ? undefined : matchingResource(mode, type, value)
      return (type === 'global' ? !mode.resources.length : resource) ? [{mode, resource}] : []
    })
    if (!matches.length) continue
    const host = type === 'domain' ? matches.map(m => identity(type, m.resource!.value)).sort((a,b) => b.length-a.length)[0] : ''
    const key = type === 'global' ? type : type + ':' + (host || value)
    let winner: { mode: CustomIdleMode; resource?: IdleModeResource } | undefined
    if (matches.length === 1) {
      winner = matches[0]
    } else {
      const preferred = matches.filter(m => m.mode.preferredFor?.includes(key))
      if (preferred.length === 1) {
        winner = preferred[0]
      } else {
        const customMatches = matches.filter(m => !isPresetMode(m.mode))
        if (customMatches.length === 1) {
          winner = customMatches[0]
        }
      }
    }
    if (winner) {
      const { mode, resource } = winner
      return { effectiveThresholdMinutes: mode.thresholdMinutes, matchedMode: mode, matchType: type,
        matchedResourceValue: resource?.value, fallbackThresholdMinutes, hasConflict: !!conflictExplanation, conflictExplanation }
    }
    conflictExplanation ??= 'Choose a mode for ' + key + '. Using the next applicable rule.'
  }
  return { effectiveThresholdMinutes: fallbackThresholdMinutes, matchedMode: null, matchType: 'fallback',
    fallbackThresholdMinutes, hasConflict: !!conflictExplanation, conflictExplanation }
}
