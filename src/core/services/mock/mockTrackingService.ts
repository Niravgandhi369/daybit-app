import type React from 'react'
import type { ITrackingService, NewManualSessionPayload } from '../contracts/ITrackingService'
import type {
  ActivitySession,
  ActivityTimelineEntry,
  DailyActivitySummary,
  IdleSession,
  Period,
  TopAppItem,
  TopDomainItem,
  TrackingDetailLevel,
  ActivityCategory,
  ClassificationType,
  DailyAppAggregate,
  DailyDomainAggregate,
  DailyIdleAggregate,
  PassiveActivityMode,
  PassiveActivityState,
  CategoryShare,
} from '../../models'
import {
  AppWindow,
  CheckSquare,
  Code2,
  EyeOff,
  Globe2,
  MessageSquare,
  Play,
  TimerOff,
} from 'lucide-react'
import {
  AMBIGUOUS_LABEL,
  AMBIGUOUS_BROWSING_LABEL,
  AMBIGUOUS_CATEGORY,
  AMBIGUOUS_COLOR,
  AMBIGUOUS_DETAIL_TEXT,
  groupTopAppsWithAmbiguous,
  groupTopDomainsWithAmbiguous,
} from '../../utils/privacyRedaction'
import { getOverrideForTarget, isTargetStudyResource } from '../../utils/targetAliases'
import { BoundedDerivedCache, InFlightDeduplicator } from '../../utils/derivedSummaryCache'
import {
  generateDashboardData,
  mockApps,
  mockDomains,
  mockIdleSessions,
  mockReportTrend,
  mockTrendData,
} from './mockData'
import { settingsService } from './mockSettingsService'
import { dataModeService } from '../dataModeService'
import { DemoDataRegistry } from '../demo/demoDataRegistry'
import { getCategoryThemeColor } from '../../theme/chartPalette'
import { getStoredItem, setStoredItem } from '../../utils/storage'
import { storageAdapter } from '../storage/storageRegistry'
import { desktopBridge } from '../../desktop/desktopBridge'
import type { ManualActivityEntry } from '../../models'
import {
  getCycleBounds,
  getAlignedWeekBounds,
  getCycleDateForTimestamp,
  createCycleDateResolver,
  getPeriodCycleBounds,
  clipSessionToPeriod,
  isSyntheticAggregate,
  isValidGregorianCalendarDate,
  resolveEffectiveTimezone,
  calculateNonOverlappingIdleMinutes,
  calculateSleepAndLockedMinutes,
  type CycleConfig,
} from '../../utils/cycle'
import { calculateScreenTimeAccounting } from '../../utils/screenTimeAccounting'
import { generateEffectiveClassificationTimeline } from '../../utils/effectiveClassificationTimeline'
import { classificationHistoryService } from '../classificationHistoryService'
import {
  generateFullCycleDailyPoints,
  formatTimestampToCycleHourLabel,
} from '../../utils/cycleGraph'

const initialSessions: ActivitySession[] = [
  {
    id: 'sess-1',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'VS Code',
    startTime: '2026-03-18T15:30:00.000Z',
    endTime: '2026-03-18T16:18:00.000Z',
    durationSeconds: 2880, // 48 min
    detailLevel: 'detailed',
    windowTitle: 'daybit-dashboard · Visual Studio Code',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T15:30:00.000Z',
    updatedAt: '2026-03-18T16:18:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-2',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Figma',
    startTime: '2026-03-18T14:41:00.000Z',
    endTime: '2026-03-18T15:22:00.000Z',
    durationSeconds: 2460, // 41 min
    detailLevel: 'detailed',
    windowTitle: 'Daybit dashboard concepts & design tokens',
    classification: 'Productive',
    category: 'Design',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T14:41:00.000Z',
    updatedAt: '2026-03-18T15:22:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-3',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    browserInstallationId: 'browser-chrome-default',
    source: 'browser_extension',
    sourceType: 'website',
    appName: 'Chrome',
    domain: 'github.com',
    startTime: '2026-03-18T14:08:00.000Z',
    endTime: '2026-03-18T14:30:00.000Z',
    durationSeconds: 1320, // 22 min
    detailLevel: 'detailed',
    windowTitle: null, // Option B: browser window title sanitized to null
    url: 'https://github.com/daybit/dashboard',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T14:08:00.000Z',
    updatedAt: '2026-03-18T14:30:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-4',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Slack',
    startTime: '2026-03-18T13:49:00.000Z',
    endTime: '2026-03-18T14:05:00.000Z',
    durationSeconds: 960, // 16 min
    detailLevel: 'detailed',
    windowTitle: null, // Option B: communication app window title sanitized to null
    classification: 'Neutral',
    category: 'Communication',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T13:49:00.000Z',
    updatedAt: '2026-03-18T14:05:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-5',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    browserInstallationId: 'browser-chrome-default',
    source: 'browser_extension',
    sourceType: 'website',
    appName: 'Chrome',
    domain: 'youtube.com',
    startTime: '2026-03-18T13:16:00.000Z',
    endTime: '2026-03-18T13:34:00.000Z',
    durationSeconds: 1080, // 18 min
    detailLevel: 'detailed',
    windowTitle: null, // Option B: browser window title sanitized to null
    url: 'https://youtube.com',
    classification: 'Unproductive',
    category: 'Entertainment',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T13:16:00.000Z',
    updatedAt: '2026-03-18T13:34:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-6',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'VS Code',
    startTime: '2026-03-18T09:00:00.000Z',
    endTime: '2026-03-18T10:15:00.000Z',
    durationSeconds: 4500, // 75 min
    detailLevel: 'detailed',
    windowTitle: 'daybit-dashboard · Visual Studio Code',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T09:00:00.000Z',
    updatedAt: '2026-03-18T10:15:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-7',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    browserInstallationId: 'browser-chrome-default',
    source: 'browser_extension',
    sourceType: 'website',
    appName: 'Chrome',
    domain: 'github.com',
    startTime: '2026-03-18T10:20:00.000Z',
    endTime: '2026-03-18T10:52:00.000Z',
    durationSeconds: 1920, // 32 min
    detailLevel: 'detailed',
    windowTitle: null,
    url: 'https://github.com/daybit/issues',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T10:20:00.000Z',
    updatedAt: '2026-03-18T10:52:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-8',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    browserInstallationId: 'browser-chrome-default',
    source: 'browser_extension',
    sourceType: 'website',
    appName: 'Chrome',
    domain: 'docs.google.com',
    startTime: '2026-03-18T10:55:00.000Z',
    endTime: '2026-03-18T11:25:00.000Z',
    durationSeconds: 1800, // 30 min
    detailLevel: 'detailed',
    windowTitle: null,
    url: 'https://docs.google.com/document/d/daybit-spec',
    classification: 'Productive',
    category: 'Productivity',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T10:55:00.000Z',
    updatedAt: '2026-03-18T11:25:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-9',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Figma',
    startTime: '2026-03-18T12:20:00.000Z',
    endTime: '2026-03-18T12:35:00.000Z',
    durationSeconds: 900, // 15 min
    detailLevel: 'detailed',
    windowTitle: 'Daybit Design Tokens',
    classification: 'Productive',
    category: 'Design',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T12:20:00.000Z',
    updatedAt: '2026-03-18T12:35:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-10',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'Slack',
    startTime: '2026-03-18T12:40:00.000Z',
    endTime: '2026-03-18T12:53:00.000Z',
    durationSeconds: 780, // 13 min
    detailLevel: 'detailed',
    windowTitle: null,
    classification: 'Neutral',
    category: 'Communication',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T12:40:00.000Z',
    updatedAt: '2026-03-18T12:53:00.000Z',
    deletedAt: null,
  },
  {
    id: 'sess-11',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    source: 'desktop_agent',
    sourceType: 'app',
    appName: 'VS Code',
    startTime: '2026-03-18T16:30:00.000Z',
    endTime: '2026-03-18T17:02:00.000Z',
    durationSeconds: 1920, // 32 min
    detailLevel: 'detailed',
    windowTitle: 'cycle.ts — Daybit',
    classification: 'Productive',
    category: 'Development',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T16:30:00.000Z',
    updatedAt: '2026-03-18T17:02:00.000Z',
    deletedAt: null,
  },
]

function toActivityCategory(cat?: string): ActivityCategory {
  if (!cat) return 'Other'
  const normalized = cat.trim().toLowerCase()
  if (normalized.includes('dev') || normalized.includes('code')) return 'Development'
  if (normalized.includes('browse') || normalized.includes('web')) return 'Browsing'
  if (normalized.includes('design')) return 'Design'
  if (normalized.includes('comm') || normalized.includes('chat') || normalized.includes('meet')) return 'Communication'
  if (normalized.includes('entertain') || normalized.includes('media') || normalized.includes('video')) return 'Entertainment'
  if (normalized.includes('product') || normalized.includes('work') || normalized.includes('note')) return 'Productivity'
  if (normalized.includes('util') || normalized.includes('tool')) return 'Utilities'
  return 'Other'
}

function getIconForApp(appName: string, category: string): React.ElementType {
  const lower = appName.toLowerCase()
  if (lower.includes('ambiguous')) return EyeOff
  if (lower.includes('code') || lower.includes('dev')) return Code2
  if (lower.includes('figma') || lower.includes('design')) return AppWindow
  if (lower.includes('github') || lower.includes('.com') || lower.includes('chrome')) return Globe2
  if (lower.includes('slack') || lower.includes('zoom') || lower.includes('teams')) return MessageSquare
  if (lower.includes('youtube') || lower.includes('video') || lower.includes('media')) return Play
  return CheckSquare
}

function getColorForCategory(category: string): string {
  if (category.toLowerCase() === 'ambiguous') {
    return AMBIGUOUS_COLOR
  }
  return getCategoryThemeColor(category)
}

function getEffectiveCycleConfig(): CycleConfig {
  const settings = settingsService.getSettings()
  return {
    resetTime: settings.cycleResetTime || '00:00',
    timezone: settings.cycleTimezone || 'auto',
    weekStartDay: settings.weekStartDay || 'monday',
  }
}

let MAX_RECORDED_DIAGNOSTICS = 1000
let MAX_DEDUP_KEYS = 2000
let emittedWarningCount = 0
let currentScanEmissions = 0
let scanLimitNotified = false
const MAX_DIAGNOSTICS_PER_SCAN = 100

function hashFnv1a(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 0x01000193)
  }
  return h >>> 0
}

function hashMurmur(str: string): number {
  let h = 0xdeadbeef
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 0x45d9f3b)
    h = (h << 13) | (h >>> 19)
  }
  return h >>> 0
}

function hashJenkins(str: string): number {
  let h = 0x12345678
  for (let i = 0; i < str.length; i++) {
    h = (h + str.charCodeAt(i)) | 0
    h = (h + (h << 10)) | 0
    h = h ^ (h >>> 6)
  }
  h = (h + (h << 3)) | 0
  h = h ^ (h >>> 11)
  h = (h + (h << 15)) | 0
  return h >>> 0
}

class BoundedDeduplicationRegistry {
  private maxCapacity: number
  private readonly keys: Set<string>
  private bitFilterWords: Uint32Array

  constructor(maxCapacity = 2000) {
    this.maxCapacity = Math.max(1, maxCapacity)
    this.keys = new Set()
    // 1024 32-bit words = 32,768 bits (4 KB) provides fixed-memory collision resistance across thousands of entries
    this.bitFilterWords = new Uint32Array(1024)
  }

  setCapacity(cap: number): void {
    this.maxCapacity = Math.max(1, cap)
    this.evictToCapacity()
  }

  has(key: string): boolean {
    if (this.keys.has(key)) {
      return true
    }
    return this.testBitFilter(key)
  }

  add(key: string): void {
    this.markBitFilter(key)
    if (this.keys.has(key)) {
      // Refresh to most recently used
      this.keys.delete(key)
      this.keys.add(key)
      return
    }
    this.evictToCapacity()
    this.keys.add(key)
  }

  private markBitFilter(key: string): void {
    const numBits = this.bitFilterWords.length * 32
    const mask = numBits - 1
    const h1 = hashFnv1a(key) & mask
    const h2 = hashMurmur(key) & mask
    const h3 = hashJenkins(key) & mask

    this.bitFilterWords[h1 >>> 5] |= (1 << (h1 & 31))
    this.bitFilterWords[h2 >>> 5] |= (1 << (h2 & 31))
    this.bitFilterWords[h3 >>> 5] |= (1 << (h3 & 31))
  }

  private testBitFilter(key: string): boolean {
    const numBits = this.bitFilterWords.length * 32
    const mask = numBits - 1
    const h1 = hashFnv1a(key) & mask
    const h2 = hashMurmur(key) & mask
    const h3 = hashJenkins(key) & mask

    const b1 = (this.bitFilterWords[h1 >>> 5] & (1 << (h1 & 31))) !== 0
    const b2 = (this.bitFilterWords[h2 >>> 5] & (1 << (h2 & 31))) !== 0
    const b3 = (this.bitFilterWords[h3 >>> 5] & (1 << (h3 & 31))) !== 0

    return b1 && b2 && b3
  }

