/**
 * Daybit Release Metadata & Distribution Service
 *
 * Provides strongly typed release manifests and download validation.
 * Adheres strictly to NIRAV-LEGAL-001 v2.0:
 * - Only verified, officially signed artifacts are downloadable.
 * - Development and unsigned builds are never presented as production downloads.
 * - No invented download URLs or fake SHA-256 hashes.
 */

import type {
  ReleaseManifest,
  ReleaseArtifact,
  ArtifactPlatform,
} from '../models/release.model'

export const CURRENT_RELEASE_MANIFEST: ReleaseManifest = {
  version: '1.0.0-beta.1',
  versionCode: 10001,
  channel: 'beta',
  channelName: 'Public Beta Release Candidate',
  releaseDate: 'November 2026',
  isPublicRelease: false, // True once Authenticode signing and production CDN hosting are live
  releaseNotes: {
    highlights: [
      'Offline-first Windows activity and study tracking with zero telemetry upload.',
      'Embedded SQLite database with Write-Ahead Logging (WAL) and 14 relational schemas.',
      'Basic Mode (daily aggregates) and Detailed Mode (granular timeline intervals).',
      'Study Tracking suite with evolving streak flame indicators (1 to 100+ days).',
      'Safe In-App Updater with Ed25519 signature checks and SQLite online backup snapshots.',
    ],
    newFeatures: [
      'Native Windows Tracker: Low-overhead window focus and title telemetry running at 1-second intervals.',
      'Dual Privacy Modes: Basic Mode aggregates daily seconds only; Detailed Mode preserves full chronological intervals.',
      'Study Tracker: Dedicated study sessions, custom subject tagging, daily target goals, and streak progression.',
      'Daily Tracking Cycles: Configurable day-start reset times (e.g., 4:00 AM) with automatic DST adjustment.',
      'Browser Companions: Standalone Chromium and Firefox extensions with immediate URL parameter sanitization.',
    ],
    improvements: [
      'Universal Graph Axis Standard: Dynamic, mathematically balanced intervals (1, 2, 5, 10, 20...) across all numerical charts.',
      'Global Large-Duration UI Resilience: Formatter and layout protection supporting durations up to 9,999+ hours without truncation or layout overflow.',
      'Theme-Aware Chart Palettes: Universal accessible color palettes engineered specifically for Blue Dark, Blue Light, Green Dark, and Green Light.',
      'Notion-Style Update Experience: Non-intrusive floating toasts and Settings "About Daybit" card.',
    ],
    fixes: [
      'Timezone Resolution: Live cycle preview recalculation on timezone change without requiring manual refresh.',
      'Ambiguous Activity Shielding: Full masking of application names across all user-facing views when marked Ambiguous.',
      'App Categories Donut Proportions: Generous inner radius preventing text truncation on long multi-hour durations.',
    ],
    security: [
      'Upgraded Vite to 8.3.5, completely remediating all 7 Vite security advisories (CVE-2024-45812, CVE-2024-45811, etc.).',
      'Ed25519 Cryptographic Verification: In-app updater verifies binary signatures before staging or executing installation.',
      'SQLite WAL Checkpointing: Mandatory PRAGMA wal_checkpoint(TRUNCATE) before updates and pre-update snapshots.',
      'Zero Cloud Transmission: 100% local-first storage. Activity telemetry is never transmitted to external cloud endpoints.',
    ],
  },
  artifacts: {
    windows: {
      id: 'daybit-windows-x64',
      name: 'Daybit for Windows',
      platform: 'windows',
      version: '1.0.0-beta.1',
      releaseDate: 'November 2026',
      fileName: 'Daybit_1.0.0_x64-setup.exe',
      fileSizeFormatted: '~24.5 MB',
      fileSizeBytes: 25690112,
      sha256: undefined, // Populated upon final Windows Authenticode or SHA-256 checksum verification
      status: 'pending_authenticode',
      statusMessage:
        'Zero-cost public beta release candidate packaged. Self-published without paid Authenticode certificates. Integrity is verified independently via SHA-256 checksum.',
      downloadUrl: undefined, // Omitted until final installer package approval
      isVerified: false,
      signingStatus: 'unsigned',
      smartScreenNotice:
        'Because Daybit is distributed with a ₹0 budget without a paid enterprise certificate, Windows SmartScreen will show an "Unknown Publisher" prompt. Click "More info" and "Run anyway" after verifying the SHA-256 checksum.',
      systemRequirements: [
        'Windows 10 64-bit (Version 1809 or higher) or Windows 11',
        'x86_64 (64-bit) processor architecture',
        'At least 150 MB free disk space for application and local SQLite database',
        'WebView2 Runtime (pre-installed on Windows 10/11)',
      ],
      installInstructions: [
        'Download the official Daybit installer (Daybit_1.0.0_x64-setup.exe).',
        'Verify the SHA-256 checksum in PowerShell: Get-FileHash -Algorithm SHA256 .\\Daybit_1.0.0_x64-setup.exe',
        'Run the installer. When Windows SmartScreen displays "Windows protected your PC", click "More info", verify the publisher is shown as Unknown Publisher, and select "Run anyway".',
        'Follow on-screen setup prompts. Daybit installs locally with zero telemetry upload.',
        'Launch Daybit from the Start Menu or desktop shortcut.',
      ],
    },
    chromium: {
      id: 'daybit-extension-chromium',
      name: 'Daybit Chromium Companion',
      platform: 'chromium',
      version: '1.0.0',
      releaseDate: 'November 2026',
      fileName: 'daybit-chromium-v1.0.0.zip',
      fileSizeFormatted: '~42 KB',
      fileSizeBytes: 43008,
      sha256: undefined,
      status: 'pending_verification',
      statusMessage:
        'Automated ZIP package built (Remediation MED-01). Chrome Web Store listing pending public beta launch.',
      downloadUrl: undefined,
      isVerified: false,
      systemRequirements: [
        'Google Chrome 109 or higher',
        'Microsoft Edge 109 or higher',
        'Brave, Opera, Vivaldi, or any Chromium-based browser supporting Manifest V3',
      ],
      installInstructions: [
        'Download the Chromium extension ZIP package or install from the Chrome Web Store once published.',
        'For manual developer preview: extract the ZIP file to a dedicated local directory.',
        'Open chrome://extensions in your browser and enable "Developer mode".',
        'Click "Load unpacked" and select the extracted extension directory.',
      ],
    },
    firefox: {
      id: 'daybit-extension-firefox',
      name: 'Daybit Firefox Companion',
      platform: 'firefox',
      version: '1.0.0',
      releaseDate: 'November 2026',
      fileName: 'daybit-firefox-v1.0.0.zip',
      fileSizeFormatted: '~40 KB',
      fileSizeBytes: 40960,
      sha256: undefined,
      status: 'pending_verification',
      statusMessage:
        'Automated ZIP package built (Remediation MED-01). Mozilla Add-ons (AMO) review pending public beta launch.',
      downloadUrl: undefined,
      isVerified: false,
      systemRequirements: [
        'Mozilla Firefox 115 ESR or higher',
        'Firefox Stable, Developer Edition, or Nightly',
      ],
      installInstructions: [
        'Download the Firefox extension ZIP package or install from Mozilla Add-ons once published.',
        'For manual developer preview: open about:debugging in Firefox.',
        'Click "This Firefox" and select "Load Temporary Add-on...".',
        'Select the manifest.json file from the extracted extension directory.',
      ],
    },
    macos: {
      id: 'daybit-desktop-macos',
      name: 'Daybit for macOS',
      platform: 'macos',
      version: '1.0.0 (Planned)',
      releaseDate: 'Future Release',
      fileName: undefined,
      fileSizeFormatted: undefined,
      fileSizeBytes: undefined,
      sha256: undefined,
      status: 'coming_soon',
      statusMessage:
        'macOS desktop application planned for future development (Universal Binary for Apple Silicon & Intel). Not currently available.',
      downloadUrl: undefined,
      isVerified: false,
      systemRequirements: [
        'macOS 12 Monterey or higher (Planned)',
        'Apple Silicon (M1/M2/M3/M4) or Intel x86_64 architecture',
        'Local SQLite storage (~/Library/Application Support/Daybit)',
      ],
      installInstructions: [
        'macOS package will be published following the initial Windows Public Beta.',
        'Installation will support both Apple Silicon and Intel Macs.',
      ],
    },
  },
}

