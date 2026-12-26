import { useMemo, useState, useEffect, type ElementType } from 'react'
import {
  Activity,
  AppWindow,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock3,
  Code2,
  EyeOff,
  FileText,
  Flame,
  Globe2,
  GraduationCap,
  MessageSquare,
  Moon,
  Play,
  Search,
  Sparkles,
  Target,
  TimerOff,
  Zap,
} from 'lucide-react'
import type { Period, ClassificationType } from '../../core/models'
import { formatMinutes } from '../../core/utils/formatters'
import { formatDisplayDate } from '../../core/utils/date'
import { trackingService, classificationService } from '../../core/services'
import { classificationHistoryService } from '../../core/services/classificationHistoryService'
import { DatePicker } from '../../components/ui/DatePicker'
import { StatCard } from '../../components/ui/StatCard'
import { StudyStreakCard, StudyTimeSummaryCard } from '../../components/study'
import { matchesUserFacingSearch } from '../../core/utils/privacyRedaction'
import { UsageChart } from '../../components/charts/UsageChart'
import { ProductivityChart } from '../../components/charts/ProductivityChart'
import { SemiCircularGauge } from '../../components/charts/SemiCircularGauge'
import { useChartPalette } from '../../core/theme/chartPalette'
import { useTracking, useStudy, useSettings } from '../../state'
import { dataModeService, type DataMode } from '../../core/services/dataModeService'
import { storageAdapter } from '../../core/services/storage/storageRegistry'
import {
  getCycleDateForTimestamp,
  getCycleBounds,
  getAlignedWeekBounds,
  getPeriodCycleBounds,
  clipSessionToPeriod,
  isSyntheticAggregate,
  calculateLongestContinuousProductiveMinutes,
  type CycleConfig,
} from '../../core/utils/cycle'
import { getStoredItem } from '../../core/utils/storage'
import type { DailyDomainObservation } from '../../core/models'
import { useBatchAppMetadata } from '../../core/services/appMetadataService'
import {
  calculateProductivityDistribution,
  type ProductivityDistributionResult,
  type ProductivityGroupItem,
} from '../../core/utils/productivityDistribution'
import {
  calculateScreenTimeAccounting,
  isDesktopSession,
} from '../../core/utils/screenTimeAccounting'

