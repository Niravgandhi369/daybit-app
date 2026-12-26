import { useEffect } from 'react'
import { X, Shield, FileText, Award, AlertTriangle } from 'lucide-react'
import { LEGAL_DOCUMENTS, type LegalDocument } from '../../core/legal/legalDocuments'

interface LandingLegalModalProps {
  documentId: 'privacy' | 'eula' | 'licenses' | null
  onClose: () => void
  onSelectDoc: (id: 'privacy' | 'eula' | 'licenses') => void
}

export function LandingLegalModal({
  documentId,
  onClose,
  onSelectDoc,
}: LandingLegalModalProps) {
  useEffect(() => {
    if (!documentId) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = ''
    }
  }, [documentId, onClose])

  if (!documentId) return null

  const doc: LegalDocument = LEGAL_DOCUMENTS[documentId]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 md:p-10"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-sm transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal Container */}
      <div className="relative z-10 flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl transition-all">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] p-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-lg bg-[var(--soft-accent)] text-[var(--accent)]">
              {documentId === 'privacy' && <Shield className="size-5" />}
              {documentId === 'eula' && <FileText className="size-5" />}
              {documentId === 'licenses' && <Award className="size-5" />}
            </div>
            <div>
              <h2 id="legal-modal-title" className="text-lg font-bold text-[var(--text)] sm:text-xl">
                {doc.title}
              </h2>
              <p className="text-xs text-[var(--muted)]">{doc.subtitle} · Version {doc.version}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="grid size-8 place-items-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--text)]"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="flex border-b border-[var(--border)] bg-[var(--bg)]/50 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => onSelectDoc('privacy')}
            className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
              documentId === 'privacy'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            Privacy Policy
          </button>
          <button
            type="button"
            onClick={() => onSelectDoc('eula')}
            className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
              documentId === 'eula'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            Proposed EULA
          </button>
          <button
            type="button"
            onClick={() => onSelectDoc('licenses')}
            className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
              documentId === 'licenses'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            Third-Party Licenses
          </button>
        </div>

        {/* Status Notice Banner */}
        <div className="border-b border-[var(--border)] bg-[var(--soft-accent)]/30 px-4 py-3 sm:px-6">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-[var(--text)]">
            <AlertTriangle className="size-4 shrink-0 text-amber-500 mt-0.5" />
            <span>{doc.statusNotice}</span>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 text-sm text-[var(--text)]">
          {doc.sections.map((section, idx) => (
            <div key={idx} className="space-y-2">
              <h3 className="text-base font-semibold text-[var(--text)] border-b border-[var(--border)]/60 pb-1.5">
                {section.heading}
              </h3>
              <div className="space-y-1.5 text-xs sm:text-sm leading-relaxed text-[var(--muted)]">
                {section.content.map((p, pIdx) => (
                  <p key={pIdx} className="text-[var(--text)]/90">
                    {p}
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border)] bg-[var(--bg)]/40 p-4 sm:px-6">
          <span className="text-xs text-[var(--muted)]">Last updated: {doc.lastUpdated}</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

