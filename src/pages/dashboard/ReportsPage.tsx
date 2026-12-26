import { useState, useMemo, useEffect } from 'react'
import {
  BarChart3,
  BookmarkPlus,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileBarChart,
  FileText,
  GraduationCap,
  Laptop,
  RotateCcw,
  Trash2,
  TrendingUp,
  Zap,
} from 'lucide-react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { PageIntro, MiniMetric } from '../../components/layout'
import { DaybitChartTooltip, ProductivityChartTip } from '../../components/charts'
import { reportService, trackingService, studyService } from '../../core/services'
import { toLocalDateInputValue } from '../../core/utils/manualStudyInterval'
import { useSettings, useStudy, useTracking } from '../../state'
import { useChartPalette } from '../../core/theme/chartPalette'
import type { SavedReport } from '../../core/models'
import { calculateAxisScale } from '../../core/utils'
import { formatDurationSeconds } from '../../core/utils/formatters'
import { getCycleBounds, getPeriodCycleBounds, type CycleConfig } from '../../core/utils/cycle'

interface TrendItem {
  period: string
  score: number
  focus: number
  category?: string
}

function buildDateRangeCycleDates(startDate: string, endDate: string): string[] {
  const s = new Date(`${startDate}T00:00:00.000Z`)
  const e = new Date(`${endDate}T00:00:00.000Z`)
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || s > e) return []
  const dates: string[] = []
  const cur = new Date(s)
  let guard = 0
  while (cur <= e && guard < 2000) {
    dates.push(cur.toISOString().slice(0, 10))
    cur.setUTCDate(cur.getUTCDate() + 1)
    guard += 1
  }
  return dates
}