function getAppIcon(name: string, category: string): ElementType {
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

function TopApps({ period = 'Daily', onNavigateApps }: { period?: Period; onNavigateApps?: () => void }) {
  const { topApps } = useTracking()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>('')

  const appNames = useMemo(() => topApps.map((a) => a.name).filter(Boolean), [topApps])
  const { getFriendlyName, getIconDataUrl } = useBatchAppMetadata(appNames)

  const appsList = useMemo(() => {
    return topApps
      .filter((a) => !isDesktopSession({ appName: a.name }))
      .map((a, idx) => {
        const min = a.minutes || 0
        const displayName = getFriendlyName(a.name)
        const iconDataUrl = getIconDataUrl(a.name)
        return {
          rank: idx + 1,
          name: a.name,
          displayName,
          iconDataUrl,
          category: a.category,
          status: (a.status || 'Productive') as ClassificationType,
          isStudy: Boolean(a.isStudy),
          minutes: min,
          time: a.time,
          color: a.color || 'var(--accent)',
          initials: a.initials || (displayName || a.name).slice(0, 2).toUpperCase(),
          icon: getAppIcon(a.name, a.category),
        }
      })
  }, [topApps, getFriendlyName, getIconDataUrl])

  const filteredApps = appsList.filter((app) => {
    if (!query.trim()) return true
    return (
      matchesUserFacingSearch(query, app.displayName, app.status === 'Ambiguous') ||
      matchesUserFacingSearch(query, app.name, app.status === 'Ambiguous') ||
      app.category.toLowerCase().includes(query.toLowerCase()) ||
      app.status.toLowerCase().includes(query.toLowerCase())
    )
  })

  const maxMinutes = Math.max(
    ...appsList.map((a) => a.minutes),
    1,
  )

  return (
    <div className="card flex flex-col p-4 sm:p-5 lg:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="section-title">Most used apps</div>
            <span className="status-pill text-[9px]">Ranked</span>
          </div>
          <p className="mt-1 text-xs text-[var(--muted)]">Leaderboard by active software focus</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--muted)]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search applications…"
              aria-label="Search applications"
              className="h-8 w-28 sm:w-36 rounded-lg border border-[var(--border)] bg-[var(--hover)] pl-8 pr-2 text-xs text-[var(--text)] outline-none transition placeholder:text-[var(--muted)] focus:border-[var(--accent)]"
            />
          </div>
          {onNavigateApps && (
            <button
              onClick={onNavigateApps}
              className="text-xs font-semibold text-[var(--accent)] hover:opacity-75 transition shrink-0"
              type="button"
            >
              View all →
            </button>
          )}
        </div>
      </div>

      <div className="space-y-2.5 max-h-[380px] overflow-y-auto no-scrollbar pr-0.5">
        {filteredApps.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-xs text-[var(--muted)]">
            No applications match "{query}"
          </div>
        ) : (
          filteredApps.map((app) => {
            const Icon = app.icon
            const isSelected = (selected || appsList[0]?.name) === app.name
            const minutes = app.minutes
            const percentOfTop = Math.round((minutes / maxMinutes) * 100)

            return (
              <button
                type="button"
                key={app.name}
                onClick={() => setSelected(app.name)}
                className={`grid w-full grid-cols-[28px_36px_1fr_auto] sm:grid-cols-[32px_40px_1fr_auto] items-center gap-3 sm:gap-4 rounded-xl border p-2.5 sm:p-3 text-left transition-all ${isSelected
                  ? 'border-[var(--border)] bg-[var(--soft-accent)] shadow-xs'
                  : 'border-transparent hover:border-[var(--border)] hover:bg-[var(--hover)]'
                  }`}
              >
                <div className="flex justify-center">
                  {app.rank === 1 ? (
                    <span className="gradient-bg flex size-5 sm:size-6 items-center justify-center rounded-full text-[10px] sm:text-[11px] font-bold text-white shadow-xs tabular-nums">
                      1
                    </span>
                  ) : app.rank <= 3 ? (
                    <span className="flex size-5 sm:size-6 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)] text-[10px] sm:text-[11px] font-bold text-[var(--text)] tabular-nums">
                      {app.rank}
                    </span>
                  ) : (
                    <span className="text-[10px] sm:text-[11px] font-medium text-[var(--muted)] tabular-nums">{app.rank}</span>
                  )}
                </div>

                <div
                  className="grid size-8 sm:size-9 place-items-center rounded-xl shrink-0 overflow-hidden shadow-xs"
                  style={{ backgroundColor: app.iconDataUrl ? 'transparent' : app.color }}
                >
                  {app.iconDataUrl ? (
                    <img
                      src={app.iconDataUrl}
                      alt={app.displayName}
                      className="size-6 sm:size-7 object-contain drop-shadow-xs"
                      loading="lazy"
                    />
                  ) : (
                    <span className="grid size-full place-items-center text-white" style={{ backgroundColor: app.color }}>
                      <Icon className="size-4 sm:size-[18px]" />
                    </span>
                  )}
                </div>

                <div className="min-w-0 pr-1 sm:pr-2">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <span className="text-xs sm:text-sm font-semibold text-[var(--text)] truncate">{app.displayName}</span>
                    <span className="text-[10px] sm:text-[11px] text-[var(--muted)] truncate">{app.category}</span>
                    {app.isStudy && (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--soft-accent)] px-1.5 py-0.5 text-[9px] sm:text-[10px] font-bold text-[var(--accent)] shrink-0">
                        <GraduationCap className="size-2.5" />
                        Study
                      </span>
                    )}
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[9px] sm:text-[10px] font-bold shrink-0 ${app.status === 'Study'
                        ? 'bg-[var(--soft-accent)] text-[var(--accent)]'
                        : app.status === 'Productive'
                          ? 'bg-[color-mix(in_srgb,var(--positive)_14%,transparent)] text-[var(--positive)]'
                          : app.status === 'Neutral'
                            ? 'bg-amber-500/12 text-amber-400'
                            : app.status === 'Ambiguous'
                              ? 'bg-purple-500/12 text-purple-400'
                              : 'bg-rose-500/12 text-rose-400'
                        }`}
                    >
                      {app.status}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--track)]">
                    <div
                      className="gradient-bg h-full rounded-full transition-all duration-500 ease-out"
                      style={{ width: `${percentOfTop}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 text-right shrink-0">
                  <span className="text-xs font-bold text-[var(--text)] whitespace-nowrap tabular-nums">
                    {formatMinutes(minutes)}
                  </span>
                  {isSelected ? (
                    <Check className="size-3.5 text-[var(--accent)]" />
                  ) : (
                    <ChevronRight className="size-3.5 text-[var(--muted)]" />
                  )}
                </div>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}

function DistributionChart({
  groups,
  period = 'Daily',
  total = 0,
}: {
  groups: ProductivityGroupItem[]
  period?: Period
  total?: number
}) {
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null)
  const effectiveTotal = total || groups.reduce((acc, cur) => acc + (cur.minutes || 0), 0)
  const maxMinutes = Math.max(...groups.map((d) => d.minutes), 1)

  return (
    <div className="card flex flex-col p-4 sm:p-5 lg:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="section-title">{period} productivity breakdown</div>
          <p className="mt-1 text-xs text-[var(--muted)]">Active software focus across study and productivity classifications</p>
        </div>
        <span className="status-pill tabular-nums">{formatMinutes(effectiveTotal)} total</span>
      </div>

      <div className="space-y-3">
        {groups.map((item) => {
          const Icon = item.icon
          const isHovered = hoveredCategory === item.name
          return (
            <div
              key={item.name}
              onMouseEnter={() => setHoveredCategory(item.name)}
              onMouseLeave={() => setHoveredCategory(null)}
              className={`rounded-xl p-3 transition-colors ${isHovered ? 'bg-[var(--hover)]' : 'bg-transparent'
                }`}
            >
              <div className="mb-2 flex items-center justify-between text-xs">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="grid size-8 shrink-0 place-items-center rounded-xl text-white shadow-xs"
                    style={{ backgroundColor: item.color }}
                  >
                    <Icon className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="font-semibold text-sm text-[var(--text)]">{item.name}</span>
                    <span className="ml-2 hidden text-xs text-[var(--muted)] sm:inline">
                      {item.description}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-3 text-right font-medium shrink-0">
                  <span className="font-semibold text-sm text-[var(--text)] tabular-nums">{formatMinutes(item.minutes)}</span>
                  <span className="min-w-[42px] rounded-md bg-[var(--soft-accent)] px-2 py-0.5 text-xs font-bold text-[var(--accent)] text-center tabular-nums">
                    {item.value}%
                  </span>
                </div>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--track)]">
                <div
                  className="h-full rounded-full transition-all duration-500 ease-out"
                  style={{
                    width: `${Math.max((item.minutes / maxMinutes) * 100, item.minutes > 0 ? 3 : 0)}%`,
                    backgroundColor: item.color,
                  }}
                />
              </div>

              {/* Contributing applications and websites */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 min-w-0">
                {item.contributors && item.contributors.length > 0 ? (
                  <>
                    <span className="text-[10px] uppercase font-bold tracking-wider text-[var(--muted)] mr-1">Top:</span>
                    {item.contributors.slice(0, 4).map((c) => (
                      <span
                        key={c.name}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--hover)]/60 px-2 py-0.5 text-[11px] text-[var(--text)]"
                      >
                        <span className="font-medium truncate max-w-[120px]">{c.name}</span>
                        <span className="text-[10px] text-[var(--muted)] tabular-nums">({formatMinutes(c.minutes)})</span>
                      </span>
                    ))}
                    {item.contributors.length > 4 && (
                      <span className="text-[10px] text-[var(--muted)]">
                        +{item.contributors.length - 4} more
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-[11px] text-[var(--muted)] italic">
                    No active focus recorded
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function RecentActivity({ onNavigateTimeline }: { onNavigateTimeline?: () => void }) {
  const { recentActivity: activityTimelineData } = useTracking()
  const { settings } = useSettings()
  const [expandedBursts, setExpandedBursts] = useState<Record<string, boolean>>({})

  const appNames = useMemo(() => activityTimelineData.map((a) => a.app).filter(Boolean), [activityTimelineData])
  const { getFriendlyName, getIconDataUrl } = useBatchAppMetadata(appNames)

  const toggleBurst = (groupId: string) => {
    setExpandedBursts((prev) => ({ ...prev, [groupId]: !prev[groupId] }))
  }

  // Intelligent presentation: Group consecutive rapid switch sessions (<3s) into an expandable burst card
  const groupedTimeline = useMemo(() => {
    const result: {
      id: string
      isBurst: boolean
      items: typeof activityTimelineData
      time: string
    }[] = []

    let currentBurst: typeof activityTimelineData = []

    const flushBurst = () => {
      if (currentBurst.length === 0) return
      if (currentBurst.length === 1) {
        result.push({
          id: currentBurst[0].id,
          isBurst: false,
          items: [currentBurst[0]],
          time: currentBurst[0].time,
        })
      } else {
        result.push({
          id: `burst_${currentBurst[0].id}`,
          isBurst: true,
          items: [...currentBurst],
          time: currentBurst[0].time,
        })
      }
      currentBurst = []
    }

    for (const item of activityTimelineData) {
      const isBrief =
        !item.isLive &&
        !item.isAggregate &&
        ((item.durationSeconds !== undefined && item.durationSeconds < 3) ||
          (item.duration && (item.duration.startsWith('<') || (item.duration.endsWith('s') && !item.duration.includes('m') && !item.duration.includes('h')))))

      if (isBrief) {
        currentBurst.push(item)
      } else {
        flushBurst()
        result.push({
          id: item.id,
          isBurst: false,
          items: [item],
          time: item.time,
        })
      }
    }
    flushBurst()
    return result
  }, [activityTimelineData])

  const isBasicMode = settings.trackingDetailLevel === 'basic'
  const isDemo = dataModeService.getMode() === 'demo'

  return (
    <div className="card flex flex-col p-4 sm:p-5 lg:p-6">
      <div className="mb-4 flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <div className="section-title">Recent activity</div>
            <span className="status-pill text-[9px]">Live stream</span>
            {isDemo && (
              <span className="rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-400">
                Sample demo
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[var(--muted)]">Chronological connected timeline of today's sessions</p>
          {isBasicMode && (
            <p className="mt-1 text-[11px] text-[var(--muted)]/80 italic">
              Basic Mode active: Summarized by daily application totals. Window titles are not logged.
            </p>
          )}
        </div>
        <button
          onClick={onNavigateTimeline}
          className="text-xs font-semibold text-[var(--accent)] hover:opacity-75 transition"
          type="button"
        >
          View timeline →
        </button>
      </div>

      {groupedTimeline.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-xs text-[var(--muted)]">
          No recent activity recorded for today. Applications in focus will appear here in chronological order.
        </div>
      ) : (
        <div className="relative space-y-3 max-h-[380px] overflow-y-auto no-scrollbar pr-0.5">
          {groupedTimeline.map((group, groupIdx) => {
            const isLastGroup = groupIdx === groupedTimeline.length - 1

            if (group.isBurst) {
              const isExpanded = !!expandedBursts[group.id]
              const burstApps = Array.from(new Set(group.items.map((i) => getFriendlyName(i.app) || i.app)))

              return (
                <div key={group.id} className="relative flex items-start gap-2 sm:gap-3">
                  <div className="w-14 sm:w-16 shrink-0 pt-2.5 text-right font-mono text-[10px] sm:text-[11px] font-semibold text-[var(--muted)]">
                    {group.time}
                  </div>

                  <div className="relative flex flex-col items-center self-stretch">
                    <span className="relative z-10 mt-3 size-2.5 rounded-full ring-4 bg-sky-400 ring-[var(--card)]" />
                    {!isLastGroup && <span className="absolute top-4 bottom-[-12px] w-0.5 bg-[var(--border)]" />}
                  </div>

                  <div className="flex-1 min-w-0 rounded-xl border border-[var(--border)] bg-[var(--hover)]/60 p-2.5 sm:p-3 transition">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="flex -space-x-1.5 shrink-0 overflow-hidden py-0.5">
                          {group.items.slice(0, 4).map((subItem, idx) => {
                            const iconUrl = subItem.iconDataUrl || getIconDataUrl(subItem.app)
                            return (
                              <div
                                key={idx}
                                className="grid size-6 place-items-center rounded-md border border-[var(--card)] bg-[var(--card)] shadow-xs overflow-hidden"
                              >
                                {iconUrl ? (
                                  <img src={iconUrl} alt={subItem.app} className="size-4 object-contain" />
                                ) : (
                                  <AppWindow className="size-3 text-[var(--muted)]" />
                                )}
                              </div>
                            )
                          })}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-[var(--text)] truncate">
                              Alt+Tab rapid switch burst
                            </span>
                            <span className="rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[9px] font-bold text-sky-400 shrink-0">
                              {group.items.length} transitions
                            </span>
                          </div>
                          <p className="truncate text-[11px] text-[var(--muted)]">
                            {burstApps.join(' ↔ ')}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleBurst(group.id)}
                        className="flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:opacity-80 transition shrink-0 px-2 py-1 rounded-lg bg-[var(--soft-accent)]"
                      >
                        {isExpanded ? (
                          <>
                            <span>Hide</span>
                            <ChevronUp className="size-3.5" />
                          </>
                        ) : (
                          <>
                            <span>Expand</span>
                            <ChevronDown className="size-3.5" />
                          </>
                        )}
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="mt-2.5 space-y-2 border-t border-[var(--border)] pt-2.5">
                        {group.items.map((sub) => {
                          const iconUrl = sub.iconDataUrl || getIconDataUrl(sub.app)
                          const friendly = getFriendlyName(sub.app) || sub.app
                          return (
                            <div
                              key={sub.id}
                              className="flex items-center justify-between gap-2 rounded-lg bg-[var(--card)] px-2.5 py-1.5 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                {iconUrl ? (
                                  <img src={iconUrl} alt={friendly} className="size-4 object-contain shrink-0" />
                                ) : (
                                  <AppWindow className="size-3.5 text-[var(--muted)] shrink-0" />
                                )}
                                <span className="font-semibold text-[var(--text)] truncate">{friendly}</span>
                                <span className="text-[10px] text-[var(--muted)] font-mono">{sub.time}</span>
                              </div>
                              <span className="font-bold text-[var(--text)] tabular-nums shrink-0">{sub.duration}</span>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )
            }

            // Normal non-burst item
            const item = group.items[0]
            const displayName = getFriendlyName(item.app) || item.app
            const iconUrl = item.iconDataUrl || getIconDataUrl(item.app)
            const Icon = item.icon || AppWindow

            const nodeColor =
              item.isLive
                ? 'bg-emerald-400 ring-emerald-500/30 ring-4'
                : item.type === 'Productive'
                  ? 'bg-[var(--accent)] ring-[var(--card)]'
                  : item.type === 'Neutral'
                    ? 'bg-amber-400 ring-[var(--card)]'
                    : item.type === 'Unproductive'
                      ? 'bg-rose-400 ring-[var(--card)]'
                      : 'bg-orange-400 ring-[var(--card)]'

            const badgeClass =
              item.type === 'Productive'
                ? 'bg-[color-mix(in_srgb,var(--positive)_14%,transparent)] text-[var(--positive)]'
                : item.type === 'Neutral'
                  ? 'bg-amber-500/12 text-amber-400'
                  : item.type === 'Unproductive'
                    ? 'bg-rose-500/12 text-rose-400'
                    : 'bg-orange-500/12 text-orange-400'

            return (
              <div key={item.id} className="relative flex items-start gap-2 sm:gap-3">
                <div className="w-14 sm:w-16 shrink-0 pt-2.5 text-right font-mono text-[10px] sm:text-[11px] font-semibold text-[var(--muted)]">
                  {item.time}
                </div>

                <div className="relative flex flex-col items-center self-stretch">
                  <span className={`relative z-10 mt-3 size-2.5 rounded-full ring-4 ${nodeColor}`} />
                  {!isLastGroup && <span className="absolute top-4 bottom-[-12px] w-0.5 bg-[var(--border)]" />}
                </div>

                <div className="flex-1 min-w-0 rounded-xl border border-[var(--border)] bg-[var(--hover)] p-2.5 sm:p-3 transition hover:border-[var(--accent)] hover:bg-[var(--card)]">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
                    <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                      <div
                        className="grid size-7 sm:size-8 shrink-0 place-items-center rounded-lg text-white shadow-xs overflow-hidden"
                        style={{ backgroundColor: iconUrl ? 'transparent' : item.color || 'var(--accent)' }}
                      >
                        {iconUrl ? (
                          <img src={iconUrl} alt={displayName} className="size-5 sm:size-6 object-contain" />
                        ) : (
                          <Icon className="size-3.5 sm:size-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 sm:gap-2">
                          <span className="truncate text-xs sm:text-sm font-semibold text-[var(--text)]">{displayName}</span>
                          <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[9px] sm:text-[10px] font-bold ${badgeClass}`}>
                            {item.type}
                          </span>
                          {item.isLive && (
                            <span className="flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-400">
                              <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                              Active now
                            </span>
                          )}
                          {item.isAggregate && (
                            <span className="shrink-0 rounded-md bg-[var(--soft-accent)] px-1.5 py-0.5 text-[9px] sm:text-[10px] font-bold text-[var(--accent)]">
                              Summary
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[11px] sm:text-xs text-[var(--muted)]">{item.detail}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:flex-col sm:items-end text-right shrink-0 pl-9 sm:pl-0">
                      <span className="text-xs font-bold text-[var(--text)] tabular-nums">{item.duration}</span>
                      <span className="text-[10px] text-[var(--muted)]">{item.category}</span>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function PersonalBenchmark({ score = 76, period = 'Daily' }: { score?: number; period?: Period }) {
  const { summary, sessions, idleSessions, selectedDate } = useTracking()
  const { settings } = useSettings()
  const productiveMinutes = summary.productiveMinutes || 0
  const focusGoalMinutes = summary.focusGoalMinutes || (period === 'Daily' ? 300 : 1800)
  const goalPercent = Math.min(100, Math.round((productiveMinutes / focusGoalMinutes) * 100))
  const remainingMinutes = Math.max(0, focusGoalMinutes - productiveMinutes)

  const statusPillText =
    score >= 75 ? 'High focus' : score >= 50 ? 'Moderate focus' : score > 0 ? 'Building focus' : 'No activity'

  const cycleConfig = useMemo<CycleConfig>(() => ({
    resetTime: settings.cycleResetTime || '00:00',
    timezone: settings.cycleTimezone || 'auto',
    weekStartDay: settings.weekStartDay || 'monday',
  }), [settings.cycleResetTime, settings.cycleTimezone, settings.weekStartDay])

  const bounds = useMemo(() => {
    return getPeriodCycleBounds(period, selectedDate, cycleConfig)
  }, [period, selectedDate, cycleConfig])

  const [overrides, setOverrides] = useState<Record<string, ClassificationType>>(() => {
    const key = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
    return getStoredItem<Record<string, ClassificationType>>(key, {})
  })

  useEffect(() => {
    const update = () => {
      const key = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
      setOverrides(getStoredItem<Record<string, ClassificationType>>(key, {}))
    }
    const unsubClass = classificationService.subscribe(update)
    const unsubHistory = classificationHistoryService.subscribe(update)
    const unsubData = dataModeService.subscribe(update)
    return () => {
      unsubClass()
      unsubHistory()
      unsubData()
    }
  }, [])

  // Calculate the single longest qualifying continuous productive interval in this period
  // using canonical production focus attribution rules.
  const longestContinuousMins = useMemo(() => {
    return calculateLongestContinuousProductiveMinutes(sessions, bounds, overrides, idleSessions)
  }, [sessions, bounds, overrides, idleSessions])

  const targetStreakMins = summary.continuousFocusTargetMinutes || 90
  const streakAchievedMins = Math.min(longestContinuousMins, targetStreakMins)
  const streakPercent = Math.min(100, Math.round((streakAchievedMins / targetStreakMins) * 100))

  return (
    <div className="card flex flex-col p-4 sm:p-5 lg:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <div className="section-title">Personal benchmark</div>
            <span className="status-pill text-[9px]">{statusPillText}</span>
          </div>
          <p className="mt-1 text-xs text-[var(--muted)]">Productivity index compared against your baseline targets</p>
        </div>
        <div className="gradient-bg grid size-9 place-items-center rounded-xl text-white shadow-xs">
          <Target className="size-[18px]" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-[240px_1fr] sm:items-center">
        <div className="flex flex-col items-center justify-center pt-1">
          <SemiCircularGauge score={score} baseline={70} />
          <p className="mt-4 text-center text-xs text-[var(--muted)]">
            Score based on classified active software focus. Sleep and workstation lock time are strictly excluded.
          </p>
        </div>

        <div className="space-y-3.5">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--text)]">Target baseline reference</span>
              <span className="font-bold text-[var(--accent)] tabular-nums">{score}% current</span>
            </div>
            <p className="mt-1 text-[11px] text-[var(--muted)]">
              Target baseline score is 70/100. Current score reflects classified productive focus relative to total active screen time (Sleep &amp; lock time excluded).
            </p>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--track)]">
              <div className="gradient-bg h-full rounded-full" style={{ width: `${Math.min(score, 100)}%` }} />
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5">
                <Flame className="size-4 text-amber-400" />
                <span className="font-semibold text-[var(--text)]">Longest continuous focus</span>
              </div>
              <span className="font-bold text-[var(--text)] tabular-nums">{formatMinutes(longestContinuousMins)}</span>
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--muted)]">
              <span>Target: <span className="tabular-nums">{formatMinutes(targetStreakMins)}</span> uninterrupted</span>
              <span className="font-semibold text-[var(--text)] tabular-nums">{streakPercent}% achieved</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--track)]">
              <div className="gradient-bg h-full rounded-full" style={{ width: `${streakPercent}%` }} />
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5">
                <Zap className="size-4 text-[var(--accent)]" />
                <span className="font-semibold text-[var(--text)]">{period} focus goal</span>
              </div>
              <span className="font-bold text-[var(--text)] tabular-nums">{goalPercent}%</span>
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--muted)]">
              <span><span className="tabular-nums">{formatMinutes(productiveMinutes)}</span> of <span className="tabular-nums">{formatMinutes(focusGoalMinutes)}</span> target</span>
              <span className="font-semibold text-[var(--accent)] tabular-nums">
                {remainingMinutes > 0 ? `${formatMinutes(remainingMinutes)} to go` : 'Target reached!'}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--track)]">
              <div className="gradient-bg h-full rounded-full" style={{ width: `${goalPercent}%` }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function ObservedWebActivityCard({ onNavigateWebsites }: { onNavigateWebsites?: () => void }) {
  const { selectedDate, topApps } = useTracking()
  const { settings } = useSettings()
  const [observations, setObservations] = useState<DailyDomainObservation[]>([])
  const [loading, setLoading] = useState(false)

  const cycleConfig: CycleConfig = useMemo(() => ({
    resetTime: settings.cycleResetTime || '00:00',
    timezone: settings.cycleTimezone || 'auto',
    weekStartDay: settings.weekStartDay || 'monday',
  }), [settings.cycleResetTime, settings.cycleTimezone, settings.weekStartDay])

  const targetCycleDate = useMemo(() => {
    return getCycleDateForTimestamp(selectedDate.getTime(), cycleConfig)
  }, [selectedDate, cycleConfig])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    storageAdapter.getDailyDomainObservations(targetCycleDate)
      .then((data) => {
        if (!cancelled) setObservations(data || [])
      })
      .catch((err) => {
        console.error('[OverviewPage] Failed to fetch domain observations:', err)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [targetCycleDate])

  const excludedSet = useMemo(() => {
    return new Set(settings.excludedDomains.map((d) => d.toLowerCase().trim()))
  }, [settings.excludedDomains])

  const visibleObservations = useMemo(() => {
    return observations.filter((o) => !excludedSet.has(o.domain.toLowerCase().trim()))
  }, [observations, excludedSet])

  return (
    <div className="card p-4 sm:p-5 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="section-title">Web Activity & Observed Domains</div>
            <span className="status-pill text-[9px]">eTLD+1 Presence</span>
          </div>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Qualitative apex domain presence observed by the Daybit extension with zero individual website duration or URL tracking.
          </p>
        </div>
        {onNavigateWebsites && (
          <button
            type="button"
            onClick={onNavigateWebsites}
            className="text-xs font-semibold text-[var(--accent)] hover:opacity-75 transition shrink-0"
          >
            View all web activity →
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-3.5">
          <span className="text-[11px] text-[var(--muted)] block">Domains Observed</span>
          <span className="text-xl font-bold text-[var(--text)] mt-0.5 block tabular-nums">
            {visibleObservations.length}
          </span>
          <span className="text-[10px] text-[var(--muted)]">Registrable apex domains (eTLD+1)</span>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-3.5 flex flex-col justify-between">
          <span className="text-[11px] text-[var(--muted)] block">Privacy Boundary</span>
          <span className="text-xs font-bold text-emerald-400 mt-0.5 block">
            Zero Website Duration
          </span>
          <span className="text-[10px] text-[var(--muted)]">No URLs, titles, or browsing history collected</span>
        </div>
      </div>

      {loading ? (
        <div className="py-6 text-center text-xs text-[var(--muted)]">
          Loading observed domains…
        </div>
      ) : visibleObservations.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-xs text-[var(--muted)]">
          No web domains observed during this cycle date. Browse with the Daybit extension active to populate domain presence.
        </div>
      ) : (
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)] mb-2.5">
            Observed Today
          </div>
          <div className="flex flex-wrap gap-2">
            {visibleObservations.slice(0, 12).map((obs) => (
              <span
                key={`${obs.cycleDate}:${obs.browserFamily}:${obs.domain}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--hover)] px-3 py-1.5 text-xs text-[var(--text)] transition hover:border-[var(--accent)]"
              >
                <span className="size-2 rounded-full bg-[var(--accent)] shrink-0" />
                <span className="font-semibold">{obs.domain}</span>
                <span className="text-[10px] text-[var(--muted)] capitalize">({obs.browserFamily})</span>
              </span>
            ))}
            {visibleObservations.length > 12 && (
              <span className="inline-flex items-center rounded-full border border-dashed border-[var(--border)] px-3 py-1.5 text-xs text-[var(--muted)]">
                +{visibleObservations.length - 12} more
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function OverviewPage({ onSelectPage }: { onSelectPage?: (page: string) => void }) {
  const chartPalette = useChartPalette()
  const { summary: dashboardData, sessions: trackingSessions, idleSessions, selectedDate, setSelectedDate, period, setPeriod } = useTracking()
  const { getStudySummary, sessions: studySessions, resources: studyResources } = useStudy()
  const { settings } = useSettings()
  const [dataMode, setDataMode] = useState<DataMode>(() => dataModeService.getMode())

  useEffect(() => {
    return dataModeService.subscribe((m) => setDataMode(m))
  }, [])

  const displayDate = period === 'Last 30 days'
    ? `Last 30 days ending ${formatDisplayDate(selectedDate, 'Daily')}`
    : formatDisplayDate(selectedDate, period)

  const cycleConfig = useMemo<CycleConfig>(() => ({
    resetTime: settings.cycleResetTime || '00:00',
    timezone: settings.cycleTimezone || 'auto',
    weekStartDay: settings.weekStartDay || 'monday',
  }), [settings.cycleResetTime, settings.cycleTimezone, settings.weekStartDay])

  const screenTimeAccounting = useMemo(() => {
    return calculateScreenTimeAccounting({
      sessions: trackingSessions,
      idleSessions,
      selectedDate,
      period,
      cycleConfig,
    })
  }, [trackingSessions, idleSessions, selectedDate, period, cycleConfig])

  const [overrides, setOverrides] = useState<Record<string, ClassificationType>>(() => {
    const key = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
    return getStoredItem<Record<string, ClassificationType>>(key, {})
  })

  useEffect(() => {
    const updateOverrides = () => {
      const key = dataModeService.isDemoMode() ? 'classification-overrides-demo' : 'classification-overrides'
      setOverrides(getStoredItem<Record<string, ClassificationType>>(key, {}))
    }
    const unsubClass = classificationService.subscribe(updateOverrides)
    const unsubHistory = classificationHistoryService.subscribe(updateOverrides)
    const unsubData = dataModeService.subscribe(updateOverrides)
    return () => {
      unsubClass()
      unsubHistory()
      unsubData()
    }
  }, [])

  // Authoritative productivity distribution across the four mutually exclusive groups:
  // Study, Productive, Unproductive, and Other (conserving exact tracked duration and percentages)
  const productivityDistribution = useMemo<ProductivityDistributionResult>(() => {
    return calculateProductivityDistribution({
      sessions: trackingSessions,
      studySessions,
      studyResources,
      overrides,
      idleSessions,
      selectedDate,
      period,
      cycleConfig,
      palette: {
        study: chartPalette.categories.Study,
        productive: 'var(--positive)',
        unproductive: '#F43F5E',
        other: chartPalette.categories.Other,
      },
    })
  }, [trackingSessions, studySessions, studyResources, overrides, idleSessions, selectedDate, period, cycleConfig, chartPalette])

  // Calculate study data for study streak card
  const studyData = useMemo(() => {
    return getStudySummary(selectedDate, period)
  }, [getStudySummary, selectedDate, period, trackingSessions, studySessions, studyResources, overrides, idleSessions])

  // Authoritative study comparison between current period and previous equivalent period
  const studyComparisonData = useMemo(() => {
    const todayStudyMins = Math.round(((studyData.currentPeriodSeconds ?? studyData.totalTodaySeconds) || 0) / 60)

    // Determine previous date based on configured cycle bounds
    const primaryCycleDate = getCycleDateForTimestamp(selectedDate.getTime(), cycleConfig)
    let prevDateObj: Date

    if (period === 'Weekly') {
      const weekBounds = getAlignedWeekBounds(primaryCycleDate, cycleConfig)
      const [wy, wm, wd] = weekBounds.weekStartDate.split('-').map(Number)
      prevDateObj = new Date(Date.UTC(wy, wm - 1, wd - 7, 12, 0, 0))
    } else {
      const [y, m, d] = primaryCycleDate.split('-').map(Number)
      prevDateObj = new Date(Date.UTC(y, m - 1, d - 1, 12, 0, 0))
    }

    const prevCycleDate = getCycleDateForTimestamp(prevDateObj.getTime(), cycleConfig)
    const prevDayBounds = getCycleBounds(prevCycleDate, cycleConfig)

    // Check if the previous period has genuine recorded activity or idle records
    const hasPrevActivity = trackingSessions.some((s) => {
      if (isSyntheticAggregate(s)) return s.aggregateCycleDate === prevCycleDate
      const t = s.startTime ? Date.parse(s.startTime) : NaN
      return Number.isFinite(t) && t >= prevDayBounds.startEpochMs && t < prevDayBounds.endEpochMs
    })
    const hasPrevIdle = idleSessions.some((i) => {
      if (isSyntheticAggregate(i)) return i.aggregateCycleDate === prevCycleDate
      const t = i.startTime ? Date.parse(i.startTime) : NaN
      return Number.isFinite(t) && t >= prevDayBounds.startEpochMs && t < prevDayBounds.endEpochMs
    })
    const hasPrevStudy = studySessions.some((s) => {
      const t = s.startTime ? Date.parse(s.startTime) : NaN
      return Number.isFinite(t) && t >= prevDayBounds.startEpochMs && t < prevDayBounds.endEpochMs
    })

    const isPrevObserved = hasPrevActivity || hasPrevIdle || hasPrevStudy

    if (!isPrevObserved) {
      return {
        todayMinutes: todayStudyMins,
        previousMinutes: null, // Unobserved previous period
      }
    }

    const prevStudyMins = Math.round((studyData.previousPeriodSeconds || 0) / 60)

    return {
      todayMinutes: todayStudyMins,
      previousMinutes: prevStudyMins,
    }
  }, [
    studyData,
    selectedDate,
    period,
    cycleConfig,
    trackingSessions,
    idleSessions,
    studySessions,
  ])

  return (
    <>
      {dataMode === 'demo' && (
        <div className="mb-6 w-full min-w-0 box-border flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 sm:p-4 text-amber-300 animate-fade-in">
          <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
            <span className="inline-flex h-7 sm:h-8 px-2.5 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300 font-extrabold text-[11px] sm:text-xs tracking-wider border border-amber-500/30 select-none">
              DEMO
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-xs sm:text-sm font-bold text-amber-200 leading-snug break-words">
                Demonstration Mode Active
              </div>
              <div className="text-[11px] sm:text-xs text-amber-300/80 leading-normal break-words mt-0.5">
                Viewing sample demonstration data. Real computer tracking is isolated and untouched.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => dataModeService.setMode('real')}
            className="self-start sm:self-auto rounded-xl bg-amber-500/20 px-3.5 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/30 transition shrink-0 border border-amber-500/30 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            Exit Demo Mode
          </button>
        </div>
      )}

      {dataMode === 'real' && !settings.appTrackingEnabled && dashboardData.totalMinutes === 0 && (
        <div className="mb-6 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-6 text-center space-y-3 animate-fade-in">
          <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[var(--soft-accent)] text-[var(--accent)]">
            <Activity className="size-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h2 className="text-base font-bold text-[var(--text)]">Tracking is Currently Disabled</h2>
            <p className="text-xs text-[var(--muted)] leading-relaxed">
              Daybit starts with tracking OFF by default to protect your privacy. You can grant affirmative consent in Settings or explore Daybit using sample data.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onSelectPage?.('Settings & Privacy')}
              className="primary-button text-xs font-semibold px-4 py-2"
            >
              Configure Tracking in Settings
            </button>
            <button
              type="button"
              onClick={() => dataModeService.setMode('demo')}
              className="secondary-button text-xs font-semibold px-4 py-2"
            >
              Explore Sample Data (Demo Mode)
            </button>
          </div>
        </div>
      )}

      <section className="mb-7 flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
            <Sparkles className="size-3.5" /> Activity overview
          </div>
          <h1 className="text-2xl font-bold tracking-[-0.04em] text-[var(--text)] sm:text-[30px]">
            Your day at a glance
          </h1>
          <p className="mt-2 text-sm text-[var(--muted)]">
            {period === 'Daily' ? displayDate : `Weekly summary · ${displayDate}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-sm">
            {(['Daily', 'Weekly'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={period === option}
                onClick={() => setPeriod(option)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${period === option
                  ? 'gradient-bg text-white shadow-sm'
                  : 'text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                  }`}
              >
                {option}
              </button>
            ))}
          </div>
          <DatePicker value={selectedDate} period={period} onChange={setSelectedDate} />
        </div>
      </section>
      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4">
        <StatCard
          label="Total Screen Time"
          value={formatMinutes(screenTimeAccounting.totalScreenTimeMinutes)}
          detail={screenTimeAccounting.totalScreenTimeMinutes > 0 ? (period === 'Daily' ? 'Logged focus' : 'Weekly total') : 'No activity'}
          comparison={period === 'Daily' ? 'Active cycle day' : '7-day rolling window'}
          icon={Clock3}
          highlight
          extra={
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-5 gap-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2 text-[var(--text)]">
                <span className="flex items-center gap-1.5 text-[var(--muted)] min-w-0 truncate">
                  <span className="size-2 shrink-0 rounded-full bg-[var(--accent)]" />
                  Active App Time
                </span>
                <span className="font-semibold tabular-nums shrink-0 whitespace-nowrap">
                  {screenTimeAccounting.activeAppFormatted} ({screenTimeAccounting.activeAppPercent}%)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[var(--text)]">
                <span className="flex items-center gap-1.5 text-[var(--muted)] min-w-0 truncate">
                  <span className="size-2 shrink-0 rounded-full bg-amber-400" />
                  Awake Idle Time
                </span>
                <span className="font-semibold tabular-nums shrink-0 whitespace-nowrap">
                  {screenTimeAccounting.awakeIdleFormatted} ({screenTimeAccounting.awakeIdlePercent}%)
                </span>
              </div>
              {screenTimeAccounting.otherAwakeMinutes > 0 && (
                <div className="flex items-center justify-between gap-2 text-[var(--text)]">
                  <span className="flex items-center gap-1.5 text-[var(--muted)] min-w-0 truncate">
                    <span className="size-2 shrink-0 rounded-full bg-slate-400" />
                    Other Awake Time
                  </span>
                  <span className="font-semibold tabular-nums shrink-0 whitespace-nowrap">
                    {screenTimeAccounting.otherAwakeFormatted} ({screenTimeAccounting.otherAwakePercent}%)
                  </span>
                </div>
              )}
              <div
                className={`flex items-center justify-between gap-2 text-[10px] text-[var(--muted)] ${screenTimeAccounting.otherAwakeMinutes > 0
                  ? ''
                  : 'lg:col-span-2 pt-1.5 border-t border-[var(--border)]/60'
                  }`}
              >
                <span className="flex items-center gap-1 text-[var(--muted)] min-w-0 truncate">
                  <Moon className="size-3 shrink-0 text-indigo-400" />
                  Sleep Time (Win+L & Sleep)
                </span>
                <span className="font-medium tabular-nums text-indigo-400 shrink-0 whitespace-nowrap">
                  {screenTimeAccounting.sleepLockedFormatted} (excluded)
                </span>
              </div>
            </div>
          }
        />
        <StudyTimeSummaryCard
          todayMinutes={studyComparisonData.todayMinutes}
          previousMinutes={studyComparisonData.previousMinutes}
          period={period}
        />
        <StudyStreakCard
          streakDays={studyData.streakDays ?? 0}
          bestStreakDays={studyData.bestStreakDays ?? 0}
          streakStage={studyData.streakStage}
          nextMilestoneDays={studyData.nextStreakMilestone}
          progressPercent={studyData.streakProgressPercent}
          currentContinuousStreakDays={studyData.currentContinuousStreakDays ?? studyData.streakDays ?? 0}
          currentStage={studyData.currentStage ?? studyData.streakStage}
          nextStageTarget={studyData.nextStageTarget ?? studyData.nextStreakMilestone}
        />
        <StatCard
          label="Productivity Score"
          value={`${dashboardData.productivityScore}%`}
          detail={
            dashboardData.totalMinutes === 0
              ? 'No activity'
              : dashboardData.productivityScore >= 75
                ? 'High focus'
                : dashboardData.productivityScore >= 50
                  ? 'Balanced'
                  : 'Developing'
          }
          comparison="calculated from classified sessions"
          icon={Target}
        />
      </section>
      <section className="mt-4">
        <UsageChart period={period} data={dashboardData.usage} total={screenTimeAccounting.totalScreenTimeMinutes} />
      </section>
      <section className="mt-4">
        <ProductivityChart
          data={productivityDistribution.donutData}
          totalMinutes={productivityDistribution.totalMinutes}
        />
      </section>
      <section className="mt-4">
        <DistributionChart
          groups={productivityDistribution.groups}
          period={period}
          total={productivityDistribution.totalMinutes}
        />
      </section>
      <section className="mt-4">
        <TopApps period={period} onNavigateApps={() => onSelectPage?.('App Usage')} />
      </section>
      <section className="mt-4">
        <RecentActivity onNavigateTimeline={() => onSelectPage?.('Activity Timeline')} />
      </section>
      <section className="mt-4">
        <PersonalBenchmark score={dashboardData.productivityScore} period={period} />
      </section>
      <section className="mt-4">
        <ObservedWebActivityCard onNavigateWebsites={() => onSelectPage?.('Website Usage')} />
      </section>
    </>
  )
}

