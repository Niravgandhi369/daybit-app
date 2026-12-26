import { useState, useMemo, useEffect } from 'react'
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  Laptop,
  Lock,
  Moon,
  RefreshCw,
  Sparkles,
  TimerOff,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import type { StudySession, StudySessionReview } from '../../core/models'
import { Toggle } from '../ui'
import { formatDurationSeconds, formatMinutes } from '../../core/utils/formatters'

function formatReviewDuration(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  if (safe > 0 && safe < 60) {
    return `${Math.max(1, Math.round(safe))}s`
  }
  return formatDurationSeconds(safe)
}

export interface StudySessionReviewModalProps {
  /** Single session (pending or read-only logged) or multi-cycle batch */
  sessions?: StudySession[]
  session?: StudySession
  initialReview?: StudySessionReview
  readOnly?: boolean
  canDiscardReadOnly?: boolean
  onConfirm: (review: StudySessionReview, sessionId?: string) => Promise<void> | void
  onConfirmBatch?: (items: Array<{ id: string; review: StudySessionReview }>) => Promise<void> | void
  onDiscard: (sessionId?: string) => Promise<void> | void
  onDiscardBatch?: (ids: string[]) => Promise<void> | void
  onClose: () => void
  onRefreshPending?: (sessionId: string) => { session: StudySession; review: StudySessionReview; evidenceChanged: boolean } | null
  onCalculateReview: (
    startTime: string,
    endTime: string,
    grossDurationSeconds?: number,
    options?: { deductIdle?: boolean; deductSleep?: boolean; offlineStudySeconds?: number; activeSpans?: StudySessionReview['activeSpans'] }
  ) => StudySessionReview
}

interface CardDraftState {
  deductIdle: boolean
  deductSleep: boolean
  offlineHours: number | ''
  offlineMins: number | ''
  offlineExpanded: boolean
  selected: boolean
  evidenceRefreshed: boolean
}

function buildInitialDraft(sess: StudySession, initialReview?: StudySessionReview): CardDraftState {
  const rev = initialReview || sess.review
  const initialOfflineMins = Math.round((rev?.offlineStudySeconds || 0) / 60)
  return {
    deductIdle: rev ? rev.deductIdle : true,
    deductSleep: rev ? rev.deductSleep : true,
    offlineHours: Math.floor(initialOfflineMins / 60),
    offlineMins: initialOfflineMins % 60,
    offlineExpanded: initialOfflineMins > 0,
    selected: true,
    evidenceRefreshed: false,
  }
}

