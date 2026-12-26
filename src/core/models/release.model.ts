/**
 * Daybit Software Release & Artifact Data Models
 *
 * Implements strongly typed release metadata adhering to NIRAV-LEGAL-001 v2.0
 * and NUPSF v0.1. Strictly separates verified release artifacts from pending
 * or staged development packages.
 */

export type ReleaseChannel = 'beta' | 'stable' | 'preview'

export type ArtifactPlatform = 'windows' | 'macos' | 'chromium' | 'firefox'

export type ArtifactStatus =
  | 'available' // Official verified release package hosted and ready for download
  | 'unsigned_release' // Community self-published release, verified via SHA-256 checksum
  | 'pending_authenticode' // Package built, awaiting Windows Authenticode code signing
  | 'pending_verification' // Package staged, awaiting final checksum & integrity verification
  | 'coming_soon' // Target platform on development roadmap

export interface ReleaseArtifact {
  id: string
  name: string
  platform: ArtifactPlatform
  version: string
  releaseDate: string
  fileName?: string
  fileSizeFormatted?: string
  fileSizeBytes?: number
  sha256?: string
  status: ArtifactStatus
  statusMessage: string
  downloadUrl?: string
  systemRequirements: string[]
  installInstructions: string[]
  isVerified: boolean
  signingStatus?: 'signed' | 'unsigned'
  smartScreenNotice?: string
}

export interface ReleaseNotesSection {
  title: string
  items: string[]
}

export interface ReleaseNotes {
  highlights: string[]
  newFeatures: string[]
  improvements: string[]
  fixes: string[]
  security: string[]
}

export interface ReleaseManifest {
  version: string
  versionCode: number
  channel: ReleaseChannel
  channelName: string
  releaseDate: string
  isPublicRelease: boolean
  releaseNotes: ReleaseNotes
  artifacts: {
    windows: ReleaseArtifact
    chromium: ReleaseArtifact
    firefox: ReleaseArtifact
    macos?: ReleaseArtifact
  }
}

