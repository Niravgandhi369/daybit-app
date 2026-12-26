import { KNOWN_BROWSER_FRIENDLY_NAMES, formatFriendlyAppName } from '../desktop/desktopBridge'
import type { ClassificationType } from '../models'

/**
 * Returns true if the target represents an explicit website/domain identifier
 * rather than a desktop application executable or friendly name.
 */
export function isExplicitDomainTarget(targetName: string): boolean {
  if (!targetName || !targetName.trim()) return false
  const raw = targetName.trim().toLowerCase()
  const host = raw.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '')
  return (
    host.includes('.') &&
    !host.endsWith('.exe') &&
    !host.endsWith('.bat') &&
    !host.endsWith('.cmd')
  )
}

/**
 * Normalizes a domain identifier to its canonical lowercase hostname without leading 'www.'.
 */
export function normalizeCanonicalDomain(targetName: string): string {
  const raw = targetName.trim().toLowerCase()
  const host = raw.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '')
  return host.startsWith('www.') ? host.slice(4) : host
}

/**
 * Resolves all known alias identifiers for an application or domain target.
 * For apps: maps executable names ('code.exe'), base names ('code'), friendly display names ('VS Code', 'Visual Studio Code'), and common aliases.
 * For domains: maps domain variations with and without 'www.', strips protocols and paths.
 */
const targetAliasesCache = new Map<string, string[]>()

export function resolveTargetAliases(targetName: string): string[] {
  if (!targetName || !targetName.trim()) return []
  const raw = targetName.trim().toLowerCase()
  const cached = targetAliasesCache.get(raw)
  if (cached) {
    // Refresh LRU order and return shallow copy to prevent mutable-reference contamination
    targetAliasesCache.delete(raw)
    targetAliasesCache.set(raw, cached)
    return [...cached]
  }
  const result = computeTargetAliases(raw)
  if (targetAliasesCache.size >= 2000) {
    const oldestKey = targetAliasesCache.keys().next().value
    if (oldestKey !== undefined) targetAliasesCache.delete(oldestKey)
  }
  targetAliasesCache.set(raw, result)
  return [...result]
}

function computeTargetAliases(raw: string): string[] {
  const aliases = new Set<string>()
  aliases.add(raw)

  // Check if domain
  const isDomain = isExplicitDomainTarget(raw)

  if (isDomain) {
    const strippedProtocol = raw.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '')
    aliases.add(strippedProtocol)
    if (strippedProtocol.startsWith('www.')) {
      aliases.add(strippedProtocol.slice(4))
    } else {
      aliases.add(`www.${strippedProtocol}`)
    }
    // Include brand base name for app <-> domain bridging (e.g. 'youtube' for 'youtube.com')
    const dotIdx = strippedProtocol.lastIndexOf('.')
    if (dotIdx > 0) {
      const baseName = strippedProtocol.slice(0, dotIdx).replace(/^www\./, '')
      if (baseName.length > 2) {
        aliases.add(baseName)
      }
    }
    return Array.from(aliases)
  }

  // Application or brand-named resource
  const strippedExe = raw.endsWith('.exe') ? raw.slice(0, -4) : raw
  aliases.add(strippedExe)
  aliases.add(`${strippedExe}.exe`)
  if (strippedExe.length > 2) {
    aliases.add(`${strippedExe}.com`)
    aliases.add(`www.${strippedExe}.com`)
  }

  const friendly = formatFriendlyAppName(raw).toLowerCase()
  aliases.add(friendly)

  // Find all keys in KNOWN_BROWSER_FRIENDLY_NAMES that share this friendly name
  const canonicalFriendly =
    KNOWN_BROWSER_FRIENDLY_NAMES[raw] ||
    KNOWN_BROWSER_FRIENDLY_NAMES[strippedExe] ||
    KNOWN_BROWSER_FRIENDLY_NAMES[friendly]

  if (canonicalFriendly) {
    const canonLower = canonicalFriendly.toLowerCase()
    aliases.add(canonLower)
    for (const [k, v] of Object.entries(KNOWN_BROWSER_FRIENDLY_NAMES)) {
      if (v.toLowerCase() === canonLower) {
        const kLower = k.toLowerCase()
        aliases.add(kLower)
        if (kLower.endsWith('.exe')) {
          aliases.add(kLower.slice(0, -4))
        }
      }
    }
  }

  // Handle common editor / developer tool aliases if not in dictionary
  if (raw === 'vs code' || raw === 'code' || raw === 'code.exe' || raw === 'vscode' || raw === 'visual studio code') {
    aliases.add('vs code')
    aliases.add('code')
    aliases.add('code.exe')
    aliases.add('vscode')
    aliases.add('visual studio code')
  }

  // Handle VLC media player aliases
  if (raw === 'vlc' || raw === 'vlc.exe' || raw === 'vlc media player') {
    aliases.add('vlc')
    aliases.add('vlc.exe')
    aliases.add('vlc media player')
  }

  return Array.from(aliases)
}

