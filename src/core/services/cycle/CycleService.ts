import type { ICycleService } from '../contracts/ICycleService'
import type {
  CycleConfig,
  CycleConfiguration,
  CycleBounds,
  WeekBounds,
  CycleIntervalSlice,
  CycleShiftPreview,
  CycleShiftResult,
  WeekStartDay,
  GoalAchievementEvent,
} from '../../models'
import {
  getCycleDateForTimestamp,
  getCycleBounds,
  getAlignedWeekBounds,
  partitionIntervalAcrossCycles,
} from '../../utils/cycle'
import { calculateAuthoritativeStudyMetrics } from '../../utils/authoritativeStudyCalculation'
import { settingsService } from '../mock/mockSettingsService'
import { studyService } from '../mock/mockStudyService'
import { trackingService } from '../mock/mockTrackingService'
import { getStoredItem, setStoredItem } from '../../utils/storage'
import { dataModeService } from '../dataModeService'
import { storageAdapter } from '../storage/storageRegistry'

export class CycleService implements ICycleService {
  private static instance: CycleService | null = null
  private listeners: Set<() => void> = new Set()

  public static getInstance(): CycleService {
    if (!CycleService.instance) {
      CycleService.instance = new CycleService()
    }
    return CycleService.instance
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(): void {
    this.listeners.forEach((listener) => {
      try {
        listener()
      } catch (err) {
        console.error('[CycleService] Notification error:', err)
      }
    })
  }

  public async getActiveCycleConfig(): Promise<CycleConfig> {
    const settings = settingsService.getSettings()
    return {
      resetTime: settings.cycleResetTime || '00:00',
      timezone: settings.cycleTimezone || 'auto',
      weekStartDay: settings.weekStartDay || 'monday',
    }
  }

  public async getActiveCycleDate(): Promise<string> {
    const config = await this.getActiveCycleConfig()
    return getCycleDateForTimestamp(Date.now(), config)
  }

  public async getCycleBounds(cycleDate: string): Promise<CycleBounds> {
    const config = await this.getActiveCycleConfig()
    return getCycleBounds(cycleDate, config)
  }

  public async getAlignedWeekBounds(cycleDate: string): Promise<WeekBounds> {
    const config = await this.getActiveCycleConfig()
    return getAlignedWeekBounds(cycleDate, config)
  }

  public async getCycleDateForTimestamp(epochMs: number): Promise<string> {
    const config = await this.getActiveCycleConfig()
    return getCycleDateForTimestamp(epochMs, config)
  }

  public async partitionIntervalAcrossCycles(
    startTimeIso: string,
    endTimeIso: string
  ): Promise<CycleIntervalSlice[]> {
    const config = await this.getActiveCycleConfig()
    return partitionIntervalAcrossCycles(startTimeIso, endTimeIso, config)
  }

  private async getDurableGoalEvent(goalType: 'daily' | 'weekly', cycleDate: string): Promise<GoalAchievementEvent | undefined> {
    try {
      const durableEvents = await storageAdapter.query('goal_achievement_events')
      const match = durableEvents.find((e) => e && e.goalType === goalType && e.cycleDate === cycleDate)
      if (match) return match
    } catch {
      // Fallback to local cache if storage query is unavailable
    }
    const existingEvents = getStoredItem<GoalAchievementEvent[]>(dataModeService.isDemoMode() ? 'daybit-goal-achievements-demo' : 'daybit-goal-achievements', [])
    return existingEvents.find((e) => e && e.goalType === goalType && e.cycleDate === cycleDate)
  }

  private buildRevokeEvent(
    goalType: 'daily' | 'weekly',
    cycleDate: string,
    targetSeconds: number,
    userId: string,
    existing?: GoalAchievementEvent | null
  ): GoalAchievementEvent {
    const nowIso = new Date().toISOString()
    return {
      id: existing?.id ?? `gae_${goalType}_${cycleDate}`,
      userId,
      cycleDate,
      goalType,
      targetSeconds: existing?.targetSeconds ?? targetSeconds,
      achievedAt: existing?.achievedAt ?? nowIso,
      revokedAt: nowIso,
      celebrated: false,
    }
  }

  public async previewCycleShift(
    newResetTime: string,
    newTimezone?: string,
    newWeekStart?: WeekStartDay
  ): Promise<CycleShiftPreview> {
    const currentConfig = await this.getActiveCycleConfig()
    const targetConfig: CycleConfig = {
      resetTime: newResetTime,
      timezone: newTimezone ?? currentConfig.timezone,
      weekStartDay: newWeekStart ?? currentConfig.weekStartDay,
    }

    const now = Date.now()
    const nowDate = new Date(now)
    const currentCycleDate = getCycleDateForTimestamp(now, currentConfig)
    const newCycleDate = getCycleDateForTimestamp(now, targetConfig)

    const goals = studyService.getGoals()
    const trackingSessions = trackingService.getSessions()
    const studySessions = studyService.getSessions()
    const studyResources = studyService.getResources()
    const idleSessions = trackingService.getIdleSessions()
    const overrides = trackingService.getClassificationOverrides()

    const prevDailyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions,
      studyResources,
      idleSessions,
      overrides,
      cycleConfig: currentConfig,
      selectedDate: nowDate,
      period: 'Daily',
    })
    const prevWeeklyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions,
      studyResources,
      idleSessions,
      overrides,
      cycleConfig: currentConfig,
      selectedDate: nowDate,
      period: 'Weekly',
    })
    const newDailyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions,
      studyResources,
      idleSessions,
      overrides,
      cycleConfig: targetConfig,
      selectedDate: nowDate,
      period: 'Daily',
    })
    const newWeeklyMetrics = calculateAuthoritativeStudyMetrics({
      trackingSessions,
      studySessions,
      studyResources,
      idleSessions,
      overrides,
      cycleConfig: targetConfig,
      selectedDate: nowDate,
      period: 'Weekly',
    })

    const previousDailyStudySeconds = prevDailyMetrics.totalStudySeconds
    const previousWeeklyStudySeconds = prevWeeklyMetrics.totalStudySeconds
    const newDailySeconds = newDailyMetrics.totalStudySeconds
    const newWeeklySeconds = newWeeklyMetrics.totalStudySeconds

    const existingDaily = await this.getDurableGoalEvent('daily', newCycleDate)
    const existingWeekly = await this.getDurableGoalEvent('weekly', newCycleDate)
    const effectiveDailyTarget = (existingDaily && !existingDaily.revokedAt ? existingDaily.targetSeconds : undefined) ?? goals.dailyGoalSeconds
    const effectiveWeeklyTarget = (existingWeekly && !existingWeekly.revokedAt ? existingWeekly.targetSeconds : undefined) ?? goals.weeklyGoalSeconds

    const rebalancedSeconds = Math.abs(previousDailyStudySeconds - newDailySeconds)
    const willRevokeDailyGoal =
      effectiveDailyTarget > 0 &&
      previousDailyStudySeconds >= effectiveDailyTarget &&
      newDailySeconds < effectiveDailyTarget

    const willRevokeWeeklyGoal =
      effectiveWeeklyTarget > 0 &&
      previousWeeklyStudySeconds >= effectiveWeeklyTarget &&
      newWeeklySeconds < effectiveWeeklyTarget

    return {
      currentCycleDate,
      newCycleDate,
      rebalancedSeconds,
      previousDailyStudySeconds,
      newDailyStudySeconds: newDailySeconds,
      willRevokeDailyGoal,
      previousWeeklyStudySeconds,
      newWeeklyStudySeconds: newWeeklySeconds,
      willRevokeWeeklyGoal,
    }
  }

  public async applyCycleShiftImmediate(
    newResetTime: string,
    newTimezone?: string,
    newWeekStart?: WeekStartDay
  ): Promise<CycleShiftResult> {
    await settingsService.initialize()
    const currentSettings = settingsService.getSettings()
    const currentConfig = await this.getActiveCycleConfig()
    const newTz = newTimezone ?? currentConfig.timezone
    const newWeek = newWeekStart ?? currentConfig.weekStartDay

    const preview = await this.previewCycleShift(newResetTime, newTz, newWeek)
    const nextVer = (currentSettings.cycleConfigurationVersion || 1) + 1

    const nowIso = new Date().toISOString()
    const configRecord: CycleConfiguration = {
      id: `cfg_${Date.now()}`,
      userId: currentSettings.userId,
      deviceId: currentSettings.deviceId,
      configurationVersion: nextVer,
      resetTime: newResetTime,
      timezone: newTz,
      weekStartDay: newWeek,
      effectiveTimestamp: nowIso,
      createdAt: nowIso,
      syncStatus: 'pending_sync',
    }
    const settingsPatch = {
      updatedAt: nowIso,
      version: (currentSettings.version || 1) + 1,
      cycleResetTime: newResetTime,
      cycleTimezone: newTz,
      cycleConfigurationVersion: nextVer,
      weekStartDay: newWeek,
    }
    const currentGoals = studyService.getGoals()
    const committedRevocations: GoalAchievementEvent[] = []

    // Execute configuration, settings, and goal revocations inside ONE atomic backend transaction
    try {
      await storageAdapter.transaction(async (tx) => {
        await tx.insert('cycle_configurations', configRecord)

        const existingSettings = await tx.getById('tracking_settings', currentSettings.id)
        if (existingSettings) {
          await tx.update('tracking_settings', currentSettings.id, settingsPatch)
        } else {
          await tx.insert('tracking_settings', {
            ...currentSettings,
            ...settingsPatch,
          })
        }

        const cachedEvents = getStoredItem<GoalAchievementEvent[]>(dataModeService.isDemoMode() ? 'daybit-goal-achievements-demo' : 'daybit-goal-achievements', [])
        const processRevocation = async (goalType: 'daily' | 'weekly', targetSeconds: number) => {
          const id = `gae_${goalType}_${preview.newCycleDate}`
          const durExisting = await tx.getById('goal_achievement_events', id)
          if (durExisting?.revokedAt) {
            return
          }
          const cachedExisting = cachedEvents.find((e) => e && e.goalType === goalType && e.cycleDate === preview.newCycleDate)
          if (!durExisting && cachedExisting?.revokedAt) {
            return
          }
          const revokeEvent = this.buildRevokeEvent(
            goalType,
            preview.newCycleDate,
            targetSeconds,
            currentSettings.userId,
            durExisting ?? cachedExisting
          )
          if (durExisting) {
            await tx.update('goal_achievement_events', id, revokeEvent)
          } else {
            await tx.insert('goal_achievement_events', revokeEvent)
          }
          committedRevocations.push(revokeEvent)
        }

        if (preview.willRevokeDailyGoal) {
          await processRevocation('daily', currentGoals.dailyGoalSeconds)
        }
        if (preview.willRevokeWeeklyGoal) {
          await processRevocation('weekly', currentGoals.weeklyGoalSeconds)
        }
      })
    } catch (err) {
      console.error('[CycleService] Atomic cycle shift transaction failed:', err)
      return {
        success: false,
        appliedResetTime: currentSettings.cycleResetTime,
        appliedTimezone: currentSettings.cycleTimezone,
        appliedWeekStartDay: currentSettings.weekStartDay,
        version: currentSettings.cycleConfigurationVersion || 1,
        rebalancedSeconds: 0,
        recalculatedCycleDate: preview.currentCycleDate,
      }
    }

    // Publish in-memory and localStorage caches ONLY after durable transaction commit
    const storedConfigs = getStoredItem<unknown[]>(dataModeService.isDemoMode() ? 'cycle-configurations-demo' : 'cycle-configurations', [])
    setStoredItem(dataModeService.isDemoMode() ? 'cycle-configurations-demo' : 'cycle-configurations', [configRecord, ...storedConfigs])

    if (committedRevocations.length > 0) {
      const existingEvents = getStoredItem<GoalAchievementEvent[]>(dataModeService.isDemoMode() ? 'daybit-goal-achievements-demo' : 'daybit-goal-achievements', [])
      const revokedKeys = new Set(committedRevocations.map((r) => `${r.goalType}:${r.cycleDate}`))
      const nextEvents = [
        ...committedRevocations,
        ...existingEvents.filter((e) => !e || !revokedKeys.has(`${e.goalType}:${e.cycleDate}`)),
      ]
      setStoredItem(dataModeService.isDemoMode() ? 'daybit-goal-achievements-demo' : 'daybit-goal-achievements', nextEvents)
      committedRevocations.forEach((r) => {
        console.info(`[CycleService] Dynamic Goal Revocation: ${r.goalType} goal revoked for cycle ${r.cycleDate}`)
      })
    }

    settingsService.publishCommittedCycleSettings(settingsPatch)

    this.notify()

    return {
      success: true,
      appliedResetTime: newResetTime,
      appliedTimezone: newTz,
      appliedWeekStartDay: newWeek,
      version: nextVer,
      rebalancedSeconds: preview.rebalancedSeconds,
      recalculatedCycleDate: preview.newCycleDate,
    }
  }
}

export const cycleService = CycleService.getInstance()

