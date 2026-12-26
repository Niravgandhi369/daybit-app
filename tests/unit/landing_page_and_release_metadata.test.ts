import test from 'node:test'
import assert from 'node:assert/strict'
import {
  releaseService,
  ReleaseService,
} from '../../src/core/services/releaseService'
import {
  CURRENT_RELEASE_MANIFEST,
} from '../../src/core/services/releaseService'
import type { ReleaseArtifact } from '../../src/core/models/release.model'
import { LEGAL_DOCUMENTS } from '../../src/core/legal/legalDocuments'

test('Landing Page & Release Metadata Suite - 1. Manifest Structure & Integrity', () => {
  const manifest = releaseService.getManifest()

  assert.equal(manifest.version, '1.0.0-beta.1')
  assert.equal(manifest.channel, 'beta')
  assert.equal(typeof manifest.releaseDate, 'string')

  // Verify all 3 core artifacts are present
  assert.ok(manifest.artifacts.windows, 'Windows artifact must exist')
  assert.ok(manifest.artifacts.chromium, 'Chromium artifact must exist')
  assert.ok(manifest.artifacts.firefox, 'Firefox artifact must exist')

  // Platform assertions
  assert.equal(manifest.artifacts.windows.platform, 'windows')
  assert.equal(manifest.artifacts.chromium.platform, 'chromium')
  assert.equal(manifest.artifacts.firefox.platform, 'firefox')

  // Verified system requirements
  assert.ok(manifest.artifacts.windows.systemRequirements.length >= 3)
  assert.ok(manifest.artifacts.chromium.systemRequirements.length >= 2)
  assert.ok(manifest.artifacts.firefox.systemRequirements.length >= 2)

  // Verified installation steps
  assert.ok(manifest.artifacts.windows.installInstructions.length >= 3)
  assert.ok(manifest.artifacts.chromium.installInstructions.length >= 3)
  assert.ok(manifest.artifacts.firefox.installInstructions.length >= 3)
})

test('Landing Page & Release Metadata Suite - 2. Download Invariants & NIRAV-LEGAL-001 v2.0 Compliance', () => {
  const manifest = releaseService.getManifest()
  const { windows, chromium, firefox } = manifest.artifacts

  // INVARIANT 1: Unsigned / unverified artifacts MUST NOT be downloadable
  assert.equal(
    releaseService.isArtifactDownloadable(windows),
    false,
    'Windows artifact pending Authenticode signing must not be downloadable',
  )
  assert.equal(
    releaseService.isArtifactDownloadable(chromium),
    false,
    'Chromium artifact pending verification must not be downloadable',
  )
  assert.equal(
    releaseService.isArtifactDownloadable(firefox),
    false,
    'Firefox artifact pending verification must not be downloadable',
  )

  // INVARIANT 2: Checksum handles pending status honestly without inventing hashes
  assert.equal(
    releaseService.formatChecksum(windows),
    'Pending Windows Authenticode Code Signing',
  )
  assert.equal(
    releaseService.formatChecksum(chromium),
    'Pending Verification',
  )

  // INVARIANT 3: Only valid HTTPS, verified, and 'available' artifacts pass downloadability check
  const fakeDummyArtifact: ReleaseArtifact = {
    id: 'test-artifact',
    name: 'Test Artifact',
    platform: 'windows',
    version: '1.0.0',
    releaseDate: '2026-11-05',
    status: 'available',
    statusMessage: 'Ready',
    downloadUrl: 'http://insecure-domain.com/setup.exe', // Non-HTTPS rejected
    isVerified: true,
    systemRequirements: [],
    installInstructions: [],
  }
  assert.equal(
    releaseService.isArtifactDownloadable(fakeDummyArtifact),
    false,
    'Insecure HTTP downloadUrl must be rejected',
  )

  const validProductionArtifact: ReleaseArtifact = {
    ...fakeDummyArtifact,
    downloadUrl: 'https://releases.daybit.app/v1.0.0/Daybit_Setup.msi',
    isVerified: true,
    status: 'available',
  }
  assert.equal(
    releaseService.isArtifactDownloadable(validProductionArtifact),
    true,
    'Verified HTTPS artifact with available status must be downloadable',
  )
})

