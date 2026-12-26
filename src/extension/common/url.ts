/**
 * URL Sanitization & Privacy Domain Extraction
 *
 * Adheres to NIRAV-LEGAL-001 v2.0 & NUPSF v0.1.
 *
 * Mandatory Privacy Invariants:
 * 1. Zero full URL recording: Never persist paths, query parameters, or hash fragments.
 * 2. Internal schemes excluded: chrome://, about:, moz-extension://, file://, etc. are ignored.
 * 3. Domain extraction strips "www." and normalizes to lowercase.
 * 4. Excluded domains (and subdomains) are strictly filtered out before any persistence.
 */

import { parse } from 'tldts'
import type { ClassificationRule } from '../../core/models/classification.model.ts'

// Internal browser protocols that must NEVER be tracked
export const INTERNAL_SCHEMES: readonly string[] = [
  'chrome:',
  'chrome-extension:',
  'edge:',
  'brave:',
  'about:',
  'moz-extension:',
  'devtools:',
  'file:',
  'view-source:',
  'data:',
  'javascript:',
] as const

// Standard study and educational domains for default Study designation
export const DEFAULT_STUDY_DOMAINS: readonly string[] = [
  'coursera.org',
  'edx.org',
  'khanacademy.org',
  'leetcode.com',
  'quizlet.com',
  'duolingo.com',
  'wikipedia.org',
  'arxiv.org',
  'scholar.google.com',
  'notion.so',
  'ankiweb.net',
  'freecodecamp.org',
  'udemy.com',
  'mit.edu',
  'stanford.edu',
  'harvard.edu',
] as const

/**
 * Extracts and sanitizes the registrable domain (eTLD+1) from a raw URL.
 * Strips path, query strings, hashes, userinfo, ports, and tenant subdomains.
 * Rejects localhost, IP addresses, intranet hostnames, and internal schemes fail-closed.
 * Normalizes Internationalized Domain Names (IDN) to standard ASCII Punycode.
 * Returns null if URL is missing, invalid, non-web, or non-FQDN.
 */
export function sanitizeDomain(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null
  }

  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return null
  }

  // Check internal scheme prefixes
  const lower = trimmed.toLowerCase()
  for (const scheme of INTERNAL_SCHEMES) {
    if (lower.startsWith(scheme)) {
      return null
    }
  }

  try {
    const parsed = new URL(trimmed)
    // Only HTTP and HTTPS schemes are eligible for domain tracking
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }

    const hostname = parsed.hostname.toLowerCase()
    if (!hostname) {
      return null
    }

    // Parse domain with Public Suffix List (ICANN public suffixes)
    const parsedTld = parse(hostname)

    // Strict privacy & validation guards (NUPSF v0.1 §9 & NIRAV-LEGAL-001 v2.0 §10):
    // 1. Must have a valid registrable domain (eTLD+1)
    // 2. Must not be an IP address (IPv4, IPv6, loopback)
    // 3. Must be an official ICANN domain or standard RFC 2606 test domain (rejects localhost, .local, .internal, .lan, etc.)
    const isRfcTestTld = parsedTld.publicSuffix === 'example' || parsedTld.publicSuffix === 'test'
    if (!parsedTld.domain || parsedTld.isIp || (!parsedTld.isIcann && !isRfcTestTld)) {
      return null
    }

    // Returns canonical lowercase eTLD+1 (Punycode normalized if IDN)
    return parsedTld.domain
  } catch {
    // Malformed URL
    return null
  }
}

/**
 * Check whether a domain matches an exclusion rule.
 * Supports exact match ('bank.com' === 'bank.com')
 * and subdomain match ('login.bank.com' ends with '.bank.com').
 */
export function isDomainExcluded(domain: string, excludedList: readonly string[]): boolean {
  if (!domain || !excludedList || excludedList.length === 0) {
    return false
  }

  const lowerDomain = domain.toLowerCase()

  return excludedList.some((pattern) => {
    if (!pattern) return false
    const lowerPattern = pattern.trim().toLowerCase().replace(/^www\./, '')
    if (lowerDomain === lowerPattern) {
      return true
    }
    if (lowerDomain.endsWith(`.${lowerPattern}`)) {
      return true
    }
    return false
  })
}

/**
 * Determine if a domain has an independent Study designation.
 * Respects user classification rules and default educational domains.
 */
export function isStudyDomain(domain: string, rules?: readonly ClassificationRule[]): boolean {
  if (!domain) return false

  const lowerDomain = domain.toLowerCase()

  // 1. Check custom classification rules if provided
  if (rules && rules.length > 0) {
    for (const rule of rules) {
      if (rule.targetType === 'domain' && rule.isEnabled) {
        const pattern = rule.matchPattern.toLowerCase().replace(/^www\./, '')
        const matches = lowerDomain === pattern || lowerDomain.endsWith(`.${pattern}`)
        if (matches && rule.isStudy) {
          return true
        }
      }
    }
  }

  // 2. Check default study domains
  return DEFAULT_STUDY_DOMAINS.some((studyDomain) => {
    return lowerDomain === studyDomain || lowerDomain.endsWith(`.${studyDomain}`)
  })
}