export function StudySessionReviewModal({
  sessions: propSessions,
  session: propSession,
  initialReview,
  readOnly = false,
  canDiscardReadOnly = false,
  onConfirm,
  onConfirmBatch,
  onDiscard,
  onDiscardBatch,
  onClose,
  onRefreshPending,
  onCalculateReview,
}: StudySessionReviewModalProps) {
  const initialList = useMemo(() => {
    const list = propSessions && propSessions.length > 0 ? propSessions : propSession ? [propSession] : []
    return list
  }, [propSessions, propSession])

  const [cards, setCards] = useState<StudySession[]>(initialList)
  const [drafts, setDrafts] = useState<Record<string, CardDraftState>>(() => {
    const map: Record<string, CardDraftState> = {}
    for (const s of initialList) {
      map[s.id] = buildInitialDraft(s, initialList.length === 1 ? initialReview : undefined)
    }
    return map
  })
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({})
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Reconcile against latest settled evidence when modal opens
  useEffect(() => {
    if (readOnly || !onRefreshPending) return
    let anyChanged = false
    const refreshedSessions: StudySession[] = []
    const changedIds = new Set<string>()
    for (const card of initialList) {
      const res = onRefreshPending(card.id)
      if (res) {
        refreshedSessions.push(res.session)
        if (res.evidenceChanged) {
          anyChanged = true
          changedIds.add(card.id)
        }
      } else {
        refreshedSessions.push(card)
      }
    }
    if (anyChanged) {
      setCards(refreshedSessions)
      setDrafts((prev) => {
        const next = { ...prev }
        for (const id of changedIds) {
          if (next[id]) next[id] = { ...next[id], evidenceRefreshed: true }
        }
        return next
      })
    }
  }, [initialList, readOnly, onRefreshPending])

  const computedReviews = useMemo(() => {
    const map: Record<string, StudySessionReview> = {}
    for (const card of cards) {
      if (readOnly && card.review) {
        map[card.id] = card.review
        continue
      }
      const d = drafts[card.id] || buildInitialDraft(card)
      const totalOfflineSeconds = (Number(d.offlineHours) || 0) * 3600 + (Number(d.offlineMins) || 0) * 60
      map[card.id] = onCalculateReview(card.startTime, card.endTime, card.grossDurationSeconds, {
        deductIdle: d.deductIdle,
        deductSleep: d.deductSleep,
        offlineStudySeconds: totalOfflineSeconds,
        activeSpans: card.review?.activeSpans,
      })
    }
    return map
  }, [cards, drafts, readOnly, onCalculateReview])

  if (cards.length === 0) return null

  const isMultiCycle = cards.length > 1
  const selectedCards = cards.filter((c) => drafts[c.id]?.selected !== false)
  const allSelected = cards.length > 0 && selectedCards.length === cards.length

  const toggleSelectAll = (checked: boolean) => {
    setDrafts((prev) => {
      const next = { ...prev }
      for (const c of cards) {
        if (next[c.id]) next[c.id] = { ...next[c.id], selected: checked }
      }
      return next
    })
  }

  const updateDraft = (id: string, patch: Partial<CardDraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || buildInitialDraft(cards[0])), ...patch },
    }))
  }

  const handleConfirmSingle = async (card: StudySession) => {
    if (busyIds[card.id]) return
    setErrorMsg(null)
    setBusyIds((p) => ({ ...p, [card.id]: true }))
    try {
      await onConfirm(computedReviews[card.id], card.id)
      setCards((prev) => prev.filter((c) => c.id !== card.id))
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to log Study session.')
    } finally {
      setBusyIds((p) => ({ ...p, [card.id]: false }))
    }
  }

  const handleDiscardSingle = async (card: StudySession) => {
    if (busyIds[card.id]) return
    setErrorMsg(null)
    setBusyIds((p) => ({ ...p, [card.id]: true }))
    try {
      await onDiscard(card.id)
      setCards((prev) => prev.filter((c) => c.id !== card.id))
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to discard Study session.')
    } finally {
      setBusyIds((p) => ({ ...p, [card.id]: false }))
    }
  }

  const handleBatchLog = async () => {
    const targets = selectedCards.length > 0 ? selectedCards : cards
    if (targets.length === 0) return
    setErrorMsg(null)
    const items = targets.map((c) => ({ id: c.id, review: computedReviews[c.id] }))
    try {
      if (onConfirmBatch) {
        await onConfirmBatch(items)
      } else {
        for (const item of items) {
          await onConfirm(item.review, item.id)
        }
      }
      const resolvedIds = new Set(targets.map((c) => c.id))
      setCards((prev) => prev.filter((c) => !resolvedIds.has(c.id)))
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to log selected sessions.')
    }
  }

  const handleBatchDiscard = async () => {
    const targets = selectedCards.length > 0 ? selectedCards : cards
    if (targets.length === 0) return
    setErrorMsg(null)
    const ids = targets.map((c) => c.id)
    try {
      if (onDiscardBatch) {
        await onDiscardBatch(ids)
      } else {
        for (const id of ids) {
          await onDiscard(id)
        }
      }
      const resolvedIds = new Set(ids)
      setCards((prev) => prev.filter((c) => !resolvedIds.has(c.id)))
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to discard selected sessions.')
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label={readOnly ? 'Study Session Details' : 'Study Session Review'}
    >
      <div className="panel w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-[var(--border)] bg-[var(--card)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--border)]">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)]">
                <Sparkles className="size-4" />
              </span>
              <div>
                <h3 className="text-base font-bold text-[var(--text)]">
                  {readOnly
                    ? 'Logged Study Session Breakdown'
                    : isMultiCycle
                      ? `Multi-Cycle Study Review (${cards.length} Cycles)`
                      : 'Review Study Session'}
                </h3>
                <p className="text-xs text-[var(--muted)] mt-0.5">
                  {cards[0].title} • {cards.length === 1
                    ? `${new Date(cards[0].startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} – ${new Date(cards[0].endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : `${cards.length} cycle portions awaiting explicit resolution`}
                </p>
              </div>
            </div>
          </div>
          {readOnly && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition cursor-pointer"
              aria-label="Close session details"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-400 flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Batch Controls for Multi-Cycle Review */}
        {!readOnly && isMultiCycle && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--hover)]/60 px-3.5 py-2.5">
            <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text)] cursor-pointer">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={(e) => toggleSelectAll(e.target.checked)}
                className="rounded border-[var(--border)] accent-[var(--accent)]"
              />
              Select All ({selectedCards.length}/{cards.length})
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleBatchDiscard}
                disabled={selectedCards.length === 0}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-400 hover:bg-rose-500/20 disabled:opacity-40 transition cursor-pointer"
              >
                {allSelected ? 'Discard All' : `Discard Selected (${selectedCards.length})`}
              </button>
              <button
                type="button"
                onClick={handleBatchLog}
                disabled={selectedCards.length === 0}
                className="primary-button h-8 px-3 text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                {allSelected ? 'Log All' : `Log Selected (${selectedCards.length})`}
              </button>
            </div>
          </div>
        )}

        {/* Per-Cycle Cards */}
        <div className="mt-4 space-y-4">
          {cards.map((card) => {
            const draft = drafts[card.id] || buildInitialDraft(card)
            const currentReview = computedReviews[card.id]
            const maxOfflineSeconds = currentReview.awakeIdleSeconds + currentReview.sleepLockedSeconds
            const maxOfflineMinutes = Math.round(maxOfflineSeconds / 60)
            const isBusy = Boolean(busyIds[card.id])

            return (
              <div
                key={card.id}
                className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {!readOnly && isMultiCycle && (
                      <input
                        type="checkbox"
                        checked={draft.selected}
                        onChange={(e) => updateDraft(card.id, { selected: e.target.checked })}
                        aria-label={`Select cycle ${card.cycleDate || ''}`}
                        className="rounded border-[var(--border)] accent-[var(--accent)]"
                      />
                    )}
                    <span className="rounded-md bg-[var(--soft-accent)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                      Cycle {card.cycleDate || card.startTime.slice(0, 10)}
                    </span>
                    <span className="text-[11px] text-[var(--muted)]">
                      {new Date(card.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} –{' '}
                      {new Date(card.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  {card.isHistoricallyLocked && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-400">
                      <Lock className="size-3" /> Historically Locked
                    </span>
                  )}
                </div>

                {draft.evidenceRefreshed && (
                  <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-[11px] text-sky-400 flex items-center gap-1.5">
                    <RefreshCw className="size-3.5 shrink-0" />
                    Late-arriving tracking evidence settled — breakdown refreshed automatically.
                  </div>
                )}

                {/* Gross + Top Breakdown */}
                <div className="rounded-xl bg-[var(--hover)]/70 p-3 flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
                      <Clock className="size-3.5 text-[var(--accent)]" /> Gross Elapsed Duration
                    </div>
                    <div className="text-[11px] text-[var(--muted)] mt-0.5">
                      Total interval recorded for this cycle portion
                    </div>
                  </div>
                  <div className="text-base font-bold text-[var(--text)] tabular-nums">
                    {formatReviewDuration(currentReview.grossDurationSeconds)}
                  </div>
                </div>

                {/* Automatic Exclusions */}
                <div className="space-y-2">
                  {currentReview.nonStudyAppSeconds > 0 && (
                    <div className="flex items-start justify-between rounded-xl border border-amber-500/25 bg-amber-500/5 p-2.5">
                      <div className="flex gap-2">
                        <Laptop className="size-4 text-amber-500 shrink-0 mt-0.5" />
                        <div>
                          <div className="text-xs font-semibold text-[var(--text)]">Non-Study Screen Activity</div>
                          <div className="text-[11px] text-[var(--muted)]">
                            Automatically excluded from manual Study credit.
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-amber-500 tabular-nums">
                        -{formatReviewDuration(currentReview.nonStudyAppSeconds)}
                      </span>
                    </div>
                  )}

                  {currentReview.resourceOverlapSeconds > 0 && (
                    <div className="flex items-start justify-between rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-2.5">
                      <div className="flex gap-2">
                        <Zap className="size-4 text-indigo-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="text-xs font-semibold text-[var(--text)]">Designated Study Resource Overlap</div>
                          <div className="text-[11px] text-[var(--muted)]">
                            Already counted in automatic Study; union prevents double-counting.
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-indigo-400 tabular-nums">
                        {formatReviewDuration(currentReview.resourceOverlapSeconds)} overlap
                      </span>
                    </div>
                  )}

                  {currentReview.awakeIdleSeconds > 0 && (
                    <div className="flex items-center justify-between rounded-xl border border-[var(--border)] p-2.5">
                      <div className="flex gap-2">
                        <TimerOff className="size-4 text-[var(--muted)] shrink-0 mt-0.5" />
                        <div>
                          <div className="text-xs font-semibold text-[var(--text)]">
                            Awake Idle Time ({formatReviewDuration(currentReview.awakeIdleSeconds)})
                          </div>
                          <div className="text-[11px] text-[var(--muted)]">
                            {draft.deductIdle ? 'Deducted unless retained as offline study' : 'Retained as offline study'}
                          </div>
                        </div>
                      </div>
                      {!readOnly && (
                        <Toggle
                          checked={draft.deductIdle}
                          onChange={() => updateDraft(card.id, { deductIdle: !draft.deductIdle })}
                          label="Deduct awake idle"
                        />
                      )}
                    </div>
                  )}

                  {currentReview.sleepLockedSeconds > 0 && (
                    <div className="flex items-center justify-between rounded-xl border border-[var(--border)] p-2.5">
                      <div className="flex gap-2">
                        <Moon className="size-4 text-[var(--muted)] shrink-0 mt-0.5" />
                        <div>
                          <div className="text-xs font-semibold text-[var(--text)]">
                            System Lock / Sleep ({formatReviewDuration(currentReview.sleepLockedSeconds)})
                          </div>
                          <div className="text-[11px] text-[var(--muted)]">
                            {draft.deductSleep ? 'Deducted from study credit' : 'Included in offline study'}
                          </div>
                        </div>
                      </div>
                      {!readOnly && (
                        <Toggle
                          checked={draft.deductSleep}
                          onChange={() => updateDraft(card.id, { deductSleep: !draft.deductSleep })}
                          label="Deduct sleep and lock"
                        />
                      )}
                    </div>
                  )}

                  {!readOnly && maxOfflineSeconds > 0 && (
                    <div className="rounded-xl border border-[var(--border)] p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <BookOpen className="size-4 text-emerald-500 shrink-0" />
                          <span className="text-xs font-semibold text-[var(--text)]">
                            Keep Offline Study (up to {formatMinutes(maxOfflineMinutes)})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => updateDraft(card.id, { offlineExpanded: !draft.offlineExpanded })}
                          className="text-xs font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          {draft.offlineExpanded ? 'Hide' : 'Adjust'}
                        </button>
                      </div>
                      {draft.offlineExpanded && (
                        <div className="grid grid-cols-2 gap-3 pt-1">
                          <div>
                            <label className="text-[10px] text-[var(--muted)] block mb-1">Hours</label>
                            <input
                              type="number"
                              min="0"
                              max="24"
                              value={draft.offlineHours}
                              onChange={(e) => {
                                const h = e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0)
                                updateDraft(card.id, { offlineHours: h })
                              }}
                              className="w-full rounded-lg border border-[var(--border)] bg-[var(--hover)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text)] outline-none"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-[var(--muted)] block mb-1">Minutes</label>
                            <input
                              type="number"
                              min="0"
                              max="59"
                              value={draft.offlineMins}
                              onChange={(e) => {
                                const m = e.target.value === '' ? '' : Math.max(0, Math.min(59, parseInt(e.target.value, 10) || 0))
                                updateDraft(card.id, { offlineMins: m })
                              }}
                              className="w-full rounded-lg border border-[var(--border)] bg-[var(--hover)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text)] outline-none"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Net Contribution Banner */}
                <div className="rounded-xl border border-[var(--accent)] bg-[var(--soft-accent)] p-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-[var(--text)] flex items-center gap-1.5">
                      <CheckCircle2 className="size-4 text-[var(--accent)]" /> Net Manual Study Contribution
                    </div>
                    <div className="text-[11px] text-[var(--muted)] mt-0.5">
                      {formatReviewDuration(currentReview.grossDurationSeconds)} gross –{' '}
                      {formatDurationSeconds(
                        Math.max(0, currentReview.grossDurationSeconds - currentReview.netContributionSeconds)
                      )}{' '}
                      deductions
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-lg font-black text-[var(--accent)] tabular-nums">
                      {formatReviewDuration(currentReview.netContributionSeconds)}
                    </div>
                    <div className="text-[10px] font-semibold text-emerald-400 tabular-nums">
                      +{formatReviewDuration(currentReview.totalStudyIncrementSeconds)} to Total Study Time
                    </div>
                  </div>
                </div>

                {/* Per-Card Actions */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  {(!readOnly || canDiscardReadOnly) ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDiscardSingle(card)}
                      className="flex items-center gap-1.5 text-xs text-rose-400 hover:bg-rose-500/10 px-3 py-1.5 rounded-xl transition cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="size-3.5" /> Discard
                    </button>
                  ) : (
                    <span className="text-[11px] text-[var(--muted)]">
                      Read-only historical record
                    </span>
                  )}
                  {!readOnly ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleConfirmSingle(card)}
                      className="primary-button h-8 px-4 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <CheckCircle2 className="size-3.5" /> Log Session
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-xl border border-[var(--border)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text)] hover:bg-[var(--hover)] transition cursor-pointer"
                    >
                      Close
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
