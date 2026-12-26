import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  ExternalLink,
  Filter,
  Globe2,
  GraduationCap,
  Info,
  Layers,
  PauseCircle,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { PageIntro } from '../../components/layout'
import { DatePicker } from '../../components/ui/DatePicker'
import { useSettings, useTracking } from '../../state'
import { storageAdapter } from '../../core/services/storage/storageRegistry'
import { classificationService } from '../../core/services'
import { studyService } from '../../core/services/mock/mockStudyService'
import { classificationHistoryService } from '../../core/services/classificationHistoryService'
import { youtubeClassificationService } from '../../core/services/youtubeClassificationService'
import {
  calculateYouTubeAttributionBreakdown,
  isYouTubeDomainName,
} from '../../core/utils/youtubeAttributionBreakdown'
import { getCycleDateForTimestamp, getPeriodCycleBounds, type CycleConfig } from '../../core/utils/cycle'
import { formatMinutes } from '../../core/utils/formatters'
import { useChartPalette } from '../../core/theme/chartPalette'
import { targetsMatch, isTargetStudyResource, findBestTargetMatch } from '../../core/utils/targetAliases'
import type {
  DailyDomainObservation,
  BrowserFamily,
  WebsiteUsageSummary,
  BrowserWebsiteBreakdown,
  BrowserBreakdownItem,
  ClassificationType,
} from '../../core/models'

interface BrowserFocusItem {
  family: BrowserFamily
  displayName: string
  minutes: number
  attributedSeconds: number
  unclassifiedSeconds: number
  domainCount: number
  color: string
}

export interface EnrichedWebsiteItem {
  domain: string
  totalSeconds: number
  category: string
  classification: ClassificationType
  isStudy: boolean
  isObservedOnly: boolean
  isExcluded: boolean
  byBrowser: readonly BrowserBreakdownItem[]
}

const BROWSER_DEFINITIONS: Array<{
  family: BrowserFamily
  displayName: string
  matchKeywords: string[]
  color: string
}> = [
    {
      family: 'chrome',
      displayName: 'Google Chrome',
      matchKeywords: ['chrome', 'google chrome', 'chrome.exe'],
      color: '#4285F4',
    },
    {
      family: 'firefox',
      displayName: 'Mozilla Firefox',
      matchKeywords: ['firefox', 'mozilla firefox', 'firefox.exe'],
      color: '#FF7139',
    },
    {
      family: 'edge',
      displayName: 'Microsoft Edge',
      matchKeywords: ['edge', 'msedge', 'microsoft edge', 'msedge.exe'],
      color: '#0078D7',
    },
    {
      family: 'brave',
      displayName: 'Brave Browser',
      matchKeywords: ['brave', 'brave browser', 'brave.exe'],
      color: '#FB542B',
    },
  ]

export function formatDurationDisplay(seconds: number, zeroLabel: string = 'Observed only'): string {
  if (seconds <= 0) return zeroLabel
  if (seconds < 60) return `${seconds}s`
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) {
    return s > 0 && m < 10 ? `${h}h ${m}m ${s}s` : `${h}h ${m}m`
  }
  if (s > 0) return `${m}m ${s}s`
  return `${m}m`
}

