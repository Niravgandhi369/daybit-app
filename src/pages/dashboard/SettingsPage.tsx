import { useState, useMemo, useEffect, type ElementType } from 'react'
import {
  Activity,
  AlertTriangle,
  BellOff,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Download,
  EyeOff,
  Globe,
  Globe2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  TimerOff,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react'
import { PageIntro } from '../../components/layout'
import { Toggle, TimezoneSelect } from '../../components/ui'
import { useSettings } from '../../state'
import { soundService, ALARM_SOUND_OPTIONS, type AlarmSoundType } from '../../core/feedback'
import { cycleService, classificationService, type ClassificationItem } from '../../core/services'
import { dataModeService, type DataMode } from '../../core/services/dataModeService'
import { desktopBridge, type BackupInfo, type BackupValidationDetails, type WindowsAutoStartStatus } from '../../core/desktop/desktopBridge'
import { autoStartController } from '../../core/services/autoStartService'
import {
  browserBackupService,
  type BackupValidationResult,
} from '../../core/services/backup/browserBackupService'
import {
  getCycleBounds,
  getCycleDateForTimestamp,
  parse24To12,
  format12To24,
} from '../../core/utils/cycle'
import type { TrackingDetailLevel, WeekStartDay, CycleShiftPreview, ClassificationType } from '../../core/models'
import { CycleShiftModal } from '../../components/cycle/CycleShiftModal'
import { AboutDaybitCard } from '../../components/updater'
import { youtubeClassificationService } from '../../core/services/youtubeClassificationService'


function SettingRow({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: ElementType
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-2.5 sm:gap-3 border-b border-[var(--border)] py-3.5 sm:py-4 last:border-b-0">
      <div className="grid size-9 sm:size-10 shrink-0 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)]">
        <Icon className="size-4 sm:size-[18px]" />
      </div>
      <div className="min-w-0 flex-1 pr-1">
        <div className="text-xs sm:text-sm font-semibold text-[var(--text)]">{title}</div>
        <div className="text-[11px] sm:text-xs leading-4 sm:leading-5 text-[var(--muted)]">{description}</div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function SettingsPage() {
  const { settings, updateSettings, resetAllData, purgeAllData } = useSettings()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteSuccess, setDeleteSuccess] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isTrackerPaused, setIsTrackerPaused] = useState(() => Boolean(settings.isPaused))
  const [isPauseUpdating, setIsPauseUpdating] = useState(false)
  const [pauseError, setPauseError] = useState<string | null>(null)
  const [addExclusionOpen, setAddExclusionOpen] = useState(false)
  const [newExclusionInput, setNewExclusionInput] = useState('')
  const [soundEnabled, setSoundEnabled] = useState(() => soundService.isSoundEnabled())
  const [dataMode, setDataMode] = useState<DataMode>(() => dataModeService.getMode())
  const [consentModalOpen, setConsentModalOpen] = useState(false)
  const [pendingConsentCategory, setPendingConsentCategory] = useState<'app' | 'website' | 'idle' | 'all'>('app')
  const [consentError, setConsentError] = useState<string | null>(null)
  const [isConsentUpdating, setIsConsentUpdating] = useState<boolean>(false)
  const [ytSettings, setYtSettings] = useState(() => youtubeClassificationService.getSettings())

  useEffect(() => {
    return youtubeClassificationService.subscribe(() => {
      setYtSettings(youtubeClassificationService.getSettings())
    })
  }, [])

  useEffect(() => {
    return dataModeService.subscribe((m) => setDataMode(m))
  }, [])

  useEffect(() => {
    if (typeof settings.isPaused === 'boolean') {
      setIsTrackerPaused(settings.isPaused)
    }
  }, [settings.isPaused])

  useEffect(() => {
    let active = true
    const checkTrackerStatus = async () => {
      if (desktopBridge.isRunningInDesktop()) {
        const st = await desktopBridge.getTrackerStatus()
        if (active && st) {
          setIsTrackerPaused(st.isPaused)
          setStorageExhausted(st.isStorageExhausted)
        }
      }
    }
    checkTrackerStatus()
    const timer = setInterval(checkTrackerStatus, 10000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])

  const [autoStartStatus, setAutoStartStatus] = useState<WindowsAutoStartStatus | null>(null)
  const [autoStartBusy, setAutoStartBusy] = useState(false)
  const [autoStartError, setAutoStartError] = useState<string | null>(null)

  const refreshAutoStartStatus = async () => {
    try {
      const st = await autoStartController.getStatus()
      setAutoStartStatus(st)
    } catch {
      // Keep previous status if probe fails
    }
  }

  useEffect(() => {
    refreshAutoStartStatus()
  }, [])

  const handleToggleAutoStart = async (nextEnabled: boolean) => {
    if (autoStartBusy) return
    setAutoStartBusy(true)
    setAutoStartError(null)
    try {
      const updated = await autoStartController.setEnabled(nextEnabled)
      setAutoStartStatus(updated)
    } catch (err: any) {
      setAutoStartError(err?.message || 'Failed to update Windows Auto-Start registration.')
      await refreshAutoStartStatus()
    } finally {
      setAutoStartBusy(false)
    }
  }

  const handleTogglePause = async () => {
    setIsPauseUpdating(true)
    setPauseError(null)
    const targetPaused = !isTrackerPaused
    try {
      if (desktopBridge.isRunningInDesktop()) {
        if (targetPaused) {
          const ok = await desktopBridge.pauseTracker()
          if (!ok) throw new Error('Native tracking engine failed to record pause state')
        } else {
          const ok = await desktopBridge.resumeTracker()
          if (!ok) throw new Error('Native tracking engine failed to record resume state')
        }
      }
      await updateSettings({ isPaused: targetPaused })
      setIsTrackerPaused(targetPaused)
    } catch (err: any) {
      console.error('Failed to toggle tracking pause:', err)
      setPauseError(err?.message || 'Failed to update tracking pause state')
      if (desktopBridge.isRunningInDesktop()) {
        const st = await desktopBridge.getTrackerStatus()
        if (st) {
          setIsTrackerPaused(st.isPaused)
        }
      }
    } finally {
      setIsPauseUpdating(false)
    }
  }

  const handleToggleTracking = async () => {
    if (!settings.appTrackingEnabled) {
      if (settings.appConsent !== 'granted') {
        setPendingConsentCategory('app')
        setConsentModalOpen(true)
        return
      }
      setIsConsentUpdating(true)
      setConsentError(null)
      try {
        await updateSettings({ appTrackingEnabled: true })
      } catch (err: any) {
        setConsentError(err?.message || 'Failed to enable application tracking.')
      } finally {
        setIsConsentUpdating(false)
      }
    } else {
      setIsConsentUpdating(true)
      setConsentError(null)
      try {
        await updateSettings({
          appConsent: 'revoked',
          appTrackingEnabled: false,
        })
      } catch (err: any) {
        setConsentError(err?.message || 'Failed to persist application tracking revocation.')
      } finally {
        setIsConsentUpdating(false)
      }
    }
  }

  const handleGrantConsent = async () => {
    setIsConsentUpdating(true)
    setConsentError(null)
    try {
      if (pendingConsentCategory === 'idle') {
        await updateSettings({
          idleConsent: 'granted',
          idleDetectionEnabled: true,
        })
      } else if (pendingConsentCategory === 'website') {
        await updateSettings({
          websiteConsent: 'granted',
          websiteTrackingEnabled: true,
        })
      } else if (pendingConsentCategory === 'all') {
        await updateSettings({
          appConsent: 'granted',
          websiteConsent: 'granted',
          idleConsent: 'granted',
          appTrackingEnabled: true,
          websiteTrackingEnabled: true,
          idleDetectionEnabled: true,
        })
      } else {
        await updateSettings({
          appConsent: 'granted',
          appTrackingEnabled: true,
        })
      }
      setConsentModalOpen(false)
    } catch (err: any) {
      setConsentError(err?.message || 'Consent persistence failed. Tracking remains disabled.')
    } finally {
      setIsConsentUpdating(false)
    }
  }

  const handleToggleIdle = async () => {
    if (!settings.idleDetectionEnabled) {
      if (settings.idleConsent !== 'granted') {
        setPendingConsentCategory('idle')
        setConsentModalOpen(true)
        return
      }
      setIsConsentUpdating(true)
      setConsentError(null)
      try {
        await updateSettings({ idleDetectionEnabled: true })
      } catch (err: any) {
        setConsentError(err?.message || 'Failed to enable idle detection.')
      } finally {
        setIsConsentUpdating(false)
      }
    } else {
      setIsConsentUpdating(true)
      setConsentError(null)
      try {
        await updateSettings({ idleConsent: 'revoked', idleDetectionEnabled: false })
      } catch (err: any) {
        setConsentError(err?.message || 'Failed to persist idle detection revocation.')
      } finally {
        setIsConsentUpdating(false)
      }
    }
  }

  // Cycle reset settings state (D-01, D-04, D-07, D-14)
  const [resetTimeInput, setResetTimeInput] = useState(settings.cycleResetTime || '00:00')
  const initial12 = useMemo(() => parse24To12(settings.cycleResetTime || '00:00'), [settings.cycleResetTime])
  const [pickerHour, setPickerHour] = useState<string>(String(initial12.hour12))
  const [pickerMinute, setPickerMinute] = useState<string>(String(initial12.minute).padStart(2, '0'))
  const [pickerPeriod, setPickerPeriod] = useState<'AM' | 'PM'>(initial12.period)

  const [timezoneInput, setTimezoneInput] = useState(settings.cycleTimezone || 'auto')
  const [weekStartInput, setWeekStartInput] = useState<WeekStartDay>(settings.weekStartDay || 'monday')
  const [shiftModalOpen, setShiftModalOpen] = useState(false)
  const [shiftPreview, setShiftPreview] = useState<CycleShiftPreview | null>(null)
  const [isShifting, setIsShifting] = useState(false)
  const [shiftSuccessToast, setShiftSuccessToast] = useState<string | null>(null)

  // Ambiguous activity grouping state (Phase 6)
  const [classificationItems, setClassificationItems] = useState<ClassificationItem[]>(() =>
    classificationService.getItems()
  )
  const [ambiguousSearchQuery, setAmbiguousSearchQuery] = useState('')
  const [addAmbiguousOpen, setAddAmbiguousOpen] = useState(false)
  const [customAmbiguousInput, setCustomAmbiguousInput] = useState('')

  useEffect(() => {
    return classificationService.subscribe(() => {
      setClassificationItems(classificationService.getItems())
    })
  }, [])

  const ambiguousItems = useMemo(() => {
    return classificationItems.filter((i) => i.category === 'Ambiguous')
  }, [classificationItems])

  const searchCandidates = useMemo(() => {
    if (!ambiguousSearchQuery.trim()) return []
    const q = ambiguousSearchQuery.toLowerCase().trim()
    return classificationItems
      .filter((i) => i.category !== 'Ambiguous' && i.name.toLowerCase().includes(q))
      .slice(0, 5)
  }, [classificationItems, ambiguousSearchQuery])

  // Database & Backups state (Phase 7.3 & Browser Backup System)
  const isDesktop = desktopBridge.isRunningInDesktop()

  const [isExporting, setIsExporting] = useState(false)
  const [exportResult, setExportResult] = useState<BackupInfo | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [storageExhausted, setStorageExhausted] = useState(false)

  // Browser JSON Backup Restore State
  const [restoreFile, setRestoreFile] = useState<File | null>(null)
  const [validationResult, setValidationResult] = useState<BackupValidationResult | null>(null)
  const [isValidating, setIsValidating] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [isRestoring, setIsRestoring] = useState(false)
  const [restoreSuccess, setRestoreSuccess] = useState<{
    restoredRecords: number
    storeCounts: Record<string, number>
  } | null>(null)
  const [restoreError, setRestoreError] = useState<string | null>(null)

  // Desktop SQLite Snapshot Restore State
  const [desktopRestoreOpen, setDesktopRestoreOpen] = useState(false)
  const [availableBackups, setAvailableBackups] = useState<BackupInfo[]>([])
  const [isLoadingBackups, setIsLoadingBackups] = useState(false)
  const [selectedBackupPath, setSelectedBackupPath] = useState<string>('')
  const [customPathInput, setCustomPathInput] = useState<string>('')
  const [desktopValidationResult, setDesktopValidationResult] = useState<BackupValidationDetails | null>(null)
  const [isDesktopValidating, setIsDesktopValidating] = useState(false)
  const [desktopValidationError, setDesktopValidationError] = useState<string | null>(null)
  const [confirmDesktopRestore, setConfirmDesktopRestore] = useState(false)
  const [isDesktopRestoring, setIsDesktopRestoring] = useState(false)
  const [desktopRestoreSuccess, setDesktopRestoreSuccess] = useState<BackupInfo | null>(null)
  const [desktopRestoreError, setDesktopRestoreError] = useState<string | null>(null)

  const handleLoadAvailableBackups = async () => {
    if (!isDesktop) return
    setIsLoadingBackups(true)
    try {
      const backups = await desktopBridge.listBackups()
      setAvailableBackups(backups)
    } catch (err) {
      console.warn('Failed to list desktop backups:', err)
    } finally {
      setIsLoadingBackups(false)
    }
  }

  const handleSelectDesktopBackup = async (path: string) => {
    setSelectedBackupPath(path)
    setCustomPathInput(path)
    setDesktopValidationError(null)
    setDesktopValidationResult(null)
    setDesktopRestoreSuccess(null)
    setDesktopRestoreError(null)
    setConfirmDesktopRestore(false)
    if (!path.trim()) return

    setIsDesktopValidating(true)
    try {
      const result = await desktopBridge.validateBackup(path.trim())
      if (result.isValid) {
        setDesktopValidationResult(result)
      } else {
        setDesktopValidationError(result.error || 'Invalid database snapshot file')
      }
    } catch (err) {
      setDesktopValidationError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsDesktopValidating(false)
    }
  }

  const handlePickDesktopBackupFile = async () => {
    try {
      const picked = await desktopBridge.pickBackupFile()
      if (picked) {
        await handleSelectDesktopBackup(picked)
      }
    } catch (err) {
      console.warn('Failed to pick file dialog:', err)
    }
  }

  const handleExecuteDesktopRestore = async () => {
    if (!selectedBackupPath.trim() || !desktopValidationResult?.isValid || isDesktopRestoring) return
    setIsDesktopRestoring(true)
    setDesktopRestoreError(null)
    setDesktopRestoreSuccess(null)
    try {
      const info = await desktopBridge.restoreBackup(selectedBackupPath.trim())
      setDesktopRestoreSuccess(info)
      setConfirmDesktopRestore(false)
    } catch (err) {
      setDesktopRestoreError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsDesktopRestoring(false)
    }
  }



  const handleExportDatabase = async () => {
    setIsExporting(true)
    setExportError(null)
    setExportResult(null)
    try {
      const res = await desktopBridge.exportDatabase()
      setExportResult(res)
    } catch (err: unknown) {
      setExportError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsExporting(false)
    }
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setRestoreFile(file)
    setValidationError(null)
    setValidationResult(null)
    setRestoreSuccess(null)
    setRestoreError(null)
    setConfirmRestore(false)
    setIsValidating(true)

    const reader = new FileReader()
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string
        const result = browserBackupService.validateBackup(text)
        if (result.isValid) {
          setValidationResult(result)
        } else {
          setValidationError(result.error || 'Invalid backup file structure.')
        }
      } catch (err: unknown) {
        setValidationError(err instanceof Error ? err.message : String(err))
      } finally {
        setIsValidating(false)
      }
    }
    reader.onerror = () => {
      setValidationError('Failed to read selected file.')
      setIsValidating(false)
    }
    reader.readAsText(file)
  }

  const handleExecuteRestore = async () => {
    if (!validationResult?.parsedPayload) return
    setIsRestoring(true)
    setRestoreError(null)
    setRestoreSuccess(null)
    try {
      const res = await browserBackupService.restoreBrowserBackup(validationResult.parsedPayload)
      setRestoreSuccess({
        restoredRecords: res.restoredRecords,
        storeCounts: res.storeCounts,
      })
      setRestoreFile(null)
      setValidationResult(null)
      setConfirmRestore(false)
    } catch (err: unknown) {
      setRestoreError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsRestoring(false)
    }
  }

  const handleManualAddAmbiguous = (e: React.FormEvent) => {
    e.preventDefault()
    if (!customAmbiguousInput.trim()) return
    classificationService.markAmbiguous(customAmbiguousInput.trim())
    setCustomAmbiguousInput('')
    setAddAmbiguousOpen(false)
  }

  useEffect(() => {
    const t24 = settings.cycleResetTime || '00:00'
    setResetTimeInput(t24)
    const parsed = parse24To12(t24)
    setPickerHour(String(parsed.hour12))
    setPickerMinute(String(parsed.minute).padStart(2, '0'))
    setPickerPeriod(parsed.period)
  }, [settings.cycleResetTime])

  const handleHourChange = (val: string) => {
    if (val === '') {
      setPickerHour('')
      return
    }
    const clean = val.replace(/\D/g, '')
    if (clean === '') {
      setPickerHour('')
      return
    }
    const num = parseInt(clean, 10)
    if (isNaN(num)) return
    const clamped = Math.max(1, Math.min(12, num))
    setPickerHour(String(clamped))
    const m = parseInt(pickerMinute, 10)
    const safeM = isNaN(m) ? 0 : Math.max(0, Math.min(59, m))
    setResetTimeInput(format12To24(clamped, safeM, pickerPeriod))
  }

  const handleHourBlur = () => {
    const num = parseInt(pickerHour, 10)
    const finalH = isNaN(num) || num < 1 || num > 12 ? 12 : num
    setPickerHour(String(finalH))
    const m = parseInt(pickerMinute, 10)
    const safeM = isNaN(m) ? 0 : Math.max(0, Math.min(59, m))
    setResetTimeInput(format12To24(finalH, safeM, pickerPeriod))
  }

  const handleHourKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      incrementHour()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      decrementHour()
    }
  }

  const handleMinuteChange = (val: string) => {
    if (val === '') {
      setPickerMinute('')
      return
    }
    const clean = val.replace(/\D/g, '')
    if (clean === '') {
      setPickerMinute('')
      return
    }
    const num = parseInt(clean, 10)
    if (isNaN(num)) return
    const clamped = Math.max(0, Math.min(59, num))
    setPickerMinute(clean.length > 2 ? String(clamped).slice(0, 2) : clean)
    const h = parseInt(pickerHour, 10)
    const safeH = isNaN(h) ? 12 : Math.max(1, Math.min(12, h))
    setResetTimeInput(format12To24(safeH, clamped, pickerPeriod))
  }

  const handleMinuteBlur = () => {
    const num = parseInt(pickerMinute, 10)
    const finalM = isNaN(num) || num < 0 || num > 59 ? 0 : num
    setPickerMinute(String(finalM).padStart(2, '0'))
    const h = parseInt(pickerHour, 10)
    const safeH = isNaN(h) ? 12 : Math.max(1, Math.min(12, h))
    setResetTimeInput(format12To24(safeH, finalM, pickerPeriod))
  }

  const handleMinuteKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      incrementMinute()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      decrementMinute()
    }
  }

  const incrementHour = () => {
    const cur = parseInt(pickerHour, 10)
    const h = isNaN(cur) ? 12 : cur
    const next = h >= 12 ? 1 : h + 1
    setPickerHour(String(next))
    const m = parseInt(pickerMinute, 10)
    const safeM = isNaN(m) ? 0 : Math.max(0, Math.min(59, m))
    setResetTimeInput(format12To24(next, safeM, pickerPeriod))
  }

  const decrementHour = () => {
    const cur = parseInt(pickerHour, 10)
    const h = isNaN(cur) ? 12 : cur
    const next = h <= 1 ? 12 : h - 1
    setPickerHour(String(next))
    const m = parseInt(pickerMinute, 10)
    const safeM = isNaN(m) ? 0 : Math.max(0, Math.min(59, m))
    setResetTimeInput(format12To24(next, safeM, pickerPeriod))
  }

  const incrementMinute = () => {
    const cur = parseInt(pickerMinute, 10)
    const m = isNaN(cur) ? 0 : cur
    const next = m >= 59 ? 0 : m + 1
    setPickerMinute(String(next).padStart(2, '0'))
    const h = parseInt(pickerHour, 10)
    const safeH = isNaN(h) ? 12 : Math.max(1, Math.min(12, h))
    setResetTimeInput(format12To24(safeH, next, pickerPeriod))
  }

  const decrementMinute = () => {
    const cur = parseInt(pickerMinute, 10)
    const m = isNaN(cur) ? 0 : cur
    const next = m <= 0 ? 59 : m - 1
    setPickerMinute(String(next).padStart(2, '0'))
    const h = parseInt(pickerHour, 10)
    const safeH = isNaN(h) ? 12 : Math.max(1, Math.min(12, h))
    setResetTimeInput(format12To24(safeH, next, pickerPeriod))
  }

  const handlePeriodChange = (newPeriod: 'AM' | 'PM') => {
    setPickerPeriod(newPeriod)
    const h = parseInt(pickerHour, 10)
    const safeH = isNaN(h) ? 12 : Math.max(1, Math.min(12, h))
    const m = parseInt(pickerMinute, 10)
    const safeM = isNaN(m) ? 0 : Math.max(0, Math.min(59, m))
    setResetTimeInput(format12To24(safeH, safeM, newPeriod))
  }

  const applyPreset = (presetVal: string) => {
    setResetTimeInput(presetVal)
    const parsed = parse24To12(presetVal)
    setPickerHour(String(parsed.hour12))
    setPickerMinute(String(parsed.minute).padStart(2, '0'))
    setPickerPeriod(parsed.period)
  }

  const handleCancelCycleChanges = () => {
    const orig = settings.cycleResetTime || '00:00'
    setResetTimeInput(orig)
    const parsed = parse24To12(orig)
    setPickerHour(String(parsed.hour12))
    setPickerMinute(String(parsed.minute).padStart(2, '0'))
    setPickerPeriod(parsed.period)
    setTimezoneInput(settings.cycleTimezone || 'auto')
    setWeekStartInput(settings.weekStartDay || 'monday')
  }

  const isCycleConfigDirty =
    resetTimeInput !== (settings.cycleResetTime || '00:00') ||
    timezoneInput !== (settings.cycleTimezone || 'auto') ||
    weekStartInput !== (settings.weekStartDay || 'monday')

  const liveCycleBounds = useMemo(() => {
    try {
      const cfg = { resetTime: resetTimeInput, timezone: timezoneInput, weekStartDay: weekStartInput }
      const cycleDate = getCycleDateForTimestamp(Date.now(), cfg)
      return getCycleBounds(cycleDate, cfg)
    } catch {
      return null
    }
  }, [resetTimeInput, timezoneInput, weekStartInput])

  const handleOpenShiftConfirmation = async () => {
    try {
      const preview = await cycleService.previewCycleShift(resetTimeInput, timezoneInput, weekStartInput)
      setShiftPreview(preview)
      setShiftModalOpen(true)
    } catch (err) {
      console.error('Failed to generate cycle shift preview:', err)
    }
  }

  const handleConfirmShift = async () => {
    setIsShifting(true)
    try {
      const result = await cycleService.applyCycleShiftImmediate(resetTimeInput, timezoneInput, weekStartInput)
      updateSettings({
        cycleResetTime: result.appliedResetTime,
        cycleTimezone: result.appliedTimezone,
        weekStartDay: result.appliedWeekStartDay,
        cycleConfigurationVersion: result.version,
      })
      setShiftModalOpen(false)
      setShiftSuccessToast(`Tracking cycle updated to ${result.appliedResetTime} (${result.recalculatedCycleDate})`)
      setTimeout(() => setShiftSuccessToast(null), 4000)
    } catch (err) {
      console.error('Failed to apply cycle shift:', err)
    } finally {
      setIsShifting(false)
    }
  }

  const allExclusions = [
    ...settings.excludedApps.map((name) => ({ name, type: 'app' })),
    ...settings.excludedDomains.map((name) => ({ name, type: 'domain' })),
  ]

  const removeExclusion = (item: { name: string; type: string }) => {
    if (item.type === 'app') {
      updateSettings({
        excludedApps: settings.excludedApps.filter((a) => a !== item.name),
      })
    } else {
      updateSettings({
        excludedDomains: settings.excludedDomains.filter((d) => d !== item.name),
      })
    }
  }

  const handleAddExclusion = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newExclusionInput.trim()) return
    const val = newExclusionInput.trim()
    const isDomain = val.includes('.') || val.includes('/')
    if (isDomain) {
      const cleanDomain = val.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
      if (!settings.excludedDomains.includes(cleanDomain)) {
        updateSettings({ excludedDomains: [...settings.excludedDomains, cleanDomain] })
      }
    } else {
      if (!settings.excludedApps.includes(val)) {
        updateSettings({ excludedApps: [...settings.excludedApps, val] })
      }
    }
    setNewExclusionInput('')
    setAddExclusionOpen(false)
  }

  const handleDeleteAllData = async () => {
    setIsDeleting(true)
    setDeleteError(null)
    try {
      if (purgeAllData) {
        await purgeAllData()
      } else if (desktopBridge.isRunningInDesktop()) {
        const res = await desktopBridge.purgeAllUserData()
        if (!res) throw new Error('Native database purge command failed')
        resetAllData()
      } else {
        resetAllData()
      }
      setIsTrackerPaused(false)
      setConfirmDelete(false)
      setDeleteSuccess(true)
      setTimeout(() => setDeleteSuccess(false), 4000)
    } catch (err) {
      console.error('Failed to purge local data:', err)
      setDeleteError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsDeleting(false)
    }
  }

  const detailLevels: { key: TrackingDetailLevel; label: string; desc: string }[] = [
    { key: 'basic', label: 'Basic', desc: 'Aggregated totals only · Maximum privacy' },
    { key: 'detailed', label: 'Detailed', desc: 'Individual session timeline with active windows' },
  ]

  return (
    <>
      <PageIntro
        eyebrow="Preferences & privacy"
        title="Control how Daybit works for you"
        description="Manage appearance, tracking permissions, exclusions, and your local data. Your activity never leaves this device."
      />

      {consentError && !consentModalOpen && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-xs font-semibold text-red-400 animate-fade-in">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-red-400" />
            <span>{consentError}</span>
          </div>
          <button
            type="button"
            onClick={() => setConsentError(null)}
            className="text-red-400 hover:text-red-300"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      {deleteSuccess && (
        <div className="mb-4 flex items-center gap-2 rounded-2xl border border-[var(--positive)]/30 bg-[var(--positive)]/10 p-4 text-xs font-semibold text-[var(--positive)]">
          <Check className="size-4" />
          <span>All local activity, reports, study records, and preferences have been cleared from local storage.</span>
        </div>
      )}

      {deleteError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-xs font-semibold text-red-400 animate-fade-in">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-red-400" />
            <span>Purge failed: {deleteError}</span>
          </div>
          <button
            type="button"
            onClick={() => setDeleteError(null)}
            className="text-red-400 hover:text-red-300"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      {shiftSuccessToast && (
        <div className="mb-4 flex items-center gap-2 rounded-2xl border border-[var(--positive)]/30 bg-[var(--positive)]/10 p-4 text-xs font-semibold text-[var(--positive)] animate-fade-in">
          <Check className="size-4" />
          <span>{shiftSuccessToast}</span>
        </div>
      )}

      <section className="space-y-4 min-w-0 max-w-full">
        <div className="card p-4 sm:p-6">
          <div className="section-title">Tracking permissions</div>
          <div className="mt-1 text-xs text-[var(--muted)]">Choose what Daybit is allowed to monitor on this device</div>
          <div className="mt-3">
            <SettingRow
              icon={Pause}
              title="Pause activity tracking"
              description={
                isTrackerPaused
                  ? "Tracking is currently PAUSED. Background polling and recording are halted."
                  : "Temporarily pause activity tracking without revoking permissions"
              }
            >
              <Toggle
                checked={isTrackerPaused}
                onChange={handleTogglePause}
                disabled={isPauseUpdating || (!settings.appTrackingEnabled && !settings.idleDetectionEnabled)}
                label="Pause activity tracking"
              />
            </SettingRow>
            {pauseError && (
              <div className="mt-1 mb-2 rounded-lg bg-red-500/10 p-2 text-xs font-medium text-red-500">
                {pauseError}
              </div>
            )}
            <SettingRow icon={Activity} title="Desktop application tracking" description="Track foreground desktop windows and applications (stored in local SQLite daybit.db)">
              <Toggle
                checked={settings.appTrackingEnabled}
                onChange={handleToggleTracking}
                label="Desktop application tracking"
              />
            </SettingRow>
            <SettingRow icon={TimerOff} title="Desktop idle detection" description="Detect breaks after no keyboard or mouse input (stored in local SQLite daybit.db)">
              <Toggle
                checked={settings.idleDetectionEnabled}
                onChange={handleToggleIdle}
                label="Desktop idle detection"
              />
            </SettingRow>
            <div className="my-2 rounded-xl border border-[var(--border)] bg-[var(--hover)] p-3 text-[11px] text-[var(--muted)]">
              <span className="font-semibold text-[var(--text)]">Browser Website Tracking:</span> Independently governed by the Daybit Browser Extension popup (persisted in local browser storage via IndexedDB and chrome.storage.local).
            </div>

            {/* YouTube Smart Classification Affirmative Consent & Control */}
            <div className="my-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="grid size-9 place-items-center rounded-xl bg-red-500/15 text-red-500 shrink-0">
                    <Play className="size-4 fill-current" />
                  </div>
                  <div>
                    <div className="text-xs sm:text-sm font-semibold text-[var(--text)]">YouTube Smart Classification</div>
                    <div className="text-[11px] sm:text-xs text-[var(--muted)]">Classify educational videos, playlists, and channels into Study screen time</div>
                  </div>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${ytSettings.consent === 'granted' && ytSettings.enabled
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/20'
                  : ytSettings.consent === 'denied'
                    ? 'bg-red-500/15 text-red-400 border-red-500/20'
                    : 'bg-amber-500/15 text-amber-400 border-amber-500/20'
                  }`}>
                  {ytSettings.consent === 'granted' && ytSettings.enabled
                    ? 'Active · Consent Granted'
                    : ytSettings.consent === 'denied'
                      ? 'Consent Denied · Fail-Closed'
                      : 'Consent Required'}
                </span>
              </div>

              {youtubeClassificationService.consentError && <p role="alert">{youtubeClassificationService.consentError}</p>}
              {ytSettings.consent === 'prompt' && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs space-y-2">
                  <p className="text-amber-200 text-[11px] leading-relaxed">
                    <strong>Affirmative Privacy Consent Required:</strong> To distinguish educational lectures from entertainment on YouTube, Daybit processes video identifiers strictly locally on your device. Search queries are never parsed, tracking parameters are scrubbed, and private/incognito windows are completely excluded.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => youtubeClassificationService.setConsent('granted')}
                      className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 text-xs font-bold transition"
                    >
                      Grant Consent
                    </button>
                    <button
                      type="button"
                      onClick={() => youtubeClassificationService.setConsent('denied')}
                      className="rounded-lg bg-[var(--hover)] hover:bg-[var(--border)] text-[var(--muted)] hover:text-[var(--text)] px-3 py-1.5 text-xs font-medium transition"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              )}

              {ytSettings.consent === 'granted' && (
                <div className="flex items-center justify-between pt-1 border-t border-[var(--border)]">
                  <span className="text-xs text-[var(--muted)]">
                    Video-level metadata tracking enabled. Incognito sessions fail-closed to domain-only.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => youtubeClassificationService.setConsent('denied')}
                      className="text-[11px] text-red-400 hover:text-red-300 font-medium px-2 py-1 transition"
                    >
                      Revoke Consent
                    </button>
                    <Toggle
                      checked={ytSettings.enabled}
                      onChange={() => youtubeClassificationService.updateSettings({ enabled: !ytSettings.enabled })}
                      label="Enable YouTube video classification"
                    />
                  </div>
                </div>
              )}

              {ytSettings.consent === 'denied' && (
                <div className="flex items-center justify-between pt-1 border-t border-[var(--border)]">
                  <span className="text-xs text-[var(--muted)]">
                    Video classification is disabled. YouTube is tracked at domain level only.
                  </span>
                  <button
                    type="button"
                    onClick={() => youtubeClassificationService.setConsent('granted')}
                    className="text-xs text-sky-400 hover:text-sky-300 font-bold px-3 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 transition"
                  >
                    Review & Grant Consent
                  </button>
                </div>
              )}
            </div>
            <SettingRow icon={BellOff} title="Focus reminders" description="Receive gentle reminders about extended sessions">
              <Toggle
                checked={settings.focusRemindersEnabled}
                onChange={() => updateSettings({ focusRemindersEnabled: !settings.focusRemindersEnabled })}
                label="Focus reminders"
              />
            </SettingRow>
            <SettingRow icon={Volume2} title="Audio notifications" description="Play chimes when completing study goals or alarms">
              <Toggle
                checked={soundEnabled}
                onChange={() => {
                  const next = !soundEnabled
                  setSoundEnabled(next)
                  soundService.setSoundEnabled(next)
                }}
                label="Sound effects and alarms"
              />
            </SettingRow>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)]/60 p-3.5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[var(--text)]">Study timer &amp; alarm preferences</div>
                  <div className="text-[11px] text-[var(--muted)]">
                    Choose the completion alarm tone and volume. Test playback does not record Study sessions or goals.
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const activeSound = (settings.alarmSound as AlarmSoundType) || soundService.getPreferredAlarmSound()
                      const activeVol = typeof settings.alarmVolume === 'number' ? settings.alarmVolume : soundService.getAlarmVolume()
                      soundService.startTestAlarm(activeSound, activeVol)
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--hover)] transition cursor-pointer"
                  >
                    <Play className="size-3.5 text-[var(--accent)]" />
                    Test Alarm
                  </button>
                  <button
                    type="button"
                    onClick={() => soundService.stopTestAlarm()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover)] transition cursor-pointer"
                  >
                    Stop Test
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="daybit-alarm-sound-select" className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                    Alarm sound
                  </label>
                  <select
                    id="daybit-alarm-sound-select"
                    value={settings.alarmSound || soundService.getPreferredAlarmSound()}
                    onChange={(e) => {
                      const nextSound = e.target.value as AlarmSoundType
                      soundService.setPreferredAlarmSound(nextSound)
                      updateSettings({ alarmSound: nextSound })
                    }}
                    className="h-9 w-full rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  >
                    {ALARM_SOUND_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="daybit-alarm-volume-range" className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                    Alarm volume ({Math.round((typeof settings.alarmVolume === 'number' ? settings.alarmVolume : soundService.getAlarmVolume()) * 100)}%)
                  </label>
                  <input
                    id="daybit-alarm-volume-range"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round((typeof settings.alarmVolume === 'number' ? settings.alarmVolume : soundService.getAlarmVolume()) * 100)}
                    onChange={(e) => {
                      const nextVol = Math.min(1, Math.max(0, Number(e.target.value) / 100))
                      soundService.setAlarmVolume(nextVol)
                      updateSettings({ alarmVolume: nextVol })
                    }}
                    className="h-9 w-full accent-[var(--accent)] cursor-pointer"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border)] space-y-3">
            <div>
              <div className="text-xs font-semibold text-[var(--text)]">Desktop &amp; Goal Notifications</div>
              <div className="text-[11px] text-[var(--muted)]">
                Native OS alerts for confirmed Study goals and streak milestones (independent from Focus timer alarm).
              </div>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--hover)]/30 px-3 py-2.5 text-xs cursor-pointer">
                <span className="font-medium text-[var(--text)]">Enable OS notifications</span>
                <input
                  type="checkbox"
                  checked={settings.notificationsEnabled !== false}
                  onChange={(e) => updateSettings({ notificationsEnabled: e.target.checked })}
                  className="size-4 accent-[var(--accent)]"
                />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--hover)]/30 px-3 py-2.5 text-xs cursor-pointer">
                <span className="font-medium text-[var(--text)]">Notification sound</span>
                <input
                  type="checkbox"
                  checked={settings.notificationSoundEnabled !== false}
                  disabled={settings.notificationsEnabled === false}
                  onChange={(e) => updateSettings({ notificationSoundEnabled: e.target.checked })}
                  className="size-4 accent-[var(--accent)]"
                />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--hover)]/30 px-3 py-2.5 text-xs cursor-pointer">
                <span className="font-medium text-[var(--text)]">Daily Study goal alerts</span>
                <input
                  type="checkbox"
                  checked={settings.notifyGoalAchieved !== false}
                  disabled={settings.notificationsEnabled === false}
                  onChange={(e) => updateSettings({ notifyGoalAchieved: e.target.checked })}
                  className="size-4 accent-[var(--accent)]"
                />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--hover)]/30 px-3 py-2.5 text-xs cursor-pointer">
                <span className="font-medium text-[var(--text)]">Streak milestone alerts</span>
                <input
                  type="checkbox"
                  checked={settings.notifyStreakMilestones !== false}
                  disabled={settings.notificationsEnabled === false}
                  onChange={(e) => updateSettings({ notifyStreakMilestones: e.target.checked })}
                  className="size-4 accent-[var(--accent)]"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Demonstration Mode & Data Separation (APPROVED DECISION 2) */}
        <div className="card p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <div className="section-title">Demonstration data & mode</div>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${dataMode === 'demo'
                  ? 'bg-amber-500/15 text-amber-400 border-amber-500/20'
                  : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/20'
                  }`}>
                  {dataMode === 'demo' ? 'Demo Mode Active' : 'Real Tracking Mode'}
                </span>
              </div>
              <div className="mt-1 text-xs text-[var(--muted)]">
                Explore Daybit dashboards, charts, and reports using sample data without collecting or affecting real tracking history.
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--hover)] p-3.5">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-[var(--text)]">
                {dataMode === 'demo' ? 'Viewing Sample Demonstration Data' : 'Recording Genuine Local Activity'}
              </div>
              <div className="text-[11px] text-[var(--muted)]">
                {dataMode === 'demo'
                  ? 'Sample data is isolated in memory and never written to SQLite or IndexedDB storage.'
                  : 'Real local tracking data is strictly isolated and stored on your device.'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => dataModeService.setMode(dataMode === 'demo' ? 'real' : 'demo')}
              className={`rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 border ${dataMode === 'demo'
                ? 'bg-[var(--card)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--soft-accent)]'
                : 'bg-amber-500/20 text-amber-300 border-amber-500/30 hover:bg-amber-500/30'
                }`}
            >
              {dataMode === 'demo' ? 'Exit Demo Mode' : 'Explore Sample Data'}
            </button>
          </div>
        </div>

        {/* Focus Benchmarks */}
        <div className="card p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="section-title">Focus benchmarks</div>
              <div className="mt-1 text-xs text-[var(--muted)]">Configure daily focus and uninterrupted session targets used on Overview</div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-[var(--text)] block mb-1.5">
                Daily focus goal (minutes)
              </label>
              <input
                type="number"
                min={15}
                max={1440}
                step={15}
                value={settings.focusGoalMinutes ?? 300}
                onChange={(e) => {
                  const val = Math.min(1440, Math.max(15, Number(e.target.value) || 300))
                  updateSettings({ focusGoalMinutes: val })
                }}
                className="h-9 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] tabular-nums"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[var(--text)] block mb-1.5">
                Continuous focus target (minutes)
              </label>
              <input
                type="number"
                min={15}
                max={480}
                step={15}
                value={settings.continuousFocusTargetMinutes ?? 90}
                onChange={(e) => {
                  const val = Math.min(480, Math.max(15, Number(e.target.value) || 90))
                  updateSettings({ continuousFocusTargetMinutes: val })
                }}
                className="h-9 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Daily Tracking Cycle (D-01 through D-14) */}
        <div className="card p-4 sm:p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <div className="section-title">Daily tracking cycle</div>
              <div className="mt-1 text-xs text-[var(--muted)]">Choose the time when your Daybit daily statistics reset</div>
            </div>
            <span className="text-[10px] font-semibold text-[var(--muted)] bg-[var(--hover)] px-2.5 py-1 rounded-lg border border-[var(--border)]">
              Circadian anchor
            </span>
          </div>

          {/* Cycle Reset Time Picker & Presets */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label htmlFor="cycle-reset-hours" className="text-xs font-semibold text-[var(--text)] block">
                Cycle Reset Time
              </label>
              <span className="text-[11px] font-mono font-semibold text-[var(--accent)] bg-[var(--soft-accent)] px-2 py-0.5 rounded-md border border-[var(--border)]">
                {resetTimeInput} (24h)
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
              {/* Custom Time Picker Component */}
              <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 shadow-xs focus-within:border-[var(--accent)] transition">
                <Clock className="size-4 text-[var(--accent)] shrink-0 mr-1" />

                {/* Hours */}
                <div className="flex items-center">
                  <input
                    id="cycle-reset-hours"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={pickerHour}
                    onChange={(e) => handleHourChange(e.target.value)}
                    onBlur={handleHourBlur}
                    onKeyDown={handleHourKeyDown}
                    className="w-7 text-center text-sm font-bold text-[var(--text)] bg-transparent outline-none"
                    aria-label="Cycle reset hour (1-12)"
                  />
                  <div className="flex flex-col -my-1 ml-0.5">
                    <button
                      type="button"
                      onClick={incrementHour}
                      className="text-[var(--muted)] hover:text-[var(--text)] transition leading-none p-0.5"
                      aria-label="Increment hour"
                    >
                      <ChevronUp className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={decrementHour}
                      className="text-[var(--muted)] hover:text-[var(--text)] transition leading-none p-0.5"
                      aria-label="Decrement hour"
                    >
                      <ChevronDown className="size-3" />
                    </button>
                  </div>
                </div>

                <span className="text-sm font-bold text-[var(--muted)] select-none px-0.5">:</span>

                {/* Minutes */}
                <div className="flex items-center">
                  <input
                    id="cycle-reset-minutes"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={pickerMinute}
                    onChange={(e) => handleMinuteChange(e.target.value)}
                    onBlur={handleMinuteBlur}
                    onKeyDown={handleMinuteKeyDown}
                    className="w-7 text-center text-sm font-bold text-[var(--text)] bg-transparent outline-none"
                    aria-label="Cycle reset minute (0-59)"
                  />
                  <div className="flex flex-col -my-1 ml-0.5">
                    <button
                      type="button"
                      onClick={incrementMinute}
                      className="text-[var(--muted)] hover:text-[var(--text)] transition leading-none p-0.5"
                      aria-label="Increment minute"
                    >
                      <ChevronUp className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={decrementMinute}
                      className="text-[var(--muted)] hover:text-[var(--text)] transition leading-none p-0.5"
                      aria-label="Decrement minute"
                    >
                      <ChevronDown className="size-3" />
                    </button>
                  </div>
                </div>

                {/* AM/PM Switcher */}
                <div className="flex rounded-lg border border-[var(--border)] bg-[var(--hover)] p-0.5 ml-2">
                  <button
                    type="button"
                    onClick={() => handlePeriodChange('AM')}
                    className={`px-2.5 py-0.5 rounded-md text-xs font-bold transition ${pickerPeriod === 'AM'
                      ? 'bg-[var(--card)] text-[var(--accent)] shadow-xs border border-[var(--border)]'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    aria-pressed={pickerPeriod === 'AM'}
                    aria-label="Select AM"
                  >
                    AM
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePeriodChange('PM')}
                    className={`px-2.5 py-0.5 rounded-md text-xs font-bold transition ${pickerPeriod === 'PM'
                      ? 'bg-[var(--card)] text-[var(--accent)] shadow-xs border border-[var(--border)]'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    aria-pressed={pickerPeriod === 'PM'}
                    aria-label="Select PM"
                  >
                    PM
                  </button>
                </div>
              </div>

              {/* Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-[var(--muted)] mr-1">Presets:</span>
                {[
                  { label: '12:00 AM', val: '00:00' },
                  { label: '3:00 AM (Night)', val: '03:00' },
                  { label: '4:00 AM', val: '04:00' },
                  { label: '5:00 AM', val: '05:00' },
                ].map((preset) => {
                  const isActive = resetTimeInput === preset.val
                  return (
                    <button
                      key={preset.val}
                      type="button"
                      onClick={() => applyPreset(preset.val)}
                      className={`px-2.5 py-1.5 text-[11px] font-medium rounded-lg border transition ${isActive
                        ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)] font-semibold shadow-xs'
                        : 'border-[var(--border)] bg-[var(--card)] hover:bg-[var(--hover)] text-[var(--muted)]'
                        }`}
                      aria-label={`Set reset time to ${preset.label}`}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Timezone Authority & Selection */}
          <div className="space-y-2">
            <label id="timezone-authority-label" className="text-xs font-semibold text-[var(--text)] block">
              Timezone Authority
            </label>
            <TimezoneSelect
              value={timezoneInput}
              onChange={setTimezoneInput}
              id="timezone-authority-select"
              labelId="timezone-authority-label"
            />
          </div>

          {/* Week Starts On */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-[var(--text)] block">Week Starts On</label>
            <div className="flex gap-4 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="weekStartDay"
                  value="monday"
                  checked={weekStartInput === 'monday'}
                  onChange={() => setWeekStartInput('monday')}
                  className="accent-[var(--accent)]"
                />
                <span className="text-[var(--text)] font-medium">Monday (ISO 8601 default)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="weekStartDay"
                  value="sunday"
                  checked={weekStartInput === 'sunday'}
                  onChange={() => setWeekStartInput('sunday')}
                  className="accent-[var(--accent)]"
                />
                <span className="text-[var(--text)] font-medium">Sunday</span>
              </label>
            </div>
          </div>

          {/* Live Cycle Preview Card */}
          {liveCycleBounds && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--soft-accent)]/40 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text)]">
                <span>Active Cycle Bounds</span>
                <span className="text-[var(--accent)] font-mono">{liveCycleBounds.cycleDate}</span>
              </div>
              <div className="text-xs font-medium text-[var(--muted)] flex items-center gap-2">
                <span>
                  {new Date(liveCycleBounds.startEpochMs).toLocaleString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
                <span className="text-[var(--accent)]">──────►</span>
                <span>
                  {new Date(liveCycleBounds.endEpochMs - 1000).toLocaleString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            </div>
          )}

          {/* Footer with Notice and Action Buttons */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[var(--border)]">
            <span className="text-[11px] text-[var(--muted)] leading-relaxed">
              Changing cycle reset recalculates today's statistics immediately.
            </span>
            <div className="flex items-center gap-2 self-end sm:self-auto">
              {isCycleConfigDirty && (
                <button
                  type="button"
                  onClick={handleCancelCycleChanges}
                  className="px-3 py-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--text)] rounded-lg transition"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                disabled={!isCycleConfigDirty}
                onClick={handleOpenShiftConfirmation}
                className="px-4 py-2 text-xs font-bold rounded-xl gradient-bg text-white shadow-sm hover:brightness-110 transition disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Save Cycle
              </button>
            </div>
          </div>
        </div>

        <div className="card p-4 sm:p-6">
          <div className="section-title">Tracking detail level</div>
          <p className="mt-1 text-xs text-[var(--muted)]">Control how much context is stored locally</p>
          <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {detailLevels.map((item) => {
              const isSelected = settings.trackingDetailLevel.toLowerCase() === item.key.toLowerCase()
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => updateSettings({ trackingDetailLevel: item.key })}
                  className={`rounded-xl border p-3 text-left transition ${isSelected
                    ? 'border-[var(--accent)] bg-[var(--soft-accent)]'
                    : 'border-[var(--border)] hover:bg-[var(--hover)]'
                    }`}
                >
                  <div className="text-xs font-bold text-[var(--text)]">{item.label}</div>
                  <div className="mt-1 text-[10px] leading-4 text-[var(--muted)]">
                    {item.desc}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* Ambiguous Activity Grouping (Phase 6) */}
        <div className="card p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <div className="section-title">Ambiguous activity grouping</div>
                <span className="rounded-full bg-purple-500/15 px-2 py-0.5 text-[10px] font-semibold text-purple-400 border border-purple-500/20">
                  Privacy shielded
                </span>
              </div>
              <div className="mt-1 text-xs text-[var(--muted)]">
                Group sensitive or unclassified applications and websites under an anonymous Ambiguous category across all dashboards and reports.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAddAmbiguousOpen(!addAmbiguousOpen)}
              className="rounded-lg bg-purple-500/15 px-3 py-2 text-xs font-bold text-purple-400 hover:brightness-110 transition shrink-0"
            >
              <Plus className="inline size-3.5 mr-1" /> {addAmbiguousOpen ? 'Cancel' : 'Add custom item'}
            </button>
          </div>

          {addAmbiguousOpen && (
            <form onSubmit={handleManualAddAmbiguous} className="rounded-xl border border-[var(--border)] bg-[var(--hover)] p-3 space-y-2">
              <div className="text-xs font-semibold text-[var(--text)]">Designate custom app or domain as Ambiguous</div>
              <div className="flex gap-2">
                <input
                  value={customAmbiguousInput}
                  onChange={(e) => setCustomAmbiguousInput(e.target.value)}
                  placeholder="Enter app or domain name (e.g. SecretApp, internal.corp)…"
                  className="h-9 flex-1 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  autoFocus
                />
                <button type="submit" className="primary-button h-9 px-3 text-xs font-semibold">
                  Designate
                </button>
              </div>
            </form>
          )}

          {/* Quick search to mark existing items */}
          <div className="relative">
            <Search className="absolute left-3 top-2.5 size-3.5 text-[var(--muted)]" />
            <input
              value={ambiguousSearchQuery}
              onChange={(e) => setAmbiguousSearchQuery(e.target.value)}
              placeholder="Search tracked applications and websites to designate…"
              className="w-full h-9 rounded-xl border border-[var(--border)] bg-[var(--hover)] pl-8 pr-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          {/* Quick search candidates */}
          {ambiguousSearchQuery.trim() && searchCandidates.length > 0 && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-2 space-y-1 max-h-48 overflow-y-auto">
              <div className="text-[10px] font-semibold text-[var(--muted)] px-2 py-0.5">Matching items:</div>
              {searchCandidates.map((c) => (
                <div key={c.name} className="flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-[var(--hover)] text-xs">
                  <span className="font-medium text-[var(--text)]">{c.name} ({c.type})</span>
                  <button
                    type="button"
                    onClick={() => {
                      classificationService.markAmbiguous(c.name)
                      setAmbiguousSearchQuery('')
                    }}
                    className="text-[11px] font-semibold text-purple-400 hover:text-purple-300"
                  >
                    Mark Ambiguous
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Current Ambiguous Items List */}
          <div className="space-y-2 pt-1">
            <div className="text-xs font-semibold text-[var(--text)]">
              Currently designated Ambiguous items ({ambiguousItems.length})
            </div>

            {ambiguousItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--muted)]">
                No applications or websites currently classified as Ambiguous.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--card)]">
                {ambiguousItems.map((item) => (
                  <div key={item.name} className="flex items-center justify-between p-3 gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="grid size-8 place-items-center rounded-lg bg-purple-500/10 text-purple-400 shrink-0">
                        <EyeOff className="size-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-[var(--text)] truncate">{item.name}</span>
                          <span className="text-[10px] text-[var(--muted)]">({item.type})</span>
                          {item.isStudy && (
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-400">
                              Study
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-[var(--muted)]">Shielded under Ambiguous Activity in charts and reports</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {/* Reclassify dropdown */}
                      <select
                        value={item.category}
                        onChange={(e) => classificationService.updateCategory(item.name, e.target.value as ClassificationType)}
                        className="h-8 rounded-lg border border-[var(--border)] bg-[var(--hover)] px-2 text-[11px] font-medium text-[var(--text)] outline-none"
                        aria-label={`Reclassify ${item.name}`}
                      >
                        <option value="Study">Study</option>
                        <option value="Ambiguous">Ambiguous</option>
                        <option value="Productive">Productive</option>
                        <option value="Unproductive">Unproductive</option>
                        <option value="Neutral">Neutral</option>
                        <option value="Undefined">Undefined</option>
                      </select>

                      {/* Remove Ambiguous button */}
                      <button
                        type="button"
                        onClick={() => classificationService.removeAmbiguous(item.name)}
                        className="rounded-lg p-1.5 text-[var(--muted)] hover:text-[#E06D6D] hover:bg-[#E06D6D]/10 transition"
                        title={`Remove ${item.name} from Ambiguous`}
                        aria-label={`Remove ${item.name} from Ambiguous`}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="card p-4 sm:p-6">
          <div className="flex items-center justify-between">
            <div>
              <div className="section-title">Excluded apps & domains</div>
              <div className="mt-1 text-xs text-[var(--muted)]">Never include these items in tracking</div>
            </div>
            <button
              type="button"
              onClick={() => setAddExclusionOpen(!addExclusionOpen)}
              className="rounded-lg bg-[var(--soft-accent)] px-3 py-2 text-xs font-bold text-[var(--accent)] hover:brightness-110 transition"
            >
              <Plus className="inline size-3.5" /> {addExclusionOpen ? 'Cancel' : 'Add'}
            </button>
          </div>

          {addExclusionOpen && (
            <form onSubmit={handleAddExclusion} className="mt-4 flex gap-2">
              <input
                value={newExclusionInput}
                onChange={(e) => setNewExclusionInput(e.target.value)}
                placeholder="App or domain (e.g. Discord, bank.example.com)…"
                className="h-9 flex-1 rounded-lg border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                autoFocus
              />
              <button type="submit" className="primary-button h-9 px-3 text-xs font-semibold">
                Add
              </button>
            </form>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {allExclusions.length === 0 ? (
              <span className="text-xs text-[var(--muted)]">No exclusions configured. All apps and sites are tracked.</span>
            ) : (
              allExclusions.map((item) => (
                <span
                  key={`${item.type}-${item.name}`}
                  className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--hover)] px-3 py-1.5 text-xs text-[var(--text)]"
                >
                  <span>{item.name}</span>
                  <button
                    type="button"
                    onClick={() => removeExclusion(item)}
                    className="text-[var(--muted)] hover:text-[#E06D6D] transition"
                    aria-label={`Remove ${item.name} from exclusions`}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))
            )}
          </div>
        </div>

        <div className="card p-4 sm:p-6">
          <div className="flex items-center gap-3">
            <div className="gradient-bg grid size-10 sm:size-11 place-items-center rounded-xl text-white shrink-0">
              <Pause className="size-4 sm:size-5" />
            </div>
            <div>
              <div className="section-title">Pause tracking</div>
              <div className="text-xs text-[var(--muted)]">
                {isTrackerPaused ? 'Tracking is currently paused' : 'Tracking is currently active'}
              </div>
            </div>
          </div>
          {pauseError && (
            <div className="mt-3 rounded-lg bg-red-500/10 p-2 text-xs font-medium text-red-500">
              {pauseError}
            </div>
          )}
          <button
            type="button"
            onClick={handleTogglePause}
            disabled={isPauseUpdating || (!settings.appTrackingEnabled && !settings.idleDetectionEnabled)}
            className={`mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl text-xs font-bold transition ${isTrackerPaused ? 'gradient-bg text-white' : 'bg-[var(--soft-accent)] text-[var(--accent)]'
              } disabled:opacity-50`}
          >
            {isTrackerPaused ? (
              <>
                <Play className="size-4" /> Resume tracking
              </>
            ) : (
              <>
                <Pause className="size-4" /> Pause tracking
              </>
            )}
          </button>
        </div>

        <div className="card p-4 sm:p-6">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-[var(--accent)]" />
            <div className="section-title">Privacy</div>
          </div>
          <p className="mt-3 text-xs leading-5 text-[var(--muted)]">
            Daybit stores activity data locally on this device. It is never sold, uploaded, or shared with third parties.
          </p>
          <div className="mt-4 rounded-xl bg-[var(--soft-accent)] p-3 text-[10px] font-semibold text-[var(--accent)]">
            Local storage · Encrypted at rest
          </div>
        </div>

        {/* Windows Auto-Start */}
        <div className="card p-4 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Play className="size-5 text-[var(--accent)]" />
              <div className="section-title">Startup</div>
            </div>
            {autoStartStatus && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${autoStartStatus.effectiveState === 'enabled'
                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20'
                  : autoStartStatus.effectiveState === 'disabled_by_windows'
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/20'
                    : 'bg-[var(--hover)] text-[var(--muted)] border border-[var(--border)]'
                  }`}
              >
                {autoStartStatus.effectiveState === 'enabled'
                  ? 'Active on sign-in'
                  : autoStartStatus.effectiveState === 'disabled_by_windows'
                    ? 'Disabled in Windows'
                    : autoStartStatus.effectiveState === 'ineligible'
                      ? 'Unavailable in DEV PREVIEW'
                      : autoStartStatus.effectiveState === 'stale_path'
                        ? 'Needs path repair'
                        : autoStartStatus.effectiveState === 'unsupported'
                          ? 'Desktop only'
                          : 'Off'}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[var(--text)]">
                Launch Daybit when I sign in to Windows
              </div>
              <p className="mt-1 text-xs leading-5 text-[var(--muted)]">
                Starts Daybit quietly in the system tray when you sign in to Windows. Does not relaunch on lock/unlock or sleep/wake.
              </p>
            </div>
            <Toggle
              checked={
                autoStartStatus?.eligible
                  ? Boolean(autoStartStatus.savedPreference && autoStartStatus.registered)
                  : false
              }
              disabled={autoStartBusy || !autoStartStatus?.eligible}
              onChange={() => {
                const currentlyEnabled = Boolean(
                  autoStartStatus?.eligible && autoStartStatus.savedPreference && autoStartStatus.registered
                )
                void handleToggleAutoStart(!currentlyEnabled)
              }}
              label="Launch Daybit when I sign in to Windows"
            />
          </div>

          {autoStartStatus && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 px-3 py-2 text-[11px] text-[var(--muted)] space-y-1">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  Saved preference:{' '}
                  <strong className="text-[var(--text)]">
                    {autoStartStatus.savedPreference ? 'ON' : 'OFF'}
                  </strong>
                </span>
                <span>
                  Windows startup entry:{' '}
                  <strong className="text-[var(--text)]">
                    {!autoStartStatus.eligible
                      ? 'Isolated (not registered)'
                      : autoStartStatus.registered
                        ? 'Registered'
                        : 'Not registered'}
                  </strong>
                </span>
                {autoStartStatus.eligible && (
                  <span>
                    Windows permission:{' '}
                    <strong className="text-[var(--text)]">
                      {autoStartStatus.osDisabled
                        ? 'Disabled in Windows Settings / Task Manager'
                        : 'Allowed'}
                    </strong>
                  </span>
                )}
              </div>
              {!autoStartStatus.eligible && autoStartStatus.ineligibleReason && (
                <p className="text-[11px] text-[var(--muted)]">
                  {autoStartStatus.ineligibleReason}
                </p>
              )}
              {autoStartStatus.osDisabled && (
                <p className="text-[11px] text-amber-400">
                  Windows currently blocks Daybit from starting automatically. Re-enable Daybit under Windows Settings → Apps → Startup or Task Manager → Startup.
                </p>
              )}
            </div>
          )}

          {autoStartError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-start gap-2">
              <AlertTriangle className="size-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{autoStartError}</span>
            </div>
          )}
        </div>

        <div className="card p-4 sm:p-6">
          <div className="flex items-center gap-2">
            <EyeOff className="size-5 text-[var(--accent)]" />
            <div className="section-title">Appearance</div>
          </div>
          <p className="mt-2 text-xs leading-5 text-[var(--muted)]">
            Use the Blue/Green and Dark/Light controls in the header. Your selection is saved automatically.
          </p>
        </div>

        {/* Database & Backups (Phase 7.3 & Browser Backup System) */}
        <div className="card p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database className="size-5 text-[var(--accent)]" />
              <div className="section-title">
                {isDesktop ? 'Database & Backups' : 'Browser Database & Backups (IndexedDB)'}
              </div>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${storageExhausted
                ? 'bg-red-500/15 text-red-400 border border-red-500/20'
                : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20'
                }`}
            >
              {storageExhausted ? (
                <>
                  <AlertTriangle className="size-3" /> Storage Full
                </>
              ) : (
                <>
                  <CheckCircle2 className="size-3" /> Storage Healthy
                </>
              )}
            </span>
          </div>

          {storageExhausted && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300 flex items-start gap-2">
              <AlertTriangle className="size-4 text-red-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Disk storage full:</span> Tracking has been safely paused to prevent database corruption. Free up disk space on this volume to resume tracking automatically.
              </div>
            </div>
          )}

          {isDesktop ? (
            // Desktop SQLite Backup Engine
            <div className="space-y-4">
              <p className="text-xs leading-5 text-[var(--muted)]">
                Export an atomic, validated SQLite database snapshot created using SQLite's online backup engine. Pre-migration backups are created automatically before every schema migration.
              </p>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={handleExportDatabase}
                  disabled={isExporting}
                  className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-[var(--soft-accent)] hover:bg-[var(--accent)] hover:text-white px-4 py-2.5 text-xs font-semibold text-[var(--accent)] transition disabled:opacity-50"
                >
                  {isExporting ? (
                    <>Exporting database snapshot...</>
                  ) : (
                    <>
                      <Download className="size-4" /> Export Database Snapshot
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = !desktopRestoreOpen
                    setDesktopRestoreOpen(next)
                    if (next) handleLoadAvailableBackups()
                  }}
                  className={`flex-1 flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] px-4 py-2.5 text-xs font-semibold transition ${desktopRestoreOpen ? 'bg-[var(--accent)] text-white' : 'bg-[var(--card-bg)] text-[var(--text)] hover:bg-[var(--hover)]'}`}
                >
                  <Upload className="size-4" /> {desktopRestoreOpen ? 'Hide Restore Options' : 'Restore Database Snapshot'}
                </button>
              </div>

              {desktopRestoreOpen && (
                <div className="mt-4 pt-4 border-t border-[var(--border)] space-y-3 animate-fade-in">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-[var(--text)]">Restore Database Snapshot</div>
                    <span className="text-[10px] text-[var(--muted)]">Replace Mode · Protected by Pre-Restore Safety Backup</span>
                  </div>

                  <p className="text-[11px] leading-relaxed text-[var(--muted)]">
                    Restore your activity sessions, study sessions, study resources, classification rules, and daily aggregates from a previous Daybit <span className="font-mono text-[10px]">.db</span> snapshot. Authoritative active tracking consent and privacy settings are strictly preserved across restoration. Client-only UI preferences and browser extension popup toggles are maintained separately.
                  </p>

                  {/* Local Backups Discovery */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[var(--text)]">Detected Local Backups</span>
                      <button
                        type="button"
                        onClick={handleLoadAvailableBackups}
                        disabled={isLoadingBackups}
                        className="text-[10px] text-[var(--accent)] hover:underline flex items-center gap-1"
                      >
                        <RefreshCw className={`size-3 ${isLoadingBackups ? 'animate-spin' : ''}`} /> Refresh list
                      </button>
                    </div>

                    {availableBackups.length > 0 ? (
                      <div className="max-h-40 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--hover)] divide-y divide-[var(--border)]">
                        {availableBackups.map((b) => (
                          <div
                            key={b.filePath}
                            onClick={() => handleSelectDesktopBackup(b.filePath)}
                            className={`p-2.5 text-xs cursor-pointer flex items-center justify-between gap-2 hover:bg-[var(--soft-accent)]/30 transition ${selectedBackupPath === b.filePath ? 'bg-[var(--soft-accent)]/50 border-l-2 border-[var(--accent)]' : ''}`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-[var(--text)] truncate text-[11px] font-mono">{b.fileName}</div>
                              <div className="text-[10px] text-[var(--muted)]">
                                {(b.sizeBytes / 1024).toFixed(1)} KB · Schema v{b.schemaVersion} · {new Date(b.createdAt).toLocaleString()}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                handleSelectDesktopBackup(b.filePath)
                              }}
                              className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-[var(--soft-accent)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white transition"
                            >
                              Select
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)] p-3 text-center text-xs text-[var(--muted)]">
                        {isLoadingBackups ? 'Scanning backups directory...' : 'No automated snapshots found in standard backups directory.'}
                      </div>
                    )}
                  </div>

                  {/* Manual File Path or Native File Picker */}
                  <div className="space-y-1.5 pt-1">
                    <label className="text-[11px] font-semibold text-[var(--text)]">Or select/enter snapshot path (.db):</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="C:\path\to\daybit_backup.db"
                        value={customPathInput}
                        onChange={(e) => {
                          setCustomPathInput(e.target.value)
                          if (e.target.value.trim()) {
                            handleSelectDesktopBackup(e.target.value.trim())
                          } else {
                            setSelectedBackupPath('')
                            setDesktopValidationResult(null)
                            setDesktopValidationError(null)
                          }
                        }}
                        className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--card-bg)] px-3 py-1.5 text-xs text-[var(--text)] focus:outline-hidden focus:ring-1 focus:ring-[var(--accent)] font-mono"
                      />
                      <button
                        type="button"
                        onClick={handlePickDesktopBackupFile}
                        className="px-3 py-1.5 text-xs font-medium rounded-xl border border-[var(--border)] bg-[var(--card-bg)] hover:bg-[var(--hover)] text-[var(--text)] transition flex items-center gap-1.5 shrink-0"
                      >
                        <Search className="size-3.5 text-[var(--accent)]" /> Browse...
                      </button>
                    </div>
                  </div>

                  {/* Validation Loading */}
                  {isDesktopValidating && (
                    <div className="text-xs text-[var(--muted)] flex items-center gap-2 py-1">
                      <div className="size-3 rounded-full border-2 border-[var(--accent)] border-t-transparent animate-spin" />
                      Validating SQLite database integrity and Daybit schema compatibility...
                    </div>
                  )}

                  {/* Validation Error */}
                  {desktopValidationError && (
                    <div className="rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-xs text-red-400 flex items-start gap-2">
                      <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="font-semibold">Database Snapshot Validation Failed</div>
                        <div className="text-[11px] leading-relaxed">{desktopValidationError}</div>
                      </div>
                    </div>
                  )}

                  {/* Validated Details & Confirmation Step */}
                  {desktopValidationResult?.isValid && (
                    <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--soft-accent)]/20 p-3 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <div className="font-semibold text-[var(--accent)] flex items-center gap-1.5">
                          <CheckCircle2 className="size-4" /> Valid Daybit Database Snapshot
                        </div>
                        <span className="text-[10px] font-mono text-[var(--muted)]">
                          Schema v{desktopValidationResult.schemaVersion} (App v{desktopValidationResult.activeSchemaVersion})
                        </span>
                      </div>

                      <div className="text-[11px] text-[var(--muted)] space-y-0.5">
                        <div>File: <span className="font-mono text-[var(--text)]">{desktopValidationResult.fileName}</span> ({(desktopValidationResult.sizeBytes / 1024).toFixed(1)} KB)</div>
                        <div>Location: <span className="font-mono text-[10px] text-[var(--muted)]">{desktopValidationResult.filePath}</span></div>
                      </div>

                      {/* Contents Breakdown */}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <span className="rounded-md bg-[var(--card-bg)] border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--muted)]">
                          Activity sessions: <span className="font-semibold text-[var(--text)]">{desktopValidationResult.activitySessionsCount}</span>
                        </span>
                        <span className="rounded-md bg-[var(--card-bg)] border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--muted)]">
                          Study sessions: <span className="font-semibold text-[var(--text)]">{desktopValidationResult.studySessionsCount}</span>
                        </span>
                        <span className="rounded-md bg-[var(--card-bg)] border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--muted)]">
                          Classification rules: <span className="font-semibold text-[var(--text)]">{desktopValidationResult.classificationRulesCount}</span>
                        </span>
                      </div>

                      {/* Safety & Consent Invariants */}
                      <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-2.5 text-[10px] leading-relaxed text-amber-300 space-y-1">
                        <div><span className="font-semibold">Replace Mode:</span> Restoring will replace active SQLite tracking sessions and rules with this snapshot.</div>
                        <div><span className="font-semibold">Privacy Invariant:</span> Your current active tracking consent, pause state, and excluded app/domain lists are strictly preserved and re-applied.</div>
                        <div><span className="font-semibold">Safety Snapshot:</span> Daybit automatically generates a verified pre-restore safety backup before modifying your active database, with automatic rollback protection.</div>
                      </div>

                      {/* Confirmation Checkbox */}
                      <label className="flex items-center gap-2 pt-1 text-xs text-[var(--text)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={confirmDesktopRestore}
                          onChange={(e) => setConfirmDesktopRestore(e.target.checked)}
                          className="rounded border-[var(--border)] text-[var(--accent)] focus:ring-[var(--accent)]"
                        />
                        <span>I understand that existing tracking records will be replaced with this snapshot.</span>
                      </label>

                      {/* Action Buttons */}
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isDesktopRestoring}
                          onClick={() => {
                            setSelectedBackupPath('')
                            setCustomPathInput('')
                            setDesktopValidationResult(null)
                            setDesktopValidationError(null)
                            setConfirmDesktopRestore(false)
                          }}
                          className="secondary-button px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                        >
                          Cancel
                        </button>

                        <button
                          type="button"
                          disabled={!confirmDesktopRestore || isDesktopRestoring}
                          onClick={handleExecuteDesktopRestore}
                          className="primary-button px-4 py-1.5 text-xs font-semibold disabled:opacity-50 flex items-center gap-2"
                        >
                          {isDesktopRestoring ? (
                            <>
                              <div className="size-3 rounded-full border-2 border-white border-t-transparent animate-spin" />
                              Restoring database and verifying integrity...
                            </>
                          ) : (
                            <>Confirm & Restore Database</>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Restore Success Banner */}
                  {desktopRestoreSuccess && (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400 space-y-2 animate-fade-in">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <CheckCircle2 className="size-4 shrink-0" /> Database Snapshot Successfully Restored!
                      </div>
                      <div className="text-[11px] text-[var(--muted)] leading-relaxed">
                        Your active database has been restored from <span className="font-mono text-[var(--text)]">{desktopRestoreSuccess.fileName}</span>. Post-restore integrity checks and consent preservation were verified. A pre-restore safety backup was created in your backups directory.
                      </div>
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => desktopBridge.relaunchApp()}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white transition flex items-center gap-1.5"
                        >
                          <RefreshCw className="size-3.5" /> Reload Application to Apply
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Restore Error Banner */}
                  {desktopRestoreError && (
                    <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400 space-y-1.5 animate-fade-in">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="size-4 shrink-0" /> Restore Failed · Active Database Preserved
                      </div>
                      <div className="text-[11px] leading-relaxed">{desktopRestoreError}</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            // Browser IndexedDB JSON Backup & Safe Restore
            <div className="space-y-4">
              <p className="text-xs leading-5 text-[var(--muted)]">
                Daybit stores your activity sessions, daily aggregates, study logs, domain observations, and classification rules locally in your browser's persistent IndexedDB database. Backups are exported as versioned JSON files directly to your device and are completely isolated from Windows desktop SQLite backups.
              </p>

              {dataMode === 'demo' && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="size-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">Demonstration Mode Active:</span> Sample demonstration data is currently active. Personal backup export and restore are disabled while viewing sample data. Switch to Real Data mode from the top banner to export or restore your personal browser database.
                  </div>
                </div>
              )}

              {/* Browser Export Action */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleExportDatabase}
                  disabled={isExporting || dataMode === 'demo'}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--soft-accent)] hover:bg-[var(--accent)] hover:text-white px-4 py-2.5 text-xs font-semibold text-[var(--accent)] transition disabled:opacity-50"
                >
                  {isExporting ? (
                    <>Generating and downloading backup...</>
                  ) : (
                    <>
                      <Download className="size-4" /> Export Browser Backup (.json)
                    </>
                  )}
                </button>
              </div>

              {/* Browser Restore Section */}
              <div className="mt-4 pt-4 border-t border-[var(--border)] space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-[var(--text)]">Restore Browser Backup</div>
                  <span className="text-[10px] text-[var(--muted)]">Replace Mode</span>
                </div>

                <p className="text-[11px] leading-relaxed text-[var(--muted)]">
                  Select a previously exported Daybit JSON backup (<span className="font-mono text-[10px]">daybit-browser-backup-*.json</span>) to restore your browser records.
                </p>

                <div className="flex flex-col sm:flex-row gap-2">
                  <label className={`flex-1 flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-bg)] hover:bg-[var(--soft-accent)] px-3 py-2 text-xs font-medium text-[var(--text)] cursor-pointer transition ${dataMode === 'demo' ? 'opacity-50 pointer-events-none' : ''}`}>
                    <Upload className="size-4 text-[var(--accent)]" />
                    <span>{restoreFile ? restoreFile.name : 'Select Backup File (.json)'}</span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleFileSelect}
                      disabled={dataMode === 'demo'}
                      className="hidden"
                    />
                  </label>

                  {restoreFile && (
                    <button
                      type="button"
                      onClick={() => {
                        setRestoreFile(null)
                        setValidationResult(null)
                        setValidationError(null)
                        setConfirmRestore(false)
                      }}
                      className="px-3 py-2 text-xs text-[var(--muted)] hover:text-[var(--text)] rounded-xl border border-[var(--border)]"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {isValidating && (
                  <div className="text-xs text-[var(--muted)] flex items-center gap-2 py-1">
                    <div className="size-3 rounded-full border-2 border-[var(--accent)] border-t-transparent animate-spin" />
                    Validating backup structure and schema...
                  </div>
                )}

                {validationError && (
                  <div className="rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-xs text-red-400 flex items-start gap-2">
                    <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-semibold">Backup Validation Failed</div>
                      <div className="text-[11px]">{validationError}</div>
                    </div>
                  </div>
                )}

                {validationResult?.isValid && validationResult.metadata && (
                  <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--soft-accent)]/20 p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <div className="font-semibold text-[var(--accent)] flex items-center gap-1.5">
                        <CheckCircle2 className="size-4" /> Valid Daybit Backup
                      </div>
                      <span className="text-[10px] font-mono text-[var(--muted)]">
                        Schema v{validationResult.metadata.schemaVersion}
                      </span>
                    </div>

                    <div className="text-[11px] text-[var(--muted)]">
                      Exported: <span className="font-mono text-[var(--text)]">{new Date(validationResult.metadata.exportedAt).toLocaleString()}</span>
                    </div>

                    <div className="text-[11px] text-[var(--muted)]">
                      Total records: <span className="font-semibold text-[var(--text)]">{validationResult.metadata.totalRecords}</span>
                    </div>

                    {/* Collections preview tags */}
                    <div className="flex flex-wrap gap-1 pt-1">
                      {Object.entries(validationResult.metadata.storeCounts)
                        .filter(([_, count]) => count > 0)
                        .map(([store, count]) => (
                          <span
                            key={store}
                            className="rounded-md bg-[var(--card-bg)] border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]"
                          >
                            {store.replace(/_/g, ' ')}: <span className="font-semibold text-[var(--text)]">{count}</span>
                          </span>
                        ))}
                    </div>

                    <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-2 text-[10px] leading-relaxed text-amber-300">
                      <span className="font-semibold">Replace Mode:</span> Restoring replaces active browser records with this backup to preserve running aggregates and cycle watermarks from duplicate counting. An automatic safety snapshot will be taken before restoring.
                    </div>

                    <label className="flex items-center gap-2 pt-1 text-xs text-[var(--text)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={confirmRestore}
                        onChange={(e) => setConfirmRestore(e.target.checked)}
                        className="rounded border-[var(--border)] text-[var(--accent)] focus:ring-[var(--accent)]"
                      />
                      <span>I understand that existing browser data will be safely replaced with this backup.</span>
                    </label>

                    <button
                      type="button"
                      onClick={handleExecuteRestore}
                      disabled={!confirmRestore || isRestoring}
                      className="w-full mt-2 flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] hover:opacity-90 px-4 py-2 text-xs font-semibold text-white transition disabled:opacity-40"
                    >
                      {isRestoring ? (
                        <>Restoring database snapshot...</>
                      ) : (
                        <>
                          <ShieldCheck className="size-4" /> Restore Database Now
                        </>
                      )}
                    </button>
                  </div>
                )}

                {restoreSuccess && (
                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 text-xs text-emerald-400 flex items-start gap-2">
                    <CheckCircle2 className="size-4 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-semibold">Database Successfully Restored</div>
                      <div className="text-[11px] text-[var(--muted)]">
                        Restored <span className="font-semibold text-[var(--text)]">{restoreSuccess.restoredRecords}</span> records across {Object.keys(restoreSuccess.storeCounts).length} collections. Active services and charts have been refreshed.
                      </div>
                    </div>
                  </div>
                )}

                {restoreError && (
                  <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-400 flex items-start gap-2">
                    <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">Restoration Failed:</span> {restoreError}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Export Success Feedback */}
          {exportResult && (
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 text-xs text-emerald-400 flex items-start gap-2">
              <CheckCircle2 className="size-4 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="font-semibold">Database backup successfully exported</div>
                <div className="text-[11px] text-[var(--muted)] truncate">
                  File: <span className="font-mono text-[var(--text)]">{exportResult.fileName}</span>
                </div>
                <div className="text-[10px] text-[var(--muted)] truncate font-mono">
                  {exportResult.filePath}
                </div>
                <div className="text-[10px] text-[var(--muted)]">
                  Size: {(exportResult.sizeBytes / 1024).toFixed(1)} KB · Schema v{exportResult.schemaVersion} · Integrity: Verified
                </div>
              </div>
            </div>
          )}

          {/* Export Error Feedback */}
          {exportError && (
            <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-400 flex items-start gap-2">
              <AlertTriangle className="size-4 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Backup export failed:</span> {exportError}
              </div>
            </div>
          )}
        </div>

        <AboutDaybitCard />

        <div className="rounded-2xl border border-[#E06D6D]/25 bg-[#E06D6D]/5 p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm font-bold text-[#E06D6D]">
            <Trash2 className="size-[18px]" /> Delete local data
          </div>
          <p className="mt-2 text-xs leading-5 text-[var(--muted)]">
            Permanently purge all tracked activity sessions, aggregates, study records, domain observations, and preferences from this device.
          </p>
          {confirmDelete ? (
            <div className="mt-4 space-y-3">
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-[11px] leading-relaxed text-red-300">
                <div className="font-bold mb-1">Permanent and irreversible action</div>
                This will completely wipe all application sessions, aggregates, study logs, domain observations, reports, and reset your preferences in local SQLite storage. This cannot be undone.
              </div>
              {deleteError && (
                <div className="text-xs font-semibold text-red-400">
                  Failed to delete data: {deleteError}
                </div>
              )}
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => {
                    setConfirmDelete(false)
                    setDeleteError(null)
                  }}
                  className="flex-1 rounded-lg border border-[var(--border)] py-2 text-xs font-bold text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={handleDeleteAllData}
                  className="flex-1 rounded-lg bg-[#E06D6D] py-2 text-xs font-bold text-white hover:brightness-110 disabled:opacity-50"
                >
                  {isDeleting ? 'Purging local data...' : 'Confirm permanent delete'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setConfirmDelete(true)
                setDeleteError(null)
              }}
              className="mt-4 w-full rounded-lg border border-[#E06D6D]/30 py-2 text-xs font-bold text-[#E06D6D] hover:bg-[#E06D6D]/10"
            >
              Delete all data
            </button>
          )}
        </div>
      </section>

      <CycleShiftModal
        isOpen={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
        onConfirm={handleConfirmShift}
        preview={shiftPreview}
        pendingResetTime={resetTimeInput}
        pendingTimezone={timezoneInput}
        pendingWeekStart={weekStartInput}
        isLoading={isShifting}
      />

      {consentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-fade-in">
          <div className="card w-full max-w-lg p-6 space-y-4 shadow-2xl border border-[var(--border)]">
            <div className="flex items-start gap-3">
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)]">
                <ShieldCheck className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-[var(--text)]">
                  {pendingConsentCategory === 'idle'
                    ? 'Explicit Idle Detection Consent Required'
                    : pendingConsentCategory === 'website'
                      ? 'Explicit Website Tracking Consent Required'
                      : 'Explicit Application Tracking Consent Required'}
                </h3>
                <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed">
                  Daybit follows an explicit opt-in policy (APPROVED DECISION 1). Tracking is disabled by default until you grant affirmative consent.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)] p-4 space-y-2 text-xs text-[var(--text)]">
              <div className="font-semibold text-[var(--accent)]">What Daybit monitors locally:</div>
              {pendingConsentCategory === 'idle' ? (
                <ul className="list-disc list-inside space-y-1 text-[var(--muted)] text-[11px] leading-relaxed">
                  <li>Duration of keyboard/mouse inactivity to detect breaks.</li>
                  <li>Prompts you to classify away-from-computer intervals upon return.</li>
                </ul>
              ) : pendingConsentCategory === 'website' ? (
                <ul className="list-disc list-inside space-y-1 text-[var(--muted)] text-[11px] leading-relaxed">
                  <li>Active browser website domain names (via Daybit browser extension).</li>
                  <li>Duration of active tab usage without tracking background tabs.</li>
                </ul>
              ) : (
                <ul className="list-disc list-inside space-y-1 text-[var(--muted)] text-[11px] leading-relaxed">
                  <li>Foreground application executable names (e.g. VS Code, Chrome).</li>
                  <li>Duration of active software windows on your primary screen.</li>
                </ul>
              )}
              <div className="pt-2 text-[11px] text-[var(--muted)] border-t border-[var(--border)]">
                <strong className="text-[var(--text)]">Strict Privacy Invariant:</strong> All tracking data is processed and stored 100% locally on your computer. Keystrokes, screen recordings, and private browsing tabs are never recorded.
              </div>
            </div>

            {consentError && (
              <div className="flex items-center gap-2 p-3 text-xs rounded-xl bg-red-500/10 border border-red-500/20 text-red-400">
                <AlertTriangle className="size-4 shrink-0 text-red-400" />
                <span>{consentError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isConsentUpdating}
                onClick={() => {
                  setConsentError(null)
                  setConsentModalOpen(false)
                }}
                className="secondary-button px-4 py-2 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isConsentUpdating}
                onClick={handleGrantConsent}
                className="primary-button px-4 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {isConsentUpdating ? 'Persisting Consent...' : 'Grant Explicit Consent & Enable'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default SettingsPage
