import { useState, useMemo } from 'react'
import {
  AppWindow,
  Clock3,
  Code2,
  EyeOff,
  FileText,
  Filter,
  Globe2,
  GraduationCap,
  Laptop,
  MessageSquare,
  MousePointer2,
  Music,
  Play,
  Search,
  Sparkles,
  Terminal,
  Video,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { PageIntro, MiniMetric } from '../../components/layout'
import { DaybitChartTooltip, AppCategoriesDonutChart, processCategoryBreakdown } from '../../components/charts'
import { useSettings, useTracking } from '../../state'
import { trackingService } from '../../core/services'
import { calculateAxisScale } from '../../core/utils'
import { formatMinutes } from '../../core/utils/formatters'
import type { ActivitySession } from '../../core/models'
import { getPeriodCycleBounds, clipSessionToPeriod, type CycleConfig } from '../../core/utils/cycle'
import { isDesktopSession } from '../../core/utils/screenTimeAccounting'
import { matchesUserFacingSearch } from '../../core/utils/privacyRedaction'
import { useBatchAppMetadata } from '../../core/services/appMetadataService'

function getAppIcon(name: string, category: string) {
  const cat = (category || '').toLowerCase()
  const n = (name || '').toLowerCase()
  if (cat.includes('ambiguous') || n.includes('ambiguous')) return EyeOff
  if (cat.includes('dev') || cat.includes('code') || cat.includes('program') || n.includes('terminal')) return Code2
  if (cat.includes('brows') || cat.includes('web') || cat.includes('internet')) return Globe2
  if (cat.includes('comm') || cat.includes('chat') || cat.includes('message')) return MessageSquare
  if (cat.includes('media') || cat.includes('audio') || cat.includes('video') || cat.includes('music')) return Play
  if (cat.includes('doc') || cat.includes('note') || cat.includes('office') || cat.includes('text')) return FileText
  if (cat.includes('design') || cat.includes('creative')) return AppWindow
  return Sparkles
}

export function AppUsagePage() {
  const { settings } = useSettings()
  const { selectedDate, sessions, idleSessions } = useTracking()
  const [range, setRange] = useState<'Today' | 'Last 7 days' | 'Last 30 days'>('Today')
  const [rankingViewMode, setRankingViewMode] = useState<'overall' | 'hourly'>('overall')
  const [showAll, setShowAll] = useState(false)
  const [visibleExpandedCount, setVisibleExpandedCount] = useState(25)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedAppName, setSelectedAppName] = useState<string>('')
  const [activeCategory, setActiveCategory] = useState<string | null>(null)

  const cycleConfig = useMemo<CycleConfig>(() => ({
    resetTime: settings.cycleResetTime || '00:00',
    timezone: settings.cycleTimezone || 'auto',
    weekStartDay: settings.weekStartDay || 'monday',
  }), [settings.cycleResetTime, settings.cycleTimezone, settings.weekStartDay])

  const rangePeriod = range === 'Today' ? 'Daily' : range === 'Last 7 days' ? 'Weekly' : 'Last 30 days'

  const qualifyingSessions = useMemo(() => {
    const bounds = getPeriodCycleBounds(rangePeriod, selectedDate, cycleConfig)
    const clipped: ActivitySession[] = []
    for (const s of sessions) {
      if (isDesktopSession(s) || s.sourceType === 'website' || Boolean(s.domain)) continue
      const item = clipSessionToPeriod(s, bounds)
      if (item && item.durationSeconds > 0) {
        clipped.push(item)
      }
    }
    return clipped
  }, [sessions, rangePeriod, selectedDate, cycleConfig])

  const currentData = useMemo(() => {
    if (range === 'Today') {
      return {
        summary: trackingService.getSummary(selectedDate, 'Daily'),
        topApps: trackingService.getTopApps('Daily', selectedDate),
      }
    }
    if (range === 'Last 7 days') {
      return {
        summary: trackingService.getSummary(selectedDate, 'Weekly'),
        topApps: trackingService.getTopApps('Weekly', selectedDate),
      }
    }
    // range === 'Last 30 days': Real 30-day range query (no 4.3 multiplier)
    return {
      summary: trackingService.getSummary(selectedDate, 'Last 30 days'),
      topApps: trackingService.getTopApps('Last 30 days', selectedDate),
    }
  }, [range, selectedDate, sessions, idleSessions])

  const trendData = useMemo(() => {
    return trackingService.getTrendData(rangePeriod, selectedDate)
  }, [rangePeriod, selectedDate])

  const hourlyRanking = useMemo(() => {
    if (rankingViewMode !== 'hourly') return []
    return (trackingService as any).getHourlyAppRanking?.(selectedDate) ?? []
  }, [rankingViewMode, selectedDate, sessions, idleSessions, settings])

  const appNames = useMemo(() => {
    const set = new Set<string>()
    for (const app of currentData.topApps) {
      if (app.name) set.add(app.name)
    }
    for (const s of qualifyingSessions) {
      if (s.appName) set.add(s.appName)
    }
    for (const h of hourlyRanking) {
      for (const a of h.apps || []) {
        if (a.name) set.add(a.name)
      }
    }
    return Array.from(set)
  }, [currentData.topApps, qualifyingSessions, hourlyRanking])

  const { getFriendlyName, getIconDataUrl } = useBatchAppMetadata(appNames)

  const sessionCountByApp = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of qualifyingSessions) {
      if (!s.appName) continue
      const key = s.appName.toLowerCase().trim()
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    return counts
  }, [qualifyingSessions])

  // Map shared topApps into rich UI rows (consolidating identical application identities)
  const allAppRows = useMemo(() => {
    const totalM = currentData.summary.totalMinutes || 1
    const consolidated = new Map<string, {
      name: string
      displayName: string
      iconDataUrl?: string | null
      category: string
      duration: string
      minutes: number
      share: number
      color: string
      icon: any
      sessions: number
      type: 'Productive' | 'Neutral' | 'Unproductive' | 'Ambiguous' | 'Study'
      isStudy?: boolean
    }>()

    for (const app of currentData.topApps) {
      const appKey = app.name ? app.name.toLowerCase().trim() : ''
      const sessionCount = sessionCountByApp.get(appKey) || 0
      const minutes = app.minutes || 0
      const displayName = getFriendlyName(app.name)
      const iconDataUrl = getIconDataUrl(app.name)
      const groupKey = displayName.toLowerCase()

      const existing = consolidated.get(groupKey)
      if (existing) {
        existing.minutes += minutes
        existing.sessions += sessionCount
        if (app.isStudy) existing.isStudy = true
        const m = existing.minutes
        existing.duration = m >= 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m} min`
        existing.share = Math.min(100, Math.max(0, Math.round((m / totalM) * 100)))
      } else {
        const share = Math.min(100, Math.max(0, Math.round((minutes / totalM) * 100)))
        consolidated.set(groupKey, {
          name: app.name,
          displayName,
          iconDataUrl,
          category: app.category,
          duration: app.time,
          minutes,
          share,
          color: app.color || 'var(--accent)',
          icon: getAppIcon(app.name, app.category),
          sessions: sessionCount,
          type: (app.status || 'Productive') as any,
          isStudy: Boolean(app.isStudy),
        })
      }
    }

    return Array.from(consolidated.values()).sort((a, b) => b.minutes - a.minutes)
  }, [currentData.topApps, currentData.summary.totalMinutes, sessionCountByApp, getFriendlyName, getIconDataUrl])

  const selected = useMemo(() => {
    if (selectedAppName) {
      const found = allAppRows.find((a) => a.name === selectedAppName)
      if (found) return found
    }
    return allAppRows[0] || {
      name: 'No App Selected',
      displayName: 'No App Selected',
      iconDataUrl: null,
      category: 'General',
      duration: '0m',
      minutes: 0,
      share: 0,
      color: 'var(--accent)',
      icon: AppWindow,
      sessions: 0,
      type: 'Neutral' as const,
    }
  }, [allAppRows, selectedAppName])

  const categoryBreakdown = useMemo(() => {
    return processCategoryBreakdown(
      currentData.summary.distribution,
      currentData.summary.totalMinutes || 0
    )
  }, [currentData.summary.distribution, currentData.summary.totalMinutes])

  const matchingApps = useMemo(() => {
    let list = allAppRows
    if (searchQuery.trim()) {
      list = list.filter((a) =>
        matchesUserFacingSearch(searchQuery, a.displayName, a.type === 'Ambiguous') ||
        matchesUserFacingSearch(searchQuery, a.name, a.type === 'Ambiguous') ||
        a.category.toLowerCase().includes(searchQuery.toLowerCase())
      )
    }
    return list
  }, [allAppRows, searchQuery])

  const filteredApps = useMemo(() => {
    return showAll ? matchingApps.slice(0, visibleExpandedCount) : matchingApps.slice(0, 5)
  }, [matchingApps, showAll, visibleExpandedCount])

  const cycleRange = () => {
    if (range === 'Today') setRange('Last 7 days')
    else if (range === 'Last 7 days') setRange('Last 30 days')
    else setRange('Today')
  }

  const longestSession = useMemo(() => {
    if (qualifyingSessions.length === 0) return null
    return qualifyingSessions.reduce((max, s) => {
      const dur = s.durationSeconds || 0
      const maxDur = max.durationSeconds || 0
      return dur > maxDur ? s : max
    }, qualifyingSessions[0])
  }, [qualifyingSessions])

  const metrics = useMemo(() => {
    const totalM = currentData.summary.totalMinutes || 0
    const longestMinutes = longestSession ? Math.round((longestSession.durationSeconds || 0) / 60) : 0

    return {
      time: formatMinutes(totalM),
      count: String(currentData.topApps.length),
      longest: formatMinutes(longestMinutes),
    }
  }, [currentData, longestSession])

  const yScale = useMemo(() => {
    return calculateAxisScale({
      values: trendData.map((d) => d.apps),
      targetTickCount: 5,
      baselinePolicy: 'zero',
      integerOnly: true,
      unit: 'min',
      minRange: 60,
    })
  }, [trendData])

  return (
    <>
      <PageIntro
        eyebrow="Application insights"
        title="How you spend time in apps"
        description="Rank applications, compare categories, and inspect the tools shaping your workday."
        action={
          <button onClick={cycleRange} className="filter-button h-10 px-3 flex items-center gap-2" type="button">
            <Filter className="size-3.5" /> {range}
          </button>
        }
      />
      <section className="grid gap-3 sm:gap-4 sm:grid-cols-3">
        <MiniMetric label="App time" value={metrics.time} note={`Total tracked for ${range}`} icon={AppWindow} />
        <MiniMetric label="Apps opened" value={metrics.count} note="Active software focus" icon={MousePointer2} />
        <MiniMetric
          label="Longest session"
          value={metrics.longest}
          note={
            longestSession && (longestSession.durationSeconds || 0) > 0
              ? `${getFriendlyName(longestSession.appName)} · uninterrupted`
              : 'No sessions in range'
          }
          icon={Clock3}
        />
      </section>
      {/* Section C: Full-width Application Ranking */}
      <section className="mt-4">
        <div className="card min-w-0 p-4 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="section-title">Application ranking</div>
              <div className="mt-1 text-xs text-[var(--muted)]">
                {rankingViewMode === 'hourly' ? 'Hourly aggregated ranking' : `Active time ${range.toLowerCase()}`}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--hover)] p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setRankingViewMode('overall')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    rankingViewMode === 'overall'
                      ? 'bg-[var(--card)] text-[var(--text)] shadow-xs'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  Overall
                </button>
                <button
                  type="button"
                  onClick={() => setRankingViewMode('hourly')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    rankingViewMode === 'hourly'
                      ? 'bg-[var(--card)] text-[var(--text)] shadow-xs'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  Hourly
                </button>
              </div>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--muted)]" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter apps…"
                  className="h-8 w-28 sm:w-36 rounded-lg border border-[var(--border)] bg-[var(--hover)] pl-8 pr-2 text-xs text-[var(--text)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--accent)]"
                />
              </div>
              {rankingViewMode === 'overall' && (
                <button
                  onClick={() => {
                    setVisibleExpandedCount(25)
                    setShowAll(!showAll)
                  }}
                  className="text-xs font-semibold text-[var(--accent)] hover:opacity-75 transition shrink-0"
                >
                  {showAll ? 'Show top 5' : `View all (${allAppRows.length})`}
                </button>
              )}
            </div>
          </div>
          {rankingViewMode === 'hourly' ? (
            <div className="space-y-3 max-h-[420px] overflow-y-auto no-scrollbar pr-0.5">
              {hourlyRanking.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
                  No hourly application activity recorded for this day.
                </div>
              ) : (
                hourlyRanking.map((hourGroup: any) => {
                  const q = searchQuery.trim().toLowerCase()
                  const hourApps = q
                    ? hourGroup.apps.filter(
                        (a: any) =>
                          a.name.toLowerCase().includes(q) ||
                          getFriendlyName(a.name).toLowerCase().includes(q) ||
                          (a.category || '').toLowerCase().includes(q)
                      )
                    : hourGroup.apps
                  if (hourApps.length === 0) return null
                  const hourTotalMin = Math.round((hourGroup.totalSeconds || 0) / 60)
                  const hourTotalLabel =
                    hourGroup.totalSeconds < 60
                      ? `${hourGroup.totalSeconds}s`
                      : hourTotalMin >= 60
                        ? `${Math.floor(hourTotalMin / 60)} hr ${hourTotalMin % 60} min`
                        : `${hourTotalMin} min`
                  return (
                    <div key={hourGroup.hourStartMs} className="rounded-xl border border-[var(--border)]/80 bg-[var(--hover)]/20 p-3">
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-bold text-[var(--text)] tabular-nums">{hourGroup.label}</span>
                        <span className="font-semibold text-[var(--muted)] tabular-nums">{hourTotalLabel}</span>
                      </div>
                      <div className="space-y-1">
                        {hourApps.map((app: any, idx: number) => {
                          const displayName = getFriendlyName(app.name)
                          const iconUrl = getIconDataUrl(app.name)
                          const Icon = getAppIcon(app.name, app.category)
                          return (
                            <button
                              key={`${hourGroup.hourStartMs}-${app.name}`}
                              type="button"
                              onClick={() => setSelectedAppName(app.name)}
                              className={`grid w-full grid-cols-[20px_30px_1fr_auto] items-center gap-2.5 rounded-lg border p-2 text-left transition ${
                                selected.name === app.name
                                  ? 'border-[var(--border)] bg-[var(--soft-accent)]'
                                  : 'border-transparent hover:bg-[var(--hover)]'
                              }`}
                            >
                              <span className="text-[11px] font-bold text-[var(--muted)] tabular-nums">{idx + 1}</span>
                              <span
                                className="grid size-7 place-items-center rounded-lg shrink-0 overflow-hidden"
                                style={{ backgroundColor: iconUrl ? 'transparent' : app.color }}
                              >
                                {iconUrl ? (
                                  <img src={iconUrl} alt={displayName} className="size-6 object-contain" loading="lazy" />
                                ) : (
                                  <span className="grid size-full place-items-center text-white" style={{ backgroundColor: app.color }}>
                                    <Icon className="size-3.5" />
                                  </span>
                                )}
                              </span>
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-[var(--text)]">{displayName}</span>
                                <span className="block truncate text-[10px] text-[var(--muted)]">
                                  {app.category} · <span className="tabular-nums">{app.percent}%</span>
                                </span>
                              </span>
                              <span className="text-xs font-bold text-[var(--text)] shrink-0 tabular-nums">{app.time}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          ) : (
          <div className={`space-y-1 ${showAll || filteredApps.length > 5 ? 'max-h-[380px] sm:max-h-[420px] overflow-y-auto no-scrollbar pr-0.5' : ''}`}>
            {filteredApps.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
                No applications match "{searchQuery}"
              </div>
            ) : (
              filteredApps.map((app, index) => {
                const Icon = app.icon
                return (
                  <button
                    key={app.name}
                    onClick={() => setSelectedAppName(app.name)}
                    className={`grid w-full grid-cols-[24px_36px_1fr_auto] sm:grid-cols-[28px_40px_1fr_auto] items-center gap-3 sm:gap-4 rounded-xl border p-2.5 sm:p-3 text-left transition ${
                      selected.name === app.name
                        ? 'border-[var(--border)] bg-[var(--soft-accent)]'
                        : 'border-transparent hover:bg-[var(--hover)]'
                    }`}
                  >
                    <span className="text-xs font-bold text-[var(--muted)] tabular-nums">{index + 1}</span>
                    <span
                      className="grid size-9 sm:size-10 place-items-center rounded-xl shrink-0 overflow-hidden"
                      style={{ backgroundColor: app.iconDataUrl ? 'transparent' : app.color }}
                    >
                      {app.iconDataUrl ? (
                        <img
                          src={app.iconDataUrl}
                          alt={app.displayName}
                          className="size-7 sm:size-8 object-contain drop-shadow-xs"
                          loading="lazy"
                        />
                      ) : (
                        <span className="grid size-full place-items-center text-white" style={{ backgroundColor: app.color }}>
                          <Icon className="size-4 sm:size-[18px]" />
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 pr-1 sm:pr-2">
                      <span className="flex items-center gap-1.5 truncate text-xs sm:text-sm font-semibold text-[var(--text)]">
                        <span className="truncate">{app.displayName}</span>
                        {app.isStudy && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--soft-accent)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--accent)] shrink-0">
                            <GraduationCap className="size-2.5" />
                            Study
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[11px] sm:text-xs text-[var(--muted)]">
                        {app.category} · <span className="tabular-nums">{app.share}%</span> of app time
                      </span>
                      <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-[var(--track)]">
                        <span className="gradient-bg block h-full rounded-full" style={{ width: `${app.share * 2}%` }} />
                      </span>
                    </span>
                    <span className="text-xs font-bold text-[var(--text)] shrink-0 tabular-nums">{app.duration}</span>
                  </button>
                )
              })
            )}
            {showAll && matchingApps.length > filteredApps.length && (
              <div className="pt-2 flex items-center justify-between gap-2 border-t border-[var(--border)]">
                <span className="text-[11px] text-[var(--muted)]">
                  Showing {filteredApps.length} of {matchingApps.length} applications
                </span>
                <button
                  type="button"
                  onClick={() => setVisibleExpandedCount((c) => c + 25)}
                  className="text-xs font-semibold text-[var(--accent)] hover:opacity-75 transition"
                >
                  Show more ({Math.min(25, matchingApps.length - filteredApps.length)})
                </button>
              </div>
            )}
          </div>
          )}
        </div>
      </section>

      {/* Section D: Full-width App Categories */}
      <section className="mt-4">
        <div className="card min-w-0 p-4 sm:p-6">
          <div className="section-title">App categories</div>
          <p className="mt-1 text-xs text-[var(--muted)]">Active software focus across classified categories</p>
          <div className="mt-4">
            <AppCategoriesDonutChart
              categories={categoryBreakdown.categories}
              totalFormatted={categoryBreakdown.totalFormatted}
              totalMinutes={categoryBreakdown.totalMinutes}
              activeCategory={activeCategory}
              onHoverCategory={setActiveCategory}
              onSelectCategory={(name) => setActiveCategory((prev) => (prev === name ? null : name))}
            />
          </div>
        </div>
      </section>

      {/* Section E: Full-width Selected App Card */}
      <section className="mt-4">
        <div className="gradient-bg rounded-2xl p-4 sm:p-6 text-white shadow-xs">
          <div className="text-xs font-semibold text-white/70">SELECTED APP</div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {selected.iconDataUrl && (
                <img
                  src={selected.iconDataUrl}
                  alt={selected.displayName}
                  className="size-8 object-contain shrink-0 drop-shadow-xs"
                />
              )}
              <div className="min-w-0">
                <div className="text-lg sm:text-xl font-bold truncate max-w-[200px] sm:max-w-none">{selected.displayName}</div>
                <div className="text-xs text-white/70">{selected.category}</div>
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-lg font-bold tabular-nums">{selected.duration}</div>
              <div className="text-[10px] text-white/70">{range.toLowerCase()}</div>
            </div>
          </div>
          <div className="mt-4 flex gap-2 text-[10px]">
            <span className="rounded-full bg-white/15 px-2.5 py-1 tabular-nums">{selected.sessions} sessions</span>
            <span className="rounded-full bg-white/15 px-2.5 py-1">{selected.type}</span>
          </div>
        </div>
      </section>
      <section className="card mt-4 p-4 sm:p-6">
        <div className="section-title">Application usage trend</div>
        <div className="mt-1 text-xs text-[var(--muted)]">Active app minutes for {range.toLowerCase()}</div>
        <div className="mt-5 h-64">
          {trendData.every((d) => d.apps === 0) ? (
            <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-[var(--border)] text-xs text-[var(--muted)]">
              No recorded application usage trend for this period.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="appArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="var(--accent)" stopOpacity=".35" />
                    <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="4 6" />
                <XAxis dataKey="day" axisLine={false} tickLine={false} minTickGap={10} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
                <YAxis
                  domain={yScale.domain}
                  ticks={yScale.ticks}
                  tickFormatter={yScale.formatTick}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                />
                <Tooltip content={<DaybitChartTooltip valueType="minutes" />} />
                <Area type="monotone" dataKey="apps" name="App time" stroke="var(--accent)" strokeWidth={3} fill="url(#appArea)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>
    </>
  )
}

export default AppUsagePage


