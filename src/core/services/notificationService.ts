import { desktopBridge } from '../desktop/desktopBridge'
import { dataModeService } from './dataModeService'
import { settingsService } from './mock/mockSettingsService'
import { storageAdapter } from './storage/storageRegistry'
import { getStoredItem, setStoredItem } from '../utils/storage'
import { InFlightDeduplicator } from '../utils/derivedSummaryCache'

export type NotificationEventType = 'study_goal' | 'study_streak'

export interface NotificationEventRecord {
  id: string
  eventKey: string
  eventType: NotificationEventType
  cycleDate: string | null
  title: string
  body: string
  deliveryStatus: 'pending' | 'delivered' | 'attempted_failed' | 'suppressed' | 'browser_delivered'
  createdAt: string
  deliveredAt: string | null
}

const STORAGE_KEY = 'daybit-notification-events-v1'
const STANDARD_STREAK_MILESTONES = new Set([3, 7, 14, 30, 60, 90, 100, 180, 365])

export function isDynamicStreakMilestone(streakDays: number): boolean {
  if (!Number.isFinite(streakDays) || streakDays < 3) return false
  if (STANDARD_STREAK_MILESTONES.has(streakDays)) return true
  if (streakDays >= 50 && streakDays % 50 === 0) return true
  return false
}

export class NotificationService {
  private static instance: NotificationService | null = null
  private inFlight = new InFlightDeduplicator<NotificationEventRecord | null>()
  private recordedKeys = new Set<string>()
  private hydrated = false
  private listeners: Array<(event: NotificationEventRecord) => void> = []

  public static getInstance(): NotificationService {
    if (!NotificationService.instance) {
      NotificationService.instance = new NotificationService()
    }
    return NotificationService.instance
  }

  constructor() {
    this.hydrateLocalKeys()
  }

  private hydrateLocalKeys(): void {
    try {
      const local = getStoredItem<NotificationEventRecord[]>(STORAGE_KEY, [])
      for (const ev of local) {
        if (ev?.eventKey) this.recordedKeys.add(ev.eventKey)
      }
    } catch { }
  }

  public async reloadFromStorage(): Promise<void> {
    this.recordedKeys.clear()
    this.hydrated = false
    this.hydrateLocalKeys()
    await this.initialize()
  }

  public async initialize(): Promise<void> {
    if (this.hydrated) return
    this.hydrated = true
    try {
      const rows = await storageAdapter.query('notification_events' as any).catch(() => [])
      if (Array.isArray(rows)) {
        for (const r of rows as NotificationEventRecord[]) {
          if (r?.eventKey) this.recordedKeys.add(r.eventKey)
        }
      }
    } catch { }
  }

  public subscribe(listener: (event: NotificationEventRecord) => void): () => void {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  private emitInApp(event: NotificationEventRecord): void {
    for (const l of this.listeners) {
      try {
        l(event)
      } catch { }
    }
  }

  public hasRecordedEventKey(eventKey: string): boolean {
    return this.recordedKeys.has(eventKey)
  }

  public async notifyStudyGoalAchieved(params: {
    cycleDate: string
    confirmedSeconds: number
    targetSeconds: number
    isInitialHydration?: boolean
  }): Promise<NotificationEventRecord | null> {
    if (params.isInitialHydration || dataModeService.isDemoMode()) return null
    if (params.targetSeconds <= 0 || params.confirmedSeconds < params.targetSeconds) return null

    const settings = settingsService.getSettings()
    if (settings.notificationsEnabled === false || settings.notifyGoalAchieved === false) {
      return null
    }

    const mins = Math.round(params.targetSeconds / 60)
    const targetLabel = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`
    return await this.dispatchUniqueEvent({
      eventKey: `study_goal:${params.cycleDate}`,
      eventType: 'study_goal',
      cycleDate: params.cycleDate,
      title: 'Daily Study Goal Reached',
      body: `You completed your ${targetLabel} confirmed Study target for ${params.cycleDate}.`,
      silent: settings.notificationSoundEnabled === false,
    })
  }

  public async notifyStreakMilestone(params: {
    cycleDate: string
    streakDays: number
    isInitialHydration?: boolean
  }): Promise<NotificationEventRecord | null> {
    if (params.isInitialHydration || dataModeService.isDemoMode()) return null
    if (!isDynamicStreakMilestone(params.streakDays)) return null

    const settings = settingsService.getSettings()
    if (settings.notificationsEnabled === false || settings.notifyStreakMilestones === false) {
      return null
    }

    return await this.dispatchUniqueEvent({
      eventKey: `study_streak:${params.streakDays}:${params.cycleDate}`,
      eventType: 'study_streak',
      cycleDate: params.cycleDate,
      title: `${params.streakDays}-Day Study Streak!`,
      body: `You reached a ${params.streakDays}-day confirmed Study streak.`,
      silent: settings.notificationSoundEnabled === false,
    })
  }

  private async dispatchUniqueEvent(input: {
    eventKey: string
    eventType: NotificationEventType
    cycleDate: string | null
    title: string
    body: string
    silent: boolean
  }): Promise<NotificationEventRecord | null> {
    if (this.recordedKeys.has(input.eventKey)) return null

    return await this.inFlight.run(input.eventKey, async () => {
      await this.initialize()
      if (this.recordedKeys.has(input.eventKey)) return null

      // Double-check persistent storage before creating/delivering
      const existingDb = await storageAdapter
        .query('notification_events' as any, { filter: { eventKey: { eq: input.eventKey } } as any })
        .catch(() => [])
      if (Array.isArray(existingDb) && existingDb.length > 0) {
        this.recordedKeys.add(input.eventKey)
        return null
      }

      const nowIso = new Date().toISOString()
      const record: NotificationEventRecord = {
        id: `notif_${input.eventKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        eventKey: input.eventKey,
        eventType: input.eventType,
        cycleDate: input.cycleDate,
        title: input.title,
        body: input.body,
        deliveryStatus: 'pending',
        createdAt: nowIso,
        deliveredAt: null,
      }

      this.recordedKeys.add(input.eventKey)

      if (desktopBridge.isRunningInDesktop()) {
        const res = await desktopBridge.notifySendNative(input.title, input.body, input.silent)
        record.deliveryStatus = res.delivered ? 'delivered' : 'attempted_failed'
        record.deliveredAt = res.delivered ? new Date().toISOString() : null
      } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(input.title, { body: input.body, silent: input.silent })
          record.deliveryStatus = 'browser_delivered'
          record.deliveredAt = new Date().toISOString()
        } catch {
          record.deliveryStatus = 'attempted_failed'
        }
      } else {
        record.deliveryStatus = 'suppressed'
      }

      const local = getStoredItem<NotificationEventRecord[]>(STORAGE_KEY, [])
      const nextLocal = [record, ...local.filter((e) => e.eventKey !== record.eventKey)].slice(0, 200)
      setStoredItem(STORAGE_KEY, nextLocal)

      await storageAdapter.insert('notification_events' as any, record as any).catch(() => {})
      this.emitInApp(record)
      return record
    })
  }
}

export const notificationService = NotificationService.getInstance()
