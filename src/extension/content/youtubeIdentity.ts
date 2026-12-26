/**
 * Minimal YouTube Watch-Page Identity Extractor
 *
 * Privacy-preserving: extracts ONLY stable video/playlist/channel identifiers
 * (`videoId`, `playlistId`, `@handle`, `UC...` channelId) for the currently playing
 * YouTube page. Never reads comments, search queries, account identity, or page text.
 */

export interface VerifiedYouTubeIdentityPayload {
  type: "YOUTUBE_VERIFIED_IDENTITY"
  videoId: string | null
  playlistId: string | null
  channelId: string | null
  channelHandle: string | null
}

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/
const CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{22}$/
const HANDLE_RE = /^@[a-zA-Z0-9._-]{3,30}$/

export function extractYouTubeWatchIdentityFromDom(
  href: string,
  doc: ParentNode,
): VerifiedYouTubeIdentityPayload | null {
  try {
    const parsed = new URL(href)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "")
    if (host !== "youtube.com" && host !== "m.youtube.com") return null

    const vParam = parsed.searchParams.get("v")
    const shortsMatch = parsed.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{11})/)
    const liveMatch = parsed.pathname.match(/^\/live\/([a-zA-Z0-9_-]{11})/)
    const videoId =
      (vParam && VIDEO_ID_RE.test(vParam) ? vParam : null) ||
      (shortsMatch ? shortsMatch[1] : null) ||
      (liveMatch ? liveMatch[1] : null)

    if (!videoId) return null

    // Playlist ID in URL alone is not proof of membership: require rendered playlist panel confirmation
    const listParam = parsed.searchParams.get("list")
    let playlistId: string | null = null
    if (listParam && /^[a-zA-Z0-9_-]{12,42}$/.test(listParam)) {
      const playlistPanel = doc.querySelector("ytd-playlist-panel-renderer:not([hidden])")
      if (playlistPanel) {
        const panelLinks = playlistPanel.querySelectorAll("ytd-playlist-panel-video-renderer[selected] a[href]")
        const hasVerifiedMembership = Array.from(panelLinks).some((link) => {
          const h = link.getAttribute("href") || ""
          try {
            const member = new URL(h, parsed.origin)
            return member.origin === parsed.origin && member.pathname === "/watch" &&
              member.searchParams.get("list") === listParam && member.searchParams.get("v") === videoId
          } catch { return false }
        })
        if (hasVerifiedMembership) {
          playlistId = listParam
        }
      }
    }

    let channelId: string | null = null
    let channelHandle: string | null = null

    const metaChannel = doc
      .querySelector('meta[itemprop="channelId"]')
      ?.getAttribute("content")
      ?.trim()
    if (metaChannel && CHANNEL_ID_RE.test(metaChannel)) {
      channelId = metaChannel
    }

    const ownerLinks = doc.querySelectorAll(
      "ytd-watch-metadata #owner a[href], #upload-info ytd-channel-name a[href], ytd-video-owner-renderer a[href]",
    )
    for (const link of Array.from(ownerLinks)) {
      const href = link.getAttribute("href")
      if (!href) continue
      const target = new URL(href, parsed.origin)
      if (target.origin !== parsed.origin) continue
      const linkHref = target.pathname
      const handleMatch = linkHref.match(/^\/(@[a-zA-Z0-9._-]{3,30})(?:[/?#]|$)/)
      if (handleMatch && HANDLE_RE.test(handleMatch[1])) {
        channelHandle = handleMatch[1].toLowerCase()
        continue
      }
      const ucMatch = linkHref.match(
        /^\/channel\/(UC[a-zA-Z0-9_-]{22})(?:[/?#]|$)/,
      )
      if (ucMatch && !channelId) {
        channelId = ucMatch[1]
      }
    }

    if (!channelHandle && !channelId && !playlistId) {
      return null
    }

    return {
      type: "YOUTUBE_VERIFIED_IDENTITY",
      videoId,
      playlistId,
      channelId,
      channelHandle,
    }
  } catch {
    return null
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  const api = (globalThis as any).chrome || (globalThis as any).browser
  let observer: MutationObserver | undefined
  const invalidate = () => {
    if (!observer) return
    observer.disconnect()
    observer = undefined
    api?.runtime?.sendMessage?.({ type: "WATCH_IDENTITY_CHANGED" })?.catch?.(() => {})
  }
  window.addEventListener?.("yt-navigate-finish", invalidate)
  window.addEventListener?.("pagehide", () => { observer?.disconnect(); observer = undefined })
  api?.runtime?.onMessage?.addListener((message: { type?: string }, sender: { id?: string }, respond: (reply: unknown) => void) => {
    if (message?.type !== "READ_WATCH_IDENTITY" || sender?.id !== api.runtime.id) return
    if (document.visibilityState !== "visible" || !document.hasFocus() || api.extension?.inIncognitoContext) {
      respond(null)
      return
    }
    const page = document.querySelector("ytd-watch-flexy:not([hidden])[video-id]")
    const activeVideo = page?.getAttribute("video-id")
    if (!activeVideo) {
      respond(null)
      return
    }
    const identity = extractYouTubeWatchIdentityFromDom(window.location.href, page!)
    observer?.disconnect()
    if (typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(invalidate)
      for (const target of page!.querySelectorAll("#owner, ytd-video-owner-renderer, ytd-playlist-panel-renderer")) {
        observer.observe(target, { subtree: true, childList: true, attributes: true, attributeFilter: ["href", "selected", "hidden"] })
      }
    }
    respond(identity?.videoId === activeVideo ? identity : null)
  })
}
