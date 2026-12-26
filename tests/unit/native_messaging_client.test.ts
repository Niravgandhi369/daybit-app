import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  NativeMessagingClient,
  nativeMessagingClient,
  DAYBIT_HOST_NAME,
  DAYBIT_CYCLE_CACHE_KEY,
  type NativeHostRequest,
  type NativeHostResponse,
} from '../../src/extension/background/nativeClient'
import { browserStorage, detectBrowserType, resolveBrowserType } from '../../src/extension/common/browserApi'
import { extensionStorageManager } from '../../src/extension/background/storage'

describe('Stage 1 Phase 4: Browser Extension Native Messaging Client', () => {
  let nativeMessagesSent: Array<{ host: string; message: any }> = []
  let mockNativeResponse: (msg: any) => NativeHostResponse = (msg) => ({
    status: 'recorded',
    cycleDate: '2026-11-11',
    browserFamily: msg.browserFamily || 'chrome',
    domain: msg.domain,
  })

  beforeEach(async () => {
    nativeMessagesSent = []
    await nativeMessagingClient.flushCache()

    // Configure test storage settings: consent granted
    await extensionStorageManager.updateSettings({
      websiteConsent: 'granted',
      websiteTrackingEnabled: true,
      isPaused: false,
      excludedDomains: ['internal-secret.com'],
    })

    // Install mock sendNativeMessage hook
    ;(globalThis as any).__mockSendNativeMessage = async (host: string, message: any) => {
      nativeMessagesSent.push({ host, message })
      return mockNativeResponse(message)
    }
  })

  afterEach(async () => {
    delete (globalThis as any).__mockSendNativeMessage
    await nativeMessagingClient.flushCache()
  })

  it('1. Affirmative observation sends native message and caches domain in memory & session storage', async () => {
    const res = await nativeMessagingClient.observeDomain('github.com', 'chrome')

    assert.ok(res, 'Response must be defined')
    assert.equal(res.status, 'recorded')
    assert.equal(res.domain, 'github.com')
    assert.equal(res.cycleDate, '2026-11-11')

    // Exactly 1 IPC sent to daybit-host
    assert.equal(nativeMessagesSent.length, 1)
    assert.equal(nativeMessagesSent[0].host, DAYBIT_HOST_NAME)
    assert.deepEqual(JSON.parse(JSON.stringify(nativeMessagesSent[0].message)), {
      version: 1,
      domain: 'github.com',
      browserFamily: 'chrome',
    })

    // Cached in-memory
    assert.deepEqual(nativeMessagingClient.getCachedDomains(), ['github.com'])
    assert.equal(nativeMessagingClient.getCachedCycleDate(), '2026-11-11')

    // Persisted in session storage
    const sessionData = await browserStorage.session.get(DAYBIT_CYCLE_CACHE_KEY)
    assert.ok(sessionData[DAYBIT_CYCLE_CACHE_KEY], 'Session cache must exist')
    const cache = sessionData[DAYBIT_CYCLE_CACHE_KEY] as any
    assert.equal(cache.cycleDate, '2026-11-11')
    assert.deepEqual(cache.domains, ['github.com'])
  })

  it('2. Multi-tier deduplication suppresses subsequent navigations to same domain (Zero IPC / AUD-01)', async () => {
    // First observation: triggers IPC
    const res1 = await nativeMessagingClient.observeDomain('slack.com', 'chrome')
    assert.equal(res1?.status, 'recorded')
    assert.equal(nativeMessagesSent.length, 1)

    // Repeated navigations (50 times): all served from in-memory cache without IPC
    for (let i = 0; i < 50; i++) {
      const res = await nativeMessagingClient.observeDomain('slack.com', 'chrome')
      assert.equal(res?.status, 'already_recorded')
    }

    // Still exactly 1 IPC sent to native host!
    assert.equal(nativeMessagesSent.length, 1, '50 repeated navigations must produce ZERO additional IPC calls')
  })

  it('3. Rehydration from browserStorage.session survives service worker suspensions', async () => {
    // Pre-populate session storage as if set during a prior worker run
    await browserStorage.session.set({
      [DAYBIT_CYCLE_CACHE_KEY]: {
        cycleDate: '2026-11-11',
        browserFamily: 'firefox',
        domains: ['mozilla.org', 'wikipedia.org'],
      },
    })

    // Instantiate fresh client without in-memory state
    const freshClient = new (NativeMessagingClient as any)()
    assert.deepEqual(freshClient.getCachedDomains(), [])

    // Rehydrate
    await freshClient.ensureRehydrated()
    assert.deepEqual(freshClient.getCachedDomains().sort(), ['mozilla.org', 'wikipedia.org'].sort())
    assert.equal(freshClient.getCachedCycleDate(), '2026-11-11')

    // Navigation to already cached domain requires zero IPC
    const res = await freshClient.observeDomain('mozilla.org', 'firefox')
    assert.equal(res?.status, 'already_recorded')
    assert.equal(nativeMessagesSent.length, 0)
  })

  it('4. Concurrent in-flight tab requests for the same domain coalesce into single IPC', async () => {
    // Simulate slight host latency
    mockNativeResponse = (msg) => ({
      status: 'recorded',
      cycleDate: '2026-11-11',
      browserFamily: msg.browserFamily || 'chrome',
      domain: msg.domain,
    })

    // Fire 5 concurrent observation calls simultaneously
    const promises = [
      nativeMessagingClient.observeDomain('docs.github.com', 'chrome'),
      nativeMessagingClient.observeDomain('docs.github.com', 'chrome'),
      nativeMessagingClient.observeDomain('docs.github.com', 'chrome'),
      nativeMessagingClient.observeDomain('docs.github.com', 'chrome'),
      nativeMessagingClient.observeDomain('docs.github.com', 'chrome'),
    ]

    const results = await Promise.all(promises)
    for (const r of results) {
      assert.ok(r)
      assert.equal(r.status, 'recorded')
    }

    // Only 1 IPC was fired for the coalesced in-flight domain
    assert.equal(nativeMessagesSent.length, 1)
  })

  it('5. Conditional Cache Write Invariant: background_suppressed is NEVER cached (§4.3.2)', async () => {
    mockNativeResponse = () => ({
      status: 'background_suppressed',
    })

    const res = await nativeMessagingClient.observeDomain('reddit.com', 'chrome')
    assert.equal(res?.status, 'background_suppressed')

    // Must NOT be in memory
    assert.equal(nativeMessagingClient.getCachedDomains().includes('reddit.com'), false)

    // Must NOT be in session storage
    const sessionData = await browserStorage.session.get(DAYBIT_CYCLE_CACHE_KEY)
    const cache = sessionData[DAYBIT_CYCLE_CACHE_KEY] as any
    assert.ok(!cache || !cache.domains.includes('reddit.com'))

    // Subsequent genuine visit when in foreground is allowed to retry IPC
    mockNativeResponse = (msg) => ({
      status: 'recorded',
      cycleDate: '2026-11-11',
      domain: msg.domain,
    })

    const retryRes = await nativeMessagingClient.observeDomain('reddit.com', 'chrome')
    assert.equal(retryRes?.status, 'recorded')
    assert.equal(nativeMessagesSent.length, 2, 'Should have issued second IPC after suppression')
  })

  it('6. Conditional Cache Write Invariant: busy_deferred and errors are NEVER cached', async () => {
    mockNativeResponse = () => ({
      status: 'busy_deferred',
      error: 'SQLite lock contention exceeded 5000ms',
    })

    const res = await nativeMessagingClient.observeDomain('stackoverflow.com', 'chrome')
    assert.equal(res?.status, 'busy_deferred')

    assert.equal(nativeMessagingClient.getCachedDomains().includes('stackoverflow.com'), false)
  })

  it('7. No Historical Buffering Invariant: dropped fail-closed when host unavailable (§4.3.3)', async () => {
    // Simulate host disconnection / binary missing
    ;(globalThis as any).__mockSendNativeMessage = async () => {
      throw new Error('Specified native messaging host not found')
    }

    const res = await nativeMessagingClient.observeDomain('example.com', 'chrome')
    assert.equal(res?.status, 'error')
    assert.ok(res.message?.includes('not found'))

    // Never buffered in memory or session storage
    assert.equal(nativeMessagingClient.getCachedDomains().includes('example.com'), false)
  })

  it('8. Circadian cycle date rollover flushes cache atomically', async () => {
    // Observe domain on Day 1
    mockNativeResponse = (msg) => ({
      status: 'recorded',
      cycleDate: '2026-11-11',
      domain: msg.domain,
    })
    await nativeMessagingClient.observeDomain('day1site.com', 'chrome')
    assert.deepEqual(nativeMessagingClient.getCachedDomains(), ['day1site.com'])
    assert.equal(nativeMessagingClient.getCachedCycleDate(), '2026-11-11')

    // Observe domain on Day 2 (midnight cutoff crossed)
    mockNativeResponse = (msg) => ({
      status: 'recorded',
      cycleDate: '2026-11-12',
      domain: msg.domain,
    })
    await nativeMessagingClient.observeDomain('day2site.com', 'chrome')

    // Day 1 domains flushed; Day 2 domain present
    assert.deepEqual(nativeMessagingClient.getCachedDomains(), ['day2site.com'])
    assert.equal(nativeMessagingClient.getCachedCycleDate(), '2026-11-12')
  })

  it('9. Fail-closed consent enforcement: revoked consent prevents IPC', async () => {
    await extensionStorageManager.updateSettings({
      websiteConsent: 'revoked',
      websiteTrackingEnabled: false,
    })

    const res = await nativeMessagingClient.observeDomain('github.com', 'chrome')
    assert.equal(res?.status, 'rejected_consent')
    assert.equal(nativeMessagesSent.length, 0, 'Zero IPC must be sent when consent is revoked')
  })

  it('10. Paused tracking state prevents IPC', async () => {
    await extensionStorageManager.updateSettings({
      isPaused: true,
    })

    const res = await nativeMessagingClient.observeDomain('github.com', 'chrome')
    assert.equal(res?.status, 'rejected_consent')
    assert.equal(nativeMessagesSent.length, 0, 'Zero IPC must be sent when tracking is paused')
  })

  it('11. Excluded domains are filtered without IPC', async () => {
    const res = await nativeMessagingClient.observeDomain('internal-secret.com', 'chrome')
    assert.equal(res?.status, 'excluded')
    assert.equal(res?.domain, 'internal-secret.com')
    assert.equal(nativeMessagesSent.length, 0, 'Zero IPC must be sent for excluded domains')
  })

  it('12. Host ping verification succeeds', async () => {
    mockNativeResponse = () => ({
      status: 'pong',
      version: '1.0.0',
      host: 'app.daybit.desktop',
    })

    const res = await nativeMessagingClient.pingHost()
    assert.equal(res?.status, 'pong')
    assert.equal(res?.host, 'app.daybit.desktop')
    assert.equal(nativeMessagesSent[0].host, DAYBIT_HOST_NAME)
    assert.deepEqual(nativeMessagesSent[0].message, { type: 'ping' })
  })

  it('13. Cross-browser family compatibility (Edge, Firefox, Brave, Chrome)', async () => {
    const browsers: Array<'chrome' | 'firefox' | 'edge' | 'brave'> = ['chrome', 'firefox', 'edge', 'brave']

    for (const b of browsers) {
      await nativeMessagingClient.flushCache()
      await nativeMessagingClient.observeDomain(`site-${b}.com`, b)
      assert.equal(nativeMessagesSent[nativeMessagesSent.length - 1].message.browserFamily, b)
    }
  })

  it('14. Brave detection in MV3 Service Worker via navigator.userAgentData.brands (without navigator.brave)', async () => {
    const originalNavDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
          userAgentData: {
            brands: [
              { brand: 'Not/A)Brand', version: '8' },
              { brand: 'Chromium', version: '130' },
              { brand: 'Brave', version: '130' },
            ],
          },
        },
      })

      assert.equal(detectBrowserType(), 'brave')
      assert.equal(await resolveBrowserType(), 'brave')
      await nativeMessagingClient.flushCache()
      await nativeMessagingClient.observeDomain('brave-worker-brands.org')
      assert.equal(nativeMessagesSent[nativeMessagesSent.length - 1].message.browserFamily, 'brave')
    } finally {
      if (originalNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', originalNavDescriptor)
      }
    }
  })

  it('15. Brave detection in MV3 Service Worker via getHighEntropyValues fullVersionList', async () => {
    const originalNavDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
          userAgentData: {
            brands: [{ brand: 'Chromium', version: '130' }],
            async getHighEntropyValues() {
              return {
                brands: [{ brand: 'Chromium', version: '130' }],
                fullVersionList: [
                  { brand: 'Chromium', version: '130.0.0.0' },
                  { brand: 'Brave', version: '130.1.72.0' },
                ],
              }
            },
          },
        },
      })

      assert.equal(await resolveBrowserType(), 'brave')
      await nativeMessagingClient.flushCache()
      await nativeMessagingClient.observeDomain('brave-high-entropy.org')
      assert.equal(nativeMessagesSent[nativeMessagesSent.length - 1].message.browserFamily, 'brave')
    } finally {
      if (originalNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', originalNavDescriptor)
      }
    }
  })

  it('16. Async navigator.brave.isBrave() verification distinguishes Brave from Chrome cleanly', async () => {
    const originalNavDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
          brave: {
            async isBrave() {
              return true
            },
          },
        },
      })
      assert.equal(await resolveBrowserType(), 'brave')

      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
          brave: {
            async isBrave() {
              return false
            },
          },
        },
      })
      assert.equal(await resolveBrowserType(), 'chrome')
      assert.equal(detectBrowserType(), 'chrome')
    } finally {
      if (originalNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', originalNavDescriptor)
      }
    }
  })

  it('17. Website duration delta transmission correctly passes duration_delta_seconds', async () => {
    mockNativeResponse = (msg) => ({
      status: 'recorded',
      cycleDate: '2026-11-11',
      browserFamily: msg.browserFamily || 'chrome',
      domain: msg.domain,
      activeSeconds: 120,
      recordedDelta: msg.duration_delta_seconds,
    })

    const res = await nativeMessagingClient.recordWebsiteDuration({
      domain: 'github.com',
      durationDeltaSeconds: 60,
      browserFamily: 'chrome',
      sessionId: 'sess_123',
    })

    assert.ok(res)
    assert.equal(res.status, 'recorded')
    assert.equal(res.recordedDelta, 60)
    assert.equal(nativeMessagesSent.length, 1)
    assert.equal(nativeMessagesSent[0].message.duration_delta_seconds, 60)
    assert.equal(nativeMessagesSent[0].message.domain, 'github.com')
  })

  it('18. Duration delta handling for partially_capped, capped_unallocated, and busy_deferred contracts', async () => {
    // 1. partially_capped: commits partial delta, advances cache
    mockNativeResponse = (msg) => ({
      status: 'partially_capped',
      cycleDate: '2026-11-11',
      browserFamily: msg.browserFamily || 'chrome',
      domain: msg.domain,
      activeSeconds: 15,
      recordedDelta: 15,
      requestedDelta: msg.duration_delta_seconds,
    })

    const resPartial = await nativeMessagingClient.recordWebsiteDuration({
      domain: 'partial-cap.org',
      durationDeltaSeconds: 30,
      browserFamily: 'chrome',
    })
    assert.ok(resPartial)
    assert.equal(resPartial.status, 'partially_capped')
    assert.equal(resPartial.recordedDelta, 15)
    assert.equal(resPartial.requestedDelta, 30)
    assert.ok(nativeMessagingClient.getCachedDomains().includes('partial-cap.org'))

    // 2. capped_unallocated: 0 delta credited, domain still recognized
    mockNativeResponse = (msg) => ({
      status: 'capped_unallocated',
      cycleDate: '2026-11-11',
      browserFamily: msg.browserFamily || 'chrome',
      domain: msg.domain,
      activeSeconds: 50,
      recordedDelta: 0,
      requestedDelta: msg.duration_delta_seconds,
    })

    const resCapped = await nativeMessagingClient.recordWebsiteDuration({
      domain: 'capped-out.org',
      durationDeltaSeconds: 20,
      browserFamily: 'chrome',
    })
    assert.ok(resCapped)
    assert.equal(resCapped.status, 'capped_unallocated')
    assert.equal(resCapped.recordedDelta, 0)
    assert.ok(nativeMessagingClient.getCachedDomains().includes('capped-out.org'))

    // 3. busy_deferred: lock contention, domain is NOT cached so it naturally retries
    await nativeMessagingClient.flushCache()
    mockNativeResponse = (msg) => ({
      status: 'busy_deferred',
      recordedDelta: 0,
      requestedDelta: msg.duration_delta_seconds,
      error: 'SQLite lock contention exceeded 5000ms',
    })

    const resBusy = await nativeMessagingClient.recordWebsiteDuration({
      domain: 'contended-db.com',
      durationDeltaSeconds: 10,
      browserFamily: 'chrome',
    })
    assert.ok(resBusy)
    assert.equal(resBusy.status, 'busy_deferred')
    assert.equal(resBusy.recordedDelta, 0)
    assert.ok(!nativeMessagingClient.getCachedDomains().includes('contended-db.com'), 'busy_deferred must NOT be cached')
  })
})

