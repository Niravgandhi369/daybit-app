import React, { createContext, useContext, useState, useEffect, useMemo } from 'react'
import type { TrackingSettings } from '../../core/models'
import { settingsService } from '../../core/services'

interface SettingsContextValue {
  settings: TrackingSettings
  updateSettings: (patch: Partial<TrackingSettings>) => Promise<TrackingSettings>
  updateSettingsAsync: (patch: Partial<TrackingSettings>) => Promise<TrackingSettings>
  isUpdating: boolean
  lastUpdateError: string | null
  resetAllData: () => void
  purgeAllData: () => Promise<void>
}

const SettingsContext = createContext<SettingsContextValue | null>(null)

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<TrackingSettings>(() => settingsService.getSettings())
  const [isUpdating, setIsUpdating] = useState<boolean>(false)
  const [lastUpdateError, setLastUpdateError] = useState<string | null>(null)

  useEffect(() => {
    return settingsService.subscribe(() => {
      setSettings(settingsService.getSettings())
    })
  }, [])

  const updateSettingsAsync = async (patch: Partial<TrackingSettings>): Promise<TrackingSettings> => {
    setIsUpdating(true)
    setLastUpdateError(null)
    try {
      const updated = await (settingsService as any).updateSettingsAsync(patch)
      setSettings(updated)
      return updated
    } catch (err: any) {
      const msg = err?.message || String(err)
      setLastUpdateError(msg)
      setSettings(settingsService.getSettings())
      throw err
    } finally {
      setIsUpdating(false)
    }
  }

  const updateSettings = async (patch: Partial<TrackingSettings>): Promise<TrackingSettings> => {
    return updateSettingsAsync(patch)
  }

  const resetAllData = () => {
    settingsService.resetData()
    setSettings(settingsService.getSettings())
  }

  const purgeAllData = async () => {
    if (settingsService.purgeAllData) {
      await settingsService.purgeAllData()
    } else {
      settingsService.resetData()
    }
    setSettings(settingsService.getSettings())
  }

  const value = useMemo(
    () => ({
      settings,
      updateSettings,
      updateSettingsAsync,
      isUpdating,
      lastUpdateError,
      resetAllData,
      purgeAllData,
    }),
    [settings, isUpdating, lastUpdateError],
  )

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error('useSettings must be used within a SettingsProvider')
  return ctx
}