export function WebsiteUsagePage() {
  const { settings, updateSettings } = useSettings()
  const { selectedDate, setSelectedDate, period, topApps, sessions, idleSessions } = useTracking()
  const chartPalette = useChartPalette()

  // State
  const [summaries, setSummaries] = useState<WebsiteUsageSummary[]>([])
  const [breakdowns, setBreakdowns] = useState<BrowserWebsiteBreakdown[]>([])
  const [observations, setObservations] = useState<DailyDomainObservation[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // View & Filter State
  const [viewMode, setViewMode] = useState<'duration' | 'browserBreakdown'>('duration')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedFamilyFilter, setSelectedFamilyFilter] = useState<BrowserFamily | 'all'>('all')
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string | 'all'>('all')
  const [sortOrder, setSortOrder] = useState<'duration_desc' | 'duration_asc' | 'alpha_asc' | 'alpha_desc'>('duration_desc')
  const [visibleWebsiteCount, setVisibleWebsiteCount] = useState(24)
  const [visibleYoutubeCount, setVisibleYoutubeCount] = useState(25)
  const websiteListScrollRef = useRef<HTMLDivElement>(null)

  // Reset scroll position and visible count when filter or search changes
  useEffect(() => {
    setVisibleWebsiteCount(24)
    if (websiteListScrollRef.current) {
      websiteListScrollRef.current.scrollTop = 0
    }
  }, [searchQuery, selectedFamilyFilter, selectedCategoryFilter, sortOrder])
  const [expandedBrowsers, setExpandedBrowsers] = useState<Record<string, boolean>>({
    brave: true,
    chrome: true,
  })
  const [manageOpen, setManageOpen] = useState(false)
  const [newDomainInput, setNewDomainInput] = useState('')
  const [classificationVersion, setClassificationVersion] = useState(0)
  const [showYouTubeBreakdown, setShowYouTubeBreakdown] = useState(false)

  useEffect(() => {
    classificationService.initialize?.().catch(() => {})
    studyService.initialize?.().catch(() => {})
    const unsubClass = classificationService.subscribe(() => setClassificationVersion((version) => version + 1))
    const unsubStudy = studyService.subscribe(() => setClassificationVersion((version) => version + 1))
    const unsubHistory = classificationHistoryService.subscribe(() => setClassificationVersion((version) => version + 1))
    const unsubYt = youtubeClassificationService.subscribe(() => setClassificationVersion((version) => version + 1))
    return () => {
      unsubClass()
      unsubStudy()
      unsubHistory()
      unsubYt()
    }
  }, [])

  // 1. Resolve canonical cycle date for current selectedDate
  const cycleConfig: CycleConfig = useMemo(() => ({
    resetTime: settings.cycleResetTime || '00:00',
    timezone: settings.cycleTimezone || 'auto',
    weekStartDay: settings.weekStartDay || 'monday',
  }), [settings.cycleResetTime, settings.cycleTimezone, settings.weekStartDay])

  const targetCycleDate = useMemo(() => {
    return getCycleDateForTimestamp(selectedDate.getTime(), cycleConfig)
  }, [selectedDate, cycleConfig])

  const observationCycleDates = useMemo(() => {
    const periodName = period === 'Weekly' ? 'Weekly' : period === 'Last 30 days' ? 'Last 30 days' : 'Daily'
    return getPeriodCycleBounds(periodName, selectedDate, cycleConfig).cycleDates
  }, [period, selectedDate, cycleConfig])

  // 2. Fetch authoritative website usage data (summaries, breakdowns, and observations)
  const fetchWebsiteData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [sumRes, bdownRes, dailyObservationsNested] = await Promise.all([
        storageAdapter.getWebsiteUsageSummaries(observationCycleDates),
        storageAdapter.getBrowserWebsiteBreakdowns(observationCycleDates),
        Promise.all(observationCycleDates.map((cycleDate) => storageAdapter.getDailyDomainObservations(cycleDate))),
      ])
      setSummaries(sumRes || [])
      setBreakdowns(bdownRes || [])
      setObservations(dailyObservationsNested.flat() || [])
    } catch (err: unknown) {
      console.error('[WebsiteUsagePage] Failed to fetch website usage data:', err)
      setError(err instanceof Error ? err.message : 'Failed to load website usage data')
    } finally {
      setLoading(false)
    }
  }, [observationCycleDates])

  useEffect(() => {
    fetchWebsiteData()
  }, [fetchWebsiteData])

  // 3. Desktop-authoritative browser foreground time and attribution breakdown
  const browserSummaries: BrowserFocusItem[] = useMemo(() => {
    return BROWSER_DEFINITIONS.map((def) => {
      // Find matching top app records for this browser from desktop tracking
      let totalMinutes = 0
      topApps.forEach((app) => {
        const appNameLower = app.name.toLowerCase().trim()
        if (def.matchKeywords.some((kw) => appNameLower === kw || appNameLower.includes(kw))) {
          totalMinutes += app.minutes || 0
        }
      })

      // Check breakdown from storage adapter
      const bdown = breakdowns.find((b) => b.browserFamily === def.family)
      const bdownFgMinutes = bdown ? Math.round(bdown.browserForegroundSeconds / 60) : 0
      const effectiveMinutes = Math.max(totalMinutes, bdownFgMinutes)

      const attributedSeconds = bdown
        ? (bdown.attributedWebsiteSeconds ?? (bdown as any).attributedSeconds ?? 0)
        : 0
      const fgSeconds = effectiveMinutes * 60
      const unclassifiedSeconds = Math.max(0, fgSeconds - attributedSeconds)

      // Count observed/active domains for this browser family
      const matchingDomains = new Set<string>()
      observations.filter((obs) => obs.browserFamily === def.family).forEach((obs) => matchingDomains.add(obs.domain))
      summaries.forEach((sum) => {
        if (sum.byBrowser.some((bb) => bb.browserFamily === def.family && bb.seconds > 0)) {
          matchingDomains.add(sum.domain)
        }
      })

      return {
        family: def.family,
        displayName: def.displayName,
        minutes: effectiveMinutes,
        attributedSeconds,
        unclassifiedSeconds,
        domainCount: matchingDomains.size,
        color: def.color,
      }
    })
  }, [topApps, breakdowns, observations, summaries])

  const totalBrowserMinutes = useMemo(() => {
    return browserSummaries.reduce((acc, b) => acc + b.minutes, 0)
  }, [browserSummaries])

  const totalAttributedSeconds = useMemo(() => {
    return browserSummaries.reduce((acc, b) => acc + b.attributedSeconds, 0)
  }, [browserSummaries])

  const totalUnclassifiedSeconds = useMemo(() => {
    return Math.max(0, totalBrowserMinutes * 60 - totalAttributedSeconds)
  }, [totalBrowserMinutes, totalAttributedSeconds])

  // 4. Enriched Websites List combining measured durations and observed-only domains
  const enrichedWebsites: EnrichedWebsiteItem[] = useMemo(() => {
    const excludedSet = new Set(settings.excludedDomains.map((d) => d.toLowerCase().trim()))
    const allClassifications = classificationService.getItems()
    const studyResources = studyService.getResources()
    const studyEnabledNames = new Set(
      studyResources.filter((r) => r.isStudyEnabled && !r.deletedAt).map((r) => r.name.toLowerCase().trim())
    )
    const map = new Map<string, EnrichedWebsiteItem>()

    // A. Add all domains with measured duration
    summaries.forEach((sum) => {
      const cleanDomain = sum.domain.toLowerCase().trim()
      const userItem = findBestTargetMatch(allClassifications, (item) => item.name, cleanDomain)
      const isExcluded = excludedSet.has(cleanDomain)

      const isStudy = userItem
        ? (userItem.category === 'Study' || Boolean(userItem.isStudy))
        : isTargetStudyResource(studyEnabledNames, cleanDomain)
      const effectiveCategory = sum.category && (sum.category as string) !== 'Undefined' ? sum.category : 'Browsing'
      const effectiveClassification = (isStudy ? 'Study' : (userItem ? userItem.category : (sum.classification || 'Neutral'))) as ClassificationType

      map.set(cleanDomain, {
        domain: sum.domain,
        totalSeconds: sum.totalSeconds,
        category: effectiveCategory,
        classification: effectiveClassification,
        isStudy,
        isObservedOnly: sum.totalSeconds <= 0,
        isExcluded,
        byBrowser: sum.byBrowser || [],
      })
    })

    // B. Merge qualitative daily_domain_observations (e.g. observed before duration recording or 0s)
    observations.forEach((obs) => {
      const cleanDomain = obs.domain.toLowerCase().trim()
      const userItem = findBestTargetMatch(allClassifications, (item) => item.name, cleanDomain)
      const isExcluded = excludedSet.has(cleanDomain)
      const isStudy = userItem
        ? (userItem.category === 'Study' || Boolean(userItem.isStudy))
        : isTargetStudyResource(studyEnabledNames, cleanDomain)
      const effectiveClassification = (isStudy ? 'Study' : (userItem ? userItem.category : 'Neutral')) as ClassificationType

      if (!map.has(cleanDomain)) {
        map.set(cleanDomain, {
          domain: obs.domain,
          totalSeconds: 0,
          category: 'Browsing',
          classification: effectiveClassification,
          isStudy,
          isObservedOnly: true,
          isExcluded,
          byBrowser: [{ browserFamily: obs.browserFamily, seconds: 0 }],
        })
      } else {
        const existing = map.get(cleanDomain)!
        if (!existing.byBrowser.some((bb) => bb.browserFamily === obs.browserFamily)) {
          map.set(cleanDomain, {
            ...existing,
            byBrowser: [...existing.byBrowser, { browserFamily: obs.browserFamily, seconds: 0 }],
          })
        }
      }
    })

    return Array.from(map.values())
  }, [summaries, observations, settings.excludedDomains, classificationVersion])

  const uniqueDomainCount = enrichedWebsites.length
  const domainsWithDurationCount = useMemo(() => {
    return enrichedWebsites.filter((w) => w.totalSeconds > 0).length
  }, [enrichedWebsites])

  const activeBrowsersCount = useMemo(() => {
    return browserSummaries.filter((b) => b.minutes > 0 || b.domainCount > 0).length
  }, [browserSummaries])

  // Available categories for filter pills
  const availableCategories = useMemo(() => {
    const set = new Set<string>()
    enrichedWebsites.forEach((item) => {
      if (item.category) set.add(item.category)
    })
    return Array.from(set).sort()
  }, [enrichedWebsites])

  const overridesMap = useMemo(() => {
    const map: Record<string, ClassificationType> = {}
    for (const item of classificationService.getItems()) {
      map[item.name] = item.category
    }
    return map
  }, [classificationVersion])

  const youtubeWebsiteSummary = useMemo(() => {
    const ytSummaries = summaries.filter((s) => isYouTubeDomainName(s.domain))
    if (ytSummaries.length === 0) return null
    if (ytSummaries.length === 1) return ytSummaries[0]
    const byBrowserMap = new Map<BrowserFamily, number>()
    let totalSeconds = 0
    for (const s of ytSummaries) {
      totalSeconds += s.totalSeconds || 0
      for (const bb of s.byBrowser || []) {
        byBrowserMap.set(bb.browserFamily, (byBrowserMap.get(bb.browserFamily) || 0) + (bb.seconds || 0))
      }
    }
    return {
      ...ytSummaries[0],
      domain: 'youtube.com',
      totalSeconds,
      byBrowser: Array.from(byBrowserMap.entries()).map(([browserFamily, seconds]) => ({ browserFamily, seconds })),
    }
  }, [summaries])

  const youtubeBreakdown = useMemo(() => {
    return calculateYouTubeAttributionBreakdown({
      sessions,
      idleSessions,
      studyResources: studyService.getResources({ includeDeleted: true }),
      studySessions: studyService.getSessions({ includeDeleted: true }),
      overrides: overridesMap,
      selectedDate,
      period,
      cycleConfig,
      browserFilter: selectedFamilyFilter,
      websiteSummary: youtubeWebsiteSummary,
    })
  }, [
    sessions,
    idleSessions,
    overridesMap,
    selectedDate,
    period,
    cycleConfig,
    selectedFamilyFilter,
    youtubeWebsiteSummary,
    classificationVersion,
  ])

  // Filtered & sorted websites list
  const filteredWebsites = useMemo(() => {
    let result = [...enrichedWebsites]

    // Search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim()
      result = result.filter(
        (site) =>
          site.domain.toLowerCase().includes(q) ||
          site.category.toLowerCase().includes(q) ||
          site.byBrowser.some((bb) => bb.browserFamily.toLowerCase().includes(q))
      )
    }

    // Browser filter
    if (selectedFamilyFilter !== 'all') {
      result = result.filter((site) =>
        site.byBrowser.some((bb) => bb.browserFamily === selectedFamilyFilter)
      )
    }

    // Category filter
    if (selectedCategoryFilter !== 'all') {
      result = result.filter(
        (site) => site.category.toLowerCase() === selectedCategoryFilter.toLowerCase()
      )
    }

    // Sort
    result.sort((a, b) => {
      if (sortOrder === 'duration_desc') {
        if (b.totalSeconds !== a.totalSeconds) return b.totalSeconds - a.totalSeconds
        return a.domain.localeCompare(b.domain)
      }
      if (sortOrder === 'duration_asc') {
        if (a.totalSeconds !== b.totalSeconds) return a.totalSeconds - b.totalSeconds
        return a.domain.localeCompare(b.domain)
      }
      if (sortOrder === 'alpha_asc') {
        return a.domain.localeCompare(b.domain)
      }
      return b.domain.localeCompare(a.domain)
    })

    return result
  }, [enrichedWebsites, searchQuery, selectedFamilyFilter, selectedCategoryFilter, sortOrder])

  // Actions
  const toggleExcludeDomain = async (domainName: string) => {
    const clean = domainName.toLowerCase().trim()
    const isExcluded = settings.excludedDomains.includes(clean)
    const next = isExcluded
      ? settings.excludedDomains.filter((d) => d !== clean)
      : [...settings.excludedDomains, clean]
    await updateSettings({ excludedDomains: next })
  }

  const handleClassificationChange = (domainName: string, value: string) => {
    const clean = domainName.toLowerCase().trim()
    const newCategory = value as ClassificationType
    classificationService.updateCategory(clean, newCategory)
    // Synchronize local summaries state immediately for instant responsive UI feedback
    setSummaries((prev) =>
      prev.map((s) =>
        targetsMatch(s.domain, clean) ? { ...s, classification: newCategory } : s
      )
    )
  }

  const handleAddDomain = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newDomainInput.trim()) return
    const clean = newDomainInput
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/:\d+$/, '')
    if (clean && !settings.excludedDomains.includes(clean)) {
      await updateSettings({ excludedDomains: [...settings.excludedDomains, clean] })
    }
    setNewDomainInput('')
  }

  const toggleBrowserExpanded = (fam: string) => {
    setExpandedBrowsers((prev) => ({
      ...prev,
      [fam]: !prev[fam],
    }))
  }

  const isConsentActive =
    settings.websiteConsent === 'granted' && settings.websiteTrackingEnabled && settings.appTrackingEnabled

  return (
    <div className="space-y-6 animate-fade-in pb-12">
      <PageIntro
        eyebrow="Browser activity & privacy"
        title="Web Presence & Website Usage"
        description="Daybit measures total browser application focus via desktop tracking and attributes active website dwell time on apex domains (eTLD+1) when website tracking is enabled. Full URLs, paths, page titles, and browsing history are never collected."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <DatePicker value={selectedDate} period={period} onChange={setSelectedDate} />
            <button
              onClick={() => setManageOpen(true)}
              className="primary-button text-xs font-semibold px-3.5 py-2 inline-flex items-center gap-1.5"
              type="button"
            >
              <Shield className="size-3.5" />
              Manage Excluded Domains
            </button>
          </div>
        }
      />

      {/* Status Warning Banners */}
      {!isConsentActive && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 sm:p-5 text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <ShieldAlert className="size-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-amber-100">Website Duration Tracking is Inactive</div>
              <p className="text-xs text-amber-200/80 mt-0.5 leading-relaxed">
                {settings.websiteConsent !== 'granted'
                  ? 'Affirmative website consent has not been granted. Website duration tracking is suspended.'
                  : !settings.websiteTrackingEnabled
                    ? 'Browser tracking is currently disabled in your Daybit settings.'
                    : 'Desktop tracking is disabled. Active applications and domains are not tracked.'}
                {' '}Desktop browser application time is tracked only when desktop tracking is active.
              </p>
            </div>
          </div>
        </div>
      )}

      {settings.isPaused && (
        <div className="rounded-2xl border border-blue-500/30 bg-blue-500/10 p-4 text-blue-200 flex items-center gap-3">
          <PauseCircle className="size-5 text-blue-400 shrink-0" />
          <div className="text-xs">
            <span className="font-bold text-blue-100">Tracking is paused.</span> Website duration collection and desktop focus time are suspended until resumed.
          </div>
        </div>
      )}

      {/* Top Level Metric Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card p-5 relative overflow-hidden flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--muted)]">Total Browser Focus</span>
            <span className="grid size-7 place-items-center rounded-lg bg-[var(--soft-accent)] text-[var(--accent)]">
              <Compass className="size-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-3xl font-bold text-[var(--text)] tabular-nums">
              {formatMinutes(totalBrowserMinutes)}
            </div>
            <p className="mt-1 text-[11px] text-[var(--muted)]">
              Desktop-measured active browser focus
            </p>
          </div>
        </div>

        <div className="card p-5 relative overflow-hidden flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--muted)]">Attributed Website Dwell</span>
            <span className="grid size-7 place-items-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <Clock className="size-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-3xl font-bold text-[var(--text)] tabular-nums">
              {formatDurationDisplay(totalAttributedSeconds, '0s')}
            </div>
            <p className="mt-1 text-[11px] text-[var(--muted)]">
              {domainsWithDurationCount} active of {uniqueDomainCount} total domains
            </p>
          </div>
        </div>

        <div className="card p-5 relative overflow-hidden flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--muted)]">Unclassified Browser Time</span>
            <span className="grid size-7 place-items-center rounded-lg bg-sky-500/15 text-sky-400">
              <Layers className="size-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-3xl font-bold text-[var(--text)] tabular-nums">
              {formatDurationDisplay(totalUnclassifiedSeconds, '0s')}
            </div>
            <p className="mt-1 text-[11px] text-[var(--muted)]">
              Browser UI, settings & unmeasured tabs
            </p>
          </div>
        </div>

        <div className="card p-5 relative overflow-hidden flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--muted)]">Privacy Guarantee</span>
            <span className="grid size-7 place-items-center rounded-lg bg-purple-500/15 text-purple-400">
              <ShieldCheck className="size-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-sm font-bold text-[var(--text)]">
              Zero Double-Counting
            </div>
            <p className="mt-1 text-[11px] text-[var(--muted)]">
              Website duration is contained inside browser screen time
            </p>
          </div>
        </div>
      </section>

      {/* Desktop Browser Application Focus & Attribution Cards */}
      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <div className="section-title">Desktop Browser Focus & Attribution</div>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Foreground screen time measured authoritatively by Daybit desktop agent for cycle <span className="font-mono text-[var(--text)]">{targetCycleDate}</span>
            </p>
          </div>
          <span className="status-pill text-[10px]">Desktop-Authoritative & Bounded</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {browserSummaries.map((b) => {
            const fgSeconds = b.minutes * 60
            const attributedPercent = fgSeconds > 0 ? Math.min(100, Math.round((b.attributedSeconds / fgSeconds) * 100)) : 0
            const shareOfAllBrowsers = totalBrowserMinutes > 0 ? Math.round((b.minutes / totalBrowserMinutes) * 100) : 0

            return (
              <div
                key={b.family}
                className="rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-4 flex flex-col justify-between transition hover:border-[var(--border-strong)]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text)]">{b.displayName}</span>
                    <span
                      className="size-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: b.color }}
                    />
                  </div>

                  {/* Total Screen Time */}
                  <div className="mt-2 text-xl font-bold text-[var(--text)] tabular-nums">
                    {formatMinutes(b.minutes)}
                  </div>
                  <div className="text-[11px] text-[var(--muted)]">
                    Total application foreground time
                  </div>

                  {/* Dwell Breakdown */}
                  <div className="mt-3 space-y-1.5 pt-3 border-t border-[var(--border)]/60 text-xs">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-emerald-400 font-medium">Attributed Websites:</span>
                      <span className="font-bold text-[var(--text)] tabular-nums">
                        {formatDurationDisplay(b.attributedSeconds, '0s')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--muted)]">Unclassified Remainder:</span>
                      <span className="font-semibold text-[var(--muted)] tabular-nums">
                        {formatDurationDisplay(b.unclassifiedSeconds, '0s')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--muted)]">Observed Domains:</span>
                      <span className="font-semibold text-[var(--text)] tabular-nums">
                        {b.domainCount}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-[var(--border)]/60">
                  <div className="flex items-center justify-between text-[10px] text-[var(--muted)] mb-1">
                    <span>Attributed share</span>
                    <span className="font-semibold text-[var(--text)] tabular-nums">{attributedPercent}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--track)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${attributedPercent}%`,
                        backgroundColor: b.color,
                      }}
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Main View Selector: Websites by Duration vs Browser Breakdown */}
      <section className="card p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-xl p-1 bg-[var(--hover)] border border-[var(--border)]">
              <button
                type="button"
                onClick={() => setViewMode('duration')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${viewMode === 'duration'
                  ? 'bg-[var(--accent)] text-white shadow-xs'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
              >
                Websites by Duration ({filteredWebsites.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('browserBreakdown')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${viewMode === 'browserBreakdown'
                  ? 'bg-[var(--accent)] text-white shadow-xs'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
              >
                Browser Breakdown
              </button>
            </div>
            <p className="text-xs text-[var(--muted)] hidden sm:block">
              {viewMode === 'duration'
                ? 'Active dwell time on registrable apex domains across selected period.'
                : 'Detailed website attribution contained within each browser focus session.'}
            </p>
          </div>

          {/* Search & Sort Controls (Duration View) */}
          {viewMode === 'duration' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--muted)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search domains or categories…"
                  className="h-8 w-44 sm:w-56 rounded-lg border border-[var(--border)] bg-[var(--hover)] pl-8 pr-2 text-xs text-[var(--text)] outline-none transition placeholder:text-[var(--muted)] focus:border-[var(--accent)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>

              {/* Sort Selector */}
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as any)}
                className="h-8 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--hover)] text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)] transition outline-none cursor-pointer"
                title="Sort websites"
              >
                <option value="duration_desc">Duration (High → Low)</option>
                <option value="duration_asc">Duration (Low → High)</option>
                <option value="alpha_asc">Name (A → Z)</option>
                <option value="alpha_desc">Name (Z → A)</option>
              </select>
            </div>
          )}
        </div>

        {/* Filter Pills (Duration View) */}
        {viewMode === 'duration' && (
          <div className="flex flex-wrap items-center gap-1.5 pb-4 border-b border-[var(--border)]">
            <span className="text-[11px] font-semibold text-[var(--muted)] mr-1">Browser:</span>
            {(['all', 'brave', 'chrome', 'firefox', 'edge'] as const).map((fam) => (
              <button
                key={fam}
                type="button"
                onClick={() => setSelectedFamilyFilter(fam)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${selectedFamilyFilter === fam
                  ? 'bg-[var(--accent)] text-white shadow-xs'
                  : 'bg-[var(--hover)] text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
              >
                {fam === 'all' ? 'All Browsers' : fam.charAt(0).toUpperCase() + fam.slice(1)}
              </button>
            ))}

            {availableCategories.length > 0 && (
              <>
                <span className="text-[11px] font-semibold text-[var(--muted)] ml-3 mr-1">Category:</span>
                <button
                  type="button"
                  onClick={() => setSelectedCategoryFilter('all')}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${selectedCategoryFilter === 'all'
                    ? 'bg-[var(--accent)] text-white shadow-xs'
                    : 'bg-[var(--hover)] text-[var(--muted)] hover:text-[var(--text)]'
                    }`}
                >
                  All
                </button>
                {availableCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategoryFilter(cat)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${selectedCategoryFilter === cat
                      ? 'bg-[var(--accent)] text-white shadow-xs'
                      : 'bg-[var(--hover)] text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                  >
                    {cat}
                  </button>
                ))}
              </>
            )}
          </div>
        )}

        {/* Directory Content */}
        {loading ? (
          <div className="py-12 text-center text-xs text-[var(--muted)]">
            Loading website usage…
          </div>
        ) : error ? (
          <div className="py-12 text-center text-xs text-red-400">
            <AlertCircle className="size-6 mx-auto mb-2 text-red-400" />
            {error}
          </div>
        ) : viewMode === 'duration' ? (
          filteredWebsites.length === 0 ? (
            <div className="py-14 text-center rounded-2xl border border-dashed border-[var(--border)] my-4">
              <Globe2 className="size-8 mx-auto mb-2 text-[var(--muted)]/50" />
              <div className="text-sm font-semibold text-[var(--text)]">
                {enrichedWebsites.length === 0
                  ? 'No websites tracked or observed for this cycle date'
                  : 'No websites match current filters'}
              </div>
              <p className="text-xs text-[var(--muted)] max-w-sm mx-auto mt-1">
                {enrichedWebsites.length === 0
                  ? 'Active tab dwell duration will appear here once tracked by the Daybit extension in your desktop browser.'
                  : 'Try adjusting your search query or browser filter.'}
              </p>
            </div>
          ) : (
            <div
              ref={websiteListScrollRef}
              tabIndex={0}
              role="region"
              aria-label="Websites by duration list"
              className="mt-4 max-h-[580px] sm:max-h-[640px] lg:max-h-[680px] overflow-y-auto overflow-x-hidden pr-1.5 focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pb-2">
                {filteredWebsites.slice(0, visibleWebsiteCount).map((site) => {
                const categoryColor =
                  chartPalette.categories[site.category as keyof typeof chartPalette.categories] ||
                  'var(--accent)'

                const hasDuration = site.totalSeconds > 0

                return (
                  <div
                    key={site.domain}
                    className={`rounded-xl border p-4 transition flex flex-col justify-between gap-3 ${site.isExcluded
                      ? 'border-red-500/30 bg-red-500/5'
                      : 'border-[var(--border)] bg-[var(--hover)]/30 hover:border-[var(--border-strong)] hover:bg-[var(--hover)]/60'
                      }`}
                  >
                    <div className="flex items-start justify-between gap-3 min-w-0">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div
                          className="size-9 rounded-xl flex items-center justify-center font-bold text-xs text-white shrink-0 shadow-xs"
                          style={{ backgroundColor: categoryColor }}
                        >
                          {site.domain.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-sm text-[var(--text)] truncate block" title={site.domain}>
                            {site.domain}
                          </span>
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            <span
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${categoryColor} 14%, transparent)`,
                                color: categoryColor,
                              }}
                            >
                              <span className="size-1.5 rounded-full" style={{ backgroundColor: categoryColor }} />
                              {site.category}
                            </span>
                            {(site.isStudy || site.classification === 'Study') ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-1.5 py-0.5 rounded-md">
                                <GraduationCap className="size-3" /> Study
                              </span>
                            ) : site.classification && site.classification !== 'Undefined' ? (
                              <span className="text-[10px] text-[var(--muted)] font-medium">
                                {site.classification}
                              </span>
                            ) : null}
                            {site.isExcluded && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 font-semibold">
                                Excluded
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {/* Unified inline classification selector */}
                        <select
                          value={site.isStudy || site.classification === 'Study' ? 'Study' : site.classification}
                          onChange={(e) => handleClassificationChange(site.domain, e.target.value)}
                          className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-[11px] font-semibold text-[var(--text)] outline-none cursor-pointer hover:border-[var(--accent)] transition"
                          title={`Classification for ${site.domain}`}
                          aria-label={`Classification for ${site.domain}`}
                        >
                          <option value="Study">Study</option>
                          <option value="Productive">Productive</option>
                          <option value="Unproductive">Unproductive</option>
                          <option value="Neutral">Neutral</option>
                          <option value="Ambiguous">Ambiguous</option>
                          <option value="Undefined">Undefined</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => toggleExcludeDomain(site.domain)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition shrink-0 ${site.isExcluded
                            ? 'bg-red-500/20 text-red-300 hover:bg-red-500/30'
                            : 'bg-[var(--soft-accent)] text-[var(--accent)] hover:opacity-80'
                            }`}
                          title={site.isExcluded ? 'Re-enable tracking for this domain' : 'Exclude this domain from duration tracking'}
                        >
                          {site.isExcluded ? 'Include' : 'Exclude'}
                        </button>
                      </div>
                    </div>

                    {/* Duration & Per-Browser Attribution Footer */}
                    <div className="pt-3 border-t border-[var(--border)]/60 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-[var(--muted)]">Active dwell:</span>
                        <span
                          className={`text-sm font-bold tabular-nums ${hasDuration ? 'text-[var(--text)]' : 'text-amber-400/90 text-xs font-semibold'
                            }`}
                        >
                          {formatDurationDisplay(site.totalSeconds, 'Observed only')}
                        </span>
                      </div>

                      {/* Per-Browser Pills */}
                      <div className="flex items-center gap-1 flex-wrap justify-end">
                        {site.byBrowser.map((bb) => {
                          const browserDef = BROWSER_DEFINITIONS.find((b) => b.family === bb.browserFamily)
                          const color = browserDef?.color || '#FB542B'
                          const label = bb.seconds > 0 ? formatDurationDisplay(bb.seconds) : 'Observed'

                          return (
                            <span
                              key={bb.browserFamily}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--hover)] text-[var(--muted)] border border-[var(--border)]/60"
                              title={`${bb.browserFamily}: ${label}`}
                            >
                              <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
                              <span className="capitalize">{bb.browserFamily}</span>
                              {bb.seconds > 0 && <span className="tabular-nums font-semibold text-[var(--text)]">{label}</span>}
                            </span>
                          )
                        })}
                      </div>
                    </div>

                    {isYouTubeDomainName(site.domain) && (
                      <div className="pt-2 border-t border-[var(--border)]/40 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-[var(--muted)]">
                          {youtubeBreakdown.byClassification
                            .filter((c) => c.seconds > 0)
                            .slice(0, 3)
                            .map((c) => (
                              <span
                                key={c.classification}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--card)] border border-[var(--border)]/60 font-medium text-[var(--text)] tabular-nums"
                              >
                                {c.classification}: {formatDurationDisplay(c.seconds)}
                              </span>
                            ))}
                          {youtubeBreakdown.eligibleNetSeconds === 0 && (
                            <span>No attributed intervals in window</span>
                          )}
                          {youtubeBreakdown.discrepancySeconds > 0 && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--hover)] border border-[var(--border)]/60 text-[10px] text-[var(--muted)] tabular-nums"
                              title={youtubeBreakdown.reconciliationNote || undefined}
                            >
                              Net diff: {formatDurationDisplay(youtubeBreakdown.discrepancySeconds)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-expanded={showYouTubeBreakdown}
                          onClick={() => setShowYouTubeBreakdown((prev) => !prev)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:underline shrink-0 cursor-pointer"
                        >
                          <Layers className="size-3" />
                          {showYouTubeBreakdown ? 'Hide attribution' : 'Attribution details'}
                          {showYouTubeBreakdown ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
              </div>
              {filteredWebsites.length > visibleWebsiteCount && (
                <div className="mt-2 flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-xs">
                  <span className="text-[var(--muted)]">
                    Showing {Math.min(visibleWebsiteCount, filteredWebsites.length)} of {filteredWebsites.length} websites
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleWebsiteCount((c) => c + 24)}
                    className="rounded-lg border border-[var(--border)] bg-[var(--hover)] px-3 py-1.5 font-semibold text-[var(--text)] hover:border-[var(--accent)]/40 transition"
                  >
                    Show more ({Math.min(24, filteredWebsites.length - visibleWebsiteCount)})
                  </button>
                </div>
              )}
            </div>
          )
        ) : (
          /* Browser Breakdown View */
          <div className="mt-4 space-y-4">
            {browserSummaries.filter((b) => b.minutes > 0 || b.domainCount > 0).length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--muted)]">
                No active browser focus recorded for this period.
              </div>
            ) : (
              browserSummaries
                .filter((b) => b.minutes > 0 || b.domainCount > 0)
                .map((b) => {
                  const bdown = breakdowns.find((item) => item.browserFamily === b.family)
                  const domains = bdown?.domains || []
                  const isExpanded = !!expandedBrowsers[b.family]
                  const fgSeconds = b.minutes * 60
                  const attributedPercent =
                    fgSeconds > 0 ? Math.min(100, Math.round((b.attributedSeconds / fgSeconds) * 100)) : 0

                  return (
                    <div
                      key={b.family}
                      className="rounded-2xl border border-[var(--border)] bg-[var(--hover)]/30 overflow-hidden transition"
                    >
                      <div
                        className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer hover:bg-[var(--hover)]/50 transition"
                        onClick={() => toggleBrowserExpanded(b.family)}
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className="size-3 rounded-full shrink-0"
                            style={{ backgroundColor: b.color }}
                          />
                          <div>
                            <div className="flex items-center gap-2">
                              <h4 className="text-base font-bold text-[var(--text)]">{b.displayName}</h4>
                              <span className="status-pill text-[10px]">
                                {domains.length} {domains.length === 1 ? 'domain' : 'domains'}
                              </span>
                            </div>
                            <p className="text-xs text-[var(--muted)] mt-0.5">
                              Foreground focus: <span className="font-bold text-[var(--text)] tabular-nums">{formatMinutes(b.minutes)}</span>
                              {' · '}Attributed websites: <span className="font-bold text-emerald-400 tabular-nums">{formatDurationDisplay(b.attributedSeconds, '0s')}</span>
                              {' · '}Unclassified: <span className="font-bold text-[var(--muted)] tabular-nums">{formatDurationDisplay(b.unclassifiedSeconds, '0s')}</span>
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-4 shrink-0">
                          <div className="text-right hidden sm:block">
                            <div className="text-xs font-semibold text-[var(--text)] tabular-nums">{attributedPercent}% Attributed</div>
                            <div className="text-[10px] text-[var(--muted)]">Bounded by desktop screen time</div>
                          </div>
                          {isExpanded ? (
                            <ChevronDown className="size-4 text-[var(--muted)]" />
                          ) : (
                            <ChevronRight className="size-4 text-[var(--muted)]" />
                          )}
                        </div>
                      </div>

                      {/* Expandable Domain Sub-List */}
                      {isExpanded && (
                        <div className="border-t border-[var(--border)] p-5 bg-[var(--card)]/50 space-y-3">
                          <div className="text-xs font-bold text-[var(--text)] mb-2 flex items-center justify-between">
                            <span>Attributed Websites inside {b.displayName}</span>
                            <span className="text-[11px] text-[var(--muted)] font-normal">
                              Duration is strictly bounded inside {b.displayName} foreground focus
                            </span>
                          </div>

                          {domains.length === 0 ? (
                            <div className="py-6 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
                              No domain dwell durations recorded for {b.displayName} during this cycle period.
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {domains.map((dom) => {
                                const domainShareOfBrowser =
                                  fgSeconds > 0 ? Math.round((dom.seconds / fgSeconds) * 100) : 0

                                return (
                                  <div
                                    key={dom.domain}
                                    className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--hover)]/30 px-3.5 py-2.5 text-xs"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                      <Globe2 className="size-4 text-[var(--muted)] shrink-0" />
                                      <span className="font-semibold text-[var(--text)] truncate">{dom.domain}</span>
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--hover)] text-[var(--muted)]">
                                        {dom.category}
                                      </span>
                                      {(() => {
                                        const cleanDom = dom.domain.toLowerCase().trim()
                                        const siteMatch = enrichedWebsites.find((w) => w.domain.toLowerCase().trim() === cleanDom)
                                        if (siteMatch?.isStudy) {
                                          return (
                                            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-1.5 py-0.2 rounded">
                                              <GraduationCap className="size-2.5" /> Study
                                            </span>
                                          )
                                        }
                                        if (siteMatch?.classification && siteMatch.classification !== 'Undefined') {
                                          return (
                                            <span className="text-[10px] text-[var(--muted)] font-medium">
                                              {siteMatch.classification}
                                            </span>
                                          )
                                        }
                                        return null
                                      })()}
                                    </div>
                                    <div className="flex items-center gap-3 shrink-0 tabular-nums">
                                      {isYouTubeDomainName(dom.domain) && (
                                        <button
                                          type="button"
                                          onClick={() => setShowYouTubeBreakdown((prev) => !prev)}
                                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                                        >
                                          <Layers className="size-3" />
                                          {showYouTubeBreakdown ? 'Hide attribution' : 'Attribution'}
                                        </button>
                                      )}
                                      <span className="text-[11px] text-[var(--muted)]">
                                        {domainShareOfBrowser}% of browser time
                                      </span>
                                      <span className="font-bold text-[var(--text)] text-xs">
                                        {formatDurationDisplay(dom.seconds)}
                                      </span>
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
            )}
          </div>
        )}

        {/* Expandable YouTube Classification Attribution Panel */}
        {showYouTubeBreakdown && (
          <div
            data-testid="youtube-attribution-panel"
            className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--hover)]/25 p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Layers className="size-4 text-[var(--accent)]" />
                  <h4 className="text-sm font-bold text-[var(--text)]">
                    youtube.com — Net Classification Attribution
                  </h4>
                  <span className="status-pill text-[10px]">
                    {period === 'Daily' ? targetCycleDate : `${observationCycleDates[0]} → ${observationCycleDates[observationCycleDates.length - 1]}`}
                  </span>
                  <span className="status-pill text-[10px] capitalize">
                    {selectedFamilyFilter === 'all' ? 'All browsers' : selectedFamilyFilter}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      youtubeBreakdown.youtubeConsentGranted
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {youtubeBreakdown.youtubeConsentGranted ? 'Video Rules Active' : 'Domain-Only Mode (Video Consent Off)'}
                  </span>
                </div>
                <p className="text-xs text-[var(--muted)] mt-1">
                  Website fallback rule for <span className="font-semibold text-[var(--text)]">youtube.com</span> is{' '}
                  <span className="font-semibold text-[var(--text)]">{youtubeBreakdown.websiteConfiguredClassification}</span>.
                  Specific video, playlist, and channel rules override it on matching intervals, and every instant counts once in Study &amp; Productivity metrics.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowYouTubeBreakdown(false)}
                className="text-[var(--muted)] hover:text-[var(--text)] transition self-start"
                aria-label="Close YouTube attribution breakdown"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Net Totals & Reconciled Distribution */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/70 p-3">
                <div className="text-[11px] text-[var(--muted)]">Eligible Net Time</div>
                <div className="text-base font-bold text-[var(--text)] tabular-nums mt-0.5">
                  {formatDurationDisplay(youtubeBreakdown.eligibleNetSeconds, '0s')}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/70 p-3">
                <div className="text-[11px] text-[var(--muted)]">Recorded Website Dwell</div>
                <div className="text-base font-bold text-[var(--text)] tabular-nums mt-0.5">
                  {formatDurationDisplay(youtubeBreakdown.recordedWebsiteSeconds, '0s')}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/70 p-3">
                <div className="text-[11px] text-[var(--muted)]">Video / Rule Attributed</div>
                <div className="text-base font-bold text-emerald-400 tabular-nums mt-0.5">
                  {formatDurationDisplay(youtubeBreakdown.identifiedSeconds, '0s')}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/70 p-3">
                <div className="text-[11px] text-[var(--muted)]">General / Domain-Only</div>
                <div className="text-base font-bold text-[var(--muted)] tabular-nums mt-0.5">
                  {formatDurationDisplay(youtubeBreakdown.unidentifiedSeconds, '0s')}
                </div>
              </div>
            </div>

            {/* Proportional Bar Across Mutually Exclusive Categories */}
            {youtubeBreakdown.eligibleNetSeconds > 0 && (
              <div className="space-y-2">
                <div className="h-2.5 w-full rounded-full overflow-hidden bg-[var(--border)]/50 flex">
                  {youtubeBreakdown.byClassification
                    .filter((c) => c.seconds > 0)
                    .map((cat) => {
                      const barColors: Record<ClassificationType, string> = {
                        Study: 'bg-indigo-500',
                        Productive: 'bg-emerald-500',
                        Unproductive: 'bg-rose-500',
                        Neutral: 'bg-slate-400',
                        Ambiguous: 'bg-amber-500',
                        Undefined: 'bg-zinc-500',
                      }
                      const widthPct = Math.max(2, (cat.seconds / youtubeBreakdown.eligibleNetSeconds) * 100)
                      return (
                        <div
                          key={cat.classification}
                          className={barColors[cat.classification]}
                          style={{ width: `${widthPct}%` }}
                          title={`${cat.classification}: ${formatDurationDisplay(cat.seconds)} (${cat.percentage}%)`}
                        />
                      )
                    })}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {youtubeBreakdown.byClassification
                    .filter((c) => c.seconds > 0)
                    .map((cat) => (
                      <div
                        key={cat.classification}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-1 text-xs"
                      >
                        <span className="font-semibold text-[var(--text)]">{cat.classification}</span>
                        <span className="font-bold tabular-nums text-[var(--text)]">
                          {formatDurationDisplay(cat.seconds, '0s')}
                        </span>
                        <span className="text-[10px] text-[var(--muted)] tabular-nums">({cat.percentage}%)</span>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* Attributed Items & Rule Sources */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-[var(--text)] flex items-center justify-between">
                <span>Attribution Breakdown by Content &amp; Rule Source</span>
                <span className="text-[10px] font-normal text-[var(--muted)]">
                  Mutually exclusive net intervals · Sum = {formatDurationDisplay(youtubeBreakdown.eligibleNetSeconds, '0s')}
                </span>
              </div>
              {youtubeBreakdown.items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--muted)]">
                  No eligible active YouTube intervals were matched for this date and browser filter.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {youtubeBreakdown.items.slice(0, visibleYoutubeCount).map((item) => (
                    <div
                      key={item.key}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/70 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-[var(--text)] truncate">{item.label}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--hover)] text-[var(--muted)] border border-[var(--border)]/60">
                            {item.ruleSourceLabel}
                          </span>
                          <span className="text-[10px] font-semibold text-[var(--accent)]">
                            {item.classification}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 tabular-nums">
                        <span className="text-[10px] text-[var(--muted)] capitalize">
                          {item.browsers.join(', ')}
                        </span>
                        <span className="text-[11px] text-[var(--muted)]">{item.percentage}%</span>
                        <span className="font-bold text-[var(--text)]">
                          {formatDurationDisplay(item.seconds, '0s')}
                        </span>
                      </div>
                    </div>
                  ))}
                  {youtubeBreakdown.items.length > visibleYoutubeCount && (
                    <div className="flex items-center justify-between gap-2 pt-2 text-[11px]">
                      <span className="text-[var(--muted)]">
                        Showing {Math.min(visibleYoutubeCount, youtubeBreakdown.items.length)} of {youtubeBreakdown.items.length} items
                      </span>
                      <button
                        type="button"
                        onClick={() => setVisibleYoutubeCount((c) => c + 25)}
                        className="rounded-lg border border-[var(--border)] bg-[var(--hover)] px-2.5 py-1 font-semibold text-[var(--text)] hover:border-[var(--accent)]/40 transition"
                      >
                        Show more ({Math.min(25, youtubeBreakdown.items.length - visibleYoutubeCount)})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Honest Reconciliation & Privacy Explanations */}
            {(youtubeBreakdown.reconciliationNote || !youtubeBreakdown.youtubeConsentGranted || youtubeBreakdown.hasHistoricalDomainOnlyData) && (
              <div className="rounded-xl border border-[var(--border)]/70 bg-[var(--card)]/60 p-3 space-y-1 text-[11px] text-[var(--muted)] leading-relaxed">
                {youtubeBreakdown.reconciliationNote && (
                  <div>
                    <span className="font-semibold text-[var(--text)]">Gross vs Net Reconciliation:</span>{' '}
                    {youtubeBreakdown.reconciliationNote}
                  </div>
                )}
                {(!youtubeBreakdown.youtubeConsentGranted || youtubeBreakdown.hasHistoricalDomainOnlyData) && (
                  <div>
                    <span className="font-semibold text-[var(--text)]">Domain-Only History &amp; Privacy:</span>{' '}
                    Unidentified intervals were recorded without video identifiers (either prior to enabling YouTube Smart Video Classification or on non-video pages). Historical intervals remain preserved untouched without guessing titles or rules.
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Modernized Privacy Note Footer */}
        <div className="mt-6 rounded-xl border border-[var(--border)]/60 bg-[var(--hover)]/20 p-3.5 flex items-start gap-2.5 text-[11px] text-[var(--muted)] leading-relaxed">
          <Info className="size-4 text-[var(--accent)] shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-[var(--text)]">Daybit Privacy Architecture:</span> Daybit records overall application focus on browser executables (e.g. Brave, Chrome). With affirmative website consent, active dwell duration is measured only on registrable apex domains (eTLD+1) and is strictly bounded by authoritative browser screen time. Full URLs, paths, query strings, page titles, and private/incognito windows are never collected, stored, or synced.
          </div>
        </div>
      </section>

      {/* Manage Excluded Domains Modal */}
      {manageOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
              <div className="flex items-center gap-2.5">
                <Shield className="size-5 text-[var(--accent)]" />
                <div>
                  <h3 className="text-base font-bold text-[var(--text)]">Manage Domain Exclusions</h3>
                  <p className="text-xs text-[var(--muted)]">Excluded domains are immediately dropped fail-closed</p>
                </div>
              </div>
              <button
                onClick={() => setManageOpen(false)}
                className="text-[var(--muted)] hover:text-[var(--text)] transition"
                aria-label="Close dialog"
              >
                <X className="size-5" />
              </button>
            </div>

            <form onSubmit={handleAddDomain} className="mt-4 flex gap-2">
              <input
                value={newDomainInput}
                onChange={(e) => setNewDomainInput(e.target.value)}
                placeholder="Add apex domain (e.g. portal.office.com)…"
                className="h-10 flex-1 rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <button type="submit" className="primary-button h-10 px-4 text-xs font-semibold">
                <Plus className="size-3.5" /> Exclude
              </button>
            </form>

            <div className="mt-5">
              <div className="text-xs font-bold text-[var(--text)] mb-2">
                Currently Excluded Domains ({settings.excludedDomains.length})
              </div>
              {settings.excludedDomains.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--muted)]">
                  No domains are currently excluded.
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                  {settings.excludedDomains.map((dom) => (
                    <div
                      key={dom}
                      className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--hover)]/40 p-3 text-xs"
                    >
                      <span className="font-semibold text-[var(--text)]">{dom}</span>
                      <button
                        type="button"
                        onClick={() => toggleExcludeDomain(dom)}
                        className="text-red-400 hover:text-red-300 font-semibold text-[11px] flex items-center gap-1 transition"
                      >
                        <Trash2 className="size-3" /> Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setManageOpen(false)}
                className="primary-button h-10 px-5 text-xs font-bold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default WebsiteUsagePage
