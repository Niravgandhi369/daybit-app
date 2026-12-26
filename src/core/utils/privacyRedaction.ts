import type { ActivitySession } from '../models/activity.model'
import type { TopAppItem, TopDomainItem } from '../models/summary.model'
import type { ClassificationType } from '../models/classification.model'

export const AMBIGUOUS_LABEL = 'Ambiguous Activity'
export const AMBIGUOUS_BROWSING_LABEL = 'Ambiguous Browsing'
export const AMBIGUOUS_CATEGORY = 'Ambiguous'
export const AMBIGUOUS_COLOR = '#8B5CF6'
export const AMBIGUOUS_DETAIL_TEXT = 'Ambiguous activity · Classification shielded'

/**
 * Checks whether an application or domain is designated as Ambiguous.
 */
export function isItemAmbiguous(
  name: string,
  overrides?: Record<string, ClassificationType>
): boolean {
  if (!name) return false
  if (!overrides) return false
  const clean = name.trim().toLowerCase()
  for (const [key, val] of Object.entries(overrides)) {
    if (key.trim().toLowerCase() === clean && val === 'Ambiguous') {
      return true
    }
  }
  return false
}

/**
 * Produces a user-facing redacted version of an ActivitySession.
 * Original record fields (id, duration, exact timestamps) are preserved, while
 * identifying metadata (window title, process name, domain, URL) is shielded.
 */
export function redactSessionForUserFacingUI(
  session: ActivitySession,
  isAmbiguous: boolean
): ActivitySession {
  if (!isAmbiguous) return session

  return {
    ...session,
    appName: session.sourceType === 'website' ? AMBIGUOUS_BROWSING_LABEL : AMBIGUOUS_LABEL,
    domain: undefined,
    windowTitle: AMBIGUOUS_DETAIL_TEXT,
    url: undefined,
    category: AMBIGUOUS_CATEGORY as any,
    classification: 'Ambiguous',
  }
}

/**
 * Groups top app rankings, combining all Ambiguous items into a single consolidated row
 * and concealing underlying process names.
 */
export function groupTopAppsWithAmbiguous(items: TopAppItem[]): TopAppItem[] {
  const visible: TopAppItem[] = []
  let ambiguousMinutes = 0

  items.forEach((item) => {
    if (item.status === 'Ambiguous' || item.category === AMBIGUOUS_CATEGORY || item.name === AMBIGUOUS_LABEL) {
      ambiguousMinutes += item.minutes || 0
    } else {
      visible.push(item)
    }
  })

  if (ambiguousMinutes > 0) {
    const hours = Math.floor(ambiguousMinutes / 60)
    const remMins = ambiguousMinutes % 60
    const timeStr = hours > 0 ? `${hours} hr ${remMins} min` : `${remMins} min`

    visible.push({
      name: AMBIGUOUS_LABEL,
      category: AMBIGUOUS_CATEGORY,
      minutes: ambiguousMinutes,
      time: timeStr,
      percent: 0,
      color: AMBIGUOUS_COLOR,
      initials: 'AM',
      status: 'Ambiguous',
    })
  }

  visible.sort((a, b) => (b.minutes || 0) - (a.minutes || 0))
  const maxMins = visible[0]?.minutes || 1

  return visible.map((item) => ({
    ...item,
    percent: Math.round(((item.minutes || 0) / maxMins) * 100),
  }))
}

/**
 * Groups top browsing rankings, combining all Ambiguous domains into a single consolidated row
 * and concealing individual domains.
 */
export function groupTopDomainsWithAmbiguous(items: TopDomainItem[]): TopDomainItem[] {
  const visible: TopDomainItem[] = []
  let ambiguousMinutes = 0
  let ambiguousVisits = 0

  items.forEach((item) => {
    if (item.category === AMBIGUOUS_CATEGORY || item.name === AMBIGUOUS_BROWSING_LABEL) {
      ambiguousMinutes += item.minutes || 0
      ambiguousVisits += item.visits || 0
    } else {
      visible.push(item)
    }
  })

  if (ambiguousMinutes > 0) {
    const hours = Math.floor(ambiguousMinutes / 60)
    const remMins = ambiguousMinutes % 60
    const timeStr = hours > 0 ? `${hours}h ${remMins}m` : `${remMins}m`

    visible.push({
      name: AMBIGUOUS_BROWSING_LABEL,
      category: AMBIGUOUS_CATEGORY,
      duration: timeStr,
      visits: ambiguousVisits,
      color: AMBIGUOUS_COLOR,
      minutes: ambiguousMinutes,
    })
  }

  visible.sort((a, b) => (b.minutes || 0) - (a.minutes || 0))
  return visible
}

/**
 * Ensures user-facing search and filtering cannot leak hidden Ambiguous app or domain names.
 */
export function matchesUserFacingSearch(
  query: string,
  rawItemName: string,
  isAmbiguous: boolean
): boolean {
  if (!query || !query.trim()) return true
  const q = query.trim().toLowerCase()

  if (isAmbiguous) {
    // If ambiguous, searching for the raw underlying name MUST NOT match!
    // Only searching for 'ambiguous' or terms matching the shielded label will match.
    return (
      AMBIGUOUS_LABEL.toLowerCase().includes(q) ||
      AMBIGUOUS_BROWSING_LABEL.toLowerCase().includes(q) ||
      AMBIGUOUS_CATEGORY.toLowerCase().includes(q)
    )
  }

  return rawItemName.toLowerCase().includes(q)
}

