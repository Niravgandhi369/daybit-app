import { useState } from 'react'
import {
  MessageSquarePlus,
  Bug,
  Lightbulb,
  Palette,
  MessageSquare,
  Star,
  Copy,
  Check,
  CheckCircle2,
  AlertCircle,
  Sparkles,
} from 'lucide-react'

export type FeedbackType = 'general' | 'bug' | 'feature' | 'ux'

interface FeedbackFormData {
  type: FeedbackType
  rating: number // 0 = unrated, 1-5
  message: string
  email: string
  includeDiagnostics: boolean
}

const FEEDBACK_TYPES: { id: FeedbackType; label: string; icon: any; desc: string }[] = [
  { id: 'general', label: 'General Feedback', icon: MessageSquare, desc: 'Overall impressions & experience' },
  { id: 'bug', label: 'Bug Report', icon: Bug, desc: 'Behavioral anomalies or UI errors' },
  { id: 'feature', label: 'Feature Suggestion', icon: Lightbulb, desc: 'New tracking or workflow ideas' },
  { id: 'ux', label: 'UI/UX Suggestion', icon: Palette, desc: 'Design, hierarchy & interaction polish' },
]

export function LandingFeedback() {
  const [formData, setFormData] = useState<FeedbackFormData>({
    type: 'general',
    rating: 0,
    message: '',
    email: '',
    includeDiagnostics: true,
  })

  const [hoverRating, setHoverRating] = useState<number>(0)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isCopied, setIsCopied] = useState<boolean>(false)
  const [copiedPayload, setCopiedPayload] = useState<string | null>(null)

  const handleTypeChange = (type: FeedbackType) => {
    setFormData((prev) => ({ ...prev, type }))
    if (errorMessage) setErrorMessage(null)
  }

  const handleRatingClick = (rating: number) => {
    // Click same star again to unrate
    setFormData((prev) => ({
      ...prev,
      rating: prev.rating === rating ? 0 : rating,
    }))
  }

  const validateForm = (): boolean => {
    if (!formData.message.trim()) {
      setErrorMessage('Please provide a message describing your feedback or suggestion.')
      return false
    }
    if (formData.message.trim().length < 10) {
      setErrorMessage('Please provide at least 10 characters to ensure your feedback is actionable.')
      return false
    }
    if (formData.email.trim()) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
      if (!emailRegex.test(formData.email.trim())) {
        setErrorMessage('Please provide a valid email address (e.g. name@example.com) or leave the field blank.')
        return false
      }
    }
    setErrorMessage(null)
    return true
  }

  const generateFeedbackReport = (): string => {
    const selectedTypeObj = FEEDBACK_TYPES.find((t) => t.id === formData.type)
    const typeLabel = selectedTypeObj ? selectedTypeObj.label : 'General Feedback'
    const ratingStr = formData.rating > 0 ? `${'★'.repeat(formData.rating)}${'☆'.repeat(5 - formData.rating)} (${formData.rating}/5)` : 'Not provided'
    const emailStr = formData.email.trim() ? formData.email.trim() : 'Not provided (Anonymous)'

    let diagnosticsStr = 'Omitted by user preference'
    if (formData.includeDiagnostics && typeof window !== 'undefined') {
      const platform = (navigator as any).userAgentData?.platform || navigator.platform || 'Unknown OS'
      const screenInfo = `${window.innerWidth}x${window.innerHeight} (device pixel ratio: ${window.devicePixelRatio || 1})`
      diagnosticsStr = `OS Platform: ${platform} | Screen Viewport: ${screenInfo} | Daybit Version: v1.0.0-beta.1`
    }

    return [
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      'DAYBIT PUBLIC BETA USER FEEDBACK REPORT',
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      `Timestamp: ${new Date().toISOString()}`,
      `Category:  ${typeLabel}`,
      `Rating:    ${ratingStr}`,
      `Contact:   ${emailStr}`,
      `Diagnostics: ${diagnosticsStr}`,
      '────────────────────────────────────────────────────',
      'USER MESSAGE:',
      formData.message.trim(),
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      'Note: Daybit is 100% offline-first. This report was prepared locally',
      'and copied to your clipboard without external server transmission.',
    ].join('\n')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!validateForm()) return

    const report = generateFeedbackReport()
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(report)
      } else {
        // Fallback for environments where clipboard API might be restricted
        const textarea = document.createElement('textarea')
        textarea.value = report
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand('copy')
        document.body.removeChild(textarea)
      }
      setCopiedPayload(report)
      setIsCopied(true)
    } catch {
      // In case of clipboard permission rejection
      setCopiedPayload(report)
      setIsCopied(true)
    }
  }

  const handleCopyAgain = async () => {
    if (!copiedPayload) return
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(copiedPayload)
      }
    } catch {}
  }

  const handleReset = () => {
    setFormData({
      type: 'general',
      rating: 0,
      message: '',
      email: '',
      includeDiagnostics: true,
    })
    setIsCopied(false)
    setCopiedPayload(null)
    setErrorMessage(null)
  }

  return (
    <section id="feedback" className="py-20 sm:py-28 bg-[var(--bg)] border-t border-[var(--border)]">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="text-center max-w-2xl mx-auto">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--card)] px-3.5 py-1 text-xs font-semibold text-[var(--accent)] shadow-sm">
            <MessageSquarePlus className="size-3.5" />
            <span>Community & Early Feedback</span>
          </div>

          <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
            Help Shape Daybit
          </h2>

          <p className="mt-3.5 text-sm sm:text-base text-[var(--muted)] leading-relaxed">
            We are engineering Daybit in the open for self-directed learners, developers, and professionals
            who refuse to compromise on privacy. Share your experience, report problems, or propose feature
            ideas to guide our beta releases.
          </p>
        </div>

        {/* Feedback Card / Form */}
        <div className="mt-12 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 sm:p-10 shadow-xl transition-all">
          {isCopied ? (
            /* Success / Copied State */
            <div className="text-center space-y-6" data-testid="feedback-success-state">
              <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                <CheckCircle2 className="size-8" />
              </div>

              <div>
                <h3 className="text-xl font-bold text-[var(--text)]">
                  Feedback Formatted & Copied to Clipboard!
                </h3>
                <p className="mt-2 text-xs sm:text-sm text-[var(--muted)] max-w-lg mx-auto leading-relaxed">
                  Because Daybit strictly adheres to a <strong>100% offline-first architecture</strong> with
                  zero cloud telemetry servers, your feedback was not dispatched to a remote database. It has
                  been cleanly formatted and copied directly to your clipboard.
                </p>
              </div>

              {/* Formatted Payload Preview */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4 text-left font-mono text-[11px] sm:text-xs text-[var(--text)]/90 overflow-x-auto max-h-56 leading-relaxed select-all">
                <pre className="whitespace-pre-wrap">{copiedPayload}</pre>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleCopyAgain}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-95 transition cursor-pointer"
                >
                  <Copy className="size-3.5" />
                  <span>Copy Report Again</span>
                </button>

                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-5 py-2.5 text-xs font-semibold text-[var(--text)] hover:bg-[var(--hover)] transition cursor-pointer"
                >
                  <span>Submit Another Response</span>
                </button>
              </div>
            </div>
          ) : (
            /* Active Form State */
            <form onSubmit={handleSubmit} className="space-y-6" noValidate>
              {/* Feedback Type Selection */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text)] mb-3">
                  Feedback Category
                </label>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  {FEEDBACK_TYPES.map((t) => {
                    const Icon = t.icon
                    const isSelected = formData.type === t.id
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleTypeChange(t.id)}
                        className={`flex flex-col items-start p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'border-[var(--accent)] bg-[var(--soft-accent)] shadow-sm'
                            : 'border-[var(--border)] bg-[var(--bg)]/50 hover:bg-[var(--hover)] hover:border-[var(--border)]/80'
                        }`}
                      >
                        <div className="flex items-center gap-2 w-full justify-between">
                          <span className={`text-xs font-bold ${isSelected ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}>
                            {t.label}
                          </span>
                          <Icon className={`size-4 ${isSelected ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`} />
                        </div>
                        <span className="text-[11px] text-[var(--muted)] mt-1 line-clamp-1">
                          {t.desc}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Rating Control (Optional) */}
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
                    Experience Rating <span className="text-[var(--muted)] font-normal lowercase">(optional)</span>
                  </label>
                  {formData.rating > 0 && (
                    <button
                      type="button"
                      onClick={() => setFormData((p) => ({ ...p, rating: 0 }))}
                      className="text-[11px] text-[var(--muted)] hover:text-[var(--text)]"
                    >
                      Clear rating
                    </button>
                  )}
                </div>

                <div className="mt-2 flex items-center gap-1.5" role="group" aria-label="Rating out of 5 stars">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const isFilled = star <= (hoverRating || formData.rating)
                    return (
                      <button
                        key={star}
                        type="button"
                        onClick={() => handleRatingClick(star)}
                        onMouseEnter={() => setHoverRating(star)}
                        onMouseLeave={() => setHoverRating(0)}
                        aria-label={`Rate ${star} star${star > 1 ? 's' : ''}`}
                        className="p-1 rounded-lg transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer"
                      >
                        <Star
                          className={`size-5 sm:size-6 transition-colors ${
                            isFilled
                              ? 'text-amber-400 fill-amber-400'
                              : 'text-[var(--muted)]/40 hover:text-amber-400/60'
                          }`}
                        />
                      </button>
                    )
                  })}
                  <span className="ml-2 text-xs font-medium text-[var(--muted)]">
                    {formData.rating === 1 && 'Needs Improvement'}
                    {formData.rating === 2 && 'Fair'}
                    {formData.rating === 3 && 'Good'}
                    {formData.rating === 4 && 'Very Good'}
                    {formData.rating === 5 && 'Excellent'}
                    {formData.rating === 0 && 'Tap to rate'}
                  </span>
                </div>
              </div>

              {/* Message Field (Required) */}
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="feedback-message" className="text-xs font-bold uppercase tracking-wider text-[var(--text)]">
                    Your Message <span className="text-[var(--accent)]">*</span>
                  </label>
                  <span
                    className={`text-[11px] ${
                      formData.message.length > 950 ? 'text-amber-500 font-bold' : 'text-[var(--muted)]'
                    }`}
                  >
                    {formData.message.length} / 1000
                  </span>
                </div>

                <textarea
                  id="feedback-message"
                  name="message"
                  rows={4}
                  maxLength={1000}
                  value={formData.message}
                  onChange={(e) => {
                    setFormData((prev) => ({ ...prev, message: e.target.value }))
                    if (errorMessage) setErrorMessage(null)
                  }}
                  placeholder="Tell us what worked well, what was frustrating, or what capability would make Daybit indispensable for your daily workflow..."
                  className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-sm text-[var(--text)] placeholder-[var(--muted)] transition focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)] resize-y min-h-[110px]"
                  aria-required="true"
                />
              </div>

              {/* Optional Email Field */}
              <div>
                <label htmlFor="feedback-email" className="block text-xs font-bold uppercase tracking-wider text-[var(--text)]">
                  Email Address <span className="text-[var(--muted)] font-normal lowercase">(optional — for follow-up)</span>
                </label>
                <input
                  id="feedback-email"
                  name="email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => {
                    setFormData((prev) => ({ ...prev, email: e.target.value }))
                    if (errorMessage) setErrorMessage(null)
                  }}
                  placeholder="name@example.com"
                  className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-sm text-[var(--text)] placeholder-[var(--muted)] transition focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                />
              </div>

              {/* Diagnostics Checkbox */}
              <div className="flex items-start gap-2.5 pt-1">
                <input
                  id="include-diagnostics"
                  type="checkbox"
                  checked={formData.includeDiagnostics}
                  onChange={(e) => setFormData((prev) => ({ ...prev, includeDiagnostics: e.target.checked }))}
                  className="mt-0.5 size-4 rounded border-[var(--border)] text-[var(--accent)] focus:ring-[var(--accent)] cursor-pointer"
                />
                <label htmlFor="include-diagnostics" className="text-xs text-[var(--muted)] cursor-pointer select-none">
                  Include non-sensitive system environment details (OS platform, viewport resolution, Daybit version)
                  to assist in bug diagnostics.
                </label>
              </div>

              {/* Error Message Alert */}
              {errorMessage && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-500 flex items-center gap-2">
                  <AlertCircle className="size-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Form Submission Bar */}
              <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-[var(--border)]/60">
                <div className="text-[11px] text-[var(--muted)] text-center sm:text-left leading-relaxed">
                  <span className="font-semibold text-[var(--text)]">Data Sovereignty:</span> Daybit stores no cloud data.
                  Submitting formats and copies your feedback report directly to your clipboard.
                </div>

                <button
                  type="submit"
                  className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-xs font-semibold text-white shadow-sm transition hover:opacity-95 hover:shadow cursor-pointer shrink-0"
                >
                  <Copy className="size-3.5" />
                  <span>Prepare & Copy Feedback</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  )
}

