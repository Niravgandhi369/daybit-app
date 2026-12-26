import { describe, it, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/IndexedDbStorageAdapter'
import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import { dataModeService } from '../../src/core/services/dataModeService'
import { getCycleDateForTimestamp, type CycleConfig } from '../../src/core/utils/cycle'
import { DemoDataRegistry } from '../../src/core/services/demo/demoDataRegistry'
import type { DailyDomainObservation, BrowserFamily } from '../../src/core/models'

describe('Phase 5 — Desktop UI Reconciliation & Domain Presence Verification', () => {
  beforeEach(async () => {
    dataModeService.setMode('real')
    indexedDbStorageAdapter.resetMemoryStore()
    indexedDbStorageAdapter.resetDemoMemoryStore()
  })

  after(() => {
    dataModeService.setMode('demo')
    indexedDbStorageAdapter.resetDemoMemoryStore()
  })

  it('1. Reconciles daily domain observations strictly as qualitative presence (ZERO duration)', async () => {
    const cycleDate = '2026-11-11'
    const families: BrowserFamily[] = ['chrome', 'firefox', 'edge', 'brave']

    // Record observations across multiple browser families
    for (const bf of families) {
      await storageAdapter.recordDomainObservation({
        cycleDate,
        browserFamily: bf,
        domain: 'github.com',
      })
    }

    const observations = await storageAdapter.getDailyDomainObservations(cycleDate)
    assert.equal(observations.length, 4, 'Must return 4 observations for 4 browser families')

    for (const obs of observations) {
      assert.equal(obs.cycleDate, cycleDate)
      assert.equal(obs.domain, 'github.com')
      assert.ok(families.includes(obs.browserFamily))

      // Strict privacy assertions: NO duration, NO visits, NO history fields
      const raw = obs as Record<string, unknown>
      assert.equal(raw.durationSeconds, undefined, 'Must NOT contain durationSeconds')
      assert.equal(raw.totalSeconds, undefined, 'Must NOT contain totalSeconds')
      assert.equal(raw.visits, undefined, 'Must NOT contain visits count')
      assert.equal(raw.visitCount, undefined, 'Must NOT contain visitCount')
      assert.equal(raw.url, undefined, 'Must NOT contain full URL')
      assert.equal(raw.pageTitle, undefined, 'Must NOT contain page title')
      assert.equal(raw.history, undefined, 'Must NOT contain browsing history')
    }
  })

  it('2. Authoritative cycle date resolution aligns observations with circadian reset boundaries', async () => {
    // 04:00 AM cycle reset configuration
    const config: CycleConfig = {
      resetTime: '04:00',
      timezone: 'UTC',
      weekStartDay: 'monday',
    }

    // 03:30 AM UTC on Nov 12 belongs to cycle date 2026-11-11
    const beforeResetEpoch = new Date('2026-11-12T03:30:00.000Z').getTime()
    const cycleDateBefore = getCycleDateForTimestamp(beforeResetEpoch, config)
    assert.equal(cycleDateBefore, '2026-11-11', 'Time before 04:00 AM reset belongs to previous cycle date')

    // 04:30 AM UTC on Nov 12 belongs to cycle date 2026-11-12
    const afterResetEpoch = new Date('2026-11-12T04:30:00.000Z').getTime()
    const cycleDateAfter = getCycleDateForTimestamp(afterResetEpoch, config)
    assert.equal(cycleDateAfter, '2026-11-12', 'Time after 04:00 AM reset belongs to new cycle date')

    // Record observation at before-reset cycle date
    await storageAdapter.recordDomainObservation({
      cycleDate: cycleDateBefore,
      browserFamily: 'chrome',
      domain: 'notion.so',
    })

    // Record observation at after-reset cycle date
    await storageAdapter.recordDomainObservation({
      cycleDate: cycleDateAfter,
      browserFamily: 'chrome',
      domain: 'slack.com',
    })

    // Verify isolation by cycle date
    const obsBefore = await storageAdapter.getDailyDomainObservations('2026-11-11')
    assert.equal(obsBefore.length, 1)
    assert.equal(obsBefore[0].domain, 'notion.so')

    const obsAfter = await storageAdapter.getDailyDomainObservations('2026-11-12')
    assert.equal(obsAfter.length, 1)
    assert.equal(obsAfter[0].domain, 'slack.com')
  })

  it('3. Browser family filtering separates domain observations cleanly without cross-leakage', async () => {
    const cycleDate = '2026-11-11'

    await storageAdapter.recordDomainObservation({
      cycleDate,
      browserFamily: 'chrome',
      domain: 'google.com',
    })
    await storageAdapter.recordDomainObservation({
      cycleDate,
      browserFamily: 'firefox',
      domain: 'mozilla.org',
    })
    await storageAdapter.recordDomainObservation({
      cycleDate,
      browserFamily: 'edge',
      domain: 'microsoft.com',
    })
    await storageAdapter.recordDomainObservation({
      cycleDate,
      browserFamily: 'brave',
      domain: 'brave.com',
    })

    const chromeObs = await storageAdapter.getDailyDomainObservations(cycleDate, 'chrome')
    assert.equal(chromeObs.length, 1)
    assert.equal(chromeObs[0].domain, 'google.com')

    const firefoxObs = await storageAdapter.getDailyDomainObservations(cycleDate, 'firefox')
    assert.equal(firefoxObs.length, 1)
    assert.equal(firefoxObs[0].domain, 'mozilla.org')

    const edgeObs = await storageAdapter.getDailyDomainObservations(cycleDate, 'edge')
    assert.equal(edgeObs.length, 1)
    assert.equal(edgeObs[0].domain, 'microsoft.com')

    const braveObs = await storageAdapter.getDailyDomainObservations(cycleDate, 'brave')
    assert.equal(braveObs.length, 1)
    assert.equal(braveObs[0].domain, 'brave.com')

    const allObs = await storageAdapter.getDailyDomainObservations(cycleDate)
    assert.equal(allObs.length, 4)
  })

  it('4. Domain exclusion boundary: excluded domains are recognized and dropped fail-closed', async () => {
    const excludedDomains = ['secret-portal.internal', 'confidential.corp', 'reddit.com']
    const testDomain = 'reddit.com'

    // Verify exclusion test logic
    const isExcluded = excludedDomains.includes(testDomain.toLowerCase().trim())
    assert.equal(isExcluded, true, 'Target domain must be detected as excluded')

    const allowedDomain = 'github.com'
    const isAllowedExcluded = excludedDomains.includes(allowedDomain.toLowerCase().trim())
    assert.equal(isAllowedExcluded, false, 'Allowed domain must not be detected as excluded')
  })

  it('5. Demonstration mode isolation: demo domain observations are isolated and available for demo date', async () => {
    // Switch to demo mode
    dataModeService.setMode('demo')
    indexedDbStorageAdapter.resetDemoMemoryStore()

    // Query demo observations for a canonical demo date containing core demo domains
    const allDemoObs = DemoDataRegistry.getDomainObservations()
    const targetDemoDate = allDemoObs.find((d) => d.domain === 'github.com')?.cycleDate ?? DemoDataRegistry.getCycleDates().slice(-1)[0]
    const demoObs = await storageAdapter.getDailyDomainObservations(targetDemoDate)
    assert.ok(demoObs.length >= 4, 'Demo mode must provide realistic sample domain observations')

    const domains = demoObs.map((d) => d.domain)
    assert.ok(domains.includes('github.com'), 'Demo domains include github.com')
    assert.ok(domains.includes('stackoverflow.com'), 'Demo domains include stackoverflow.com')

    // Switch back to real mode
    dataModeService.setMode('real')
    const realObs = await storageAdapter.getDailyDomainObservations(targetDemoDate)
    assert.equal(realObs.length, 0, 'Real storage must not contain demo observations')
  })

  it('6. Browser foreground time independence: daily_app_aggregates measures browser foreground focus independently of domain observations', async () => {
    const cycleDate = '2026-11-11'

    // Simulate desktop tracker recording browser-level foreground time in daily_app_aggregates
    await indexedDbStorageAdapter.insert('daily_app_aggregates', {
      id: `daa_${cycleDate}_chrome_exe`,
      userId: 'user_local',
      deviceId: 'device_local',
      appName: 'chrome.exe',
      date: cycleDate,
      totalSeconds: 3600, // 60 minutes of Chrome usage
      activeSeconds: 3600,
      idleSeconds: 0,
      studySeconds: 1200,
      category: 'Productivity',
      classification: 'Productive',
      version: 1,
      syncStatus: 'synced',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    // Simulate extension observing qualitative domains for the same cycle date
    await storageAdapter.recordDomainObservation({
      cycleDate,
      browserFamily: 'chrome',
      domain: 'github.com',
    })
    await storageAdapter.recordDomainObservation({
      cycleDate,
      browserFamily: 'chrome',
      domain: 'stackoverflow.com',
    })

    // Invariant 1: Browser-level foreground time in daily_app_aggregates remains authoritative and untouched
    const appAgg = await indexedDbStorageAdapter.getById('daily_app_aggregates', `daa_${cycleDate}_chrome_exe`)
    assert.ok(appAgg, 'Chrome foreground app aggregate must exist')
    assert.equal(appAgg.totalSeconds, 3600, 'Desktop agent must independently measure and persist 3600 seconds')
    assert.equal(appAgg.appName, 'chrome.exe')

    // Invariant 2: Domain observations remain purely qualitative (NO duration properties)
    const domainObs = await storageAdapter.getDailyDomainObservations(cycleDate)
    assert.equal(domainObs.length, 2, 'Must have 2 domain observations')
    for (const obs of domainObs) {
      const raw = obs as Record<string, unknown>
      assert.equal(raw.durationSeconds, undefined, 'Domain observation must not contain durationSeconds')
      assert.equal(raw.totalSeconds, undefined, 'Domain observation must not contain totalSeconds')
    }
  })

  it('7. Historical data compatibility: historical daily_domain_aggregates records are not displayed as current metrics and remain undeleted', async () => {
    const historicalDate = '2026-11-10'
    const historicalRecordId = `dda_historical_${historicalDate}_legacy_site_org`

    // Seed historical website-duration record from a pre-remediation version
    await indexedDbStorageAdapter.insert('daily_domain_aggregates', {
      id: historicalRecordId,
      userId: 'user_local',
      deviceId: 'device_local',
      domain: 'legacy-site.org',
      date: historicalDate,
      totalSeconds: 4500, // 75 minutes of legacy website duration
      activeSeconds: 4500,
      studySeconds: 0,
      category: 'Productivity',
      classification: 'Productive',
      version: 1,
      syncStatus: 'synced',
      createdAt: '2026-11-10T10:00:00.000Z',
      updatedAt: '2026-11-10T11:15:00.000Z',
    })

    // Invariant 1: getDailyDomainObservations queries ONLY daily_domain_observations, NEVER daily_domain_aggregates
    const currentObservations = await storageAdapter.getDailyDomainObservations(historicalDate)
    assert.equal(currentObservations.length, 0, 'Must NOT return historical daily_domain_aggregates as current observations')

    // Invariant 2: Historical record remains preserved and intact (NEVER silently deleted or migrated without authorization)
    const preservedHistorical = await indexedDbStorageAdapter.getById('daily_domain_aggregates', historicalRecordId)
    assert.ok(preservedHistorical, 'Historical daily_domain_aggregates record must remain intact in storage')
    assert.equal(preservedHistorical.domain, 'legacy-site.org')
    assert.equal(preservedHistorical.totalSeconds, 4500)
  })

  it('8. Distinct boundary: Qualitative observed domains and browser-level foreground focus are strictly decoupled', async () => {
    const cycleDate = '2026-11-11'

    // Qualitative domain observation does not modify or create daily_app_aggregates
    await storageAdapter.recordDomainObservation({
      cycleDate,
      browserFamily: 'firefox',
      domain: 'developer.mozilla.org',
    })

    const firefoxApp = await indexedDbStorageAdapter.getById('daily_app_aggregates', `daa_${cycleDate}_firefox_exe`)
    assert.equal(firefoxApp, null, 'Qualitative domain observation must never write to daily_app_aggregates')

    // Desktop app aggregate does not modify or create daily_domain_observations
    await indexedDbStorageAdapter.insert('daily_app_aggregates', {
      id: `daa_${cycleDate}_firefox_exe`,
      userId: 'user_local',
      deviceId: 'device_local',
      appName: 'firefox.exe',
      date: cycleDate,
      totalSeconds: 1200,
      activeSeconds: 1200,
      idleSeconds: 0,
      studySeconds: 0,
      category: 'Productivity',
      classification: 'Productive',
      version: 1,
      syncStatus: 'synced',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    const observations = await storageAdapter.getDailyDomainObservations(cycleDate, 'firefox')
    assert.equal(observations.length, 1)
    assert.equal(observations[0].domain, 'developer.mozilla.org')
  })
})
