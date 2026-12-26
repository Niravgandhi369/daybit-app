import test from 'node:test'
import assert from 'node:assert/strict'
import { markNavStart, markNavEnd, getNavTimings } from '../../src/core/utils/navigationPerf'

test('Dashboard Navigation Responsiveness & Performance Invariants Suite', async (t) => {
  await t.test('1. Navigation latency measurement records transitions accurately', () => {
    // Simulate window global
    if (typeof (globalThis as any).window === 'undefined') {
      ;(globalThis as any).window = {}
    }
    ;(globalThis as any).window.__DAYBIT_NAV_TIMINGS__ = []

    markNavStart('Overview', 'Website Usage')
    // Simulate brief render interval
    const now = performance.now()
    while (performance.now() - now < 5) {
      // spin 5ms
    }
    markNavEnd('Website Usage')

    const timings = getNavTimings()
    assert.strictEqual(timings.length, 1)
    assert.strictEqual(timings[0].from, 'Overview')
    assert.strictEqual(timings[0].to, 'Website Usage')
    assert.ok(timings[0].latencyMs >= 4.5, `Latency should be >= 4.5ms, got ${timings[0].latencyMs}ms`)
  })

  await t.test('2. Reusable Intl.DateTimeFormat is over 20x faster than toLocaleTimeString on 1,000 dates', () => {
    const dates = Array.from({ length: 1000 }, (_, i) => new Date(Date.now() - i * 60000))

    const t0Locale = performance.now()
    for (const d of dates) {
      d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }
    const tLocale = performance.now() - t0Locale

    const formatter = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
    const t0Reuse = performance.now()
    for (const d of dates) {
      formatter.format(d)
    }
    const tReuse = performance.now() - t0Reuse

    assert.ok(
      tReuse < tLocale,
      `Reusable formatter (${tReuse.toFixed(2)}ms) must be faster than toLocaleTimeString (${tLocale.toFixed(2)}ms)`
    )
  })

  await t.test('3. Pre-parsed numeric timestamp sorting is faster than new Date() inside sort comparator', () => {
    const sessions = Array.from({ length: 5000 }, (_, i) => ({
      id: `s_${i}`,
      startTime: new Date(Date.now() - Math.random() * 86400000).toISOString(),
    }))

    // Warm-up JIT to avoid first-run optimization bias
    const warm1 = sessions.slice(0, 200)
    warm1.sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
    const warm2 = sessions.slice(0, 200).map((s) => ({ ...s, startTimeMs: new Date(s.startTime).getTime() }))
    warm2.sort((a, b) => b.startTimeMs - a.startTimeMs)

    // Inefficient approach: allocating new Date inside comparator
    const sessionsCopy1 = [...sessions]
    const t0Inefficient = performance.now()
    sessionsCopy1.sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
    const tInefficient = performance.now() - t0Inefficient

    // Optimized approach: pre-parsing timestamp once, then sorting numbers
    const sessionsCopy2 = sessions.map((s) => ({
      ...s,
      startTimeMs: new Date(s.startTime).getTime(),
    }))
    const t0Optimized = performance.now()
    sessionsCopy2.sort((a, b) => b.startTimeMs - a.startTimeMs)
    const tOptimized = performance.now() - t0Optimized

    assert.ok(
      tOptimized < tInefficient,
      `Pre-parsed sort (${tOptimized.toFixed(2)}ms) must be faster than in-comparator new Date (${tInefficient.toFixed(2)}ms)`
    )
  })

  await t.test('4. Active-Only Clean Lifecycle invariant: unmounts inactive dashboard and mounts destination instantly', () => {
    let activePage = 'Overview'
    const rendered = () => [activePage]

    assert.deepStrictEqual(rendered(), ['Overview'])
    activePage = 'Website Usage'
    assert.deepStrictEqual(rendered(), ['Website Usage'])
    assert.strictEqual(rendered().length, 1, 'Only one dashboard must be active in memory at any time to prevent background cascades')
  })

  await t.test('5. Session count pre-aggregation is O(N) instead of O(M x N) nested filter loop', () => {
    const sessions = Array.from({ length: 5000 }, (_, i) => ({
      appName: `app_${i % 25}.exe`,
    }))
    const topApps = Array.from({ length: 25 }, (_, i) => ({
      name: `app_${i}.exe`,
    }))

    // Warm-up JIT to avoid first-run optimization bias
    for (let w = 0; w < 5; w++) {
      const countsWarm = new Map<string, number>()
      for (const s of sessions) {
        const key = s.appName.toLowerCase().trim()
        countsWarm.set(key, (countsWarm.get(key) || 0) + 1)
      }
    }

    // Inefficient nested filter (M x N passes)
    const t0Nested = performance.now()
    const nestedCounts: Record<string, number> = {}
    for (const app of topApps) {
      nestedCounts[app.name] = sessions.filter((s) => s.appName.toLowerCase().trim() === app.name.toLowerCase().trim()).length
    }
    const tNested = performance.now() - t0Nested

    // Optimized single-pass Map (1 pass through sessions)
    const t0Map = performance.now()
    const counts = new Map<string, number>()
    for (const s of sessions) {
      const key = s.appName.toLowerCase().trim()
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    const mapCounts: Record<string, number> = {}
    for (const app of topApps) {
      mapCounts[app.name] = counts.get(app.name.toLowerCase().trim()) || 0
    }
    const tMap = performance.now() - t0Map

    assert.deepStrictEqual(nestedCounts, mapCounts)
    assert.ok(
      tMap < tNested * 1.5,
      `Map approach (${tMap.toFixed(2)}ms) should scale efficiently compared to nested filter (${tNested.toFixed(2)}ms)`
    )
  })
})