function downsampleTrendForChart(points: TrendItem[], maxPoints = 90): TrendItem[] {
  if (points.length <= maxPoints) return points
  const bucketSize = Math.ceil(points.length / maxPoints)
  const out: TrendItem[] = []
  for (let i = 0; i < points.length; i += bucketSize) {
    const slice = points.slice(i, i + bucketSize)
    const avgScore = Math.round(slice.reduce((sum, p) => sum + p.score, 0) / slice.length)
    const totalFocus = Number(slice.reduce((sum, p) => sum + p.focus, 0).toFixed(2))
    out.push({
      period: slice.length > 1 ? `${slice[0].period}–${slice[slice.length - 1].period}` : slice[0].period,
      score: avgScore,
      focus: totalFocus,
      category: slice[0].category,
    })
  }
  return out
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/**
 * Production guard governing whether a report snapshot can be saved.
 * Invariants:
 * 1. Historical saved reports are immutable and cannot create snapshots (prevents mixed live/historical snapshots).
 * 2. Daily and arbitrary Custom reports are not supported by the saved report format.
 */
export function canCreateReportSnapshot(range: string, selectedSavedReport: unknown | null): boolean {
  return (range === 'Weekly' || range === 'Monthly') && selectedSavedReport === null
}

export function ReportsPage() {
  const [range, setRange] = useState<'Daily' | 'Weekly' | 'Monthly' | 'Custom'>('Daily')
  const todayIso = useMemo(() => toLocalDateInputValue(new Date()), [])
  const [earliestDate, setEarliestDate] = useState<string>(todayIso)
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const d = new Date()
    d.setDate(d.getDate() - 13)
    return toLocalDateInputValue(d)
  })
  const [customEndDate, setCustomEndDate] = useState<string>(() => toLocalDateInputValue(new Date()))
  const [isLoadingCustomRange, setIsLoadingCustomRange] = useState(false)

  const nowCal = useMemo(() => new Date(), [])
  const [selectedYear, setSelectedYear] = useState<number>(() => nowCal.getFullYear())
  const [selectedMonth, setSelectedMonth] = useState<number>(() => nowCal.getMonth() + 1)
  const [availableYears, setAvailableYears] = useState<number[]>(() => [nowCal.getFullYear()])
  const [savedReports, setSavedReports] = useState<SavedReport[]>([])
  const [isLoadingMonthReports, setIsLoadingMonthReports] = useState(false)
  const [selectedSavedReport, setSelectedSavedReport] = useState<SavedReport | null>(null)
  const [visibleReportCount, setVisibleReportCount] = useState(20)
  const [downloadNotice, setDownloadNotice] = useState('')
  const { selectedDate } = useTracking()
  const { settings } = useSettings()
  const cycleConfig: CycleConfig = useMemo(() => ({
    resetTime: settings.cycleResetTime || '00:00',
    timezone: settings.cycleTimezone || 'auto',
    weekStartDay: settings.weekStartDay || 'monday',
  }), [settings.cycleResetTime, settings.cycleTimezone, settings.weekStartDay])

  const { sessions: trackingSessions, idleSessions } = useTracking()
  const { goals: studyGoals, sessions: studySessions, resources: studyResources } = useStudy()

  useEffect(() => {
    void (trackingService as any).getEarliestAvailableDate?.().then((d: string) => {
      if (d) setEarliestDate(d)
    })
    void (reportService as any).getAvailableReportYears?.().then((yrs: number[]) => {
      if (Array.isArray(yrs) && yrs.length > 0) setAvailableYears(yrs)
    })
    // Non-blocking background catch-up of missed automatic weekly reports
    void (reportService as any).reconcileMissedAutoWeeklyReports?.(4).catch(() => {})
  }, [])

  // Fetch selected month's saved reports directly from storage (no full-history load)
  useEffect(() => {
    let active = true
    const loadMonth = async () => {
      setIsLoadingMonthReports(true)
      try {
        const fn = (reportService as any).getSavedReportsForMonth
        const rows: SavedReport[] = typeof fn === 'function'
          ? await fn.call(reportService, selectedYear, selectedMonth)
          : reportService.getSavedReports()
        if (active) {
          setSavedReports(rows)
          setVisibleReportCount(20)
        }
      } finally {
        if (active) setIsLoadingMonthReports(false)
      }
    }
    void loadMonth()
    const unsub = reportService.subscribe(() => {
      void loadMonth()
    })
    return () => {
      active = false
      unsub()
    }
  }, [selectedYear, selectedMonth])

  const customCycleDates = useMemo(() => {
    if (range !== 'Custom') return []
    const clampedStart = customStartDate < earliestDate ? earliestDate : customStartDate
    const clampedEnd = customEndDate > todayIso ? todayIso : customEndDate
    return buildDateRangeCycleDates(clampedStart, clampedEnd)
  }, [range, customStartDate, customEndDate, earliestDate, todayIso])

  useEffect(() => {
    if (range !== 'Custom' || customCycleDates.length === 0) return
    let active = true
    const startMs = getCycleBounds(customCycleDates[0], cycleConfig).startEpochMs
    const endMs = getCycleBounds(customCycleDates[customCycleDates.length - 1], cycleConfig).endEpochMs
    const ensure = (trackingService as any).ensureDateRangeLoaded
    if (typeof ensure === 'function') {
      setIsLoadingCustomRange(true)
      ensure.call(trackingService, startMs, endMs).finally(() => {
        if (active) setIsLoadingCustomRange(false)
      })
    }
    return () => { active = false }
  }, [range, customCycleDates, cycleConfig])

  const liveSummary = useMemo(() => {
    if (range === 'Daily') return trackingService.getSummary(selectedDate, 'Daily')
    if (range === 'Weekly') return trackingService.getSummary(selectedDate, 'Weekly')
    if (range === 'Monthly') return trackingService.getSummary(selectedDate, 'Last 30 days')
    // Full-scope aggregation across arbitrary Custom cycleDates
    let totalActiveSeconds = 0
    let productiveSeconds = 0
    let unproductiveSeconds = 0
    let neutralSeconds = 0
    let studySeconds = 0
    let idleSeconds = 0
    for (const cd of customCycleDates) {
      const d = new Date(getCycleBounds(cd, cycleConfig).startEpochMs + 1)
      const s = trackingService.getSummary(d, 'Daily')
      totalActiveSeconds += (s.totalScreenTimeMinutes ?? s.totalMinutes) * 60
      productiveSeconds += (s.productiveMinutes || 0) * 60
      unproductiveSeconds += (s.unproductiveMinutes || 0) * 60
      neutralSeconds += (s.neutralMinutes || 0) * 60
      studySeconds += (s.studyMinutes || 0) * 60
      idleSeconds += (s.idleMinutes || 0) * 60
    }
    const denom = productiveSeconds + unproductiveSeconds + studySeconds
    const score = denom > 0 ? Math.round(((productiveSeconds + studySeconds) / denom) * 100) : 0
    const base = trackingService.getSummary(selectedDate, 'Daily')
    return {
      ...base,
      productivityScore: score,
      productiveMinutes: Math.round(productiveSeconds / 60),
      unproductiveMinutes: Math.round(unproductiveSeconds / 60),
      neutralMinutes: Math.round(neutralSeconds / 60),
      studyMinutes: Math.round(studySeconds / 60),
      idleMinutes: Math.round(idleSeconds / 60),
      totalMinutes: Math.round(totalActiveSeconds / 60),
      totalScreenTimeMinutes: Math.round(totalActiveSeconds / 60),
    }
  }, [range, selectedDate, customCycleDates, cycleConfig, trackingSessions, idleSessions, studySessions, studyResources])

  const activeTrend = useMemo(() => {
    if (selectedSavedReport) {
      return selectedSavedReport.trend
    }
    const cycleDates =
      range === 'Custom'
        ? customCycleDates
        : getPeriodCycleBounds(
            range === 'Daily' ? 'Last 7 days' : range === 'Weekly' ? 'Weekly' : 'Last 30 days',
            selectedDate,
            cycleConfig
          ).cycleDates
    return cycleDates.map((cycleDate) => {
      const date = new Date(getCycleBounds(cycleDate, cycleConfig).startEpochMs + 1)
      const summary = trackingService.getSummary(date, 'Daily')
      const [year, month, day] = cycleDate.split('-').map(Number)
      const periodLabel = new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', timeZone: 'UTC',
      })
      const topCategory = [...summary.distribution].sort((a, b) => (b.minutes || 0) - (a.minutes || 0))[0]?.name
      const focusedMins = (summary.productiveMinutes || 0) + (summary.studyMinutes || 0)
      return {
        period: periodLabel,
        score: summary.totalMinutes > 0 ? summary.productivityScore : 0,
        focus: Number((focusedMins / 60).toFixed(2)),
        category: topCategory,
      }
    })
  }, [range, selectedSavedReport, selectedDate, customCycleDates, cycleConfig, trackingSessions, idleSessions, studySessions, studyResources])

  const chartTrend = useMemo(() => downsampleTrendForChart(activeTrend, 90), [activeTrend])

  const yScale = useMemo(() => {
    return calculateAxisScale({
      values: activeTrend.map((d) => d.score),
      targetTickCount: 5,
      baselinePolicy: 'auto',
      integerOnly: true,
      unit: '%',
      minRange: 20,
    })
  }, [activeTrend])

  function handleSaveSnapshot() {
    if (!canCreateReportSnapshot(range, selectedSavedReport)) return
    const selectedCycleDates = getPeriodCycleBounds(
      range === 'Weekly' ? 'Weekly' : 'Last 30 days', selectedDate, cycleConfig
    ).cycleDates
    const label = range === 'Weekly'
      ? `Week of ${selectedCycleDates[0]}`
      : `30 cycles ending ${selectedCycleDates[selectedCycleDates.length - 1]}`
    const snap = reportService.createReportSnapshot(
      range === 'Monthly' ? 'Monthly' : 'Weekly',
      label,
      {
        score: liveSummary.productivityScore,
        focusSeconds: ((liveSummary.productiveMinutes || 0) + (liveSummary.studyMinutes || 0)) * 60,
        screenSeconds: (liveSummary.totalScreenTimeMinutes ?? liveSummary.totalMinutes) * 60,
        trend: activeTrend,
      },
      selectedDate
    )
    setSelectedSavedReport(snap)
    setDownloadNotice(`Saved ${snap.type.toLowerCase()} snapshot`)
    setTimeout(() => setDownloadNotice(''), 3000)
  }

  function handleDeleteReport(id: string, e: React.MouseEvent) {
    e.stopPropagation()
    reportService.deleteReport(id)
    if (selectedSavedReport?.id === id) {
      setSelectedSavedReport(null)
    }
  }

  function exportCsv() {
    const reportTitle = selectedSavedReport ? selectedSavedReport.date : range
    const csvRows = [
      `Daybit Productivity Export — ${reportTitle}`,
      `Generated: ${new Date().toLocaleDateString('en-US', { dateStyle: 'long' })}`,
      '',
      'Period,Productivity Score (%),Focus Hours,Primary Category',
      ...activeTrend.map(
        (item: TrendItem) => `${item.period},${item.score}%,${item.focus}h,${item.category || 'No category recorded'}`
      ),
    ]

    const csvContent = csvRows.join('\n')
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `daybit-${range.toLowerCase()}-report-${toLocalDateInputValue(new Date())}.csv`
    link.click()
    URL.revokeObjectURL(url)

    setDownloadNotice(`Exported ${range.toLowerCase()} report CSV`)
    setTimeout(() => setDownloadNotice(''), 3000)
  }

  const studyCycleDates = useMemo(() => {
    if (range === 'Custom') return customCycleDates
    return getPeriodCycleBounds(
      range === 'Daily' ? 'Daily' : range === 'Weekly' ? 'Weekly' : 'Last 30 days',
      selectedDate,
      cycleConfig
    ).cycleDates
  }, [range, selectedDate, customCycleDates, cycleConfig])

  const studyTimeSeconds = useMemo(() => {
    if (typeof studyService.getTotalStudySecondsForCycleDates === 'function') {
      return studyService.getTotalStudySecondsForCycleDates(studyCycleDates, cycleConfig)
    }
    return studyCycleDates.reduce((total, cycleDate) => {
      const date = new Date(getCycleBounds(cycleDate, cycleConfig).startEpochMs + 1)
      return total + studyService.getSummary(date, 'Daily').dailyDurationSeconds
    }, 0)
  }, [studyCycleDates, cycleConfig])

  const studyGoalSeconds = range === 'Weekly'
    ? studyGoals.weeklyGoalSeconds
    : range === 'Daily'
      ? studyGoals.dailyGoalSeconds
      : studyGoals.dailyGoalSeconds * 30

  const studyProgressPercent = Math.min(100, Math.round((studyTimeSeconds / Math.max(1, studyGoalSeconds)) * 100))

  const metrics = selectedSavedReport
    ? {
      score: `${selectedSavedReport.score}%`,
      focus: formatDurationSeconds(selectedSavedReport.focusSeconds),
      screen: formatDurationSeconds(selectedSavedReport.screenSeconds),
      studyTime: 'Not captured',
      studyNote: 'Study time is not included in saved snapshots',
      note: selectedSavedReport.summaryNote,
    }
    : {
      score: `${liveSummary.productivityScore}%`,
      focus: formatDurationSeconds(((liveSummary.productiveMinutes || 0) + (liveSummary.studyMinutes || 0)) * 60),
      screen: formatDurationSeconds((liveSummary.totalScreenTimeMinutes ?? liveSummary.totalMinutes) * 60),
      studyTime: formatDurationSeconds(studyTimeSeconds),
      studyNote: `Goal: ${formatDurationSeconds(studyGoalSeconds)} (${studyProgressPercent}%)`,
      note: liveSummary.totalMinutes > 0 ? 'Calculated from recorded activity' : 'No activity recorded for this period',
    }

  const chartPalette = useChartPalette()

  const categoryMetrics = [
    { label: 'Study', minutes: selectedSavedReport ? null : (liveSummary.studyMinutes ?? 0), color: chartPalette.categories.Study },
    { label: 'Productive', minutes: selectedSavedReport ? null : liveSummary.productiveMinutes, color: chartPalette.categories.Development },
    { label: 'Distracting', minutes: selectedSavedReport ? null : liveSummary.unproductiveMinutes, color: chartPalette.categories.Entertainment },
    { label: 'Neutral', minutes: selectedSavedReport ? null : liveSummary.neutralMinutes, color: '#38bdf8' },
    { label: 'Ambiguous', minutes: selectedSavedReport ? null : (liveSummary.ambiguousMinutes || 0), color: chartPalette.categories.Ambiguous },
    { label: 'Idle', minutes: selectedSavedReport ? null : liveSummary.idleMinutes, color: 'var(--muted)' },
  ]
  const categoryDenominator = selectedSavedReport
    ? 0
    : liveSummary.totalMinutes + liveSummary.idleMinutes

  return (
    <>
      <PageIntro
        eyebrow="Performance reports"
        title="Turn patterns into progress"
        description="Compare productivity over time, revisit historical reports, and export your activity data."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {downloadNotice && (
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] bg-[var(--soft-accent)] px-3 py-1.5 rounded-xl border border-[var(--border)]">
                <Check className="size-3.5" /> {downloadNotice}
              </span>
            )}
            <button
              onClick={handleSaveSnapshot}
              disabled={!canCreateReportSnapshot(range, selectedSavedReport)}
              title={
                selectedSavedReport !== null
                  ? 'Snapshot creation is disabled while viewing historical reports'
                  : range === 'Daily'
                    ? 'Daily snapshots are not supported by the saved report format'
                    : undefined
              }
              className="secondary-button text-xs font-semibold h-10 px-3.5 flex items-center justify-center gap-1.5 border border-[var(--border)] rounded-xl bg-[var(--card)] hover:bg-[var(--hover)] text-[var(--text)] transition disabled:opacity-40 disabled:cursor-not-allowed w-full sm:w-auto"
              type="button"
            >
              <BookmarkPlus className="size-4 text-[var(--accent)]" /> Save snapshot
            </button>
            <button onClick={exportCsv} className="primary-button w-full sm:w-auto justify-center" type="button">
              <Download className="size-4" /> Export CSV
            </button>
          </div>
        }
      />

      {/* Historical Report Banner */}
      {selectedSavedReport && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft-accent)] p-4 text-xs font-semibold text-[var(--text)]">
          <div className="flex items-center gap-2">
            <FileBarChart className="size-4 text-[var(--accent)]" />
            <span>
              Viewing historical archived report: <b>{selectedSavedReport.date}</b> ({selectedSavedReport.type})
            </span>
          </div>
          <button
            onClick={() => setSelectedSavedReport(null)}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--card)] px-3 py-1.5 text-xs text-[var(--text)] border border-[var(--border)] hover:bg-[var(--hover)] transition"
          >
            <RotateCcw className="size-3" /> Return to live period
          </button>
        </div>
      )}

      <section className="mt-4 sm:mt-5 flex flex-wrap items-center gap-3">
        <div className="flex w-fit rounded-xl border border-[var(--border)] bg-[var(--card)] p-1">
          {(['Daily', 'Weekly', 'Monthly', 'Custom'] as const).map((item) => (
            <button
              key={item}
              onClick={() => {
                setRange(item)
                setSelectedSavedReport(null)
              }}
              className={`rounded-lg px-3.5 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold transition ${range === item && !selectedSavedReport ? 'gradient-bg text-white' : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
            >
              {item}
            </button>
          ))}
        </div>
        {range === 'Custom' && !selectedSavedReport && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs">
            <span className="text-[var(--muted)] font-medium">Range:</span>
            <input
              type="date"
              min={earliestDate}
              max={customEndDate}
              value={customStartDate}
              onChange={(e) => setCustomStartDate(e.target.value)}
              aria-label="Custom report start date"
              className="rounded-lg border border-[var(--border)] bg-[var(--hover)] px-2 py-1 text-xs text-[var(--text)] outline-none"
            />
            <span className="text-[var(--muted)]">to</span>
            <input
              type="date"
              min={customStartDate}
              max={todayIso}
              value={customEndDate}
              onChange={(e) => setCustomEndDate(e.target.value)}
              aria-label="Custom report end date"
              className="rounded-lg border border-[var(--border)] bg-[var(--hover)] px-2 py-1 text-xs text-[var(--text)] outline-none"
            />
            {isLoadingCustomRange && <span className="text-[11px] text-[var(--muted)]">Loading…</span>}
          </div>
        )}
      </section>

      <section className="mt-4 sm:mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:gap-5">
        <MiniMetric
          label={`${range} score`}
          value={metrics.score}
          note={metrics.note}
          icon={BarChart3}
        />
        <MiniMetric
          label="Focus time"
          value={metrics.focus}
          note={selectedSavedReport ? 'Saved productive-time total' : 'Classified productive activity'}
          icon={Zap}
        />
        <MiniMetric
          label="Screen time"
          value={metrics.screen}
          note={selectedSavedReport ? 'Saved activity total' : 'Total classified activity'}
          icon={Laptop}
        />
        <MiniMetric
          label={range === 'Weekly' ? 'Weekly study time' : range === 'Daily' ? 'Daily study time' : 'Monthly study time'}
          value={metrics.studyTime}
          note={metrics.studyNote}
          icon={GraduationCap}
        />
      </section>

      <section
        className="mt-4 sm:mt-5 lg:mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5 sm:gap-4"
        aria-label="Activity category totals"
      >
        {categoryMetrics.map((metric) => (
          <div
            key={metric.label}
            className="card p-3.5 sm:p-4 flex flex-col justify-between h-full min-w-0 last:col-span-2 sm:last:col-span-1"
          >
            <div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: metric.color }} />
                <span className="text-[11px] sm:text-xs font-semibold text-[var(--muted)] truncate">{metric.label}</span>
              </div>
              <div className="mt-1.5 text-base sm:text-lg font-bold text-[var(--text)] tracking-tight tabular-nums">
                {metric.minutes === null ? 'Not captured' : formatDurationSeconds(metric.minutes * 60)}
              </div>
            </div>
            <div className="mt-2 text-[10px] sm:text-[11px] text-[var(--muted)] leading-relaxed">
              {metric.minutes === null
                ? 'Not included in saved snapshot'
                : categoryDenominator > 0
                  ? `${Math.round((metric.minutes / categoryDenominator) * 100)}% of activity and idle`
                  : 'No activity recorded'}
            </div>
          </div>
        ))}
      </section>

      <section className="card mt-4 sm:mt-5 lg:mt-6 p-4 sm:p-6 w-full min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="min-w-0">
            <div className="section-title">
              {range === 'Daily' ? 'Daily productivity trend' : range === 'Weekly' ? 'Weekly productivity comparison' : 'Monthly score comparison'}
            </div>
            <div className="mt-1 text-xs text-[var(--muted)]">
              {range === 'Daily' ? 'Daily scores across the last 7 cycles' : range === 'Weekly' ? 'Daily scores in the selected cycle week' : 'Daily scores across the selected 30 cycles'}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {yScale.isTruncated && (
              <span
                className="rounded-full bg-[var(--soft-accent)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]"
                title={yScale.truncationNotice}
              >
                Baseline: {yScale.formatTick(yScale.baseline)} (truncated)
              </span>
            )}
            {activeTrend.some((item) => item.score > 0) && (
              <span className="status-pill">Based on recorded activity</span>
            )}
          </div>
        </div>
        <div className="mt-5 h-64 sm:h-72 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartTrend} margin={{ top: 12, right: 16, left: -16, bottom: 4 }}>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="4 6" />
              <XAxis dataKey="period" axisLine={false} tickLine={false} minTickGap={10} tick={{ fill: 'var(--muted)', fontSize: 11 }} dy={6} />
              <YAxis
                domain={yScale.domain}
                ticks={yScale.ticks}
                tickFormatter={yScale.formatTick}
                axisLine={false}
                tickLine={false}
                tick={{ fill: 'var(--muted)', fontSize: 11 }}
              />
              <Tooltip
                content={<DaybitChartTooltip valueType="percentage" />}
                cursor={{ stroke: 'var(--chart-grid)', strokeWidth: 1, strokeDasharray: '4 6' }}
              />
              <Line
                type="monotone"
                dataKey="score"
                name="Productivity score"
                stroke="var(--accent)"
                strokeWidth={3}
                dot={{ fill: 'var(--accent)', strokeWidth: 0, r: 3 }}
                activeDot={{ fill: 'var(--accent)', stroke: 'var(--card)', strokeWidth: 2, r: 5 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="mt-4 sm:mt-5 lg:mt-6 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)]">
        <div className="card min-w-0 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="section-title">Saved reports</div>
              <div className="text-xs text-[var(--muted)] mt-1">Auto-weekly summaries &amp; manual snapshots by month</div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => {
                  if (selectedMonth === 1) {
                    setSelectedMonth(12)
                    setSelectedYear((y) => y - 1)
                  } else {
                    setSelectedMonth((m) => m - 1)
                  }
                }}
                className="rounded-lg border border-[var(--border)] p-1.5 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <select
                aria-label="Select report month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="rounded-lg border border-[var(--border)] bg-[var(--hover)] px-2 py-1 text-xs font-semibold text-[var(--text)] outline-none"
              >
                {MONTH_NAMES.map((mName, idx) => (
                  <option key={mName} value={idx + 1}>{mName}</option>
                ))}
              </select>
              <select
                aria-label="Select report year"
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="rounded-lg border border-[var(--border)] bg-[var(--hover)] px-2 py-1 text-xs font-semibold text-[var(--text)] outline-none"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => {
                  if (selectedMonth === 12) {
                    setSelectedMonth(1)
                    setSelectedYear((y) => y + 1)
                  } else {
                    setSelectedMonth((m) => m + 1)
                  }
                }}
                className="rounded-lg border border-[var(--border)] p-1.5 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition"
              >
                <ChevronRight className="size-3.5" />
              </button>
              {(selectedYear !== nowCal.getFullYear() || selectedMonth !== nowCal.getMonth() + 1) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedYear(nowCal.getFullYear())
                    setSelectedMonth(nowCal.getMonth() + 1)
                  }}
                  className="rounded-lg border border-[var(--border)] bg-[var(--soft-accent)] px-2 py-1 text-[11px] font-semibold text-[var(--accent)] hover:opacity-85 transition"
                >
                  Current Month
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2 mt-4 max-h-[360px] overflow-y-auto no-scrollbar pr-0.5">
            {isLoadingMonthReports ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] p-8 text-center text-xs text-[var(--muted)]">
                Loading {MONTH_NAMES[selectedMonth - 1]} {selectedYear} reports…
              </div>
            ) : savedReports.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] p-8 text-center text-xs text-[var(--muted)]">
                No reports recorded for {MONTH_NAMES[selectedMonth - 1]} {selectedYear}.
              </div>
            ) : (
              savedReports.slice(0, visibleReportCount).map((rep) => {
                const isSelected = selectedSavedReport?.id === rep.id
                const isAutoWeekly = rep.reportOrigin === 'auto_weekly' || rep.source === 'system'
                return (
                  <div
                    key={rep.id}
                    onClick={() => setSelectedSavedReport(rep)}
                    className={`group flex w-full items-center gap-3 rounded-xl border p-3 text-left transition cursor-pointer ${isSelected
                      ? 'border-[var(--accent)] bg-[var(--soft-accent)] shadow-sm'
                      : 'border-transparent hover:border-[var(--border)] hover:bg-[var(--hover)]'
                      }`}
                  >
                    <span className="grid size-9 sm:size-10 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)] shrink-0">
                      <FileBarChart className="size-4 sm:size-[18px]" />
                    </span>
                    <span className="flex-1 min-w-0 pr-1">
                      <div className="flex items-center gap-1.5">
                        <b className="block text-sm text-[var(--text)] truncate">{rep.date}</b>
                        {rep.isSample ? (
                          <span className="rounded-md border border-[var(--border)] bg-[var(--hover)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--muted)]">
                            Sample
                          </span>
                        ) : isAutoWeekly ? (
                          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-400">
                            Auto weekly
                          </span>
                        ) : (
                          <span className="rounded-md border border-[var(--accent)]/30 bg-[var(--soft-accent)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--accent)]">
                            User snapshot
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-[var(--muted)]">{rep.type}</span>
                    </span>
                    <b className="text-sm text-[var(--text)] shrink-0 tabular-nums">{rep.score}%</b>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteReport(rep.id, e)}
                      title="Delete saved report"
                      className="opacity-0 group-hover:opacity-100 p-1 text-[var(--muted)] hover:text-rose-400 transition"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                    <ChevronRight className="size-4 text-[var(--muted)] shrink-0" />
                  </div>
                )
              })
            )}
            {savedReports.length > visibleReportCount && (
              <div className="pt-2 flex items-center justify-between gap-2 border-t border-[var(--border)]">
                <span className="text-[11px] text-[var(--muted)]">
                  Showing {visibleReportCount} of {savedReports.length} snapshots
                </span>
                <button
                  type="button"
                  onClick={() => setVisibleReportCount((c) => c + 20)}
                  className="text-xs font-semibold text-[var(--accent)] hover:opacity-75 transition"
                >
                  Show more ({Math.min(20, savedReports.length - visibleReportCount)})
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="gradient-bg min-w-0 rounded-2xl p-5 sm:p-6 text-white">
          <FileText className="size-6" />
          <div className="mt-8 text-xs text-white/70">INSIGHT OF THE WEEK</div>
          <div className="mt-2 text-lg sm:text-xl font-bold">No time-of-day insight available</div>
          <p className="mt-3 text-xs leading-5 text-white/70">
            Daybit needs timestamped activity across enough days before it can report a reliable focus pattern.
          </p>
        </div>
      </section>
    </>
  )
}

export default ReportsPage


