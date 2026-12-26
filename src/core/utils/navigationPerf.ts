/**
 * Lightweight Dashboard Navigation Latency Tracker
 * Measures end-to-end user-perceived transition time between dashboards.
 */

export interface NavTimingRecord {
  from: string
  to: string
  latencyMs: number
  paintLatencyMs?: number
  timestamp: number
}

declare global {
  interface Window {
    __DAYBIT_NAV_TIMINGS__?: NavTimingRecord[]
  }
}

const MAX_TIMING_RECORDS = 50

let navStartTime = 0
let navFromPage = ''
let navToPage = ''

export function markNavStart(from: string, to: string): void {
  if (typeof window === 'undefined') return
  navStartTime = performance.now()
  navFromPage = from
  navToPage = to
}

export function markNavEnd(current: string): void {
  if (typeof window === 'undefined' || navStartTime === 0) return
  if (current !== navToPage) return

  const clickToCommitMs = performance.now() - navStartTime
  const from = navFromPage || 'initial'
  const start = navStartTime

  // Reset tracking state immediately
  navStartTime = 0
  navFromPage = ''
  navToPage = ''

  // Wait for the browser to actually paint the destination frame
  if (typeof window.requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      // Double rAF ensures the frame has passed through compositor pipeline
      requestAnimationFrame(() => {
        const paintLatencyMs = Math.round((performance.now() - start) * 100) / 100
        const record: NavTimingRecord = {
          from,
          to: current,
          latencyMs: Math.round(clickToCommitMs * 100) / 100,
          paintLatencyMs,
          timestamp: Date.now(),
        }

        window.__DAYBIT_NAV_TIMINGS__ = window.__DAYBIT_NAV_TIMINGS__ || []
        if (window.__DAYBIT_NAV_TIMINGS__.length >= MAX_TIMING_RECORDS) {
          window.__DAYBIT_NAV_TIMINGS__.shift()
        }
        window.__DAYBIT_NAV_TIMINGS__.push(record)

        if (process.env.NODE_ENV !== 'production') {
          console.log(
            `[DAYBIT NAV PERF] Dashboard switch: "${record.from}" -> "${record.to}" committed in ${record.latencyMs}ms, painted in ${record.paintLatencyMs}ms`
          )
        }
      })
    })
  } else {
    const record: NavTimingRecord = {
      from,
      to: current,
      latencyMs: Math.round(clickToCommitMs * 100) / 100,
      timestamp: Date.now(),
    }
    window.__DAYBIT_NAV_TIMINGS__ = window.__DAYBIT_NAV_TIMINGS__ || []
    if (window.__DAYBIT_NAV_TIMINGS__.length >= MAX_TIMING_RECORDS) {
      window.__DAYBIT_NAV_TIMINGS__.shift()
    }
    window.__DAYBIT_NAV_TIMINGS__.push(record)
  }
}

export function getNavTimings(): NavTimingRecord[] {
  if (typeof window === 'undefined') return []
  return window.__DAYBIT_NAV_TIMINGS__ || []
}