/**
 * Release Service
 * Encapsulates access to release manifests and downloads.
 */
export class ReleaseService {
  private static instance: ReleaseService | null = null
  private manifest: ReleaseManifest = CURRENT_RELEASE_MANIFEST

  private constructor() {}

  public static getInstance(): ReleaseService {
    if (!ReleaseService.instance) {
      ReleaseService.instance = new ReleaseService()
    }
    return ReleaseService.instance
  }

  /**
   * Get the current release manifest
   */
  public getManifest(): ReleaseManifest {
    return this.manifest
  }

  /**
   * Retrieve a specific platform artifact
   */
  public getArtifact(platform: ArtifactPlatform): ReleaseArtifact | undefined {
    return this.manifest.artifacts[platform]
  }

  /**
   * Determine whether an artifact is legally and technically downloadable.
   * Invariants per NIRAV-LEGAL-001 v2.0:
   * 1. Status MUST be 'available'.
   * 2. Must have a valid HTTPS downloadUrl (no local paths, no dummy links).
   * 3. Must be verified (isVerified === true).
   */
  public isArtifactDownloadable(artifact: ReleaseArtifact): boolean {
    if (artifact.status !== 'available') return false
    if (!artifact.isVerified) return false
    if (!artifact.downloadUrl || typeof artifact.downloadUrl !== 'string') return false
    if (!artifact.downloadUrl.startsWith('https://')) return false
    return true
  }

  /**
   * Get formatted display string for SHA-256 hash or verification status.
   */
  public formatChecksum(artifact: ReleaseArtifact): string {
    if (artifact.sha256 && artifact.sha256.length === 64) {
      return artifact.sha256
    }
    if (artifact.status === 'pending_authenticode') {
      return 'Pending Windows Authenticode Code Signing'
    }
    return 'Pending Verification'
  }
}

export const releaseService = ReleaseService.getInstance()

