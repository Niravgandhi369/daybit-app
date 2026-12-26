import type { ClassificationType } from './classification.model'

export type IdleStatus = 'Confirmed' | 'Auto-detected' | 'Edited' | 'Discarded'

export type PassiveActivityMode = 'lecture' | 'reading' | 'presentation'

export interface PassiveActivityState {
  isActive: boolean
  mode: PassiveActivityMode
  label: string
  startedAt: string
  maxDurationMinutes: number
  studySessionId?: string | null
}

export type IdleModeResourceType = 'app' | 'domain'

export interface IdleModeResource {
  id: string
  type: IdleModeResourceType
  value: string
  addedAt: string
}

export interface CustomIdleMode {
  id: string
  name: string
  thresholdMinutes: number
  isEnabled: boolean
  description?: string
  resources: IdleModeResource[]
  isPreset?: boolean
  preferredFor?: string[]
  presetKey?: string
  createdAt: string
  updatedAt: string
}

export interface EffectiveIdleModeResolution {
  effectiveThresholdMinutes: number
  matchedMode: CustomIdleMode | null
  matchType: 'domain' | 'app' | 'global' | 'fallback' | 'general' | 'pending'
  matchedModeId?: string | null
  matchedModeName?: string | null
  matchedResourceValue?: string
  fallbackThresholdMinutes: number
  generalThresholdMinutes?: number
  hasConflict?: boolean
  recentRules?: Array<{ at: string; name: string; minutes: number }>
  conflictExplanation?: string
}

export const FACTORY_IDLE_MODES: readonly CustomIdleMode[] = Object.freeze([
  {
    id: 'preset_lecture',
    name: 'Watching a lecture',
    thresholdMinutes: 60,
    isEnabled: true,
    description: 'Video lessons, talks, tutorials',
    isPreset: true,
    presetKey: 'lecture',
    resources: [
      { id: 'res_yt', type: 'domain', value: 'youtube.com', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_coursera', type: 'domain', value: 'coursera.org', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_edx', type: 'domain', value: 'edx.org', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_khan', type: 'domain', value: 'khanacademy.org', addedAt: '2026-01-01T00:00:00.000Z' },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'preset_reading',
    name: 'Reading / studying',
    thresholdMinutes: 45,
    isEnabled: true,
    description: 'Textbooks, research papers, docs',
    isPreset: true,
    presetKey: 'reading',
    resources: [
      { id: 'res_wiki', type: 'domain', value: 'wikipedia.org', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_gdocs', type: 'domain', value: 'docs.google.com', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_chrome', type: 'app', value: 'Google Chrome', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_chrome_exe', type: 'app', value: 'chrome.exe', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_acrobat', type: 'app', value: 'AcroRd32.exe', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_kindle', type: 'app', value: 'Kindle.exe', addedAt: '2026-01-01T00:00:00.000Z' },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'preset_presentation',
    name: 'Presentation',
    thresholdMinutes: 30,
    isEnabled: true,
    description: 'Slideshows, meetings, demos',
    isPreset: true,
    presetKey: 'presentation',
    resources: [
      { id: 'res_ppt', type: 'app', value: 'POWERPNT.EXE', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_zoom', type: 'app', value: 'Zoom.exe', addedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'res_teams', type: 'app', value: 'Teams.exe', addedAt: '2026-01-01T00:00:00.000Z' },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
])

export interface IdleSession {
  id: string
  userId: string
  deviceId: string
  startTime: string
  endTime: string
  durationSeconds: number
  thresholdMinutes: number
  status: IdleStatus
  context?: string
  notes?: string
  classifiedAs?: ClassificationType
  source?: 'desktop_agent' | 'manual' | 'demo'
  isDemo?: boolean
  isSynthetic?: boolean
  aggregateCycleDate?: string
  syncStatus: 'local_only' | 'pending_sync' | 'synced'
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}
