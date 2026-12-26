import type { IReportService, ReportSnapshotMetrics } from '../contracts/IReportService'
import type { SavedReport } from '../../models/report.model'
import { getStoredItem, setStoredItem } from '../../utils/storage'
import { storageAdapter } from '../storage/storageRegistry'
import { trackingService } from './mockTrackingService'
import { dataModeService } from '../dataModeService'
import { DemoDataRegistry } from '../demo/demoDataRegistry'
import { BoundedDerivedCache, InFlightDeduplicator } from '../../utils/derivedSummaryCache'
import {
  getAlignedWeekBounds,
  getCycleBounds,
  getCycleDateForTimestamp,
  type CycleConfig,
} from '../../utils/cycle'
import { settingsService } from './mockSettingsService'

export class MockReportService implements IReportService {
  private listeners: Array<() => void> = []
  private cachedReports: SavedReport[] | null = null
  private monthCache = new BoundedDerivedCache<SavedReport[]>(24)
  private monthFetchDeduplicator = new InFlightDeduplicator<SavedReport[]>()
  private autoWeeklyInFlight = new InFlightDeduplicator<SavedReport | null>()
  private pendingMutations: Set<Promise<unknown>> = new Set()
  private initPromise: Promise<void> | null = null

  constructor() {
    this.initialize().catch(() => { })
    // Re-render when switching between Real and Demo mode
    dataModeService.subscribe(() => {
      this.monthCache.clear()
      this.notify()
    })
  }

  public getReportMonthKey(report: SavedReport): string {
    if (report.reportOrigin === 'auto_weekly' || report.id.startsWith('auto-weekly-')) {
      if (report.periodEndMonth && /^\d{4}-\d{2}$/.test(report.periodEndMonth)) {
        return report.periodEndMonth
      }
      if (report.periodEnd && /^\d{4}-\d{2}/.test(report.periodEnd)) {
        return report.periodEnd.slice(0, 7)
      }
      const rangeMatch = report.date?.match(/^\d{4}-\d{2}-\d{2}\s*[–-]\s*(\d{4}-\d{2})-\d{2}$/)
      if (rangeMatch) {
        return rangeMatch[1]
      }
    }
    const ts = report.createdAt || report.updatedAt || report.date || ''
    if (/^\d{4}-\d{2}/.test(ts)) {
      return ts.slice(0, 7)
    }
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  }

  public async initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise

    this.initPromise = (async () => {
      try {
        await storageAdapter.initialize()
        if (this.cachedReports === null) {
          const now = new Date()
          const currentMonthRows = await this.getSavedReportsForMonth(now.getFullYear(), now.getMonth() + 1)
          if (currentMonthRows.length > 0) {
            this.cachedReports = currentMonthRows
            this.notify()
            return
          }

          // In real mode, fresh installation starts with ZERO saved reports
          const stored = getStoredItem<SavedReport[]>('saved-reports', [])
          this.cachedReports = stored.filter((r) => !r.isDemo)
          this.notify()
        }
      } catch (err) {
        console.warn('ReportService initialize error:', err)
      }
    })()