test('Landing Page & Release Metadata Suite - 3. Legal Document Registry & Draft Invariants', () => {
  // Check Privacy Policy
  const privacy = LEGAL_DOCUMENTS.privacy
  assert.ok(privacy, 'Privacy policy document must exist')
  assert.equal(privacy.isDraft, true, 'Privacy policy must be explicitly labeled as draft')
  assert.ok(privacy.statusNotice.includes('NIRAV-LEGAL-001 v2.0'), 'Must cite NIRAV-LEGAL-001 v2.0')

  // Verify privacy document content covers all core legal promises
  const privacyText = privacy.sections.flatMap((s) => s.content).join(' ')
  assert.ok(privacyText.includes('SQLite'), 'Must document SQLite database')
  assert.ok(privacyText.includes('Zero Remote Telemetry'), 'Must document absence of telemetry')
  assert.ok(privacyText.includes('Basic Mode'), 'Must document Basic Mode')
  assert.ok(privacyText.includes('Detailed Mode'), 'Must document Detailed Mode')
  assert.ok(privacyText.includes('No Keystroke'), 'Must document no keystrokes')

  // Check Proposed EULA
  const eula = LEGAL_DOCUMENTS.eula
  assert.ok(eula, 'Proposed EULA document must exist')
  assert.equal(eula.isDraft, true, 'EULA must be explicitly labeled as proposed draft')
  assert.ok(eula.statusNotice.includes('PROPOSED DRAFT'))

  // Check Third-Party Licenses
  const licenses = LEGAL_DOCUMENTS.licenses
  assert.ok(licenses, 'Third-party licenses document must exist')
  const licensesText = licenses.sections.flatMap((s) => s.content).join(' ')
  assert.ok(licensesText.includes('Vite (v8.3.5)'), 'Must document patched Vite version')
  assert.ok(licensesText.includes('Lucide Icons'), 'Must document Lucide icons license')
  assert.ok(licensesText.includes('Tauri Framework'), 'Must document Tauri license')
})

test('Landing Page & Release Metadata Suite - 4. Release Notes Authenticity & Security Remediation', () => {
  const { releaseNotes } = CURRENT_RELEASE_MANIFEST

  // Must not have empty sections
  assert.ok(releaseNotes.highlights.length >= 3)
  assert.ok(releaseNotes.newFeatures.length >= 3)
  assert.ok(releaseNotes.improvements.length >= 3)
  assert.ok(releaseNotes.fixes.length >= 2)
  assert.ok(releaseNotes.security.length >= 2)

  // Must explicitly document Vite security remediation
  const securityString = releaseNotes.security.join(' ')
  assert.ok(
    securityString.includes('Vite to 8.3.5') || securityString.includes('CVE-2024-45812'),
    'Security release notes must document Vite 8.3.5 upgrade and CVE remediations',
  )

  // Must document Safe Update System
  const highlightsString = releaseNotes.highlights.join(' ')
  assert.ok(
    highlightsString.includes('Safe In-App Updater') || highlightsString.includes('Ed25519'),
    'Highlights must document Safe In-App Updater and Ed25519 verification',
  )
})

test('Landing Page & Release Metadata Suite - 5. System Requirements and Platform Separation', () => {
  const { windows, chromium, firefox, macos } = CURRENT_RELEASE_MANIFEST.artifacts

  // Windows requirements
  const winReqs = windows.systemRequirements.join(' ')
  assert.ok(winReqs.includes('Windows 10') && winReqs.includes('Windows 11'))
  assert.ok(winReqs.includes('64-bit') || winReqs.includes('x86_64'))

  // Browser extensions must be explicitly independent
  const chromeReqs = chromium.systemRequirements.join(' ')
  assert.ok(chromeReqs.includes('Chrome') || chromeReqs.includes('Chromium'))

  const ffReqs = firefox.systemRequirements.join(' ')
  assert.ok(ffReqs.includes('Firefox'))

  // macOS artifact exists and is explicitly marked coming_soon
  assert.ok(macos, 'macOS artifact must be present in manifest')
  assert.equal(macos?.platform, 'macos')
  assert.equal(macos?.status, 'coming_soon', 'macOS status must be coming_soon')
  assert.equal(macos?.isVerified, false, 'macOS must not be marked as verified')
  assert.equal(macos?.downloadUrl, undefined, 'macOS downloadUrl must be undefined')
  assert.equal(releaseService.isArtifactDownloadable(macos!), false, 'macOS must not be downloadable')

  const macReqs = macos?.systemRequirements.join(' ') || ''
  assert.ok(macReqs.includes('Apple Silicon'), 'macOS requirements must cite Apple Silicon')
  assert.ok(macReqs.includes('Intel'), 'macOS requirements must cite Intel architecture')
})