  private evictToCapacity(): void {
    while (this.keys.size >= this.maxCapacity) {
      const oldest = this.keys.keys().next().value
      if (oldest !== undefined) {
        this.keys.delete(oldest)
      } else {
        break
      }
    }
  }

  clear(): void {
    this.keys.clear()
    this.bitFilterWords.fill(0)
  }

  get size(): number {
    return this.keys.size
  }

  get capacity(): number {
    return this.maxCapacity
  }
}

const dedupRegistry = new BoundedDeduplicationRegistry(MAX_DEDUP_KEYS)
const recordedDiagnosticLogs: AttributionDiagnosticLog[] = []

export type AttributionDiagnosticReason =
  | 'missing_start_timestamp'
  | 'invalid_start_timestamp'
  | 'inconsistent_timing'
  | 'missing_aggregate_cycle_date'
  | 'invalid_aggregate_cycle_date'

export interface AttributionDiagnosticLog {
  recordId: string
  category: string
  reason: AttributionDiagnosticReason
  message: string
}

function computeDeterministicDigest(input: string): string {
  let h1 = 0xdeadbeef ^ 0
  let h2 = 0x41c6ce57 ^ 0
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')).slice(0, 12)
}

function sanitizeRecordIdForDisplay(id: unknown): string {
  if (typeof id !== 'string' || id.trim().length === 0) {
    return 'unknown'
  }
  const raw = id.trim()

  // Strict check for any control characters:
  // ASCII 0x00-0x1F, 0x7F-0x9F, Unicode format/control characters \u2000-\u200F, \u2028-\u202F, \uFEFF
  const hasControlChars = /[\x00-\x1f\x7f-\x9f\u2000-\u200f\u2028-\u202f\ufeff]/.test(raw)

  // Check for URL, domain, or browsing path indicators
  const hasBrowsingIndicators =
    /[:/\\?#&@]/.test(raw) ||
    /^(https?|ftp|file):\/\//i.test(raw) ||
    /\.(com|org|net|io|app|dev|edu|gov|co|uk|de|cn|jp)\b/i.test(raw)

  // Strict allowlist: only alphanumeric, hyphen, underscore, length 1..64
  const isStrictAllowlist = /^[a-zA-Z0-9_-]{1,64}$/.test(raw)

  if (hasControlChars || hasBrowsingIndicators || !isStrictAllowlist) {
    return `opaque_${computeDeterministicDigest(raw)}`
  }
  return raw
}

function sanitizeCategoryForDisplay(cat: unknown): string {
  if (typeof cat !== 'string' || cat.trim().length === 0) {
    return 'Uncategorized'
  }
  return cat.trim().replace(/[\x00-\x1f\x7f-\x9f\u2000-\u200f\u2028-\u202f\ufeff]/g, '').slice(0, 32)
}

function getLogicalRecordKey(recordId: string | undefined, recordRef?: any): string {
  const cleanId = (typeof recordId === 'string' && recordId.trim()) || ''
  if (cleanId) {
    if (recordRef && typeof recordRef === 'object') {
      // Non-sensitive structural properties provide stable discrimination for duplicate IDs across storage reloads
      const metaSig = [
        recordRef.category || '',
        recordRef.durationSeconds ?? -1,
        recordRef.startTime || '',
        recordRef.endTime || '',
        recordRef.createdAt || '',
        recordRef.updatedAt || '',
        recordRef.sourceType || '',
        recordRef.detailLevel || '',
      ].join(':')
      return `${cleanId}#${computeDeterministicDigest(metaSig)}`
    }
    return cleanId
  }
  // Missing record ID: use structural non-sensitive fingerprint including legitimate timestamp boundaries
  if (recordRef && typeof recordRef === 'object') {
    const metaSig = [
      recordRef.appName || '',
      recordRef.category || '',
      recordRef.durationSeconds ?? -1,
      recordRef.startTime || '',
      recordRef.endTime || '',
      recordRef.createdAt || '',
      recordRef.updatedAt || '',
      recordRef.sourceType || '',
      recordRef.detailLevel || '',
    ].join(':')
    return `missing_id_${computeDeterministicDigest(metaSig)}`
  }
  return 'missing_id_anonymous'
}

export function emitAttributionDiagnostic(
  recordId: string | undefined,
  category: string | undefined,
  reason: AttributionDiagnosticReason,
  recordRef?: object
): void {
  const safeCategory = sanitizeCategoryForDisplay(category)
  const logicalIdentity = getLogicalRecordKey(recordId, recordRef)
  const dedupKey = `${logicalIdentity}:${reason}`

  if (dedupRegistry.has(dedupKey)) {
    return
  }
  dedupRegistry.add(dedupKey)
  emittedWarningCount++

  const displayId = sanitizeRecordIdForDisplay(recordId)

  let explanation: string
  switch (reason) {
    case 'missing_start_timestamp':
      explanation = 'Activity record is missing a start timestamp; excluded from date-based totals.'
      break
    case 'invalid_start_timestamp':
      explanation = 'Activity record has an unparseable start timestamp; excluded from date-based totals.'
      break
    case 'inconsistent_timing':
      explanation = 'A historical activity record has inconsistent timing; retaining its stored duration on its start cycle date.'
      break
    case 'missing_aggregate_cycle_date':
      explanation = 'Synthetic daily aggregate is missing aggregateCycleDate metadata; excluded from date-based totals.'
      break
    case 'invalid_aggregate_cycle_date':
      explanation = 'Synthetic daily aggregate has an invalid aggregateCycleDate; excluded from date-based totals.'
      break
    default:
      explanation = 'Attribution policy anomaly detected; record excluded from date-based totals.'
  }

  const message = `[Daybit Diagnostic] ${explanation} (Record ID: ${displayId}, Category: ${safeCategory})`

  while (recordedDiagnosticLogs.length >= MAX_RECORDED_DIAGNOSTICS) {
    recordedDiagnosticLogs.shift()
  }

  recordedDiagnosticLogs.push({
    recordId: displayId,
    category: safeCategory,
    reason,
    message,
  })

  // Per-scan rate limiter to prevent flooding terminal in extreme batch over-capacity scenarios
  currentScanEmissions++
  if (currentScanEmissions <= MAX_DIAGNOSTICS_PER_SCAN) {
    console.warn(message)
  } else if (!scanLimitNotified) {
    scanLimitNotified = true
    console.warn('[Daybit Diagnostic] Diagnostic volume limit reached for current evaluation scan; suppressing further console output for this scan.')
  }
}

export function getAttributionDiagnostics(): AttributionDiagnosticLog[] {
  return [...recordedDiagnosticLogs]
}

export function getEmittedWarningCount(): number {
  return emittedWarningCount
}

export function resetAttributionDiagnostics(): void {
  dedupRegistry.clear()
  recordedDiagnosticLogs.length = 0
  emittedWarningCount = 0
  currentScanEmissions = 0
  scanLimitNotified = false
  MAX_RECORDED_DIAGNOSTICS = 1000
  MAX_DEDUP_KEYS = 2000
  dedupRegistry.setCapacity(MAX_DEDUP_KEYS)
}

export function getDiagnosticRegistryStats(): {
  dedupKeysCount: number
  recordedLogsCount: number
  maxDedupCapacity: number
  maxLogsCapacity: number
  emittedWarningCount: number
} {
  return {
    dedupKeysCount: dedupRegistry.size,
    recordedLogsCount: recordedDiagnosticLogs.length,
    maxDedupCapacity: dedupRegistry.capacity,
    maxLogsCapacity: MAX_RECORDED_DIAGNOSTICS,
    emittedWarningCount,
  }
}

export function setDiagnosticCapacityForTesting(dedupCapacity?: number, logsCapacity?: number): void {
  if (typeof dedupCapacity === 'number') {
    MAX_DEDUP_KEYS = dedupCapacity
    dedupRegistry.setCapacity(dedupCapacity)
  }
  if (typeof logsCapacity === 'number') {
    MAX_RECORDED_DIAGNOSTICS = logsCapacity
  }
}

export function getSessionsForDatePeriod(
  sessions: ActivitySession[],
  selectedDate: Date,
  period: Period,
  cycleConfig: CycleConfig
): ActivitySession[] {
  currentScanEmissions = 0
  scanLimitNotified = false
  const bounds = getPeriodCycleBounds(period, selectedDate, cycleConfig)
  const clipped: ActivitySession[] = []
  for (const s of sessions) {
    if (isSyntheticAggregate(s)) {
      if (!s.aggregateCycleDate) {
        emitAttributionDiagnostic(s.id, s.category, 'missing_aggregate_cycle_date', s)
        continue
      }
      if (!isValidGregorianCalendarDate(s.aggregateCycleDate)) {
        emitAttributionDiagnostic(s.id, s.category, 'invalid_aggregate_cycle_date', s)
        continue
      }
      if (bounds.cycleDates.includes(s.aggregateCycleDate)) {
        clipped.push(s)
      }
      continue
    }

    if (!s.startTime) {
      emitAttributionDiagnostic(s.id, s.category, 'missing_start_timestamp', s)
      continue
    }

    const startMs = new Date(s.startTime).getTime()
    if (!Number.isFinite(startMs)) {
      emitAttributionDiagnostic(s.id, s.category, 'invalid_start_timestamp', s)
      continue
    }

    const endMs = s.endTime ? new Date(s.endTime).getTime() : NaN
    const consistent = Number.isFinite(endMs) && endMs > startMs &&
      typeof s.durationSeconds === 'number' && s.durationSeconds > 0 &&
      Math.abs(s.durationSeconds * 1000 - (endMs - startMs)) < 1000

    if (!consistent) {
      emitAttributionDiagnostic(s.id, s.category, 'inconsistent_timing', s)
      // A record with valid start but mismatched duration is counted once using stored duration on the start cycle date.
      const startCycleDate = getCycleDateForTimestamp(startMs, cycleConfig)
      if (bounds.cycleDates.includes(startCycleDate)) {
        clipped.push(s)
      }
      continue
    }

    const item = clipSessionToPeriod(s, bounds)
    if (item && item.durationSeconds > 0) {
      clipped.push(item)
    }
  }
  return clipped
}

export function getIdleSessionsForDatePeriod(
  idleSessions: IdleSession[],
  selectedDate: Date,
  period: Period,
  cycleConfig: CycleConfig
): IdleSession[] {
  const bounds = getPeriodCycleBounds(period, selectedDate, cycleConfig)
  const clipped: IdleSession[] = []
  for (const is of idleSessions) {
    if (isSyntheticAggregate(is)) {
      const isDate = is.aggregateCycleDate || (is.startTime ? is.startTime.slice(0, 10) : '')
      if (bounds.cycleDates.includes(isDate)) {
        clipped.push(is)
      }
      continue
    }
    const item = clipSessionToPeriod(is, bounds)
    if (item && item.durationSeconds > 0) {
      clipped.push(item)
    }
  }
  return clipped
}

/**
 * Normalizes browser application names for cross-source reconciliation.
 * Reconciles native Windows process names ('chrome.exe', 'brave.exe', 'msedge.exe', 'firefox.exe')
 * with extension browser representations ('Chrome', 'Brave', 'Edge', 'Firefox').
 */
export function normalizeBrowserAppName(name: string): string {
  if (!name) return ''
  const clean = name.toLowerCase().replace(/\.exe$/, '').trim()
  if (clean.includes('chrome')) return 'chrome'
  if (clean.includes('brave')) return 'brave'
  if (clean.includes('edge') || clean.includes('msedge')) return 'edge'
  if (clean.includes('firefox')) return 'firefox'
  if (clean.includes('opera')) return 'opera'
  if (clean.includes('vivaldi')) return 'vivaldi'
  if (clean.includes('safari')) return 'safari'
  if (clean.startsWith('browser')) return 'browser'
  return clean
}

/**
 * Reconciles application and website activity sessions to eliminate double-counting.
 *
 * Invariant (Section 4): Website usage is a subset of browser application usage, not additional screen time.
 * When a user is active in Chrome for 40 minutes, and on YouTube inside Chrome for 25 minutes:
 * - Chrome application usage: 40 minutes
 * - YouTube website usage: 25 minutes
 * - VS Code application usage: 30 minutes
 * - Total computer usage: 70 minutes (not 95 minutes)
 *
 * When both desktop agent app sessions and browser extension website sessions exist for a browser:
 * 1. The website session takes precedence for granular activity classification & category.
 * 2. Overlapping website duration is deducted from the parent browser application session,
 *    leaving the remaining duration as generic browser application usage.
 * 3. Total screen time and application duration strictly conserve time without inflation.
 */
export function reconcileActivitySessions(sessions: ActivitySession[]): ActivitySession[] {
  const appSessions = sessions.filter((s) => s.sourceType === 'app')
  const webSessions = sessions.filter((s) => s.sourceType === 'website' || Boolean(s.domain))

  if (appSessions.length === 0 || webSessions.length === 0) {
    return sessions
  }

  // Calculate total website seconds grouped by date and normalized browser application name
  const webSecondsByDateAndApp: Record<string, number> = {}
  webSessions.forEach((ws) => {
    const dateKey = (ws.startTime || '').slice(0, 10)
    const key = `${dateKey}:${normalizeBrowserAppName(ws.appName)}`
    webSecondsByDateAndApp[key] = (webSecondsByDateAndApp[key] || 0) + ws.durationSeconds
  })

  // Calculate total application seconds for apps on the same date that also have website tracking
  const appTotalsByDateAndName: Record<string, number> = {}
  appSessions.forEach((as) => {
    const dateKey = (as.startTime || '').slice(0, 10)
    const key = `${dateKey}:${normalizeBrowserAppName(as.appName)}`
    if (webSecondsByDateAndApp[key]) {
      appTotalsByDateAndName[key] = (appTotalsByDateAndName[key] || 0) + as.durationSeconds
    }
  })

  const reconciled: ActivitySession[] = []

  // Retain website sessions, bounded by parent browser application duration
  webSessions.forEach((ws) => {
    const dateKey = (ws.startTime || '').slice(0, 10)
    const key = `${dateKey}:${normalizeBrowserAppName(ws.appName)}`
    const totalAppSec = appTotalsByDateAndName[key] || 0
    const totalWebSec = webSecondsByDateAndApp[key] || 0

    if (totalAppSec > 0 && totalWebSec > totalAppSec) {
      // Bound website sessions to parent browser duration (Subset Website Principle)
      const scaledSec = Math.max(1, Math.round((ws.durationSeconds / totalWebSec) * totalAppSec))
      reconciled.push({
        ...ws,
        durationSeconds: scaledSec,
      })
    } else {
      reconciled.push(ws)
    }
  })

  // Retain non-browser app sessions as-is, and deduct website time from parent browser app sessions on the same date
  appSessions.forEach((as) => {
    const dateKey = (as.startTime || '').slice(0, 10)
    const key = `${dateKey}:${normalizeBrowserAppName(as.appName)}`
    const totalWebSec = webSecondsByDateAndApp[key] || 0

    if (totalWebSec === 0) {
      reconciled.push(as)
    } else {
      const totalAppSec = appTotalsByDateAndName[key] || as.durationSeconds
      const webSecToDeduct = Math.min(
        as.durationSeconds,
        Math.round((as.durationSeconds / totalAppSec) * Math.min(totalWebSec, totalAppSec))
      )
      const remainingSec = Math.max(0, as.durationSeconds - webSecToDeduct)

      if (remainingSec > 0) {
        reconciled.push({
          ...as,
          durationSeconds: remainingSec,
        })
      }
    }
  })

  return reconciled
}

export class MockTrackingService implements ITrackingService {
  private listeners: Array<() => void> = []
  private cachedSessions: ActivitySession[] | null = null
  private cachedIdleSessions: IdleSession[] | null = null
  private cachedDailyAppAggregates: DailyAppAggregate[] = []
  private cachedDailyIdleAggregates: DailyIdleAggregate[] = []
  private cachedDailyBrowserDomainAggregates: Array<{
    cycleDate: string
    browserFamily: string
    domain: string
    seconds: number
    category: string
    classification: ClassificationType
  }> = []
  private passiveModeState: PassiveActivityState | null = null
  private initPromise: Promise<void> | null = null

  public getClassificationOverrides(): Record<string, ClassificationType> {
    const key = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
    return getStoredItem<Record<string, ClassificationType>>(key, {})
  }

  constructor() {
    this.initialize().catch(() => {})
    // Re-render views when switching between Real and Demo mode
    dataModeService.subscribe(() => {
      this.closedWebsiteSummaryCache.clear()
      this.summaryCache.clear()
      this.inactivityTrendCache.clear()
      this.notify()
    })
    classificationHistoryService.subscribe(() => {
      this.closedWebsiteSummaryCache.clear()
      this.summaryCache.clear()
      this.inactivityTrendCache.clear()
    })
    settingsService.subscribe(() => {
      this.closedWebsiteSummaryCache.clear()
      this.summaryCache.clear()
      this.inactivityTrendCache.clear()
    })
  }

  public async initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise

    this.initPromise = (async () => {
      try {
        await storageAdapter.initialize()
        await this.loadFromStorage()
      } catch (err) {
        console.warn('Failed to initialize tracking from storageAdapter:', err)
      }
    })()

    return this.initPromise
  }

  private lastKnownSessionsCount = -1
  private lastKnownTotalSeconds = -1
  private lastKnownAggregatesSeconds = -1
  private lastKnownIdleSeconds = -1
  private lastKnownIdleAggregatesSeconds = -1
  private lastKnownTrackerStatus: {
    totalTodayAppSeconds: number
    currentApp: string | null
    isIdle: boolean
  } | null = null
  private summaryCache = new BoundedDerivedCache<DailyActivitySummary>(180)
  private inactivityTrendCache = new BoundedDerivedCache<{
    status: 'ready' | 'empty' | 'unavailable_basic_hourly'
    dailyAggregateSeconds?: number
    points: Array<{
      day: string
      awakeIdleMinutes: number
      sleepMinutes: number
      lockMinutes: number
      totalMinutes: number
    }>
  }>(120)
  private rangeFetchDeduplicator = new InFlightDeduplicator<void>()
  private loadedWindows: Array<{ startMs: number; endMs: number }> = []
  private pinnedWindowStartMs = 0
  private lastRequestedWindow: { startMs: number; endMs: number } | null = null
  private earliestAvailableDate: string | null = null
  private dataRevision = 0
  private arrayIdentityMap = new WeakMap<object, number>()
  private nextArrayIdentityId = 1
  private closedWebsiteSummaryCache = new BoundedDerivedCache<any[]>(90)
  private closedWebsiteSummaryAnchor = ''

  private getArrayIdentityId(arr: readonly unknown[] | null | undefined): number {
    if (!arr || typeof arr !== 'object') return 0
    let id = this.arrayIdentityMap.get(arr)
    if (id === undefined) {
      id = this.nextArrayIdentityId++
      this.arrayIdentityMap.set(arr, id)
    }
    return id
  }

  public getDataRevision(): number {
    return this.dataRevision
  }

  public getCacheStateSignature(): string {
    const sessionsLen = Array.isArray(this.cachedSessions) ? this.cachedSessions.length : 0
    const idleLen = Array.isArray(this.cachedIdleSessions) ? this.cachedIdleSessions.length : 0
    return `${this.dataRevision}:${this.getArrayIdentityId(this.cachedSessions)}:${sessionsLen}:${this.getArrayIdentityId(this.cachedIdleSessions)}:${idleLen}`
  }

  public async loadFromStorage(force = false): Promise<void> {
    try {
      // 1. In Desktop Mode, perform lightweight tracker status check first
      if (!force && desktopBridge.isRunningInDesktop()) {
        const liveStatus = await desktopBridge.getTrackerStatus()
        if (liveStatus) {
          if (
            this.lastKnownTrackerStatus &&
            this.lastKnownTrackerStatus.totalTodayAppSeconds === liveStatus.totalTodayAppSeconds &&
            this.lastKnownTrackerStatus.currentApp === liveStatus.currentApp &&
            this.lastKnownTrackerStatus.isIdle === liveStatus.isIdle
          ) {
            // Live background tracker state is unchanged; skip heavy storage queries & notify
            return
          }
          this.lastKnownTrackerStatus = {
            totalTodayAppSeconds: liveStatus.totalTodayAppSeconds,
            currentApp: liveStatus.currentApp,
            isIdle: liveStatus.isIdle,
          }
        }
      }

      const cycleConfig = getEffectiveCycleConfig()
      const activeCycleDate = getCycleDateForTimestamp(Date.now(), cycleConfig)
      const [cy, cm, cd] = activeCycleDate.split('-').map(Number)
      const prevDateObj = new Date(Date.UTC(cy, (cm || 1) - 1, (cd || 1) - 1))
      const prevCycleDate = prevDateObj.toISOString().slice(0, 10)
      const prevBounds = getCycleBounds(prevCycleDate, cycleConfig)
      const windowStartUtc = prevBounds.startUtc

      // Progressive bounded startup retrieval: load only current & previous tracking cycles initially
      const [dbSessions, dbIdle, dbAggregates, dbIdleAggregates] = await Promise.all([
        storageAdapter.query('activity_sessions', {
          filter: { endTime: { gte: windowStartUtc } },
          orderBy: { field: 'startTime', direction: 'desc' },
        }),
        storageAdapter.query('idle_sessions', {
          filter: { endTime: { gte: windowStartUtc } },
          orderBy: { field: 'startTime', direction: 'desc' },
        }),
        storageAdapter.query('daily_app_aggregates', {
          filter: { date: { gte: prevCycleDate } },
        }),
        storageAdapter.query('daily_idle_aggregates', {
          filter: { date: { gte: prevCycleDate } },
        }),
      ])
      this.pinnedWindowStartMs = prevBounds.startEpochMs
      if (force) {
        this.loadedWindows = []
      }
      this.recordLoadedWindow(prevBounds.startEpochMs, Date.now() + 3600_000)

      // 1. Synchronize real activity sessions from storageAdapter (strictly isolate from demo data; replace on authoritative force reload)
      const realDbSessions = (dbSessions || []).filter((s) => !s.isDemo && s.source !== 'demo')
      if (force) {
        this.cachedSessions = realDbSessions
      } else if (realDbSessions.length > 0) {
        const byId = new Map<string, ActivitySession>()
        for (const existing of this.cachedSessions || []) {
          if (!existing.isDemo && existing.source !== 'demo') byId.set(existing.id, existing)
        }
        for (const s of realDbSessions) {
          byId.set(s.id, s)
        }
        this.cachedSessions = Array.from(byId.values())
      } else if (this.cachedSessions === null) {
        const stored = getStoredItem<ActivitySession[]>('tracking-sessions', [])
        this.cachedSessions = stored.filter((s) => !s.isDemo && s.source !== 'demo')
      }

      // 2. Synchronize real idle sessions from storageAdapter (strictly isolate from demo data; replace on authoritative force reload)
      const realDbIdle = (dbIdle || []).filter((i) => !i.isDemo)
      if (force) {
        this.cachedIdleSessions = realDbIdle
      } else if (realDbIdle.length > 0) {
        const byId = new Map<string, IdleSession>()
        for (const existing of this.cachedIdleSessions || []) {
          if (!existing.isDemo) byId.set(existing.id, existing)
        }
        for (const i of realDbIdle) {
          byId.set(i.id, i)
        }
        this.cachedIdleSessions = Array.from(byId.values())
      } else if (this.cachedIdleSessions === null) {
        const storedIdle = getStoredItem<IdleSession[]>('tracking-idle-sessions', [])
        this.cachedIdleSessions = storedIdle.filter((i) => !i.isDemo)
      }

      // 3. Synchronize daily app & idle aggregates from SQLite (Basic Mode)
      if (force) {
        this.cachedDailyAppAggregates = dbAggregates || []
        this.cachedDailyIdleAggregates = dbIdleAggregates || []
      } else {
        if (dbAggregates) {
          const aggMap = new Map<string, DailyAppAggregate>()
          for (const a of this.cachedDailyAppAggregates || []) aggMap.set(a.id, a)
          for (const a of dbAggregates) aggMap.set(a.id, a)
          this.cachedDailyAppAggregates = Array.from(aggMap.values())
        }
        if (dbIdleAggregates) {
          const idleAggMap = new Map<string, DailyIdleAggregate>()
          for (const a of this.cachedDailyIdleAggregates || []) idleAggMap.set(a.id, a)
          for (const a of dbIdleAggregates) idleAggMap.set(a.id, a)
          this.cachedDailyIdleAggregates = Array.from(idleAggMap.values())
        }
      }

      // Synchronize website usage summaries for recent cycle dates (cache closed past days; re-query active cycle date)
      try {
        const anchorKey = `${activeCycleDate}:${cycleConfig.resetTime}:${cycleConfig.timezone}`
        if (force || this.closedWebsiteSummaryAnchor !== anchorKey) {
          this.closedWebsiteSummaryCache.clear()
          this.closedWebsiteSummaryAnchor = anchorKey
        }
        const cycleDates = getPeriodCycleBounds('Last 30 days', new Date(), cycleConfig).cycleDates
        const summariesPerDay = await Promise.all(
          cycleDates.map(async (cd) => {
            if (cd !== activeCycleDate && this.closedWebsiteSummaryCache.has(cd)) {
              return { cycleDate: cd, summaries: this.closedWebsiteSummaryCache.get(cd)! }
            }
            const summaries = await storageAdapter.getWebsiteUsageSummaries([cd])
            if (cd !== activeCycleDate) {
              this.closedWebsiteSummaryCache.set(cd, summaries)
            }
            return { cycleDate: cd, summaries }
          })
        )
        const flatAggs: Array<{
          cycleDate: string
          browserFamily: string
          domain: string
          seconds: number
          category: string
          classification: ClassificationType
        }> = []
        for (const { cycleDate, summaries } of summariesPerDay) {
          if (!summaries || summaries.length === 0) continue
          for (const sum of summaries) {
            for (const bb of sum.byBrowser) {
              if (bb.seconds > 0) {
                flatAggs.push({
                  cycleDate,
                  browserFamily: bb.browserFamily,
                  domain: sum.domain,
                  seconds: bb.seconds,
                  category: sum.category as string,
                  classification: sum.classification,
                })
              }
            }
          }
        }
        this.cachedDailyBrowserDomainAggregates = flatAggs
      } catch (err) {
        console.warn('Failed to load website summaries in trackingService:', err)
      }

      // 4. Change verification: Only notify React context if data has actually changed
      const newSessionsCount = (this.cachedSessions || []).length
      const newTotalSeconds = (this.cachedSessions || []).reduce((acc, s) => acc + (s.durationSeconds || 0), 0)
      const newIdleSeconds = (this.cachedIdleSessions || []).reduce((acc, i) => acc + (i.durationSeconds || 0), 0)
      const newAggregatesSeconds = (this.cachedDailyAppAggregates || []).reduce((acc, a) => acc + (a.totalSeconds || 0), 0)
      const newIdleAggregatesSeconds = (this.cachedDailyIdleAggregates || []).reduce((acc, a) => acc + (a.totalIdleSeconds || 0), 0)

      const hasChanged =
        force ||
        this.lastKnownSessionsCount === -1 ||
        newSessionsCount !== this.lastKnownSessionsCount ||
        newTotalSeconds !== this.lastKnownTotalSeconds ||
        newIdleSeconds !== this.lastKnownIdleSeconds ||
        newAggregatesSeconds !== this.lastKnownAggregatesSeconds ||
        newIdleAggregatesSeconds !== (this.lastKnownIdleAggregatesSeconds ?? -1)

      this.lastKnownSessionsCount = newSessionsCount
      this.lastKnownTotalSeconds = newTotalSeconds
      this.lastKnownIdleSeconds = newIdleSeconds
      this.lastKnownAggregatesSeconds = newAggregatesSeconds
      this.lastKnownIdleAggregatesSeconds = newIdleAggregatesSeconds

      if (hasChanged) {
        this.summaryCache.clear()
        this.notify()
      }
    } catch (err) {
      console.warn('loadFromStorage error:', err)
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  private notify(): void {
    this.dataRevision++
    this.summaryCache.clear()
    this.listeners.forEach((l) => l())
  }

  getSessions(options?: { includeDeleted?: boolean }): ActivitySession[] {
    // Demonstration Mode: Return isolated demo sessions without touching storage
    if (dataModeService.isDemoMode()) {
      const demoList = DemoDataRegistry.getSessions()
      return demoList.filter((s) => options?.includeDeleted || s.deletedAt == null)
    }

    // Real Mode: Query strictly real sessions from cache / storageAdapter
    const rawSessions = this.cachedSessions ?? getStoredItem<ActivitySession[]>('tracking-sessions', [])
    let base = rawSessions.filter(
      (s) => !s.isDemo && s.source !== 'demo' && (options?.includeDeleted || s.deletedAt == null)
    )

    // Synthesize session records for Basic Mode daily_app_aggregates if no detailed session exists for that app+date
    if (this.cachedDailyAppAggregates && this.cachedDailyAppAggregates.length > 0) {
      const syntheticSessions: ActivitySession[] = []
      const getCycleDate = createCycleDateResolver(getEffectiveCycleConfig())
      const detailedAppDates = new Set<string>()

      for (const session of base) {
        if (session.source === 'manual') continue
        const startMs = Date.parse(session.startTime)
        if (!Number.isFinite(startMs)) continue
        detailedAppDates.add(`${getCycleDate(startMs)}:${session.appName.toLowerCase()}`)
      }

      for (const agg of this.cachedDailyAppAggregates) {
        if (!agg.totalSeconds || agg.totalSeconds <= 0) continue

        if (!detailedAppDates.has(`${agg.date}:${agg.appName.toLowerCase()}`)) {
          const now = new Date().toISOString()
          syntheticSessions.push({
            id: `agg_synth_${agg.id}`,
            deviceId: agg.deviceId || 'dev-desktop-local',
            userId: agg.userId || 'usr-local-demo',
            source: 'desktop_agent',
            sourceType: 'app',
            appName: agg.appName,
            startTime: `${agg.date}T00:00:00.000Z`,
            endTime: `${agg.date}T23:59:59.000Z`,
            durationSeconds: agg.totalSeconds,
            detailLevel: 'basic',
            isSynthetic: true,
            aggregateCycleDate: agg.date,
            windowTitle: `${agg.appName} (Daily aggregate)`,
            classification: agg.classification,
            category: agg.category as any,
            syncStatus: agg.syncStatus || 'local_only',
            version: agg.version || 1,
            createdAt: agg.createdAt || now,
            updatedAt: agg.updatedAt || now,
            deletedAt: null,
          })
        }
      }

      if (syntheticSessions.length > 0) {
        base = [...base, ...syntheticSessions]
      }
    }

    // Synthesize website session records from daily_browser_domain_aggregates if no detailed website session exists
    if (this.cachedDailyBrowserDomainAggregates && this.cachedDailyBrowserDomainAggregates.length > 0) {
      const syntheticWebSessions: ActivitySession[] = []
      const getCycleDate = createCycleDateResolver(getEffectiveCycleConfig())
      const detailedWebKeys = new Set<string>()
      const detailedWebDomainsFallback = new Set<string>()

      for (const session of base) {
        if (session.sourceType === 'website' || session.domain) {
          const dom = (session.domain || '').toLowerCase().trim()
          if (!dom) continue
          const startMs = session.startTime ? Date.parse(session.startTime) : NaN
          if (Number.isFinite(startMs)) {
            const cDate = getCycleDate(startMs)
            const bFam = normalizeBrowserAppName(session.appName || '')
            detailedWebKeys.add(`${cDate}:${bFam}:${dom}`)
            detailedWebKeys.add(`${cDate}:browser:${dom}`)
          } else {
            detailedWebDomainsFallback.add(dom)
          }
        }
      }

      for (const agg of this.cachedDailyBrowserDomainAggregates) {
        if (!agg.seconds || agg.seconds <= 0) continue
        const cleanDomain = agg.domain.toLowerCase().trim()
        const aggBrowser = normalizeBrowserAppName(agg.browserFamily || 'browser')
        const scopedKey = `${agg.cycleDate}:${aggBrowser}:${cleanDomain}`
        if (!detailedWebKeys.has(scopedKey) && !detailedWebDomainsFallback.has(cleanDomain)) {
          const now = new Date().toISOString()
          const bFam = agg.browserFamily || 'browser'
          const friendlyAppName =
            bFam === 'brave'
              ? 'Brave'
              : bFam === 'chrome'
                ? 'Google Chrome'
                : bFam === 'edge'
                  ? 'Microsoft Edge'
                  : bFam === 'firefox'
                    ? 'Mozilla Firefox'
                    : 'Browser'
          syntheticWebSessions.push({
            id: `synth_web_${agg.cycleDate}_${bFam}_${cleanDomain.replace(/[^a-zA-Z0-9]/g, '_')}_${agg.classification}_${agg.category.replace(/[^a-zA-Z0-9]/g, '_')}`,
            deviceId: 'dev-desktop-local',
            userId: 'usr-local-demo',
            source: 'desktop_agent',
            sourceType: 'website',
            appName: friendlyAppName,
            domain: cleanDomain,
            startTime: '',
            endTime: '',
            durationSeconds: agg.seconds,
            detailLevel: 'basic',
            isSynthetic: true,
            aggregateCycleDate: agg.cycleDate,
            windowTitle: `${agg.domain} (${friendlyAppName})`,
            classification: agg.classification || 'Neutral',
            category: (agg.category as any) || 'Browsing',
            syncStatus: 'local_only',
            version: 1,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          })
        }
      }

      if (syntheticWebSessions.length > 0) {
        base = [...base, ...syntheticWebSessions]
      }
    }

    return base
  }

  setSessions(sessions: ActivitySession[]): void {
    this.saveSessions(sessions)
  }

  private saveSessions(sessions: ActivitySession[]): void {
    if (dataModeService.isDemoMode()) {
      DemoDataRegistry.setSessions(sessions)
      this.notify()
      return
    }
    const realSessions = sessions.filter((s) => !s.isDemo && s.source !== 'demo')
    this.cachedSessions = realSessions
    setStoredItem('tracking-sessions', realSessions)
    this.notify()
  }

  getIdleSessions(options?: { includeDeleted?: boolean }): IdleSession[] {
    if (dataModeService.isDemoMode()) {
      const demoIdle = DemoDataRegistry.getIdleSessions()
      return demoIdle.filter((s) => options?.includeDeleted || s.deletedAt === null)
    }

    const idleSessions = this.cachedIdleSessions ?? getStoredItem<IdleSession[]>('tracking-idle-sessions', [])
    const base = idleSessions.filter((s) => !s.isDemo && (options?.includeDeleted || s.deletedAt === null))

    // Synthesize idle session records for Basic Mode daily_idle_aggregates if no detailed session exists for that date
    if (this.cachedDailyIdleAggregates && this.cachedDailyIdleAggregates.length > 0) {
      const synthetic: IdleSession[] = []
      const getCycleDate = createCycleDateResolver(getEffectiveCycleConfig())
      const detailedIdleDates = new Set<string>()

      for (const session of base) {
        const startMs = Date.parse(session.startTime)
        if (Number.isFinite(startMs)) detailedIdleDates.add(getCycleDate(startMs))
      }

      for (const agg of this.cachedDailyIdleAggregates) {
        if (!agg.totalIdleSeconds || agg.totalIdleSeconds <= 0) continue

        if (!detailedIdleDates.has(agg.date)) {
          synthetic.push({
            id: `agg_synth_idle_${agg.id}`,
            userId: agg.userId || 'usr-local-demo',
            deviceId: agg.deviceId || 'dev-desktop-local',
            startTime: `${agg.date}T00:00:00.000Z`,
            endTime: `${agg.date}T23:59:59.000Z`,
            durationSeconds: agg.totalIdleSeconds,
            thresholdMinutes: agg.thresholdMinutes || 5,
            status: 'Auto-detected',
            context: 'Away from desk (Daily aggregate)',
            source: 'desktop_agent',
            isSynthetic: true,
            aggregateCycleDate: agg.date,
            syncStatus: 'local_only',
            version: agg.version || 1,
            createdAt: agg.createdAt || new Date().toISOString(),
            updatedAt: agg.updatedAt || new Date().toISOString(),
            deletedAt: null,
          })
        }
      }

      if (synthetic.length > 0) {
        return [...base, ...synthetic]
      }
    }

    return base
  }

  getPassiveMode(): PassiveActivityState | null {
    if (this.passiveModeState) {
      const started = new Date(this.passiveModeState.startedAt).getTime()
      const elapsedMins = (Date.now() - started) / 60000
      if (elapsedMins >= this.passiveModeState.maxDurationMinutes) {
        this.passiveModeState = null
        return null
      }
    }
    return this.passiveModeState
  }

  async setPassiveMode(
    mode: PassiveActivityMode,
    maxMinutes = 60,
    studySessionId?: string | null
  ): Promise<void> {
    const labels: Record<string, string> = {
      lecture: 'Watching a lecture',
      reading: 'Reading / studying',
      presentation: 'Presentation',
    }
    const label = labels[mode] || 'Passive Activity'
    this.passiveModeState = {
      isActive: true,
      mode,
      label,
      startedAt: new Date().toISOString(),
      maxDurationMinutes: maxMinutes,
      studySessionId: studySessionId ?? null,
    }

    if (desktopBridge.isRunningInDesktop()) {
      await desktopBridge.setPassiveMode(mode, label, maxMinutes, studySessionId)
    }
    this.notify()
  }

  async clearPassiveMode(): Promise<void> {
    this.passiveModeState = null
    if (desktopBridge.isRunningInDesktop()) {
      await desktopBridge.clearPassiveMode()
    }
    this.notify()
  }

  private saveIdleSessions(sessions: IdleSession[]): void {
    if (dataModeService.isDemoMode()) {
      DemoDataRegistry.setIdleSessions(sessions)
      this.notify()
      return
    }
    const realSessions = sessions.filter((s) => !s.isDemo)
    this.cachedIdleSessions = realSessions
    setStoredItem('tracking-idle-sessions', realSessions)
    this.notify()
  }

  async addManualSession(payload: NewManualSessionPayload): Promise<ActivitySession> {
    if (payload.durationSeconds <= 0) {
      throw new Error('Session duration must be greater than zero seconds.')
    }

    const now = new Date()
    const nowIso = now.toISOString()
    const startIso = payload.startTime || new Date(now.getTime() - payload.durationSeconds * 1000).toISOString()
    const endIso = payload.endTime || nowIso

    const start = new Date(startIso)
    const end = new Date(endIso)
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new Error('Start time and end time must be valid ISO date strings.')
    }
    if (start.getTime() >= end.getTime()) {
      throw new Error('Start time must be before end time.')
    }

    const resolvedCategory = toActivityCategory(typeof payload.category === 'string' ? payload.category : undefined)
    const detailLevel = payload.detailLevel || this.getTrackingDetailLevel()
    const isDemo = dataModeService.isDemoMode()

    const newSession: ActivitySession = {
      id: `manual-${isDemo ? 'demo-' : ''}${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      deviceId: 'dev-desktop-local',
      userId: isDemo ? 'usr-demo' : 'usr-local-demo',
      source: 'manual',
      sourceType: payload.sourceType,
      appName: payload.appName.trim(),
      domain: payload.domain?.trim(),
      startTime: startIso,
      endTime: endIso,
      durationSeconds: payload.durationSeconds,
      detailLevel,
      windowTitle: payload.windowTitle?.trim() || `${payload.appName} (Manual entry)`,
      classification: payload.classification,
      category: resolvedCategory,
      syncStatus: 'local_only',
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      isDemo,
    }

    // Persist to storageAdapter (routes to demoMemoryStore in demo mode, real store in real mode)
    await storageAdapter.insert('activity_sessions', newSession).catch((err) => {
      console.warn('storageAdapter insert activity_session failed:', err)
    })

    const manualEntry: ManualActivityEntry = {
      id: `manual_entry_${newSession.id}`,
      userId: newSession.userId,
      deviceId: newSession.deviceId,
      date: newSession.startTime.slice(0, 10),
      title: newSession.windowTitle || newSession.appName,
      category: newSession.category,
      classification: newSession.classification,
      intent: payload.intent || 'offline_meeting',
      startTime: newSession.startTime,
      endTime: newSession.endTime,
      durationSeconds: newSession.durationSeconds,
      notes: payload.notes || null,
      syncStatus: 'local_only',
      version: 1,
      createdAt: newSession.createdAt,
      updatedAt: newSession.updatedAt,
      deletedAt: null,
    }
    await storageAdapter.insert('manual_activity_entries', manualEntry).catch(() => {})

    const existing = this.getSessions({ includeDeleted: true })
    this.saveSessions([newSession, ...existing.filter((s) => s.id !== newSession.id)])
    return newSession
  }

  async updateSession(id: string, patch: Partial<ActivitySession>): Promise<ActivitySession> {
    if (!dataModeService.isDemoMode()) {
      await storageAdapter.update('activity_sessions', id, patch).catch((err) => {
        console.warn('storageAdapter update activity_session failed:', err)
      })
    }

    const existing = this.getSessions({ includeDeleted: true })
    const index = existing.findIndex((s) => s.id === id)
    if (index === -1) {
      throw new Error(`Activity session ${id} not found.`)
    }

    const updated: ActivitySession = {
      ...existing[index],
      ...patch,
      updatedAt: new Date().toISOString(),
      version: existing[index].version + 1,
    }

    const next = [...existing]
    next[index] = updated
    this.saveSessions(next)
    return updated
  }

  async deleteSession(id: string): Promise<void> {
    if (!dataModeService.isDemoMode()) {
      await storageAdapter.softDelete('activity_sessions', id).catch((err) => {
        console.warn('storageAdapter softDelete activity_session failed:', err)
      })
    }

    const existing = this.getSessions({ includeDeleted: true })
    const updated = existing.map((s) =>
      s.id === id ? { ...s, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } : s
    )
    this.saveSessions(updated)
  }

  async restoreSession(id: string): Promise<void> {
    if (!dataModeService.isDemoMode()) {
      await storageAdapter.restore('activity_sessions', id).catch((err) => {
        console.warn('storageAdapter restore activity_session failed:', err)
      })
    }

    const existing = this.getSessions({ includeDeleted: true })
    const updated = existing.map((s) =>
      s.id === id ? { ...s, deletedAt: null, updatedAt: new Date().toISOString() } : s
    )
    this.saveSessions(updated)
  }

  async updateIdleSession(id: string, patch: Partial<IdleSession>): Promise<IdleSession> {
    if (!dataModeService.isDemoMode()) {
      await storageAdapter.update('idle_sessions', id, patch).catch((err) => {
        console.warn('storageAdapter update idle_session failed:', err)
      })
    }

    const existing = this.getIdleSessions({ includeDeleted: true })
    const index = existing.findIndex((s) => s.id === id)
    if (index === -1) {
      throw new Error(`Idle session ${id} not found.`)
    }

    const updated: IdleSession = {
      ...existing[index],
      ...patch,
      updatedAt: new Date().toISOString(),
      version: existing[index].version + 1,
    }

    const next = [...existing]
    next[index] = updated
    this.saveIdleSessions(next)
    return updated
  }

  async deleteIdleSession(id: string): Promise<void> {
    if (!dataModeService.isDemoMode()) {
      await storageAdapter.softDelete('idle_sessions', id).catch((err) => {
        console.warn('storageAdapter softDelete idle_session failed:', err)
      })
    }

    const existing = this.getIdleSessions({ includeDeleted: true })
    const updated = existing.map((s) =>
      s.id === id ? { ...s, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } : s
    )
    this.saveIdleSessions(updated)
  }

  async restoreIdleSession(id: string): Promise<void> {
    if (!dataModeService.isDemoMode()) {
      await storageAdapter.restore('idle_sessions', id).catch((err) => {
        console.warn('storageAdapter restore idle_session failed:', err)
      })
    }

    const existing = this.getIdleSessions({ includeDeleted: true })
    const updated = existing.map((s) =>
      s.id === id ? { ...s, deletedAt: null, updatedAt: new Date().toISOString() } : s
    )
    this.saveIdleSessions(updated)
  }

  isAppTrackingActive(): boolean {
    const s = settingsService.getSettings()
    return s.appConsent === 'granted' && s.appTrackingEnabled && !s.isPaused
  }

  isWebsiteTrackingActive(): boolean {
    const s = settingsService.getSettings()
    return s.websiteConsent === 'granted' && s.websiteTrackingEnabled && !s.isPaused
  }

  isIdleDetectionActive(): boolean {
    const s = settingsService.getSettings()
    return s.idleConsent === 'granted' && s.idleDetectionEnabled && !s.isPaused
  }

  getTrackingDetailLevel(): TrackingDetailLevel {
    return settingsService.getSettings().trackingDetailLevel
  }

  getDailyAppAggregates(date: string): DailyAppAggregate[] {
    const cycleConfig = getEffectiveCycleConfig()
    const sessions = this.getSessions().filter((s) => {
      const cDate = getCycleDateForTimestamp(new Date(s.startTime).getTime(), cycleConfig)
      return cDate === date && s.sourceType === 'app'
    })
    const overrides = this.getClassificationOverrides()
    const appMap: Record<string, DailyAppAggregate> = {}

    sessions.forEach((s) => {
      const sTime = s.startTime ? new Date(s.startTime).getTime() : Date.now()
      const effectiveStatus: ClassificationType = (classificationHistoryService.getEffectiveClassification(s.appName, sTime, getOverrideForTarget(overrides, s.appName) || s.classification) || s.classification || 'Neutral') as ClassificationType
      const isAmb = effectiveStatus === 'Ambiguous'
      const key = isAmb ? AMBIGUOUS_LABEL : s.appName
      const category = isAmb ? AMBIGUOUS_CATEGORY : s.category
      if (!appMap[key]) {
        appMap[key] = {
          id: `agg-app-${date}-${key.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
          userId: s.userId,
          deviceId: s.deviceId,
          date,
          appName: key,
          category: category as any,
          classification: effectiveStatus,
          totalSeconds: 0,
          syncStatus: 'local_only',
          version: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          deletedAt: null,
        }
      }
      appMap[key].totalSeconds += s.durationSeconds
      appMap[key].classification = effectiveStatus
    })

    return Object.values(appMap)
  }

  getDailyDomainAggregates(date: string): DailyDomainAggregate[] {
    const cycleConfig = getEffectiveCycleConfig()
    const sessions = this.getSessions().filter((s) => {
      const cDate = getCycleDateForTimestamp(new Date(s.startTime).getTime(), cycleConfig)
      return cDate === date && s.domain
    })
    const overrides = this.getClassificationOverrides()
    const domainMap: Record<string, DailyDomainAggregate> = {}

    sessions.forEach((s) => {
      const d = s.domain as string
      const sTime = s.startTime ? new Date(s.startTime).getTime() : Date.now()
      const effectiveStatus: ClassificationType = (
        classificationHistoryService.getEffectiveClassification(d, sTime) ||
        (s.appName ? classificationHistoryService.getEffectiveClassification(s.appName, sTime) : undefined) ||
        getOverrideForTarget(overrides, d) ||
        (s.appName ? getOverrideForTarget(overrides, s.appName) : undefined) ||
        s.classification ||
        'Neutral'
      ) as ClassificationType
      const isAmb = effectiveStatus === 'Ambiguous'
      const key = isAmb ? AMBIGUOUS_BROWSING_LABEL : d
      const category = isAmb ? AMBIGUOUS_CATEGORY : s.category
      if (!domainMap[key]) {
        domainMap[key] = {
          id: `agg-dom-${date}-${key.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
          userId: s.userId,
          deviceId: s.deviceId,
          appName: isAmb ? AMBIGUOUS_LABEL : s.appName,
          date,
          domain: key,
          category: category as any,
          classification: effectiveStatus,
          totalSeconds: 0,
          syncStatus: 'local_only',
          version: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          deletedAt: null,
        }
      }
      domainMap[key].totalSeconds += s.durationSeconds
      domainMap[key].classification = effectiveStatus
    })

    return Object.values(domainMap)
  }

  updateClassification(name: string, classification: ClassificationType): void {
    // Prospective-only: do NOT mutate historical tracking records.
    // Classification history service handles time-based prospective boundaries.
    this.summaryCache.clear()
    this.notify()
  }

  getRecentActivity(selectedDate?: Date): ActivityTimelineEntry[] {
    const allSessions = this.getSessions()
    const cycleConfig = getEffectiveCycleConfig()
    const effDate = selectedDate || new Date()

    const dateSessions = getSessionsForDatePeriod(allSessions, effDate, 'Daily', cycleConfig)
    if (dateSessions.length === 0) {
      return []
    }

    const sorted = [...dateSessions].sort(
      (a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime()
    )
    const sessions = sorted.slice(0, 15)
    const overrides = this.getClassificationOverrides()
    return sessions.map((sess, index) => {
      const isSynth = isSyntheticAggregate(sess)
      const durationSec = sess.durationSeconds || 0
      const minutes = Math.floor(durationSec / 60)
      const remSec = durationSec % 60

      let durationStr = ''
      if (durationSec < 1) {
        durationStr = '< 1s'
      } else if (durationSec < 60) {
        durationStr = `${durationSec}s`
      } else if (minutes < 60) {
        durationStr = remSec > 0 ? `${minutes}m ${remSec}s` : `${minutes} min`
      } else {
        const hrs = Math.floor(minutes / 60)
        const remMin = minutes % 60
        durationStr = remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs} hr`
      }

      const d = new Date(sess.startTime)
      const timeStr = isSynth
        ? 'Summary'
        : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      const sessTime = sess.startTime ? new Date(sess.startTime).getTime() : Date.now()
      const effectiveClass =
        (sess.domain ? classificationHistoryService.getEffectiveClassification(sess.domain, sessTime) : undefined) ||
        classificationHistoryService.getEffectiveClassification(sess.appName, sessTime) ||
        getOverrideForTarget(overrides, sess.appName) ||
        (sess.domain ? getOverrideForTarget(overrides, sess.domain) : undefined) ||
        sess.classification

      const isLiveSession = index === 0 && !isSynth && (Date.now() - new Date(sess.endTime).getTime() < 30000)

      if (effectiveClass === 'Ambiguous') {
        return {
          id: sess.id,
          app: AMBIGUOUS_LABEL,
          detail: AMBIGUOUS_DETAIL_TEXT,
          category: AMBIGUOUS_CATEGORY as any,
          type: 'Ambiguous',
          time: timeStr,
          duration: durationStr,
          durationSeconds: durationSec,
          startTime: sess.startTime,
          endTime: sess.endTime,
          timestamp: sess.startTime,
          isLive: isLiveSession,
          icon: EyeOff,
          color: AMBIGUOUS_COLOR,
          isAggregate: isSynth,
        }
      }

      return {
        id: sess.id,
        app: sess.appName,
        detail: sess.windowTitle || sess.domain || (isSynth ? `${sess.appName} · Daily Total` : `${sess.appName} · Focus`),
        category: sess.category,
        type: effectiveClass,
        time: timeStr,
        duration: durationStr,
        durationSeconds: durationSec,
        startTime: sess.startTime,
        endTime: sess.endTime,
        timestamp: sess.startTime,
        isLive: isLiveSession,
        icon: getIconForApp(sess.appName, sess.category),
        color: getColorForCategory(sess.category),
        isAggregate: isSynth,
      }
    })
  }

  getTopApps(period?: Period, selectedDate?: Date): TopAppItem[] {
    const allSessions = this.getSessions()
    const allIdleSessions = this.getIdleSessions()
    const cycleConfig = getEffectiveCycleConfig()
    const effDate = selectedDate || new Date()
    const rawSessions = getSessionsForDatePeriod(allSessions, effDate, period || 'Daily', cycleConfig)
    const overrides = this.getClassificationOverrides()
    const isDemo = dataModeService.isDemoMode()
    const storedRes = isDemo ? DemoDataRegistry.getStudyResources() : getStoredItem<any[]>('study-resources', [])
    const studyResourceNames = new Set(
      storedRes
        .filter((r: any) => r && r.isStudyEnabled && !r.deletedAt)
        .map((r: any) => (typeof r.name === 'string' ? r.name.toLowerCase().trim() : ''))
        .filter(Boolean)
    )

    const timeline = generateEffectiveClassificationTimeline({
      sessions: allSessions,
      idleSessions: allIdleSessions,
      studyResources: storedRes,
      overrides,
      selectedDate: effDate,
      period: period || 'Daily',
      cycleConfig,
    })

    const appSeconds: Record<string, { seconds: number; category: string; status: ClassificationType; isStudy: boolean }> = {}

    const accumulateApp = (
      rawAppName: string,
      sec: number,
      effectiveStatus: ClassificationType,
      fallbackCategory: string,
      sTime: number,
      explicitStudy?: boolean
    ) => {
      if (sec <= 0) return
      const appLower = (rawAppName || '').trim().toLowerCase()
      if (!appLower || appLower === 'windows desktop' || appLower === 'desktop' || appLower === 'windows shell') {
        return
      }
      const isAmb = effectiveStatus === 'Ambiguous'
      const key = isAmb ? AMBIGUOUS_LABEL : rawAppName
      const category = isAmb ? AMBIGUOUS_CATEGORY : fallbackCategory
      const isStudy =
        effectiveStatus === 'Study' ||
        Boolean(explicitStudy) ||
        classificationHistoryService.isDesignatedStudyAt(rawAppName, sTime) ||
        isTargetStudyResource(studyResourceNames, rawAppName)

      if (!appSeconds[key]) {
        appSeconds[key] = { seconds: 0, category, status: effectiveStatus, isStudy }
      }
      appSeconds[key].seconds += sec
      appSeconds[key].status = effectiveStatus
      if (isStudy) {
        appSeconds[key].isStudy = true
      }
    }

    // 1. Detailed intervals from authoritative timeline (idle/sleep deducted, overlaps resolved, browser subsets preserved under parent appName)
    for (const iv of timeline.intervals) {
      const sec = Math.max(0, iv.durationSeconds || Math.round((iv.end - iv.start) / 1000))
      const appRule = classificationHistoryService.getEffectiveRule('app', iv.appName, iv.start)
      const appStudyRule = classificationHistoryService.getEffectiveRule('study', iv.appName, iv.start)
      const appOverride = getOverrideForTarget(overrides, iv.appName)
      const hasPrior =
        classificationHistoryService.getHistory('app', iv.appName).length > 0 ||
        classificationHistoryService.getHistory('study', iv.appName).length > 0
      const newest =
        appRule && !appRule.isDeleted && appStudyRule && !appStudyRule.isDeleted
          ? (appStudyRule.effectiveFrom > appRule.effectiveFrom ? appStudyRule : appRule)
          : (appRule && !appRule.isDeleted ? appRule : (appStudyRule && !appStudyRule.isDeleted ? appStudyRule : null))
      const appStatus: ClassificationType =
        (newest ? (newest.isStudy ? 'Study' : newest.classification) : undefined) ||
        (!hasPrior ? appOverride : undefined) ||
        iv.classification
      const resolvedStudy = newest ? (Boolean(newest.isStudy) || newest.classification === 'Study') : iv.isStudy
      accumulateApp(iv.appName, sec, appStatus, iv.category || 'Other', iv.start, resolvedStudy)
    }

    // 2. Basic Mode synthetic aggregate app records (not in timeline.intervals because they carry no temporal intervals)
    for (const s of rawSessions) {
      if (!isSyntheticAggregate(s)) continue
      if (s.sourceType === 'website' || Boolean(s.domain)) continue
      const sec = Math.max(0, s.durationSeconds || 0)
      const sTime = s.startTime ? new Date(s.startTime).getTime() : effDate.getTime()
      const effectiveStatus: ClassificationType = (classificationHistoryService.getEffectiveClassification(s.appName, sTime, getOverrideForTarget(overrides, s.appName) || s.classification) || s.classification || 'Neutral') as ClassificationType
      accumulateApp(s.appName, sec, effectiveStatus, s.category, sTime, Boolean((s as { isStudy?: boolean }).isStudy))
    }

    const rawList: TopAppItem[] = Object.entries(appSeconds)
      .map(([name, data]) => {
        const finalMinutes = Math.round(data.seconds / 60)
        const isAmb = name === AMBIGUOUS_LABEL || data.status === 'Ambiguous'
        return {
          name,
          category: data.category,
          minutes: finalMinutes,
          time: finalMinutes >= 60 ? `${Math.floor(finalMinutes / 60)} hr ${finalMinutes % 60} min` : `${finalMinutes} min`,
          percent: 0,
          color: isAmb ? AMBIGUOUS_COLOR : getColorForCategory(data.category),
          initials: isAmb ? 'AM' : name.slice(0, 2).toUpperCase(),
          status: data.status,
          isStudy: data.isStudy,
        }
      })
      .sort((a, b) => b.minutes - a.minutes)

    return groupTopAppsWithAmbiguous(rawList)
  }

  public getHourlyAppRanking(selectedDate?: Date): Array<{
    hourStartMs: number
    hourEndMs: number
    label: string
    totalSeconds: number
    apps: Array<TopAppItem & { seconds: number }>
  }> {
    const allSessions = this.getSessions()
    const allIdleSessions = this.getIdleSessions()
    const cycleConfig = getEffectiveCycleConfig()
    const effDate = selectedDate || new Date()
    const overrides = this.getClassificationOverrides()
    const isDemo = dataModeService.isDemoMode()
    const storedRes = isDemo ? DemoDataRegistry.getStudyResources() : getStoredItem<any[]>('study-resources', [])
    const studyResourceNames = new Set(
      storedRes
        .filter((r: any) => r && r.isStudyEnabled && !r.deletedAt)
        .map((r: any) => (typeof r.name === 'string' ? r.name.toLowerCase().trim() : ''))
        .filter(Boolean)
    )

    const timeline = generateEffectiveClassificationTimeline({
      sessions: allSessions,
      idleSessions: allIdleSessions,
      studyResources: storedRes,
      overrides,
      selectedDate: effDate,
      period: 'Daily',
      cycleConfig,
    })

    const buckets = new Map<
      number,
      {
        hourStartMs: number
        hourEndMs: number
        apps: Record<string, { seconds: number; category: string; status: ClassificationType; isStudy: boolean }>
      }
    >()

    for (const iv of timeline.intervals) {
      const appLower = (iv.appName || '').trim().toLowerCase()
      if (!appLower || appLower === 'windows desktop' || appLower === 'desktop' || appLower === 'windows shell') {
        continue
      }
      const appRule = classificationHistoryService.getEffectiveRule('app', iv.appName, iv.start)
      const appStudyRule = classificationHistoryService.getEffectiveRule('study', iv.appName, iv.start)
      const appOverride = getOverrideForTarget(overrides, iv.appName)
      const hasPrior =
        classificationHistoryService.getHistory('app', iv.appName).length > 0 ||
        classificationHistoryService.getHistory('study', iv.appName).length > 0
      const newest =
        appRule && !appRule.isDeleted && appStudyRule && !appStudyRule.isDeleted
          ? (appStudyRule.effectiveFrom > appRule.effectiveFrom ? appStudyRule : appRule)
          : (appRule && !appRule.isDeleted ? appRule : (appStudyRule && !appStudyRule.isDeleted ? appStudyRule : null))
      const appStatus: ClassificationType =
        (newest ? (newest.isStudy ? 'Study' : newest.classification) : undefined) ||
        (!hasPrior ? appOverride : undefined) ||
        iv.classification
      const resolvedStudy =
        newest
          ? Boolean(newest.isStudy) || newest.classification === 'Study'
          : iv.isStudy ||
            appStatus === 'Study' ||
            classificationHistoryService.isDesignatedStudyAt(iv.appName, iv.start) ||
            isTargetStudyResource(studyResourceNames, iv.appName)

      const isAmb = appStatus === 'Ambiguous'
      const key = isAmb ? AMBIGUOUS_LABEL : iv.appName
      const category = isAmb ? AMBIGUOUS_CATEGORY : (iv.category || 'Other')

      let cursor = iv.start
      while (cursor < iv.end) {
        const d = new Date(cursor)
        const hourStartMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), 0, 0, 0).getTime()
        const hourEndMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1, 0, 0, 0).getTime()
        const sliceEnd = Math.min(iv.end, hourEndMs)
        const sec = Math.max(0, Math.round((sliceEnd - cursor) / 1000))

        if (sec > 0) {
          let bucket = buckets.get(hourStartMs)
          if (!bucket) {
            bucket = { hourStartMs, hourEndMs, apps: {} }
            buckets.set(hourStartMs, bucket)
          }
          if (!bucket.apps[key]) {
            bucket.apps[key] = { seconds: 0, category, status: appStatus, isStudy: resolvedStudy }
          }
          bucket.apps[key].seconds += sec
          bucket.apps[key].status = appStatus
          if (resolvedStudy) bucket.apps[key].isStudy = true
        }
        if (sliceEnd <= cursor) break
        cursor = sliceEnd
      }
    }

    return Array.from(buckets.values())
      .sort((a, b) => a.hourStartMs - b.hourStartMs)
      .map((bucket) => {
        const totalSeconds = Object.values(bucket.apps).reduce((acc, a) => acc + a.seconds, 0)
        const apps = Object.entries(bucket.apps)
          .map(([name, data]) => {
            const mins = Math.round(data.seconds / 60)
            const isAmb = name === AMBIGUOUS_LABEL || data.status === 'Ambiguous'
            const timeStr =
              data.seconds < 60
                ? `${data.seconds}s`
                : mins >= 60
                  ? `${Math.floor(mins / 60)} hr ${mins % 60} min`
                  : `${mins} min`
            return {
              name,
              category: data.category,
              minutes: mins,
              seconds: data.seconds,
              time: timeStr,
              percent: totalSeconds > 0 ? Math.round((data.seconds / totalSeconds) * 100) : 0,
              color: isAmb ? AMBIGUOUS_COLOR : getColorForCategory(data.category),
              initials: isAmb ? 'AM' : name.slice(0, 2).toUpperCase(),
              status: data.status,
              isStudy: data.isStudy,
            }
          })
          .sort((a, b) => b.seconds - a.seconds)

        const startStr = new Date(bucket.hourStartMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        const endStr = new Date(bucket.hourEndMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        return {
          hourStartMs: bucket.hourStartMs,
          hourEndMs: bucket.hourEndMs,
          label: `${startStr} – ${endStr}`,
          totalSeconds,
          apps,
        }
      })
      .filter((b) => b.totalSeconds > 0 && b.apps.length > 0)
  }

  getTopDomains(_period?: Period, _selectedDate?: Date): TopDomainItem[] {
    // Privacy boundary: per-domain duration calculation is neutralized at the service boundary.
    // Daybit privacy architecture does not derive or expose per-domain duration from activity sessions.
    // Qualitative domain observations are provided strictly via daily domain observations.
    return []
  }

  private recordLoadedWindow(startMs: number, endMs: number): void {
    const merged = [...this.loadedWindows, { startMs, endMs }].sort((a, b) => a.startMs - b.startMs)
    const next: Array<{ startMs: number; endMs: number }> = []
    for (const w of merged) {
      const last = next[next.length - 1]
      if (!last || w.startMs > last.endMs) {
        next.push({ ...w })
      } else {
        last.endMs = Math.max(last.endMs, w.endMs)
      }
    }
    this.loadedWindows = next
  }

  private isWindowLoaded(startMs: number, endMs: number): boolean {
    return this.loadedWindows.some((w) => w.startMs <= startMs && w.endMs >= endMs)
  }

  private enforceSessionMemoryBudget(): void {
    const MAX_SESSIONS = 15000
    const MAX_IDLE_SESSIONS = 8000
    const keepRecord = (startIso: string, endIso?: string): boolean => {
      const sMs = new Date(startIso).getTime()
      const eMs = endIso ? new Date(endIso).getTime() : sMs
      if (this.pinnedWindowStartMs > 0 && eMs >= this.pinnedWindowStartMs) return true
      if (
        this.lastRequestedWindow &&
        eMs >= this.lastRequestedWindow.startMs &&
        sMs <= this.lastRequestedWindow.endMs
      ) {
        return true
      }
      return false
    }

    let evicted = false
    if (this.cachedSessions && this.cachedSessions.length > MAX_SESSIONS) {
      this.cachedSessions = this.cachedSessions.filter((s) => keepRecord(s.startTime, s.endTime))
      evicted = true
    }
    if (this.cachedIdleSessions && this.cachedIdleSessions.length > MAX_IDLE_SESSIONS) {
      this.cachedIdleSessions = this.cachedIdleSessions.filter((i) => keepRecord(i.startTime, i.endTime))
      evicted = true
    }
    if (evicted) {
      const retained: Array<{ startMs: number; endMs: number }> = []
      if (this.pinnedWindowStartMs > 0) {
        retained.push({ startMs: this.pinnedWindowStartMs, endMs: Date.now() + 3600_000 })
      }
      if (this.lastRequestedWindow) {
        retained.push({ ...this.lastRequestedWindow })
      }
      this.loadedWindows = []
      for (const w of retained) {
        this.recordLoadedWindow(w.startMs, w.endMs)
      }
    }
  }

  public async getEarliestAvailableDate(): Promise<string> {
    if (dataModeService.isDemoMode()) {
      return new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10)
    }
    if (this.earliestAvailableDate) return this.earliestAvailableDate
    try {
      const [firstSess, firstAgg] = await Promise.all([
        storageAdapter.query('activity_sessions', {
          orderBy: { field: 'startTime', direction: 'asc' },
          limit: 1,
        }),
        storageAdapter.query('daily_app_aggregates', {
          orderBy: { field: 'date', direction: 'asc' },
          limit: 1,
        }),
      ])
      const candidates: string[] = []
      if (firstSess?.[0]?.startTime) candidates.push(firstSess[0].startTime.slice(0, 10))
      if (firstAgg?.[0]?.date) candidates.push(firstAgg[0].date.slice(0, 10))
      if (candidates.length > 0) {
        candidates.sort()
        this.earliestAvailableDate = candidates[0]
        return this.earliestAvailableDate
      }
    } catch {}
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  public async ensureDateRangeLoaded(startMs: number, endMs: number): Promise<void> {
    if (dataModeService.isDemoMode()) return
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return
    if (this.isWindowLoaded(startMs, endMs)) return

    const key = `range:${Math.floor(startMs / 3600_000)}:${Math.ceil(endMs / 3600_000)}`
    return await this.rangeFetchDeduplicator.run(key, async () => {
      if (this.isWindowLoaded(startMs, endMs)) return
      const startIso = new Date(startMs).toISOString()
      const endIso = new Date(endMs).toISOString()
      const startDate = startIso.slice(0, 10)
      const endDate = endIso.slice(0, 10)

      const [dbSessions, dbIdle, dbAggregates, dbIdleAggregates] = await Promise.all([
        storageAdapter.query('activity_sessions', {
          filter: { endTime: { gte: startIso }, startTime: { lte: endIso } },
          orderBy: { field: 'startTime', direction: 'desc' },
        }),
        storageAdapter.query('idle_sessions', {
          filter: { endTime: { gte: startIso }, startTime: { lte: endIso } },
          orderBy: { field: 'startTime', direction: 'desc' },
        }),
        storageAdapter.query('daily_app_aggregates', {
          filter: { date: { gte: startDate, lte: endDate } },
        }),
        storageAdapter.query('daily_idle_aggregates', {
          filter: { date: { gte: startDate, lte: endDate } },
        }),
      ])

      const byIdSess = new Map<string, ActivitySession>()
      for (const s of this.cachedSessions || []) byIdSess.set(s.id, s)
      for (const s of dbSessions || []) {
        if (!s.isDemo && s.source !== 'demo') byIdSess.set(s.id, s)
      }
      this.cachedSessions = Array.from(byIdSess.values())

      const byIdIdle = new Map<string, IdleSession>()
      for (const i of this.cachedIdleSessions || []) byIdIdle.set(i.id, i)
      for (const i of dbIdle || []) {
        if (!i.isDemo) byIdIdle.set(i.id, i)
      }
      this.cachedIdleSessions = Array.from(byIdIdle.values())

      const byIdAgg = new Map<string, DailyAppAggregate>()
      for (const a of this.cachedDailyAppAggregates || []) byIdAgg.set(a.id, a)
      for (const a of dbAggregates || []) byIdAgg.set(a.id, a)
      this.cachedDailyAppAggregates = Array.from(byIdAgg.values())

      const byIdIdleAgg = new Map<string, DailyIdleAggregate>()
      for (const a of this.cachedDailyIdleAggregates || []) byIdIdleAgg.set(a.id, a)
      for (const a of dbIdleAggregates || []) byIdIdleAgg.set(a.id, a)
      this.cachedDailyIdleAggregates = Array.from(byIdIdleAgg.values())

      this.lastRequestedWindow = { startMs, endMs }
      this.recordLoadedWindow(startMs, endMs)
      this.enforceSessionMemoryBudget()
      this.dataRevision += 1
      this.summaryCache.clear()
      this.inactivityTrendCache.clear()
      this.notify()
    })
  }

  getInactivityTrend(
    period?: Period,
    selectedDate?: Date,
    customBounds?: { startEpochMs: number; endEpochMs: number; cycleDates: string[] },
  ): {
    status: 'ready' | 'empty' | 'unavailable_basic_hourly'
    dailyAggregateSeconds?: number
    points: Array<{
      day: string
      awakeIdleMinutes: number
      sleepMinutes: number
      lockMinutes: number
      totalMinutes: number
    }>
  } {
    const cycleConfig = getEffectiveCycleConfig()
    const effPeriod = period || 'Weekly'
    const effDate = selectedDate || new Date()
    const anchorDate = customBounds
      ? `${customBounds.cycleDates[0] || ''}:${customBounds.cycleDates[customBounds.cycleDates.length - 1] || ''}`
      : getCycleDateForTimestamp(effDate.getTime(), cycleConfig)
    const cacheKey = `inactivity:${effPeriod}:${anchorDate}:${this.dataRevision}`
    const cached = this.inactivityTrendCache.get(cacheKey)
    if (cached) return cached

    const allIdleSessions = this.getIdleSessions()
    const classifyIdleKind = (idle: IdleSession): 'sleep' | 'lock' | 'awake' => {
      const ctx = `${idle.context || ''} ${idle.notes || ''}`.toLowerCase()
      if ((idle as { isSleep?: boolean }).isSleep || /\bsleep\b|\bhibernate\b/.test(ctx)) {
        return 'sleep'
      }
      if (/\block\b|windows lock/.test(ctx)) {
        return 'lock'
      }
      return 'awake'
    }

    const unionMinutes = (items: IdleSession[]): number => {
      if (items.length === 0) return 0
      const spans = items
        .map((i) => {
          const s = Date.parse(i.startTime)
          const e = Date.parse(i.endTime)
          if (Number.isFinite(s) && Number.isFinite(e) && e > s) return { s, e }
          return null
        })
        .filter((x): x is { s: number; e: number } => x !== null)
        .sort((a, b) => a.s - b.s)
      if (spans.length === 0) {
        return Math.round(items.reduce((sum, i) => sum + (i.durationSeconds || 0), 0) / 60)
      }
      let totalMs = 0
      let curS = spans[0].s
      let curE = spans[0].e
      for (let idx = 1; idx < spans.length; idx++) {
        if (spans[idx].s <= curE) curE = Math.max(curE, spans[idx].e)
        else {
          totalMs += curE - curS
          curS = spans[idx].s
          curE = spans[idx].e
        }
      }
      totalMs += curE - curS
      return Math.round(totalMs / 60000)
    }

    const computeBucketMinutes = (bucketIdle: IdleSession[]) => {
      const awakeList = bucketIdle.filter((i) => classifyIdleKind(i) === 'awake')
      const sleepList = bucketIdle.filter((i) => classifyIdleKind(i) === 'sleep')
      const lockList = bucketIdle.filter((i) => classifyIdleKind(i) === 'lock')
      const awakeIdleMinutes = calculateNonOverlappingIdleMinutes(awakeList)
      const sleepMinutes = unionMinutes(sleepList)
      const lockMinutes = unionMinutes(lockList)
      return {
        awakeIdleMinutes,
        sleepMinutes,
        lockMinutes,
        totalMinutes: awakeIdleMinutes + sleepMinutes + lockMinutes,
      }
    }

    if (effPeriod === 'Daily' && !customBounds) {
      const cycleDate = getCycleDateForTimestamp(effDate.getTime(), cycleConfig)
      const dayBounds = getCycleBounds(cycleDate, cycleConfig)
      const tz = resolveEffectiveTimezone(cycleConfig.timezone)
      const totalHours = Math.max(1, Math.round((dayBounds.endEpochMs - dayBounds.startEpochMs) / (3600 * 1000)))

      const detailedForDay = allIdleSessions.filter(
        (is) => is.status !== 'Discarded' && !isSyntheticAggregate(is) && clipSessionToPeriod(is, dayBounds) !== null
      )
      const synthForDay = allIdleSessions.filter(
        (is) =>
          is.status !== 'Discarded' &&
          isSyntheticAggregate(is) &&
          (is.aggregateCycleDate || (is.startTime ? is.startTime.slice(0, 10) : '')) === cycleDate
      )

      // Basic Mode has daily_idle_aggregates only (no hourly idle_sessions)
      if (detailedForDay.length === 0 && synthForDay.length > 0) {
        const aggSecs = synthForDay.reduce((sum, s) => sum + (s.durationSeconds || 0), 0)
        const result = {
          status: 'unavailable_basic_hourly' as const,
          dailyAggregateSeconds: aggSecs,
          points: [],
        }
        this.inactivityTrendCache.set(cacheKey, result)
        return result
      }

      const points: Array<{
        day: string
        awakeIdleMinutes: number
        sleepMinutes: number
        lockMinutes: number
        totalMinutes: number
      }> = []
      for (let h = 0; h < totalHours; h++) {
        const slotStart = dayBounds.startEpochMs + h * 3600 * 1000
        const slotEnd = Math.min(dayBounds.endEpochMs, slotStart + 3600 * 1000)
        const slotBounds = { startEpochMs: slotStart, endEpochMs: slotEnd }
        const label = formatTimestampToCycleHourLabel(slotStart, { timeZone: tz, hour12: true })
        const slotIdle = detailedForDay
          .map((is) => clipSessionToPeriod(is, slotBounds))
          .filter((is): is is IdleSession => is !== null && is.durationSeconds > 0)
        const mins = computeBucketMinutes(slotIdle)
        points.push({ day: label, ...mins })
      }
      const hasAny = points.some((p) => p.totalMinutes > 0)
      const result = { status: (hasAny ? 'ready' : 'empty') as 'ready' | 'empty', points }
      this.inactivityTrendCache.set(cacheKey, result)
      return result
    }

    const bounds = customBounds || getPeriodCycleBounds(effPeriod, effDate, cycleConfig)
    const points = bounds.cycleDates.map((cycleDate) => {
      const dayBounds = getCycleBounds(cycleDate, cycleConfig)
      const dayIdle = allIdleSessions
        .filter((is) => is.status !== 'Discarded')
        .map((is) => {
          if (isSyntheticAggregate(is)) {
            const isDate = is.aggregateCycleDate || (is.startTime ? is.startTime.slice(0, 10) : '')
            return isDate === cycleDate ? is : null
          }
          return clipSessionToPeriod(is, dayBounds)
        })
        .filter((is): is is IdleSession => is !== null && is.durationSeconds > 0)
      const mins = computeBucketMinutes(dayIdle)
      const [y, m, d] = cycleDate.split('-').map(Number)
      const dayLabel =
        bounds.cycleDates.length > 7
          ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              timeZone: 'UTC',
            })
          : new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
              weekday: 'short',
              timeZone: 'UTC',
            })
      return { day: dayLabel, ...mins }
    })

    const hasAny = points.some((p) => p.totalMinutes > 0)
    const result = { status: (hasAny ? 'ready' : 'empty') as 'ready' | 'empty', points }
    this.inactivityTrendCache.set(cacheKey, result)
    return result
  }

  getTrendData(period?: Period, selectedDate?: Date): Array<{ day: string; apps: number; web: number; idle: number }> {
    const cycleConfig = getEffectiveCycleConfig()
    const allSessions = this.getSessions()
    const allIdleSessions = this.getIdleSessions()
    const effPeriod = period || 'Weekly'
    const effDate = selectedDate || new Date()

    if (effPeriod === 'Daily') {
      const cycleDate = getCycleDateForTimestamp(effDate.getTime(), cycleConfig)
      const dayBounds = getCycleBounds(cycleDate, cycleConfig)
      const tz = resolveEffectiveTimezone(cycleConfig.timezone)
      const totalHours = Math.max(1, Math.round((dayBounds.endEpochMs - dayBounds.startEpochMs) / (3600 * 1000)))

      const points: Array<{ day: string; apps: number; web: number; idle: number }> = []
      for (let h = 0; h < totalHours; h++) {
        const slotStart = dayBounds.startEpochMs + h * 3600 * 1000
        const slotEnd = Math.min(dayBounds.endEpochMs, slotStart + 3600 * 1000)
        const slotBounds = { startEpochMs: slotStart, endEpochMs: slotEnd }
        const label = formatTimestampToCycleHourLabel(slotStart, { timeZone: tz, hour12: true })

        const slotSessions = allSessions
          .map((s) => clipSessionToPeriod(s, slotBounds))
          .filter((s): s is ActivitySession => s !== null && s.durationSeconds > 0)
        const slotIdle = allIdleSessions
          .filter((is) => is.status !== 'Discarded')
          .map((is) => clipSessionToPeriod(is, slotBounds))
          .filter((is): is is IdleSession => is !== null && is.durationSeconds > 0)

        const appsMinutes = slotSessions
          .filter((s) => s.sourceType === 'app' || !s.domain)
          .reduce((sum, s) => sum + Math.round(s.durationSeconds / 60), 0)
        const webMinutes = slotSessions
          .filter((s) => s.sourceType === 'website' || Boolean(s.domain))
          .reduce((sum, s) => sum + Math.round(s.durationSeconds / 60), 0)
        const idleMinutes = calculateNonOverlappingIdleMinutes(slotIdle)

        points.push({
          day: label,
          apps: appsMinutes,
          web: webMinutes,
          idle: idleMinutes,
        })
      }
      return points
    }

    const bounds = getPeriodCycleBounds(effPeriod, effDate, cycleConfig)

    return bounds.cycleDates.map((cycleDate) => {
      const dayBounds = getCycleBounds(cycleDate, cycleConfig)
      const daySessions = getSessionsForDatePeriod(allSessions, new Date(`${cycleDate}T12:00:00`), 'Daily', cycleConfig)
      const dayIdle = allIdleSessions
        .filter((is) => is.status !== 'Discarded')
        .map((is) => {
          if (isSyntheticAggregate(is)) {
            const isDate = is.aggregateCycleDate || (is.startTime ? is.startTime.slice(0, 10) : '')
            return isDate === cycleDate ? is : null
          }
          return clipSessionToPeriod(is, dayBounds)
        })
        .filter((is): is is IdleSession => is !== null && is.durationSeconds > 0)

      const appsMinutes = daySessions
        .filter((s) => s.sourceType === 'app' || !s.domain)
        .reduce((sum, s) => sum + Math.round(s.durationSeconds / 60), 0)
      const webMinutes = daySessions
        .filter((s) => s.sourceType === 'website' || Boolean(s.domain))
        .reduce((sum, s) => sum + Math.round(s.durationSeconds / 60), 0)
      const idleMinutes = calculateNonOverlappingIdleMinutes(dayIdle)

      const [y, m, d] = cycleDate.split('-').map(Number)
      const dayLabel = effPeriod === 'Last 30 days'
        ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            timeZone: 'UTC',
          })
        : new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
            weekday: 'short',
            timeZone: 'UTC',
          })

      return {
        day: dayLabel,
        apps: appsMinutes,
        web: webMinutes,
        idle: idleMinutes,
      }
    })
  }

  getReportTrend(): Array<{ period: string; score: number; focus: number; category?: string }> {
    return mockReportTrend
  }

  getSummary(selectedDate: Date, period: Period): DailyActivitySummary {
    const cycleConfig = getEffectiveCycleConfig()
    const cycleDate = getCycleDateForTimestamp((selectedDate || new Date()).getTime(), cycleConfig)
    const studyResKey = dataModeService.isDemoMode() ? 'study-resources-demo' : 'study-resources'
    const studyResources = dataModeService.isDemoMode()
      ? DemoDataRegistry.getStudyResources()
      : getStoredItem<any[]>(studyResKey, [])
    const settingsKey = dataModeService.isDemoMode() ? 'settings-demo' : 'settings'
    const storedSettings = getStoredItem<Record<string, any>>(settingsKey, {})
    const baseFocusGoal = Math.max(15, Number(storedSettings.focusGoalMinutes) || 300)
    const continuousFocusTarget = Math.max(15, Number(storedSettings.continuousFocusTargetMinutes) || 90)
    const overrides = this.getClassificationOverrides()
    const enabledStudyKey = studyResources
      .filter((r) => r.isStudyEnabled && !r.deletedAt)
      .map((r) => r.name)
      .sort()
      .join('|')
    const overridesSig = Object.entries(overrides).sort().map(([k, v]) => `${k}=${v}`).join(',')
    const demoRev = dataModeService.isDemoMode() ? DemoDataRegistry.getRevision() : 0
    const cacheKey = `${dataModeService.getMode()}:${period}:${cycleDate}:${cycleConfig.resetTime}:${cycleConfig.timezone}:${cycleConfig.weekStartDay}:${this.getCacheStateSignature()}:${demoRev}:${enabledStudyKey}:${overridesSig}:${classificationHistoryService.getHistory().length}:${baseFocusGoal}:${continuousFocusTarget}`
    const cachedSummary = this.summaryCache.get(cacheKey)
    if (cachedSummary) {
      return cachedSummary
    }

    const allSessions = this.getSessions()
    const allIdleSessions = this.getIdleSessions()
    const rawSessions = getSessionsForDatePeriod(allSessions, selectedDate, period, cycleConfig)
    const dateIdleSessions = getIdleSessionsForDatePeriod(allIdleSessions, selectedDate, period, cycleConfig)

    const screenTime = calculateScreenTimeAccounting({
      sessions: rawSessions,
      idleSessions: dateIdleSessions,
      selectedDate,
      period,
      cycleConfig,
    })

    const timeline = generateEffectiveClassificationTimeline({
      sessions: rawSessions,
      idleSessions: dateIdleSessions,
      studyResources,
      overrides,
      selectedDate,
      period,
      cycleConfig,
    })

    let ambiguousSec = 0
    const categorySecondsMap: Record<string, number> = {}
    for (const iv of timeline.intervals) {
      if (iv.classification === 'Ambiguous') {
        ambiguousSec += iv.durationSeconds
        categorySecondsMap[AMBIGUOUS_CATEGORY] = (categorySecondsMap[AMBIGUOUS_CATEGORY] || 0) + iv.durationSeconds
      } else {
        const label = iv.isStudy ? 'Study' : iv.classification
        categorySecondsMap[label] = (categorySecondsMap[label] || 0) + iv.durationSeconds
      }
    }

    const totalMinutes = Math.round(timeline.activeAppSeconds / 60)
    const neutralSec = Math.max(0, timeline.categorySeconds.other - ambiguousSec)
    const rawBuckets = [
      { key: 'study', sec: timeline.categorySeconds.study },
      { key: 'productive', sec: timeline.categorySeconds.productive },
      { key: 'unproductive', sec: timeline.categorySeconds.unproductive },
      { key: 'neutral', sec: neutralSec },
      { key: 'ambiguous', sec: ambiguousSec },
    ]
    const bucketFloors = rawBuckets.map((b, idx) => {
      const exactMin = b.sec / 60
      const base = Math.floor(exactMin)
      return { idx, key: b.key, base, rem: exactMin - base, sec: b.sec }
    })
    let remMinutes = totalMinutes - bucketFloors.reduce((acc, b) => acc + b.base, 0)
    if (remMinutes > 0) {
      const ranked = [...bucketFloors].filter((b) => b.sec > 0).sort((a, b) => b.rem - a.rem || b.sec - a.sec || a.idx - b.idx)
      for (let i = 0; i < remMinutes && i < ranked.length; i++) {
        bucketFloors[ranked[i].idx].base += 1
      }
    } else if (remMinutes < 0) {
      const ranked = [...bucketFloors].filter((b) => b.base > 0).sort((a, b) => a.rem - b.rem || a.idx - b.idx)
      for (let i = 0; i < -remMinutes && i < ranked.length; i++) {
        bucketFloors[ranked[i].idx].base = Math.max(0, bucketFloors[ranked[i].idx].base - 1)
      }
    }
    const finalStudy = bucketFloors[0].base
    const finalProductive = bucketFloors[1].base
    const finalUnproductive = bucketFloors[2].base
    const finalNeutral = bucketFloors[3].base
    const finalAmbiguous = bucketFloors[4].base
    const focusedMinutes = finalStudy + finalProductive
    const score = totalMinutes > 0 ? Math.min(100, Math.round((focusedMinutes / totalMinutes) * 100)) : 0
    const finalIdleMinutes = screenTime.awakeIdleMinutes

    const categoryTotals: Record<string, number> = {}
    for (const [k, sec] of Object.entries(categorySecondsMap)) {
      const m = Math.round(sec / 60)
      if (m > 0) categoryTotals[k] = m
    }

    const sessions = reconcileActivitySessions(rawSessions)

    let runningPercent = 0
    const catEntries = Object.entries(categoryTotals)
    const distribution: CategoryShare[] = catEntries.map(([name, mins], idx) => {
      const scaledMins = mins
      let pct = totalMinutes > 0 ? Math.round((scaledMins / totalMinutes) * 100) : 0
      if (idx === catEntries.length - 1 && totalMinutes > 0) {
        pct = Math.max(0, 100 - runningPercent)
      } else {
        runningPercent += pct
      }
      return {
        name,
        minutes: scaledMins,
        value: pct,
        percentage: pct,
        color: getColorForCategory(name),
      }
    })

    const trendCycleDates = getPeriodCycleBounds(period === 'Daily' ? 'Weekly' : period, selectedDate, cycleConfig).cycleDates
    const cycleUsage = period === 'Daily'
      ? generateFullCycleDailyPoints({
          selectedDate,
          cycleConfig,
          sessions: sessions.filter((s) => !isSyntheticAggregate(s) && s.sourceType !== 'website' && !s.domain),
        })
      : trendCycleDates.map((cycleDate) => {
          const daySessions = getSessionsForDatePeriod(allSessions, new Date(`${cycleDate}T12:00:00`), 'Daily', cycleConfig)
            .filter((s) => s.sourceType !== 'website' && !s.domain)
          const daySec = daySessions.reduce((sum, s) => sum + Math.max(0, s.durationSeconds || 0), 0)
          const dayMins = Math.round(daySec / 60)
          const [y, m, d] = cycleDate.split('-').map(Number)
          const dayName = period === 'Weekly'
            ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
            : new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
          return {
            time: dayName,
            value: dayMins,
          }
        })

    const productivityList = [
      { name: 'Productive', value: score, minutes: finalProductive, color: 'var(--accent)' },
      { name: 'Unproductive', value: totalMinutes > 0 ? Math.max(0, Math.round((finalUnproductive / totalMinutes) * 100)) : 0, minutes: finalUnproductive, color: '#F5A65B' },
    ]
    if (finalAmbiguous > 0) {
      productivityList.push({
        name: 'Ambiguous',
        value: totalMinutes > 0 ? Math.round((finalAmbiguous / totalMinutes) * 100) : 0,
        minutes: finalAmbiguous,
        color: AMBIGUOUS_COLOR,
      })
    }
    if (finalNeutral > 0) {
      productivityList.push({
        name: 'Neutral',
        value: totalMinutes > 0 ? Math.round((finalNeutral / totalMinutes) * 100) : 0,
        minutes: finalNeutral,
        color: '#E6A653',
      })
    }

    const summaryResult: DailyActivitySummary = {
      date: getCycleDateForTimestamp(selectedDate.getTime(), cycleConfig),
      totalMinutes,
      studyMinutes: finalStudy,
      productiveMinutes: finalProductive,
      unproductiveMinutes: finalUnproductive,
      neutralMinutes: finalNeutral,
      ambiguousMinutes: finalAmbiguous,
      idleMinutes: finalIdleMinutes,
      productivityScore: score,
      focusGoalMinutes: period === 'Weekly' ? baseFocusGoal * 6 : period === 'Last 30 days' ? baseFocusGoal * 24 : baseFocusGoal,
      continuousFocusTargetMinutes: continuousFocusTarget,
      streakDays: 0,
      topApps: this.getTopApps(period, selectedDate),
      topDomains: [],
      distribution,
      usage: cycleUsage,
      productivity: productivityList,
      totalScreenTimeMinutes: screenTime.totalScreenTimeMinutes,
      activeAppMinutes: screenTime.activeAppMinutes,
      awakeIdleMinutes: screenTime.awakeIdleMinutes,
      otherAwakeMinutes: screenTime.otherAwakeMinutes,
      sleepLockedMinutes: screenTime.sleepLockedMinutes,
    }

    if (this.summaryCache.size > 64) this.summaryCache.clear()
    this.summaryCache.set(cacheKey, summaryResult)
    return summaryResult
  }
}

export const trackingService = new MockTrackingService()