/**
 * Checks whether two explicit targets represent the same canonical resource without fuzzy brand fallback.
 */
export function targetsMatchExactOrCanonical(targetA: string, targetB: string): boolean {
  if (!targetA || !targetB) return false
  const cleanA = targetA.trim().toLowerCase()
  const cleanB = targetB.trim().toLowerCase()
  if (cleanA === cleanB) return true
  if (isExplicitDomainTarget(cleanA) && isExplicitDomainTarget(cleanB)) {
    return normalizeCanonicalDomain(cleanA) === normalizeCanonicalDomain(cleanB)
  }
  return false
}

/**
 * Looks up an override category for a target, prioritizing exact and canonical domain matches before aliases.
 */
export function getOverrideForTarget(
  overrides: Record<string, ClassificationType> | undefined,
  targetName: string
): ClassificationType | undefined {
  if (!overrides || !targetName) return undefined
  const cleanTarget = targetName.trim().toLowerCase()
  if (overrides[targetName] !== undefined) return overrides[targetName]

  const entries = Object.entries(overrides)
  for (const [k, v] of entries) {
    if (k.trim().toLowerCase() === cleanTarget) return v
  }

  if (isExplicitDomainTarget(cleanTarget)) {
    const canonTarget = normalizeCanonicalDomain(cleanTarget)
    for (const [k, v] of entries) {
      if (isExplicitDomainTarget(k) && normalizeCanonicalDomain(k) === canonTarget) {
        return v
      }
    }
  }

  const aliases = resolveTargetAliases(targetName)
  for (const alias of aliases) {
    if (overrides[alias] !== undefined) return overrides[alias]
    for (const [k, v] of entries) {
      if (k.toLowerCase() === alias && targetsMatch(k, targetName)) {
        return v
      }
    }
  }
  return undefined
}

/**
 * Checks whether targetName matches any of the designated study resource names (considering all aliases).
 */
export function isTargetStudyResource(studyResourceNames: Set<string>, targetName: string): boolean {
  if (!studyResourceNames || studyResourceNames.size === 0 || !targetName) return false
  for (const candidate of studyResourceNames) {
    if (targetsMatch(candidate, targetName)) return true
  }
  return false
}

/**
 * Checks whether two target identifiers refer to the same application or domain.
 * Prevents two distinct domain targets (e.g. example.com vs example.org) from falsely matching via bare stem aliases.
 */
export function targetsMatch(targetA: string, targetB: string): boolean {
  if (!targetA || !targetB) return false
  const cleanA = targetA.trim().toLowerCase()
  const cleanB = targetB.trim().toLowerCase()
  if (cleanA === cleanB) return true
  if (isExplicitDomainTarget(cleanA) && isExplicitDomainTarget(cleanB)) {
    return normalizeCanonicalDomain(cleanA) === normalizeCanonicalDomain(cleanB)
  }
  const aliasesA = new Set(resolveTargetAliases(cleanA))
  const aliasesB = resolveTargetAliases(cleanB)
  return aliasesB.some((b) => aliasesA.has(b))
}

/**
 * Finds the highest-priority matching record for a target:
 * 1) exact lowercase match, 2) canonical domain match (ignoring 'www.'), 3) alias match.
 */
export function findBestTargetMatch<T>(
  items: readonly T[],
  getName: (item: T) => string,
  targetName: string
): T | undefined {
  if (!targetName || items.length === 0) return undefined
  const clean = targetName.trim().toLowerCase()
  const exact = items.find((item) => getName(item).trim().toLowerCase() === clean)
  if (exact) return exact

  if (isExplicitDomainTarget(clean)) {
    const canon = normalizeCanonicalDomain(clean)
    const canonicalDomainMatch = items.find((item) => {
      const n = getName(item)
      return isExplicitDomainTarget(n) && normalizeCanonicalDomain(n) === canon
    })
    if (canonicalDomainMatch) return canonicalDomainMatch
  }

  return items.find((item) => targetsMatch(getName(item), clean))
}

/** Prefix the normalized target verbatim so punctuation and Unicode remain distinct. */
export function makeCanonicalRuleId(targetName: string): string {
  const clean = (targetName || '').trim().toLowerCase()
  const canon = isExplicitDomainTarget(clean) ? normalizeCanonicalDomain(clean) : clean
  return `target:v2:${canon}`
}