    return this.initPromise
  }

  public async getSavedReportsForMonth(year: number, month: number): Promise<SavedReport[]> {
    const monthKey = `${year}-${String(month).padStart(2, '0')}`
    if (dataModeService.isDemoMode()) {
      return this.getSavedReports().filter((r) => this.getReportMonthKey(r) === monthKey)
    }
    const cached = this.monthCache.get(monthKey)
    if (cached) return cached

    return await this.monthFetchDeduplicator.run(`month:${monthKey}`, async () => {
      if (this.pendingMutations.size > 0) {
        await Promise.allSettled(Array.from(this.pendingMutations))
      }
      const monthStart = `${monthKey}-01T00:00:00.000Z`
      const nextMonth = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
      const monthEnd = `${nextMonth}-01T00:00:00.000Z`

      // Query reports created in this month OR auto-weekly reports whose periodEndMonth matches
      const [createdRows, autoWeeklyRows] = await Promise.all([
        storageAdapter.query('saved_reports', {
          filter: { createdAt: { gte: monthStart, lt: monthEnd } },
          orderBy: { field: 'createdAt', direction: 'desc' },
        }),
        storageAdapter.query('saved_reports', {
          filter: { periodEndMonth: { eq: monthKey } },
        }),
      ])

      const byId = new Map<string, SavedReport>()
      for (const r of [...(createdRows || []), ...(autoWeeklyRows || [])]) {
        if (!r.isDemo && !r.deletedAt && this.getReportMonthKey(r) === monthKey) {
          byId.set(r.id, r)
        }
      }
      const result = Array.from(byId.values()).sort((a, b) =>
        (b.periodEnd || b.createdAt).localeCompare(a.periodEnd || a.createdAt)
      )
      this.monthCache.set(monthKey, result)
      return result
    })
  }

  public async getAvailableReportYears(): Promise<number[]> {
    const currentYear = new Date().getFullYear()
    const years = new Set<number>([currentYear])
    if (dataModeService.isDemoMode()) {
      for (const r of this.getSavedReports()) {
        const y = parseInt(this.getReportMonthKey(r).slice(0, 4), 10)
        if (Number.isFinite(y)) years.add(y)
      }
      return Array.from(years).sort((a, b) => b - a)
    }
    try {
      const [earliest, latest] = await Promise.all([
        storageAdapter.query('saved_reports', { orderBy: { field: 'createdAt', direction: 'asc' }, limit: 1 }),
        storageAdapter.query('saved_reports', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 1 }),
      ])
      for (const r of [...(earliest || []), ...(latest || [])]) {
        const y = parseInt(this.getReportMonthKey(r).slice(0, 4), 10)
        if (Number.isFinite(y) && y >= 2020 && y <= currentYear + 1) years.add(y)
      }
    } catch { }
    const minY = Math.min(...years)
    const allYears: number[] = []
    for (let y = currentYear; y >= minY; y--) allYears.push(y)
    return allYears
  }

  public async upsertAutoWeeklyForCycleDate(
    cycleDate: string,
    overrideConfig?: CycleConfig,
  ): Promise<SavedReport | null> {
    if (dataModeService.isDemoMode()) return null
    const s = settingsService.getSettings()
    const cycleConfig: CycleConfig = overrideConfig || {
      resetTime: s.cycleResetTime || '00:00',
      timezone: s.cycleTimezone || 'auto',
      weekStartDay: s.weekStartDay || 'monday',
    }
    const weekBounds = getAlignedWeekBounds(cycleDate, cycleConfig)
    const stableId = `auto-weekly-${weekBounds.weekStartDate}`

    return await this.autoWeeklyInFlight.run(stableId, async () => {
      await trackingService.ensureDateRangeLoaded?.(weekBounds.startEpochMs, weekBounds.endEpochMs)
      const existing = await storageAdapter.getById('saved_reports', stableId).catch(() => null)
      // Never overwrite intentionally saved manual snapshots
      if (existing && (existing.reportOrigin === 'manual_snapshot' || existing.source === 'manual')) {
        return existing
      }

      const anchorDate = new Date(weekBounds.startEpochMs + 1)
      const weekSummary = trackingService.getSummary(anchorDate, 'Weekly')
      const trend = weekBounds.cycleDates.map((cd) => {
        const d = new Date(getCycleBounds(cd, cycleConfig).startEpochMs + 1)
        const daily = trackingService.getSummary(d, 'Daily')
        const [yr, mo, dy] = cd.split('-').map(Number)
        const label = new Date(Date.UTC(yr, mo - 1, dy)).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        })
        const topCat = [...daily.distribution].sort((a, b) => (b.minutes || 0) - (a.minutes || 0))[0]?.name
        return {
          period: label,
          score: daily.totalMinutes > 0 ? daily.productivityScore : 0,
          focus: Number((((daily.productiveMinutes || 0) + (daily.studyMinutes || 0)) / 60).toFixed(2)),
          category: topCat,
        }
      })

      const bestItem = [...trend].sort((a, b) => b.score - a.score)[0]
      const periodStart = weekBounds.cycleDates[0]
      const periodEnd = weekBounds.cycleDates[weekBounds.cycleDates.length - 1]
      const periodEndMonth = periodEnd.slice(0, 7)
      const nowIso = new Date().toISOString()

      const { studyService } = await import('./mockStudyService')
      const authoritativeStudySeconds =
        typeof studyService.getTotalStudySecondsForCycleDates === 'function'
          ? studyService.getTotalStudySecondsForCycleDates(weekBounds.cycleDates, cycleConfig)
          : (weekSummary.studyMinutes || 0) * 60

      const report: SavedReport = {
        id: stableId,
        userId: 'usr-local-demo',
        title: `Weekly Summary (${periodStart} – ${periodEnd})`,
        date: `${periodStart} – ${periodEnd}`,
        type: 'Weekly report',
        range: 'Weekly',
        score: weekSummary.productivityScore,
        focusSeconds: ((weekSummary.productiveMinutes || 0) + (weekSummary.studyMinutes || 0)) * 60,
        screenSeconds: (weekSummary.totalScreenTimeMinutes ?? weekSummary.totalMinutes) * 60,
        bestDay: bestItem ? `${bestItem.period} (${bestItem.score}%)` : 'No activity',
        summaryNote: `Automatically maintained weekly summary (${periodStart} to ${periodEnd}).`,
        trend,
        topApps: (weekSummary.topApps || []).slice(0, 5).map((a) => ({
          name: a.name,
          durationSeconds: (a.minutes || 0) * 60,
          percent: a.percent,
        })),
        syncStatus: 'local_only',
        version: existing ? (existing.version || 1) + 1 : 1,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        isArchived: false,
        isSample: false,
        isDemo: false,
        source: 'system',
        reportOrigin: 'auto_weekly',
        periodStart,
        periodEnd,
        periodEndMonth,
        studySeconds: authoritativeStudySeconds,
      }

      if (existing) {
        await storageAdapter.update('saved_reports', stableId, report)
      } else {
        await storageAdapter.insert('saved_reports', report)
      }

      this.monthCache.invalidatePrefix(periodEndMonth)
      const currentList = this.cachedReports || []
      this.cachedReports = [report, ...currentList.filter((r) => r.id !== stableId)]
      setStoredItem('saved-reports', this.cachedReports)
      this.notify()
      return report
    })
  }

  public async reconcileMissedAutoWeeklyReports(lookbackWeeks = 4): Promise<SavedReport[]> {
    if (dataModeService.isDemoMode()) return []
    const s = settingsService.getSettings()
    const cycleConfig: CycleConfig = {
      resetTime: s.cycleResetTime || '00:00',
      timezone: s.cycleTimezone || 'auto',
      weekStartDay: s.weekStartDay || 'monday',
    }
    const todayCycle = getCycleDateForTimestamp(Date.now(), cycleConfig)
    const results: SavedReport[] = []
    for (let w = 0; w < lookbackWeeks; w++) {
      const [y, m, d] = todayCycle.split('-').map(Number)
      const targetDate = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) - w * 7)).toISOString().slice(0, 10)
      const weekBounds = getAlignedWeekBounds(targetDate, cycleConfig)
      const stableId = `auto-weekly-${weekBounds.weekStartDate}`
      const existing = await storageAdapter.getById('saved_reports', stableId).catch(() => null)
      if (!existing || w === 0) {
        const upserted = await this.upsertAutoWeeklyForCycleDate(targetDate, cycleConfig)
        if (upserted) results.push(upserted)
      }
    }
    return results
  }

  subscribe(listener: () => void): () => void {
    this.listeners.push(listener)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener)
    }
  }

  private notify(): void {
    this.listeners.forEach((l) => l())
  }

  getSavedReports(options?: { includeArchived?: boolean; includeDeleted?: boolean }): SavedReport[] {
    if (dataModeService.isDemoMode()) {
      const demoReports = DemoDataRegistry.getSavedReports()
      return demoReports.filter((r) => {
        if (!options?.includeDeleted && r.deletedAt !== null) {
          return false
        }
        if (options?.includeArchived === false && r.isArchived) {
          return false
        }
        return true
      })
    }

    const reports = this.cachedReports ?? getStoredItem<SavedReport[]>('saved-reports', [])
    return reports.filter((r) => {
      if (r.isDemo) {
        return false
      }
      if (!options?.includeDeleted && r.deletedAt !== null) {
        return false
      }
      if (options?.includeArchived === false && r.isArchived) {
        return false
      }
      return true
    })
  }

  getReportById(id: string): SavedReport | undefined {
    return this.getSavedReports({ includeArchived: true, includeDeleted: true }).find((r) => r.id === id)
  }

  createReportSnapshot(range: 'Weekly' | 'Monthly', label: string, metrics?: ReportSnapshotMetrics, selectedDate?: Date): SavedReport {
    const isDemo = dataModeService.isDemoMode()
    const now = new Date().toISOString()
    const currentTopApps = trackingService.getTopApps(
      range === 'Weekly' ? 'Weekly' : 'Last 30 days',
      selectedDate
    )
    const totalTopSeconds = currentTopApps.reduce((acc, a) => acc + (a.minutes ?? 0) * 60, 0) || 1

    let reportTopApps: Array<{ name: string; durationSeconds: number; percent: number }> = []
    if (currentTopApps.length > 0) {
      reportTopApps = currentTopApps.slice(0, 5).map((a) => {
        const mins = a.minutes ?? 0
        return {
          name: a.name,
          durationSeconds: mins * 60,
          percent: Math.round(((mins * 60) / totalTopSeconds) * 100),
        }
      })
    } else if (isDemo) {
      // In demo mode only, fallback to sample top app distribution
      reportTopApps = [
        { name: 'VS Code', durationSeconds: 15 * 3600, percent: 50 },
        { name: 'Chrome', durationSeconds: 9 * 3600, percent: 30 },
        { name: 'Figma', durationSeconds: 6 * 3600, percent: 20 },
      ]
    } else {
      // In Real Mode with no activity, strictly represent as empty data (no fabricated apps)
      reportTopApps = []
    }

    let resolvedScore = metrics?.score ?? 0
    let resolvedFocus = metrics?.focusSeconds ?? 0
    let resolvedScreen = metrics?.screenSeconds ?? 0
    let resolvedBestDay = 'No activity recorded'
    let resolvedTrend: Array<{ period: string; score: number; focus: number; category?: string }> = metrics?.trend || []
    let resolvedSummaryNote = `Manual export snapshot generated on ${new Date().toLocaleDateString('en-US', { dateStyle: 'medium' })}`

    if (isDemo && !metrics) {
      resolvedFocus = range === 'Weekly' ? 29 * 3600 + 15 * 60 : 130 * 3600
      resolvedScreen = range === 'Weekly' ? 42 * 3600 + 10 * 60 : 178 * 3600 + 30 * 60
      resolvedScore = 70
      resolvedBestDay = 'Wednesday (76%)'
      resolvedTrend = [
        { period: 'P1', score: 66, focus: 4.1, category: 'Development' },
        { period: 'P2', score: 70, focus: 4.7, category: 'Development' },
        { period: 'P3', score: 74, focus: 5.2, category: 'Development' },
      ]
    } else if (!isDemo && !metrics && currentTopApps.length === 0) {
      resolvedSummaryNote = 'No user activity recorded for this period.'
    }

    const newReport: SavedReport = {
      id: isDemo
        ? `demo-rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        : `rep-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      userId: isDemo ? 'usr-demo' : 'usr-local-demo',
      title: `${label} Snapshot`,
      date: label,
      type: range === 'Weekly' ? 'Weekly report' : 'Monthly report',
      range,
      score: resolvedScore,
      focusSeconds: resolvedFocus,
      screenSeconds: resolvedScreen,
      bestDay: resolvedBestDay,
      summaryNote: resolvedSummaryNote,
      trend: resolvedTrend,
      topApps: reportTopApps,
      syncStatus: 'local_only',
      version: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      isArchived: true,
      isSample: false,
      isDemo,
      source: isDemo ? 'demo' : 'manual',
      reportOrigin: 'manual_snapshot',
    }

    if (isDemo) {
      const currentDemo = DemoDataRegistry.getSavedReports()
      const updatedDemo = [newReport, ...currentDemo.filter((r) => r.id !== newReport.id)]
      DemoDataRegistry.setSavedReports(updatedDemo)
      this.monthCache.clear()
      this.notify()
      return newReport
    }

    storageAdapter.insert('saved_reports', newReport).catch(() => { })
    const reports = this.getSavedReports({ includeArchived: true, includeDeleted: true })
    const updated = [newReport, ...reports.filter((r) => r.id !== newReport.id)]
    this.cachedReports = updated
    this.monthCache.invalidatePrefix(this.getReportMonthKey(newReport))
    setStoredItem('saved-reports', updated)
    this.notify()
    return newReport
  }

  deleteReport(id: string): boolean {
    if (dataModeService.isDemoMode()) {
      const currentDemo = DemoDataRegistry.getSavedReports()
      const index = currentDemo.findIndex((r) => r.id === id)
      if (index === -1) return false
      const updated = [...currentDemo]
      updated[index] = {
        ...updated[index],
        deletedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      DemoDataRegistry.setSavedReports(updated)
      this.monthCache.clear()
      this.notify()
      return true
    }

    const p = storageAdapter
      .softDelete('saved_reports', id)
      .catch(() => { })
      .finally(() => {
        this.pendingMutations.delete(p)
        this.monthCache.clear()
      })
    this.pendingMutations.add(p)
    const reports = this.getSavedReports({ includeArchived: true, includeDeleted: true })
    const index = reports.findIndex((r) => r.id === id)
    if (index === -1) {
      this.monthCache.clear()
      this.notify()
      return true
    }

    // Soft-delete: mark with deletedAt timestamp
    const updated = [...reports]
    updated[index] = {
      ...updated[index],
      deletedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    this.cachedReports = updated
    this.monthCache.clear()
    setStoredItem('saved-reports', updated)
    this.notify()
    return true
  }

  async restoreReport(id: string): Promise<boolean> {
    if (dataModeService.isDemoMode()) {
      const currentDemo = DemoDataRegistry.getSavedReports()
      const index = currentDemo.findIndex((r) => r.id === id)
      if (index === -1) return false
      const updated = [...currentDemo]
      updated[index] = {
        ...updated[index],
        deletedAt: null,
        updatedAt: new Date().toISOString(),
      }
      DemoDataRegistry.setSavedReports(updated)
      this.monthCache.clear()
      this.notify()
      return true
    }

    const p = storageAdapter
      .restore('saved_reports', id)
      .catch(() => { })
      .finally(() => {
        this.pendingMutations.delete(p)
        this.monthCache.clear()
      })
    this.pendingMutations.add(p)
    const reports = this.getSavedReports({ includeArchived: true, includeDeleted: true })
    const index = reports.findIndex((r) => r.id === id)
    if (index === -1) {
      this.monthCache.clear()
      this.notify()
      return true
    }

    const updated = [...reports]
    updated[index] = {
      ...updated[index],
      deletedAt: null,
      updatedAt: new Date().toISOString(),
    }
    this.cachedReports = updated
    this.monthCache.clear()
    setStoredItem('saved-reports', updated)
    this.notify()
    return true
  }
}

export const reportService = new MockReportService()
