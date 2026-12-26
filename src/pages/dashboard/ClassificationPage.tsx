import { useState, useMemo, useEffect } from 'react'
import {
  AlertCircle,
  AppWindow,
  Ban,
  BrainCircuit,
  Check,
  ChevronRight,
  CircleHelp,
  Edit2,
  ExternalLink,
  EyeOff,
  Globe2,
  GraduationCap,
  Laptop,
  Play,
  Plus,
  Search,
  Tag,
  Trash2,
  Video,
  X,
  Zap,
} from 'lucide-react'
import { PageIntro } from '../../components/layout'
import {
  classificationService,
  youtubeClassificationService,
  trackingService,
  type ClassificationItem,
} from '../../core/services'
import type { ClassificationType, YouTubeRule, YouTubeRuleType } from '../../core/models'
import { parseYouTubeRuleTarget, getYouTubeRuleExternalUrl } from '../../core/utils/youtubeParser'

export function ClassificationPage() {
  const [activeTab, setActiveTab] = useState<'apps' | 'youtube'>('apps')

  // Apps & Domains State
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<ClassificationItem[]>(() => classificationService.getItems())
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<ClassificationType | null>(null)
  const [studyFilterOnly, setStudyFilterOnly] = useState(false)
  const [newRuleOpen, setNewRuleOpen] = useState(false)
  const [ruleName, setRuleName] = useState('')
  const [ruleType, setRuleType] = useState<'Application' | 'Website'>('Application')
  const [ruleCategory, setRuleCategory] = useState<ClassificationType>('Productive')
  const [ruleError, setRuleError] = useState('')

  // YouTube Rules State (Video, Playlist, Channel)
  const [ytRules, setYtRules] = useState<YouTubeRule[]>(() => youtubeClassificationService.getRules())
  const [ytSettings, setYtSettings] = useState(() => youtubeClassificationService.getSettings())
  const [ytQuery, setYtQuery] = useState('')
  const [ytCategoryFilter, setYtCategoryFilter] = useState<ClassificationType | null>(null)
  const [ytRuleTypeFilter, setYtRuleTypeFilter] = useState<'all' | YouTubeRuleType>('all')
  const [ytModalOpen, setYtModalOpen] = useState(false)
  const [editingYtRule, setEditingYtRule] = useState<YouTubeRule | null>(null)
  const [ytRuleTypeInput, setYtRuleTypeInput] = useState<YouTubeRuleType>('video')
  const [ytUrlInput, setYtUrlInput] = useState('')
  const [ytTitleInput, setYtTitleInput] = useState('')
  const [ytClassificationInput, setYtClassificationInput] = useState<ClassificationType>('Study')
  const [ytInputError, setYtInputError] = useState('')
  const [deleteConfirmRule, setDeleteConfirmRule] = useState<YouTubeRule | null>(null)
  const [recentTrackedVideos, setRecentTrackedVideos] = useState<
    Array<{ videoId: string; title?: string; lastSeen: string; totalSeconds: number; channelId?: string }>
  >([])

  useEffect(() => {
    const unsubApp = classificationService.subscribe(() => {
      setItems(classificationService.getItems())
    })
    const unsubYt = youtubeClassificationService.subscribe(() => {
      setYtRules(youtubeClassificationService.getRules())
      setYtSettings(youtubeClassificationService.getSettings())
    })
    return () => {
      unsubApp()
      unsubYt()
    }
  }, [])

  useEffect(() => {
    // Populate recently tracked videos from session history
    try {
      const sessions = trackingService.getSessions?.() || []
      const detected = youtubeClassificationService.getRecentlyTrackedVideos(sessions)
      setRecentTrackedVideos(detected)
    } catch {
      setRecentTrackedVideos([])
    }
  }, [activeTab, ytRules])

  const [visibleAppRuleCount, setVisibleAppRuleCount] = useState(30)
  const [visibleYtRuleCount, setVisibleYtRuleCount] = useState(30)

  useEffect(() => {
    setVisibleAppRuleCount(30)
  }, [query, selectedCategoryFilter, activeTab])

  useEffect(() => {
    setVisibleYtRuleCount(30)
  }, [ytQuery, ytRuleTypeFilter, ytCategoryFilter, activeTab])

  // Apps & Domains Handlers
  const updateCategory = (name: string, category: ClassificationType) => {
    classificationService.updateCategory(name, category)
  }

  const handleCreateRule = (e: React.FormEvent) => {
    e.preventDefault()
    if (!ruleName.trim()) {
      setRuleError('Enter an application name or website domain.')
      return
    }

    const cleanName = ruleName.trim()
    const Icon = ruleType === 'Application' ? AppWindow : Globe2
    classificationService.addItem({
      name: cleanName,
      type: ruleType,
      category: ruleCategory,
      icon: Icon,
      isStudy: ruleCategory === 'Study',
    })

    setRuleName('')
    setRuleCategory('Productive')
    setRuleError('')
    setNewRuleOpen(false)
  }

  const handleDeleteRule = (name: string) => {
    classificationService.deleteItem(name)
  }

  const filteredApps = useMemo(() => {
    return items.filter((item) => {
      const matchesQuery = item.name.toLowerCase().includes(query.toLowerCase())
      const matchesCategory = selectedCategoryFilter ? item.category === selectedCategoryFilter : true
      const matchesStudy = studyFilterOnly ? item.isStudy : true
      return matchesQuery && matchesCategory && matchesStudy
    })
  }, [items, query, selectedCategoryFilter, studyFilterOnly])

  const appCategories = [
    { name: 'Study' as ClassificationType, count: items.filter((item) => item.category === 'Study' || item.isStudy).length, color: 'var(--accent)', icon: GraduationCap },
    { name: 'Productive' as ClassificationType, count: items.filter((item) => item.category === 'Productive' && !item.isStudy).length, color: '#50BF8B', icon: Zap },
    { name: 'Unproductive' as ClassificationType, count: items.filter((item) => item.category === 'Unproductive').length, color: '#E06D6D', icon: Ban },
    { name: 'Neutral' as ClassificationType, count: items.filter((item) => item.category === 'Neutral').length, color: '#E6A653', icon: CircleHelp },
    { name: 'Ambiguous' as ClassificationType, count: items.filter((item) => item.category === 'Ambiguous').length, color: '#8B5CF6', icon: EyeOff },
    { name: 'Undefined' as ClassificationType, count: items.filter((item) => item.category === 'Undefined').length, color: '#7F8CA1', icon: Tag },
  ]

  // YouTube Rule Handlers & Validation
  const parsedCandidateTarget = useMemo(() => {
    return parseYouTubeRuleTarget(ytRuleTypeInput, ytUrlInput)
  }, [ytRuleTypeInput, ytUrlInput])

  const duplicateYtRule = useMemo(() => {
    if (editingYtRule || !parsedCandidateTarget) return null
    return youtubeClassificationService.findDuplicateRule(
      ytRuleTypeInput,
      parsedCandidateTarget.targetId
    )
  }, [editingYtRule, parsedCandidateTarget, ytRuleTypeInput, ytRules])

  const getRuleEffectiveClass = (r: YouTubeRule): ClassificationType => {
    return (r.classification === 'Study' || Boolean(r.isStudy)) ? 'Study' : r.classification
  }

  const openNewYtModal = (prefillTarget?: string, prefillTitle?: string, prefillType: YouTubeRuleType = 'video') => {
    setEditingYtRule(null)
    setYtRuleTypeInput(prefillType)
    setYtUrlInput(prefillTarget || '')
    setYtTitleInput(prefillTitle || '')
    setYtClassificationInput('Study')
    setYtInputError('')
    setYtModalOpen(true)
  }

  const openEditYtModal = (rule: YouTubeRule) => {
    setEditingYtRule(rule)
    setYtRuleTypeInput(rule.ruleType || 'video')
    setYtUrlInput(rule.targetId)
    setYtTitleInput(rule.title || '')
    setYtClassificationInput(getRuleEffectiveClass(rule))
    setYtInputError('')
    setYtModalOpen(true)
  }

  const handleSaveYtRule = (e: React.FormEvent) => {
    e.preventDefault()
    if (!parsedCandidateTarget) {
      if (ytRuleTypeInput === 'video') {
        setYtInputError('Please enter a valid YouTube video URL or an 11-character video ID.')
      } else if (ytRuleTypeInput === 'playlist') {
        setYtInputError('Please enter a valid YouTube playlist URL (with list=...) or supported playlist ID (e.g. PL...).')
      } else {
        setYtInputError('Please enter a valid YouTube channel URL, @handle (e.g. @ChannelHandle), or UC... channel ID.')
      }
      return
    }

    const isStudy = ytClassificationInput === 'Study'

    if (editingYtRule) {
      youtubeClassificationService.updateRule(editingYtRule.id, {
        title: ytTitleInput.trim() || undefined,
        classification: ytClassificationInput,
        isStudy,
      })
    } else {
      if (duplicateYtRule) {
        setYtInputError(
          `A ${ytRuleTypeInput} rule for "${duplicateYtRule.targetId}" already exists (${duplicateYtRule.isEnabled ? 'enabled' : 'disabled'} · ${getRuleEffectiveClass(duplicateYtRule)}). Edit or enable the existing rule instead.`
        )
        return
      }
      youtubeClassificationService.addRule({
        ruleType: ytRuleTypeInput,
        targetId: parsedCandidateTarget.targetId,
        title: ytTitleInput.trim() || undefined,
        classification: ytClassificationInput,
        category: (ytClassificationInput === 'Productive' || ytClassificationInput === 'Study') ? 'Productivity' : 'Entertainment',
        isStudy,
        isEnabled: true,
        effectiveFrom: new Date().toISOString(),
      })
    }

    setYtModalOpen(false)
    setEditingYtRule(null)
    setYtUrlInput('')
    setYtTitleInput('')
  }

  const handleToggleYtRule = (rule: YouTubeRule) => {
    youtubeClassificationService.updateRule(rule.id, { isEnabled: !rule.isEnabled })
  }

  const handleInlineChangeYtCategory = (rule: YouTubeRule, newClass: ClassificationType) => {
    youtubeClassificationService.updateRule(rule.id, {
      classification: newClass,
      isStudy: newClass === 'Study',
    })
  }

  const handleConfirmDeleteYtRule = () => {
    if (!deleteConfirmRule) return
    youtubeClassificationService.deleteRule(deleteConfirmRule.id, true)
    setDeleteConfirmRule(null)
  }

  const filteredYtRules = useMemo(() => {
    return ytRules.filter((rule) => {
      const q = ytQuery.toLowerCase().trim()
      const matchesQuery =
        !q ||
        rule.targetId.toLowerCase().includes(q) ||
        (rule.title && rule.title.toLowerCase().includes(q))
      const effClass = getRuleEffectiveClass(rule)
      let matchesCategory = true
      if (ytCategoryFilter) {
        matchesCategory = effClass === ytCategoryFilter
      }
      const rType: YouTubeRuleType = rule.ruleType || 'video'
      const matchesRuleType = ytRuleTypeFilter === 'all' || rType === ytRuleTypeFilter
      return matchesQuery && matchesCategory && matchesRuleType
    })
  }, [ytRules, ytQuery, ytCategoryFilter, ytRuleTypeFilter])

  const ytCategories = [
    { name: 'All', count: ytRules.length, icon: Video },
    {
      name: 'Study',
      count: ytRules.filter((r) => getRuleEffectiveClass(r) === 'Study').length,
      icon: GraduationCap,
      color: 'var(--accent)',
    },
    {
      name: 'Productive',
      count: ytRules.filter((r) => getRuleEffectiveClass(r) === 'Productive').length,
      icon: Zap,
      color: '#50BF8B',
    },
    {
      name: 'Neutral',
      count: ytRules.filter((r) => getRuleEffectiveClass(r) === 'Neutral').length,
      icon: CircleHelp,
      color: '#E6A653',
    },
    {
      name: 'Unproductive',
      count: ytRules.filter((r) => getRuleEffectiveClass(r) === 'Unproductive').length,
      icon: Ban,
      color: '#E06D6D',
    },
  ]

  return (
    <>
      <PageIntro
        eyebrow="Activity classification"
        title="Decide what supports your focus"
        description="Classify applications, domains, and individual YouTube videos so productivity insights reflect how you actually work."
        action={
          <div className="flex items-center gap-2">
            {activeTab === 'apps' ? (
              <button onClick={() => setNewRuleOpen(true)} className="primary-button w-full sm:w-auto" type="button">
                <Plus className="size-4" /> New rule
              </button>
            ) : (
              <button onClick={() => openNewYtModal()} className="primary-button w-full sm:w-auto" type="button">
                <Plus className="size-4" /> New video rule
              </button>
            )}
          </div>
        }
      />

      {/* Main Tab Switcher */}
      <div className="mt-4 flex items-center gap-2 border-b border-[var(--border)] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('apps')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
            activeTab === 'apps'
              ? 'bg-[var(--accent)] text-white shadow-sm'
              : 'bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] border border-[var(--border)]'
          }`}
        >
          <Laptop className="size-4" />
          <span>Apps & domains ({items.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('youtube')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
            activeTab === 'youtube'
              ? 'bg-[var(--accent)] text-white shadow-sm'
              : 'bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] border border-[var(--border)]'
          }`}
        >
          <Play className="size-3.5 fill-current text-rose-500" />
          <span>YouTube video classifications ({ytRules.length})</span>
        </button>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: APPS & DOMAINS */}
      {/* ========================================================================= */}
      {activeTab === 'apps' && (
        <>
          {/* New App/Domain Rule Modal */}
          {newRuleOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
              <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl">
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                  <div className="text-sm font-bold text-[var(--text)]">Create Classification Rule</div>
                  <button onClick={() => setNewRuleOpen(false)} className="text-[var(--muted)] hover:text-[var(--text)]">
                    <X className="size-4" />
                  </button>
                </div>
                <form onSubmit={handleCreateRule} className="mt-4 space-y-4">
                  <div>
                    <label className="text-xs font-semibold text-[var(--text)] block mb-1">Target Type</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setRuleType('Application')}
                        className={`flex items-center justify-center gap-2 rounded-xl border p-2.5 text-xs font-semibold transition ${
                          ruleType === 'Application'
                            ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)]'
                            : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--hover)]'
                        }`}
                      >
                        <Laptop className="size-4" /> Application
                      </button>
                      <button
                        type="button"
                        onClick={() => setRuleType('Website')}
                        className={`flex items-center justify-center gap-2 rounded-xl border p-2.5 text-xs font-semibold transition ${
                          ruleType === 'Website'
                            ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)]'
                            : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--hover)]'
                        }`}
                      >
                        <Globe2 className="size-4" /> Website domain
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-[var(--text)] block mb-1">Name / Match Pattern</label>
                    <input
                      value={ruleName}
                      onChange={(e) => {
                        setRuleName(e.target.value)
                        if (ruleError) setRuleError('')
                      }}
                      placeholder={ruleType === 'Application' ? 'e.g. Postman, Xcode, Spotify' : 'e.g. stackoverflow.com, reddit.com'}
                      className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                      autoFocus
                    />
                    {ruleError && <div className="mt-1.5 text-xs text-[#E06D6D]">{ruleError}</div>}
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-[var(--text)] block mb-1">Classification Status</label>
                    <select
                      value={ruleCategory}
                      onChange={(e) => setRuleCategory(e.target.value as ClassificationType)}
                      className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs font-semibold text-[var(--text)] outline-none"
                    >
                      <option value="Study">Study (Educational & learning resource)</option>
                      <option value="Productive">Productive (Supports focused work)</option>
                      <option value="Neutral">Neutral (Communication / Utilities)</option>
                      <option value="Unproductive">Unproductive (Distraction / Entertainment)</option>
                      <option value="Ambiguous">Ambiguous (Combined privacy group)</option>
                      <option value="Undefined">Undefined (Needs manual review)</option>
                    </select>
                  </div>

                  <div className="mt-6 flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
                    <button
                      type="button"
                      onClick={() => setNewRuleOpen(false)}
                      className="rounded-lg border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)]"
                    >
                      Cancel
                    </button>
                    <button type="submit" className="primary-button h-9 px-4 text-xs font-semibold">
                      Add rule
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Category Summary Cards (Clickable Filter) */}
          <section className="mt-4 grid grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {appCategories.map(({ name, count, color, icon: Icon }) => {
              const isSelected = selectedCategoryFilter === name
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => setSelectedCategoryFilter(isSelected ? null : name)}
                  className={`card p-3.5 sm:p-4 text-left transition hover:scale-[1.01] ${
                    isSelected ? 'ring-2 ring-[var(--accent)] bg-[var(--soft-accent)]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div
                      className="grid size-8 sm:size-9 place-items-center rounded-xl text-white shrink-0"
                      style={{ backgroundColor: color }}
                    >
                      <Icon className="size-4 sm:size-[17px]" />
                    </div>
                    <span className="text-xl sm:text-2xl font-bold text-[var(--text)]">{count}</span>
                  </div>
                  <div className="mt-2.5 sm:mt-3 text-xs font-semibold text-[var(--text)] flex items-center justify-between">
                    <span>{name}</span>
                    {isSelected && <span className="text-[10px] text-[var(--accent)] font-bold">Active filter</span>}
                  </div>
                  <div className="mt-0.5 sm:mt-1 text-[10px] text-[var(--muted)]">apps and domains</div>
                </button>
              )
            })}
          </section>

          {/* Apps & domains card */}
          <section className="mt-4">
            <div className="card min-w-0 overflow-hidden">
              <div className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center sm:p-6 border-b border-[var(--border)]">
                <div>
                  <div className="section-title">Apps & domains</div>
                  <div className="mt-1 text-xs text-[var(--muted)]">
                    {selectedCategoryFilter ? `Filtered by ${selectedCategoryFilter}` : 'Search and change classifications'}
                    {selectedCategoryFilter && (
                      <button
                        onClick={() => setSelectedCategoryFilter(null)}
                        className="ml-2 font-semibold text-[var(--accent)] hover:underline"
                      >
                        Clear filter
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStudyFilterOnly(!studyFilterOnly)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
                      studyFilterOnly
                        ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)] shadow-xs'
                        : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                    }`}
                    title="Filter by items designated for Study"
                  >
                    <GraduationCap className="size-3.5" />
                    <span>Study only ({items.filter((i) => i.isStudy).length})</span>
                  </button>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search items…"
                      className="h-9 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] pl-9 pr-3 text-xs text-[var(--text)] outline-none sm:w-44 focus:border-[var(--accent)]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setNewRuleOpen(true)}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] text-xs font-semibold text-[var(--text)] hover:bg-[var(--hover)] hover:border-[var(--accent)] transition"
                    title="Add a new classification rule"
                  >
                    <Plus className="size-3.5 text-[var(--accent)]" />
                    <span>Add item</span>
                  </button>
                </div>
              </div>

              <div className="max-h-[480px] sm:max-h-[520px] overflow-y-auto no-scrollbar">
                {filteredApps.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[var(--muted)] space-y-2">
                    <div>No items match the current search or category filter.</div>
                    <button
                      type="button"
                      onClick={() => setNewRuleOpen(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline"
                    >
                      <Plus className="size-3.5" /> Add a new rule for this item
                    </button>
                  </div>
                ) : (
                  <>
                    {filteredApps.slice(0, visibleAppRuleCount).map((item) => {
                    const Icon = item.icon
                    return (
                      <div
                        key={item.name}
                        className="grid grid-cols-[36px_1fr_auto] sm:grid-cols-[40px_1fr_auto] items-center gap-2.5 sm:gap-3 border-b border-[var(--border)] px-4 py-2.5 sm:px-6 sm:py-3 last:border-b-0 hover:bg-[var(--hover)]/30 transition"
                      >
                        <div className="grid size-8 sm:size-9 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)] shrink-0">
                          <Icon className="size-4" />
                        </div>
                        <div className="min-w-0 pr-1">
                          <div className="text-xs sm:text-sm font-semibold text-[var(--text)] truncate">{item.name}</div>
                          <div className="text-[10px] text-[var(--muted)] flex items-center gap-1.5">
                            <span>{item.type}</span>
                            {item.category === 'Ambiguous' && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-purple-400 bg-purple-500/12 px-1.5 py-0.2 rounded">
                                <EyeOff className="size-2.5" /> Ambiguous
                              </span>
                            )}
                            {item.isStudy && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-1.5 py-0.2 rounded">
                                <GraduationCap className="size-2.5" /> Study
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <select
                            value={item.category === 'Study' || item.isStudy ? 'Study' : item.category}
                            onChange={(event) => updateCategory(item.name, event.target.value as ClassificationType)}
                            className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text)] outline-none min-w-[125px] cursor-pointer hover:border-[var(--accent)] transition"
                            aria-label={`Classification for ${item.name}`}
                          >
                            {['Study', 'Productive', 'Neutral', 'Unproductive', 'Ambiguous', 'Undefined'].map((category) => (
                              <option key={category} value={category}>{category}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleDeleteRule(item.name)}
                            title={`Remove ${item.name} rule`}
                            className="p-1.5 text-[var(--muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                    {filteredApps.length > visibleAppRuleCount && (
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-3 sm:px-6 text-xs">
                        <span className="text-[var(--muted)]">
                          Showing {Math.min(visibleAppRuleCount, filteredApps.length)} of {filteredApps.length} rules
                        </span>
                        <button
                          type="button"
                          onClick={() => setVisibleAppRuleCount((c) => c + 30)}
                          className="rounded-lg border border-[var(--border)] bg-[var(--hover)] px-3 py-1.5 font-semibold text-[var(--text)] hover:border-[var(--accent)]/40 transition"
                        >
                          Show more ({Math.min(30, filteredApps.length - visibleAppRuleCount)})
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Smart suggestions section */}
          <section className="mt-4">
            <div className="card p-4 sm:p-5">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <div className="flex items-center gap-2">
                    <BrainCircuit className="size-5 text-[var(--accent)]" />
                    <div className="section-title">Smart suggestions</div>
                  </div>
                  <p className="mt-1.5 text-xs leading-5 text-[var(--muted)]">
                    Daybit found undefined items frequently active this week. Classify them to keep your score accurate.
                  </p>
                </div>
                <button
                  onClick={() => {
                    setSelectedCategoryFilter('Undefined')
                    setQuery('')
                  }}
                  className="w-full sm:w-auto shrink-0 rounded-xl bg-[var(--soft-accent)] px-4 py-2.5 text-xs font-bold text-[var(--accent)] hover:brightness-110 transition"
                >
                  Review suggestions ({items.filter((i) => i.category === 'Undefined').length})
                </button>
              </div>
            </div>
          </section>

          {/* Custom rules section */}
          <section className="mt-4">
            <div className="card p-4 sm:p-5">
              <div className="section-title">Custom rules</div>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                  { rule: 'Code editors', action: 'Always productive', target: 'Productive' },
                  { rule: 'Social media', action: 'Unproductive', target: 'Unproductive' },
                  { rule: 'localhost', action: 'Neutral', target: 'Neutral' },
                ].map(({ rule, action, target }) => (
                  <button
                    key={rule}
                    onClick={() => setSelectedCategoryFilter(target as ClassificationType)}
                    className="flex items-center justify-between gap-3 text-left p-3 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--hover)] hover:border-[var(--accent)]/40 transition"
                  >
                    <div>
                      <div className="text-xs font-semibold text-[var(--text)]">{rule}</div>
                      <div className="text-[10px] text-[var(--muted)]">{action}</div>
                    </div>
                    <ChevronRight className="size-4 text-[var(--muted)]" />
                  </button>
                ))}
              </div>
            </div>
          </section>
        </>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: YOUTUBE VIDEO CLASSIFICATIONS */}
      {/* ========================================================================= */}
      {activeTab === 'youtube' && (
        <>
              {youtubeClassificationService.consentError && <p role="alert">{youtubeClassificationService.consentError}</p>}
          {/* Privacy / Tracking Consent Guard Banner */}
          {(!ytSettings.consent || ytSettings.consent !== 'granted' || !ytSettings.enabled) && (
            <div className="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 sm:p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <AlertCircle className="size-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs sm:text-sm font-bold text-[var(--text)]">
                      YouTube Video Tracking is Not Enabled
                    </div>
                    <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed">
                      To protect your privacy, Daybit will not track or classify individual YouTube videos until you affirmatively grant consent.
                      Rules you configure here will be saved and will activate immediately when consent is enabled.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => youtubeClassificationService.setConsent('granted')}
                  className="shrink-0 px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold hover:brightness-110 transition shadow-sm"
                >
                  Enable video tracking
                </button>
              </div>
            </div>
          )}

          {/* YouTube Category Filter Cards */}
          <section className="mt-4 grid grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {ytCategories.map(({ name, count, color, icon: Icon }) => {
              const isSelected = name === 'All' ? ytCategoryFilter === null : ytCategoryFilter === name
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => setYtCategoryFilter(name === 'All' ? null : (name as any))}
                  className={`card p-3.5 sm:p-4 text-left transition hover:scale-[1.01] ${
                    isSelected ? 'ring-2 ring-[var(--accent)] bg-[var(--soft-accent)]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div
                      className="grid size-8 sm:size-9 place-items-center rounded-xl text-white shrink-0"
                      style={{ backgroundColor: color || 'var(--accent)' }}
                    >
                      <Icon className="size-4 sm:size-[17px]" />
                    </div>
                    <span className="text-xl sm:text-2xl font-bold text-[var(--text)]">{count}</span>
                  </div>
                  <div className="mt-2.5 sm:mt-3 text-xs font-semibold text-[var(--text)] flex items-center justify-between">
                    <span>{name}</span>
                    {isSelected && <span className="text-[10px] text-[var(--accent)] font-bold">Active filter</span>}
                  </div>
                  <div className="mt-0.5 sm:mt-1 text-[10px] text-[var(--muted)]">video rules</div>
                </button>
              )
            })}
          </section>

          {/* Recently Observed YouTube Videos (One-Click Rule Creation) */}
          {recentTrackedVideos.length > 0 && (
            <section className="mt-4">
              <div className="card p-4 sm:p-5">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <div className="text-xs font-bold text-[var(--text)] flex items-center gap-1.5">
                      <Play className="size-3.5 fill-current text-rose-500" />
                      <span>Recently Observed YouTube Videos in Daybit</span>
                    </div>
                    <div className="text-[11px] text-[var(--muted)]">
                      Videos you watched that can be classified with one click.
                    </div>
                  </div>
                  <span className="text-[10px] font-semibold text-[var(--muted)] bg-[var(--hover)] px-2 py-0.5 rounded-full">
                    {recentTrackedVideos.length} detected
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {recentTrackedVideos.slice(0, 6).map((vid) => {
                    const existingRule = ytRules.find(
                      (r) => (r.ruleType || 'video') === 'video' && r.targetId === vid.videoId
                    )
                    return (
                      <div
                        key={vid.videoId}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--hover)] transition"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--text)] truncate">
                            {vid.title || `Video ${vid.videoId}`}
                          </div>
                          <div className="text-[10px] text-[var(--muted)] flex items-center gap-2 mt-0.5">
                            <span className="font-mono">{vid.videoId}</span>
                            <span>•</span>
                            <span>{Math.round(vid.totalSeconds / 60)}m watched</span>
                          </div>
                        </div>
                        {existingRule ? (
                          <span className="shrink-0 text-[10px] font-semibold text-[var(--accent)] bg-[var(--soft-accent)] px-2 py-1 rounded-lg">
                            {getRuleEffectiveClass(existingRule)}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openNewYtModal(vid.videoId, vid.title)}
                            className="shrink-0 text-[11px] font-bold text-[var(--accent)] hover:underline border border-[var(--border)] bg-[var(--hover)] px-2.5 py-1 rounded-lg"
                          >
                            Classify
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </section>
          )}

          {/* YouTube Video Rules Table / List */}
          <section className="mt-4">
            <div className="card min-w-0 overflow-hidden">
              <div className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center sm:p-6 border-b border-[var(--border)]">
                <div>
                  <div className="section-title">YouTube Rules</div>
                  <div className="mt-1 text-xs text-[var(--muted)]">
                    {ytCategoryFilter ? `Filtered by ${ytCategoryFilter}` : 'Authoritative rules for YouTube videos, verified playlists, and verified channels'}
                    {ytCategoryFilter && (
                      <button
                        onClick={() => setYtCategoryFilter(null)}
                        className="ml-2 font-semibold text-[var(--accent)] hover:underline"
                      >
                        Clear filter
                      </button>
                    )}
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {(['all', 'video', 'playlist', 'channel'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setYtRuleTypeFilter(t)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                          ytRuleTypeFilter === t
                            ? 'bg-[var(--soft-accent)] text-[var(--accent)] border border-[var(--accent)]/40'
                            : 'bg-[var(--hover)] text-[var(--muted)] border border-[var(--border)] hover:text-[var(--text)]'
                        }`}
                      >
                        {t === 'all' ? 'All types' : t === 'video' ? 'Videos' : t === 'playlist' ? 'Playlists' : 'Channels'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
                    <input
                      value={ytQuery}
                      onChange={(event) => setYtQuery(event.target.value)}
                      placeholder="Search ID, @handle, or title…"
                      className="h-9 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] pl-9 pr-3 text-xs text-[var(--text)] outline-none sm:w-56 focus:border-[var(--accent)]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => openNewYtModal()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] text-xs font-semibold text-[var(--text)] hover:bg-[var(--hover)] hover:border-[var(--accent)] transition"
                  >
                    <Plus className="size-3.5 text-[var(--accent)]" />
                    <span>Add YouTube rule</span>
                  </button>
                </div>
              </div>

              {/* YouTube Rules List */}
              <div className="max-h-[520px] overflow-y-auto no-scrollbar">
                {filteredYtRules.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[var(--muted)] space-y-2">
                    <div>No YouTube rules found matching your filters.</div>
                    <button
                      type="button"
                      onClick={() => openNewYtModal()}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline"
                    >
                      <Plus className="size-3.5" /> Add a YouTube video, playlist, or channel rule
                    </button>
                  </div>
                ) : (
                  <>
                    {filteredYtRules.slice(0, visibleYtRuleCount).map((rule) => {
                    const ruleTypeVal: YouTubeRuleType = rule.ruleType || 'video'
                    const fallback = youtubeClassificationService.getEffectiveFallback(ruleTypeVal, rule.targetId)
                    const effClass = getRuleEffectiveClass(rule)
                    const ruleUrl = getYouTubeRuleExternalUrl(ruleTypeVal, rule.targetId)
                    const defaultLabel =
                      ruleTypeVal === 'playlist'
                        ? `Playlist ${rule.targetId}`
                        : ruleTypeVal === 'channel'
                          ? `Channel ${rule.targetId}`
                          : `Video ${rule.targetId}`

                    return (
                      <div
                        key={rule.id}
                        className="grid grid-cols-[36px_1fr_auto] sm:grid-cols-[40px_1fr_auto] items-center gap-2.5 sm:gap-3 border-b border-[var(--border)] px-4 py-2.5 sm:px-6 sm:py-3.5 last:border-b-0 hover:bg-[var(--hover)]/30 transition"
                      >
                        <div className="grid size-8 sm:size-9 place-items-center rounded-xl bg-rose-500/10 text-rose-500 shrink-0">
                          <Play className="size-4 fill-current" />
                        </div>

                        <div className="min-w-0 pr-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs sm:text-sm font-semibold text-[var(--text)] truncate">
                              {rule.title || defaultLabel}
                            </span>
                            <span className="rounded bg-[var(--hover)] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[var(--muted)] border border-[var(--border)] shrink-0">
                              {ruleTypeVal}
                            </span>
                            <a
                              href={ruleUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[var(--muted)] hover:text-[var(--accent)] transition shrink-0"
                              title="Open on YouTube"
                            >
                              <ExternalLink className="size-3" />
                            </a>
                          </div>
                          <div className="text-[10px] text-[var(--muted)] flex flex-wrap items-center gap-2 mt-0.5">
                            <span className="font-mono bg-[var(--hover)] px-1.5 py-0.5 rounded text-[var(--text)] font-semibold">
                              {rule.targetId}
                            </span>
                            {effClass === 'Study' ? (
                              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-[var(--accent)] bg-[var(--soft-accent)] px-1.5 py-0.5 rounded">
                                <GraduationCap className="size-3" /> Study
                              </span>
                            ) : effClass === 'Productive' ? (
                              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-[#50BF8B] bg-emerald-500/10 px-1.5 py-0.5 rounded">
                                <Zap className="size-3" /> Productive
                              </span>
                            ) : effClass === 'Unproductive' ? (
                              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-[#E06D6D] bg-rose-500/10 px-1.5 py-0.5 rounded">
                                <Ban className="size-3" /> Unproductive
                              </span>
                            ) : effClass === 'Neutral' ? (
                              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-[#E6A653] bg-amber-500/10 px-1.5 py-0.5 rounded">
                                <CircleHelp className="size-3" /> Neutral
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-[var(--muted)] bg-[var(--hover)] px-1.5 py-0.5 rounded">
                                {effClass}
                              </span>
                            )}
                            <span className="text-[var(--muted)]">
                              Fallback if disabled: {fallback.description}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {/* One Authoritative Inline Classification Selector */}
                          <select
                            value={effClass}
                            onChange={(e) => handleInlineChangeYtCategory(rule, e.target.value as ClassificationType)}
                            className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text)] outline-none min-w-[130px] cursor-pointer hover:border-[var(--accent)] transition"
                            aria-label={`Classification for video ${rule.targetId}`}
                          >
                            <option value="Study">Study</option>
                            <option value="Productive">Productive</option>
                            <option value="Neutral">Neutral</option>
                            <option value="Unproductive">Unproductive</option>
                            <option value="Ambiguous">Ambiguous</option>
                            <option value="Undefined">Undefined</option>
                          </select>

                          {/* Single Authoritative Enabled/Disabled Switch */}
                          <label
                            className="relative inline-flex items-center cursor-pointer select-none"
                            title={rule.isEnabled ? 'Rule is active' : 'Rule is disabled'}
                          >
                            <input
                              type="checkbox"
                              checked={rule.isEnabled}
                              onChange={() => handleToggleYtRule(rule)}
                              className="sr-only peer"
                            />
                            <div className="w-9 h-5 bg-zinc-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[var(--accent)]"></div>
                          </label>

                          {/* Edit Rule */}
                          <button
                            type="button"
                            onClick={() => openEditYtModal(rule)}
                            title="Edit video rule"
                            className="p-1.5 text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-lg transition"
                          >
                            <Edit2 className="size-3.5" />
                          </button>

                          {/* Delete Rule */}
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmRule(rule)}
                            title="Delete video rule"
                            className="p-1.5 text-[var(--muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                    {filteredYtRules.length > visibleYtRuleCount && (
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-3 sm:px-6 text-xs">
                        <span className="text-[var(--muted)]">
                          Showing {Math.min(visibleYtRuleCount, filteredYtRules.length)} of {filteredYtRules.length} rules
                        </span>
                        <button
                          type="button"
                          onClick={() => setVisibleYtRuleCount((c) => c + 30)}
                          className="rounded-lg border border-[var(--border)] bg-[var(--hover)] px-3 py-1.5 font-semibold text-[var(--text)] hover:border-[var(--accent)]/40 transition"
                        >
                          Show more ({Math.min(30, filteredYtRules.length - visibleYtRuleCount)})
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Hierarchy & Precedence Explanatory Card */}
          <section className="mt-4">
            <div className="card p-4 sm:p-5">
              <div className="section-title">Authoritative Classification Hierarchy</div>
              <p className="mt-1.5 text-xs text-[var(--muted)] leading-relaxed">
                When tracking YouTube activity, Daybit evaluates classifications in strict top-down order:
              </p>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--card)]">
                  <div className="font-bold text-[var(--accent)]">1. Individual Video Rule</div>
                  <div className="text-[11px] text-[var(--muted)] mt-0.5">Exact 11-char video ID matches supersede all other rules.</div>
                </div>
                <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--card)]">
                  <div className="font-bold text-[var(--text)]">2. Verified Active Playlist</div>
                  <div className="text-[11px] text-[var(--muted)] mt-0.5">Enabled playlist rule when active playlist panel confirms membership.</div>
                </div>
                <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--card)]">
                  <div className="font-bold text-[var(--text)]">3. Verified Channel Rule</div>
                  <div className="text-[11px] text-[var(--muted)] mt-0.5">Enabled channel handle or UC ID (e.g. @goclassesforgatecs).</div>
                </div>
                <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--card)]">
                  <div className="font-bold text-[var(--text)]">4. Website &gt; App &gt; Default</div>
                  <div className="text-[11px] text-[var(--muted)] mt-0.5">youtube.com rule fallback, then browser app and Default.</div>
                </div>
              </div>
            </div>
          </section>

          {/* Add / Edit YouTube Rule Modal */}
          {ytModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
              <div className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl">
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                  <div className="text-sm font-bold text-[var(--text)] flex items-center gap-2">
                    <Play className="size-4 fill-current text-rose-500" />
                    <span>
                      {editingYtRule
                        ? `Edit YouTube ${ytRuleTypeInput === 'playlist' ? 'Playlist' : ytRuleTypeInput === 'channel' ? 'Channel' : 'Video'} Rule`
                        : 'New YouTube Rule'}
                    </span>
                  </div>
                  <button
                    onClick={() => {
                      setYtModalOpen(false)
                      setEditingYtRule(null)
                    }}
                    className="text-[var(--muted)] hover:text-[var(--text)]"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                <form onSubmit={handleSaveYtRule} className="mt-4 space-y-4">
                  {/* Rule Type Selector */}
                  {!editingYtRule && (
                    <div>
                      <label className="text-xs font-semibold text-[var(--text)] block mb-1.5">
                        Rule Type
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {([
                          { key: 'video', label: 'Video Rule' },
                          { key: 'playlist', label: 'Playlist Rule' },
                          { key: 'channel', label: 'Channel Rule' },
                        ] as const).map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              setYtRuleTypeInput(opt.key)
                              setYtInputError('')
                            }}
                            className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                              ytRuleTypeInput === opt.key
                                ? 'border-[var(--accent)] bg-[var(--soft-accent)] text-[var(--accent)]'
                                : 'border-[var(--border)] bg-[var(--hover)]/40 text-[var(--muted)] hover:text-[var(--text)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* YouTube Target URL / ID / @handle */}
                  <div>
                    <label className="text-xs font-semibold text-[var(--text)] block mb-1">
                      {ytRuleTypeInput === 'video'
                        ? 'YouTube Video URL or 11-Character ID'
                        : ytRuleTypeInput === 'playlist'
                          ? 'YouTube Playlist URL or Playlist ID'
                          : 'YouTube Channel URL, @handle, or Channel ID'}
                    </label>
                    <input
                      value={ytUrlInput}
                      disabled={Boolean(editingYtRule)}
                      onChange={(e) => {
                        setYtUrlInput(e.target.value)
                        if (ytInputError) setYtInputError('')
                      }}
                      placeholder={
                        ytRuleTypeInput === 'video'
                          ? 'e.g. https://www.youtube.com/watch?v=dQw4w9WgXcQ or dQw4w9WgXcQ'
                          : ytRuleTypeInput === 'playlist'
                            ? 'e.g. https://www.youtube.com/playlist?list=PL... or PL...'
                            : 'e.g. https://www.youtube.com/@ChannelHandle, @ChannelHandle, or UC...'
                      }
                      className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] font-mono disabled:opacity-60"
                      autoFocus={!editingYtRule}
                    />

                    {/* Instant validation badge & preview */}
                    {parsedCandidateTarget ? (
                      <div className="mt-2 flex items-center justify-between p-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs">
                        <div className="flex items-center gap-1.5 text-emerald-400 font-semibold">
                          <Check className="size-3.5" />
                          <span>
                            {ytRuleTypeInput === 'video'
                              ? 'Detected Video ID: '
                              : ytRuleTypeInput === 'playlist'
                                ? 'Detected Playlist ID: '
                                : 'Detected Channel: '}
                            <code className="font-mono">{parsedCandidateTarget.targetId}</code>
                          </span>
                        </div>
                        <a
                          href={parsedCandidateTarget.canonicalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-semibold text-[var(--accent)] hover:underline flex items-center gap-1"
                        >
                          <span>Open ↗</span>
                        </a>
                      </div>
                    ) : ytUrlInput.trim() ? (
                      <div className="mt-2 flex items-center gap-1.5 text-rose-400 text-xs">
                        <AlertCircle className="size-3.5 shrink-0" />
                        <span>
                          {ytRuleTypeInput === 'video'
                            ? 'Invalid YouTube video URL or ID. Must resolve to an 11-character video ID.'
                            : ytRuleTypeInput === 'playlist'
                              ? 'Invalid YouTube playlist URL or ID. Must contain a supported list= playlist ID (e.g. PL...).'
                              : 'Invalid YouTube channel URL, @handle, or UC... channel ID.'}
                        </span>
                      </div>
                    ) : null}

                    {ytInputError && <div className="mt-1.5 text-xs text-[#E06D6D]">{ytInputError}</div>}
                    {duplicateYtRule && (
                      <div className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs space-y-2">
                        <div className="text-amber-300 font-semibold">
                          Duplicate rule detected for <code className="font-mono">{duplicateYtRule.targetId}</code>
                        </div>
                        <div className="text-[11px] text-[var(--muted)]">
                          Existing rule: <span className="font-semibold text-[var(--text)]">{duplicateYtRule.title || duplicateYtRule.targetId}</span> · {getRuleEffectiveClass(duplicateYtRule)} · {duplicateYtRule.isEnabled ? 'Enabled' : 'Disabled'}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => openEditYtModal(duplicateYtRule)}
                            className="rounded-lg border border-[var(--accent)]/40 bg-[var(--soft-accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:opacity-85 transition"
                          >
                            Edit Existing Rule
                          </button>
                          {!duplicateYtRule.isEnabled && (
                            <button
                              type="button"
                              onClick={() => {
                                youtubeClassificationService.updateRule(duplicateYtRule.id, { isEnabled: true })
                                openEditYtModal({ ...duplicateYtRule, isEnabled: true })
                              }}
                              className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-400 hover:opacity-85 transition"
                            >
                              Enable Existing Rule
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Optional Title / Label */}
                  <div>
                    <label className="text-xs font-semibold text-[var(--text)] block mb-1">
                      {ytRuleTypeInput === 'playlist'
                        ? 'Playlist Label / Title '
                        : ytRuleTypeInput === 'channel'
                          ? 'Channel Label / Name '
                          : 'Video Label / Title '}
                      <span className="text-[var(--muted)] font-normal">(optional)</span>
                    </label>
                    <input
                      value={ytTitleInput}
                      onChange={(e) => setYtTitleInput(e.target.value)}
                      placeholder={
                        ytRuleTypeInput === 'playlist'
                          ? 'e.g. GATE CS Algorithms Playlist'
                          : ytRuleTypeInput === 'channel'
                            ? 'e.g. GO Classes for GATE CS'
                            : 'e.g. Linear Algebra Lecture 1 — Gilbert Strang'
                      }
                      className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>

                  {/* Authoritative Classification */}
                  <div>
                    <label className="text-xs font-semibold text-[var(--text)] block mb-1">
                      Authoritative Classification
                    </label>
                    <select
                      value={ytClassificationInput}
                      onChange={(e) => setYtClassificationInput(e.target.value as ClassificationType)}
                      className="h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 text-xs font-semibold text-[var(--text)] outline-none focus:border-[var(--accent)]"
                    >
                      <option value="Study">Study (Focus learning & academic resources)</option>
                      <option value="Productive">Productive (Supports work & goals)</option>
                      <option value="Neutral">Neutral (Informational / Utilities)</option>
                      <option value="Unproductive">Unproductive (Entertainment / Distraction)</option>
                      <option value="Ambiguous">Ambiguous (Mixed)</option>
                      <option value="Undefined">Undefined (Needs review)</option>
                    </select>
                    <p className="mt-1 text-[11px] text-[var(--muted)]">
                      {ytRuleTypeInput === 'video'
                        ? 'Highest priority: overrides playlist, channel, domain, and browser rules for this exact video.'
                        : ytRuleTypeInput === 'playlist'
                          ? 'Applies only when playlist membership (list=...) is reliably present on eligible YouTube activity; overridden by individual video rules.'
                          : 'Applies when verified channel metadata (e.g. @handle or channel ID) is captured on eligible activity. Note: standalone watch?v= URLs without channel metadata cannot be matched by handle alone.'}
                    </p>
                  </div>

                  {/* Fallback Indication */}
                  {parsedCandidateTarget && (
                    <div className="text-[11px] text-[var(--muted)] p-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)]">
                      <span className="font-semibold text-[var(--text)]">Fallback behavior: </span>
                      {youtubeClassificationService.getEffectiveFallback(ytRuleTypeInput, parsedCandidateTarget.targetId).description}
                    </div>
                  )}

                  <div className="mt-6 flex justify-end gap-2 pt-3 border-t border-[var(--border)]">
                    <button
                      type="button"
                      onClick={() => {
                        setYtModalOpen(false)
                        setEditingYtRule(null)
                      }}
                      className="rounded-lg border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)]"
                    >
                      Cancel
                    </button>
                    <button type="submit" className="primary-button h-9 px-4 text-xs font-semibold">
                      {editingYtRule ? 'Save changes' : `Add ${ytRuleTypeInput} rule`}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Delete Rule Confirmation Modal */}
          {deleteConfirmRule && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
              <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl">
                <div className="flex items-center gap-2.5 text-rose-400 font-bold text-sm">
                  <Trash2 className="size-4" />
                  <span>Remove YouTube Video Rule</span>
                </div>
                <p className="mt-3 text-xs text-[var(--muted)] leading-relaxed">
                  Are you sure you want to remove the rule for video{' '}
                  <strong className="text-[var(--text)] font-mono">{deleteConfirmRule.targetId}</strong>
                  {deleteConfirmRule.title ? ` (${deleteConfirmRule.title})` : ''}?
                </p>
                <div className="mt-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--hover)] text-[11px] text-[var(--muted)]">
                  <strong>Prospective integrity:</strong> Past historical tracking recorded prior to removal will remain conserved. Future activity will fall back to channel or domain defaults.
                </div>
                <div className="mt-5 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmRule(null)}
                    className="rounded-lg border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--muted)] hover:bg-[var(--hover)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmDeleteYtRule}
                    className="rounded-lg bg-rose-500 px-4 py-2 text-xs font-bold text-white hover:bg-rose-600 transition"
                  >
                    Confirm removal
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </>
  )
}

export default ClassificationPage
