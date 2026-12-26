/**
 * YouTube URL Sanitization & Stable Identifier Extraction
 *
 * Adheres strictly to Daybit Privacy & Zero-Double-Counting Principles.
 *
 * Privacy Invariants:
 * 1. Collect only normalized stable identifiers (11-char videoId, playlistId, channel handle/id).
 * 2. Never collect or persist search queries (?search_query=), user credentials, or full URLs.
 * 3. Strip all tracking parameters: si=, feature=, ab_channel=, pp=, t=, index=.
 * 4. Normalizes channel handles to canonical lowercase (e.g., @3blue1brown).
 */

export interface YouTubeParsedMetadata {
  videoId: string | null
  playlistId: string | null
  channelId: string | null
  isShort: boolean
  canonicalUrl: string
}

// Standard 11-character base64-like YouTube video ID regex
const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/

// Standard playlist ID regex (typically 13 to 34 chars starting with PL, RD, UU, etc.)
const YOUTUBE_PLAYLIST_ID_REGEX = /^[a-zA-Z0-9_-]{12,42}$/

/**
 * Extracts normalized YouTube identifiers from a raw URL or string.
 * Returns null if the URL is not a recognized YouTube domain or has no extractable identifier.
 */
export function parseYouTubeUrl(
  rawUrl: string | undefined | null,
): YouTubeParsedMetadata | null {
  if (!rawUrl || typeof rawUrl !== "string") {
    return null
  }

  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return null
  }

  // Pre-filter: Must look like a YouTube URL
  const lower = trimmed.toLowerCase()
  const isYouTubeDomain =
    lower.includes("youtube.com") ||
    lower.includes("youtu.be") ||
    lower.includes("youtube-nocookie.com")

  if (!isYouTubeDomain) {
    return null
  }

  try {
    // If passed without protocol, prepend https://
    const urlString =
      trimmed.startsWith("http://") || trimmed.startsWith("https://")
        ? trimmed
        : `https://${trimmed}`
    const parsed = new URL(urlString)

    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, "")
    if (!["youtube.com", "m.youtube.com", "youtu.be", "youtube-nocookie.com"].includes(hostname)) return null
    const pathname = parsed.pathname
    const searchParams = parsed.searchParams

    let videoId: string | null = null
    let playlistId: string | null = null
    let channelId: string | null = null
    let isShort = false

    // 1. youtu.be/VIDEO_ID
    if (hostname === "youtu.be") {
      const candidateId = pathname.slice(1).split("/")[0]
      if (candidateId && YOUTUBE_VIDEO_ID_REGEX.test(candidateId)) {
        videoId = candidateId
      }
    }
    // 2. youtube.com/watch?v=VIDEO_ID
    else if (pathname === "/watch" || pathname === "/watch_popup") {
      const v = searchParams.get("v")
      if (v && YOUTUBE_VIDEO_ID_REGEX.test(v)) {
        videoId = v
      }
    }
    // 3. youtube.com/shorts/VIDEO_ID
    else if (pathname.startsWith("/shorts/")) {
      const candidateId = pathname.slice(8).split("/")[0]
      if (candidateId && YOUTUBE_VIDEO_ID_REGEX.test(candidateId)) {
        videoId = candidateId
        isShort = true
      }
    }
    // 4. youtube.com/embed/VIDEO_ID or /v/VIDEO_ID or /live/VIDEO_ID
    else if (
      pathname.startsWith("/embed/") ||
      pathname.startsWith("/v/") ||
      pathname.startsWith("/live/")
    ) {
      const segments = pathname.split("/")
      const candidateId = segments[2]
      if (candidateId && YOUTUBE_VIDEO_ID_REGEX.test(candidateId)) {
        videoId = candidateId
      }
    }

    // 5. Playlist Context (list=PLAYLIST_ID)
    const listParam = searchParams.get("list")
    if (listParam && YOUTUBE_PLAYLIST_ID_REGEX.test(listParam)) {
      playlistId = listParam
    }

    // Handles and canonical channel IDs identify a channel. Legacy vanity names require separate verification.
    if (pathname.startsWith("/@")) {
      const handle = pathname.slice(1).split("/")[0].toLowerCase()
      if (RAW_CHANNEL_HANDLE_REGEX.test(handle)) {
        channelId = handle // e.g. @mitocw or @hubermanlab
      }
    } else if (pathname.startsWith("/channel/")) {
      const cId = pathname.slice(9).split("/")[0]
      if (RAW_CHANNEL_ID_REGEX.test(cId)) {
        channelId = cId
      }
    }

    // If nothing identifiable was found (e.g. just youtube.com home page or search page), return null
    if (!videoId && !playlistId && !channelId) {
      return null
    }

    // Canonical minimal representation (zero tracking parameters)
    let canonicalUrl = "https://www.youtube.com"
    if (videoId) {
      canonicalUrl = isShort
        ? `https://www.youtube.com/shorts/${videoId}`
        : `https://www.youtube.com/watch?v=${videoId}`
      if (playlistId) {
        canonicalUrl += `&list=${playlistId}`
      }
    } else if (playlistId) {
      canonicalUrl = `https://www.youtube.com/playlist?list=${playlistId}`
    } else if (channelId) {
      canonicalUrl = channelId.startsWith("@")
        ? `https://www.youtube.com/${channelId}`
        : `https://www.youtube.com/channel/${channelId}`
    }

    return {
      videoId,
      playlistId,
      channelId,
      isShort,
      canonicalUrl,
    }
  } catch {
    return null
  }
}

