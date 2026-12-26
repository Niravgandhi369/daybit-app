import { useState } from 'react'
import {
  Download,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Terminal,
  ShieldCheck,
  Globe,
  Flame,
  Monitor,
  Laptop,
  Copy,
  Check,
} from 'lucide-react'
import {
  releaseService,
} from '../../core/services/releaseService'
import type { ReleaseArtifact } from '../../core/models/release.model'

export function LandingDownload() {
  const manifest = releaseService.getManifest()
  const { windows, chromium, firefox } = manifest.artifacts

  const [expandedInstructions, setExpandedInstructions] = useState<string | null>(null)
  const [copiedHash, setCopiedHash] = useState<string | null>(null)

  const toggleInstructions = (id: string) => {
    setExpandedInstructions(expandedInstructions === id ? null : id)
  }

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard?.writeText(text).catch(() => {})
    setCopiedHash(id)
    setTimeout(() => setCopiedHash(null), 2000)
  }

  const renderArtifactCard = (artifact: ReleaseArtifact, icon: any, platformLabel: string) => {
    const Icon = icon
    const isDownloadable = releaseService.isArtifactDownloadable(artifact)
    const isExpanded = expandedInstructions === artifact.id
    const checksumText = releaseService.formatChecksum(artifact)

    return (
      <div
        key={artifact.id}
        className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 transition-all duration-200 hover:border-[var(--accent)]/50 shadow-sm"
      >
        <div>
          {/* Header */}
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="grid size-12 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)]">
                <Icon className="size-6" />
              </div>
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                  {platformLabel}
                </span>
                <h3 className="text-lg font-bold text-[var(--text)]">{artifact.name}</h3>
              </div>
            </div>

            <div className="flex flex-col items-end gap-1 shrink-0">
              <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--text)]">
                v{artifact.version}
              </span>
              {artifact.signingStatus === 'unsigned' && (
                <span className="rounded-full border border-sky-500/20 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-500">
                  Unsigned · SHA-256
                </span>
              )}
            </div>
          </div>

          {/* Release Specs */}
          <div className="mt-5 grid grid-cols-2 gap-2 text-xs border-y border-[var(--border)]/60 py-3">
            <div>
              <span className="text-[var(--muted)]">Release Target:</span>
              <span className="ml-1.5 font-medium text-[var(--text)]">{artifact.releaseDate}</span>
            </div>
            <div>
              <span className="text-[var(--muted)]">Estimated Size:</span>
              <span className="ml-1.5 font-medium text-[var(--text)]">
                {artifact.fileSizeFormatted || 'Pending build'}
              </span>
            </div>
          </div>

          {/* Status Message (Honest Release Status) */}
          <div className="mt-4 rounded-xl border border-amber-500/20 bg-amber-500/10 p-3.5 text-xs text-amber-500 flex items-start gap-2.5">
            <AlertCircle className="size-4 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <span className="font-semibold block text-[var(--text)]">Release Status</span>
              {artifact.statusMessage}
            </div>
          </div>

          {/* System Requirements */}
          <div className="mt-4 space-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              System Requirements
            </span>
            <ul className="space-y-1 text-xs text-[var(--text)]/80">
              {artifact.systemRequirements.map((req, rIdx) => (
                <li key={rIdx} className="flex items-center gap-2">
                  <CheckCircle2 className="size-3 text-[var(--accent)] shrink-0" />
                  <span>{req}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Action Button & Instructions */}
        <div className="mt-6 pt-4 border-t border-[var(--border)]/60 space-y-3">
          {/* Action Button: Disabled when pending signing/staging */}
          {isDownloadable ? (
            <a
              href={artifact.downloadUrl}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-3 text-xs font-semibold text-white shadow-sm hover:opacity-95"
            >
              <Download className="size-4" />
              <span>Download {artifact.name}</span>
            </a>
          ) : (
            <div className="space-y-1.5">
              <button
                type="button"
                disabled
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)]/80 py-3 text-xs font-semibold text-[var(--muted)] opacity-70 cursor-not-allowed"
              >
                <Download className="size-4" />
                <span>
                  {artifact.platform === 'windows'
                    ? 'Download Windows Installer (Coming at Launch)'
                    : 'Download Extension Package (Staged)'}
                </span>
              </button>
              <p className="text-[10px] text-center text-[var(--muted)]">
                Downloads unlock automatically upon production Authenticode signing and CDN deployment.
              </p>
            </div>
          )}

          {/* Checksum Row */}
          <div className="flex items-center justify-between text-[11px] rounded-lg bg-[var(--bg)] px-3 py-2 border border-[var(--border)]/50">
            <span className="text-[var(--muted)] font-mono">SHA-256:</span>
            <span className="text-[var(--text)]/90 font-mono truncate max-w-[190px] sm:max-w-[210px] ml-2">
              {checksumText}
            </span>
            {artifact.sha256 && (
              <button
                type="button"
                onClick={() => copyToClipboard(artifact.sha256!, artifact.id)}
                className="ml-2 text-[var(--muted)] hover:text-[var(--text)]"
                title="Copy SHA-256 hash"
              >
                {copiedHash === artifact.id ? (
                  <Check className="size-3 text-emerald-500" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
            )}
          </div>

          {/* Toggle Instructions */}
          <button
            type="button"
            onClick={() => toggleInstructions(artifact.id)}
            className="flex w-full items-center justify-between text-xs font-semibold text-[var(--accent)] hover:underline pt-1"
          >
            <span>Installation Instructions</span>
            {isExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>

          {isExpanded && (
            <div className="rounded-lg bg-[var(--bg)] p-3 border border-[var(--border)] space-y-1.5 text-xs text-[var(--text)]/90">
              <ol className="list-decimal list-inside space-y-1">
                {artifact.installInstructions.map((ins, iIdx) => (
                  <li key={iIdx} className="leading-relaxed">
                    {ins}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <section id="download" className="py-20 sm:py-28 bg-[var(--card)]/40 border-t border-[var(--border)]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="mx-auto max-w-3xl text-center">
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
            Official Distribution Centre
          </span>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
            Download Daybit for Windows & Browser Companions
          </h2>
          <p className="mt-4 text-base text-[var(--muted)] leading-relaxed">
            Get the offline-first personal tracking system for your Windows computer and web
            browsers. In accordance with project standards, official download links activate once
            Authenticode code signing and public release hosting are finalized.
          </p>
        </div>

        {/* 3 Platform Artifact Cards */}
        <div className="mt-14 grid grid-cols-1 gap-6 lg:grid-cols-3">
          {renderArtifactCard(windows, Monitor, 'Desktop Application')}
          {renderArtifactCard(chromium, Globe, 'Chrome / Edge / Brave')}
          {renderArtifactCard(firefox, Flame, 'Mozilla Firefox')}
        </div>

        {/* Planned Releases Notice (macOS) */}
        <div className="mt-8 rounded-2xl border border-[var(--border)] bg-[var(--card)]/60 p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="grid size-11 place-items-center rounded-xl bg-[var(--soft-accent)] text-[var(--accent)] shrink-0">
              <Laptop className="size-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-[var(--text)]">Daybit for macOS</h4>
                <span className="rounded-full bg-amber-500/10 border border-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-500">
                  Coming Soon · Planned Release
                </span>
              </div>
              <p className="text-xs text-[var(--muted)] mt-1 max-w-2xl leading-relaxed">
                macOS desktop support (Universal Binary engineered for both Apple Silicon M-series and Intel x86_64) is currently in planning for post-beta release. Windows is the sole currently supported desktop beta platform.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-semibold text-[var(--muted)] border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 rounded-xl">
              Roadmap Item
            </span>
          </div>
        </div>

        {/* Security & Verification Explainer Box */}
        <div className="mt-12 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 sm:p-8">
          <div className="flex items-start gap-3 sm:gap-4">
            <div className="grid size-11 place-items-center rounded-xl bg-blue-500/10 text-[var(--accent)] shrink-0">
              <ShieldCheck className="size-6" />
            </div>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-[var(--text)]">
                  Zero-Cost Unsigned Public Beta & SHA-256 Verification
                </h3>
                <span className="rounded-full bg-[var(--soft-accent)] text-[var(--accent)] text-[10px] font-bold px-2 py-0.5 uppercase tracking-wider">
                  ₹0 Budget · Independent
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
                Daybit is distributed independently with zero paid corporate certificate subscriptions ($300+/year). 
                Because the Windows installer is self-published without a paid commercial Authenticode certificate, 
                <strong> Microsoft Defender SmartScreen</strong> will display an <em>"Unknown Publisher"</em> advisory. 
                You can independently guarantee that your download is 100% authentic and untampered by verifying its 
                SHA-256 checksum in Windows PowerShell:
              </p>

              <div className="rounded-xl bg-[var(--bg)] p-3.5 border border-[var(--border)] flex items-center justify-between font-mono text-xs text-[var(--text)] overflow-x-auto">
                <div className="flex items-center gap-2">
                  <Terminal className="size-4 text-[var(--accent)] shrink-0" />
                  <span>Get-FileHash -Algorithm SHA256 .\Daybit_1.0.0_x64-setup.exe</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    copyToClipboard(
                      'Get-FileHash -Algorithm SHA256 .\\Daybit_1.0.0_x64-setup.exe',
                      'powershell-cmd',
                    )
                  }
                  className="ml-3 text-[var(--muted)] hover:text-[var(--text)] shrink-0"
                  title="Copy command"
                >
                  {copiedHash === 'powershell-cmd' ? (
                    <Check className="size-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </button>
              </div>

              {/* Windows SmartScreen Step-by-Step Callout */}
              <div className="mt-3 rounded-xl border border-sky-500/20 bg-sky-500/5 p-3.5 text-xs text-[var(--muted)] space-y-1.5 leading-relaxed">
                <span className="font-semibold text-[var(--text)] block">
                  How to proceed safely past Microsoft Defender SmartScreen:
                </span>
                <ol className="list-decimal list-inside space-y-1 pl-1">
                  <li>Run the downloaded <code className="text-[var(--text)] bg-[var(--bg)] px-1 py-0.5 rounded">Daybit_1.0.0_x64-setup.exe</code>.</li>
                  <li>When SmartScreen displays <em>"Windows protected your PC"</em>, click the underlined link: <strong className="text-[var(--text)]">"More info"</strong>.</li>
                  <li>Verify that the App name is <strong className="text-[var(--text)]">Daybit</strong> and Publisher is <strong className="text-[var(--text)]">Unknown publisher</strong>.</li>
                  <li>Click <strong className="text-[var(--accent)]">"Run anyway"</strong>. Daybit installs completely locally with zero background telemetry.</li>
                </ol>
                <p className="text-[11px] text-amber-500/90 pt-1">
                  ⚠️ <strong>Security Notice:</strong> Never globally disable Windows Defender or SmartScreen. Always verify the published SHA-256 hash before running unsigned community software.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