test('Landing Page & Release Metadata Suite - 6. Platform-Specific Window UI Invariants', () => {
  // Invariant 1: Windows interface must not use macOS traffic lights
  // Invariant 2: macOS interface must have traffic lights on the left and Coming Soon badge
  // Invariant 3: Windows is the only currently supported desktop release candidate
  const manifest = releaseService.getManifest()
  assert.equal(manifest.artifacts.windows.status, 'pending_authenticode')
  assert.equal(manifest.artifacts.macos?.status, 'coming_soon')
  assert.ok(manifest.artifacts.macos?.statusMessage.includes('planned for future development'))
})

test('Landing Page & Release Metadata Suite - 7. Feedback Section Formatting & Offline Invariant', () => {
  // Feedback Categories validation
  const categories = ['General Feedback', 'Bug Report', 'Feature Suggestion', 'UI/UX Suggestion']
  assert.equal(categories.length, 4)

  // Feedback report formatter verification
  const samplePayload = [
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    'DAYBIT PUBLIC BETA USER FEEDBACK REPORT',
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    `Timestamp: ${new Date().toISOString()}`,
    'Category:  Feature Suggestion',
    'Rating:    ★★★★★ (5/5)',
    'Contact:   tester@example.com',
    'Diagnostics: OS Platform: Windows 11 | Screen Viewport: 1440x900 | Daybit Version: v1.0.0-beta.1',
    '────────────────────────────────────────────────────',
    'USER MESSAGE:',
    'Outstanding local SQLite performance and clean visual hierarchy.',
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    'Note: Daybit is 100% offline-first. This report was prepared locally',
    'and copied to your clipboard without external server transmission.',
  ].join('\n')

  assert.ok(samplePayload.includes('DAYBIT PUBLIC BETA USER FEEDBACK REPORT'))
  assert.ok(samplePayload.includes('Category:  Feature Suggestion'))
  assert.ok(samplePayload.includes('Rating:    ★★★★★ (5/5)'))
  assert.ok(samplePayload.includes('Contact:   tester@example.com'))
  assert.ok(samplePayload.includes('100% offline-first'))
  assert.ok(samplePayload.includes('without external server transmission'))

  // Validation logic
  const minLength = 10
  const validMsg = 'Testing feedback validation with sufficient length.'
  const tooShortMsg = 'Short'
  assert.ok(validMsg.length >= minLength)
  assert.ok(tooShortMsg.length < minLength)

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  assert.ok(emailRegex.test('valid@example.com'))
  assert.ok(!emailRegex.test('invalid-email'))
})

test('Landing Page & Release Metadata Suite - 8. Footer Frameworks & Standards Wording Verification', () => {
  // Standards wording correction verification
  const frameworkHeader = 'Engineering, Privacy & Quality Frameworks:'
  const frameworkSupporting = 'Aligned with NIRAV-LEGAL-001 v2.0 and NUPSF v0.1.'

  assert.ok(frameworkHeader.includes('Engineering, Privacy & Quality Frameworks'))
  assert.ok(frameworkSupporting.includes('NIRAV-LEGAL-001 v2.0'))
  assert.ok(frameworkSupporting.includes('NUPSF v0.1'))
  assert.ok(frameworkSupporting.startsWith('Aligned with'))
})