/**
 * Validates whether a string is a standard 11-character YouTube video ID.
 */
export function isValidYouTubeVideoId(id: string | undefined | null): boolean {
  return typeof id === "string" && YOUTUBE_VIDEO_ID_REGEX.test(id.trim())
}

export type YouTubeRuleTargetType = "video" | "playlist" | "channel"

const RAW_PLAYLIST_ID_REGEX = /^(PL|UU|FL|RD|OLAK5uy_|LL)[a-zA-Z0-9_-]{10,40}$/i
const RAW_CHANNEL_HANDLE_REGEX = /^@[a-zA-Z0-9._-]{3,30}$/
const RAW_CHANNEL_ID_REGEX = /^UC[a-zA-Z0-9_-]{22}$/

export interface ParsedYouTubeRuleTarget {
  targetId: string
  canonicalUrl: string
}

export function normalizeYouTubeRuleTargetId(
  ruleType: YouTubeRuleTargetType,
  rawTargetId: string,
): string {
  const trimmed = (rawTargetId || "").trim()
  if (!trimmed) return ""
  if (ruleType === "channel" && trimmed.startsWith("@")) {
    return trimmed.toLowerCase()
  }
  // Preserve case-sensitive video IDs (11 chars), playlist IDs (PL...), and UC... channel IDs
  return trimmed
}

/**
 * Validates and normalizes a YouTube rule target (URL or raw ID/@handle) for a specific rule type.
 * Returns null if the input does not match the requested rule type.
 */
export function parseYouTubeRuleTarget(
  ruleType: YouTubeRuleTargetType,
  rawInput: string | undefined | null,
): ParsedYouTubeRuleTarget | null {
  if (!rawInput || typeof rawInput !== "string") return null
  const trimmed = rawInput.trim()
  if (!trimmed) return null

  if (ruleType === "video") {
    if (YOUTUBE_VIDEO_ID_REGEX.test(trimmed)) {
      return {
        targetId: trimmed,
        canonicalUrl: `https://www.youtube.com/watch?v=${trimmed}`,
      }
    }
    const parsed = parseYouTubeUrl(trimmed)
    if (parsed?.videoId) {
      return {
        targetId: parsed.videoId,
        canonicalUrl: `https://www.youtube.com/watch?v=${parsed.videoId}`,
      }
    }
    return null
  }

  if (ruleType === "playlist") {
    if (RAW_PLAYLIST_ID_REGEX.test(trimmed)) {
      return {
        targetId: trimmed,
        canonicalUrl: `https://www.youtube.com/playlist?list=${trimmed}`,
      }
    }
    const parsed = parseYouTubeUrl(trimmed)
    if (parsed?.playlistId) {
      return {
        targetId: parsed.playlistId,
        canonicalUrl: `https://www.youtube.com/playlist?list=${parsed.playlistId}`,
      }
    }
    return null
  }

  // ruleType === 'channel'
  if (RAW_CHANNEL_HANDLE_REGEX.test(trimmed)) {
    const normalized = trimmed.toLowerCase()
    return {
      targetId: normalized,
      canonicalUrl: `https://www.youtube.com/${normalized}`,
    }
  }
  if (RAW_CHANNEL_ID_REGEX.test(trimmed)) {
    return {
      targetId: trimmed,
      canonicalUrl: `https://www.youtube.com/channel/${trimmed}`,
    }
  }
  const parsed = parseYouTubeUrl(trimmed)
  if (parsed?.channelId) {
    const normChannel = normalizeYouTubeRuleTargetId("channel", parsed.channelId)
    const canonicalUrl = normChannel.startsWith("@")
      ? `https://www.youtube.com/${normChannel}`
      : `https://www.youtube.com/channel/${normChannel}`
    return {
      targetId: normChannel,
      canonicalUrl,
    }
  }
  return null
}

/**
 * Builds the appropriate external YouTube URL for a saved rule target.
 */
export function getYouTubeRuleExternalUrl(
  ruleType: YouTubeRuleTargetType,
  targetId: string,
): string {
  const clean = targetId.trim()
  if (ruleType === "playlist") {
    return `https://www.youtube.com/playlist?list=${clean}`
  }
  if (ruleType === "channel") {
    return clean.startsWith("@")
      ? `https://www.youtube.com/${clean}`
      : `https://www.youtube.com/channel/${clean}`
  }
  return `https://www.youtube.com/watch?v=${clean}`
}
