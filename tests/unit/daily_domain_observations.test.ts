import { describe, it, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/IndexedDbStorageAdapter'
import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import { dataModeService } from '../../src/core/services/dataModeService'
import type { DailyDomainObservationInput, BrowserFamily } from '../../src/core/models/aggregate.model'

describe('Daily Unique Domain Observations Suite (Phase 2 DB-01 / DB-02)', () => {
  beforeEach(async () => {
    dataModeService.setMode('real')
    indexedDbStorageAdapter.resetMemoryStore()
    indexedDbStorageAdapter.resetDemoMemoryStore()
  })

  after(() => {
    dataModeService.setMode('demo')
    indexedDbStorageAdapter.resetDemoMemoryStore()
  })

  it('1. Successfully records unique domain observations across all 4 approved browser families', async () => {
    const families: BrowserFamily[] = ['chrome', 'firefox', 'edge', 'brave']
    const cycleDate = '2026-11-11'

    for (const bf of families) {
      const input: DailyDomainObservationInput = {
        cycleDate,
        browserFamily: bf,
        domain: 'github.com',
      }
      const obs = await indexedDbStorageAdapter.recordDomainObservation(input)

      assert.equal(obs.id, `${cycleDate}:${bf}:github.com`, 'ID must be composite natural key')
      assert.equal(obs.cycleDate, cycleDate)
      assert.equal(obs.browserFamily, bf)
      assert.equal(obs.domain, 'github.com')
      assert.ok(obs.createdAt, 'createdAt must be defined')
      assert.ok(obs.updatedAt, 'updatedAt must be defined')
      assert.equal(obs.createdAt, obs.updatedAt, 'Initial record must have matching timestamps')
    }

    const all = await indexedDbStorageAdapter.getDailyDomainObservations(cycleDate)
    assert.equal(all.length, 4, 'Should have 4 observations for 4 browser families')
  })

  it('2. Idempotence: repeated observations for the same (cycleDate, browserFamily, domain) preserve createdAt and refresh updatedAt', async () => {
    const input: DailyDomainObservationInput = {
      cycleDate: '2026-11-11',
      browserFamily: 'chrome',
      domain: 'wikipedia.org',
    }

    const first = await indexedDbStorageAdapter.recordDomainObservation(input)
    const initialCreatedAt = first.createdAt
    const initialUpdatedAt = first.updatedAt

    // Introduce small artificial delay
    await new Promise((resolve) => setTimeout(resolve, 15))

    const second = await indexedDbStorageAdapter.recordDomainObservation(input)

    assert.equal(second.id, first.id)
    assert.equal(second.createdAt, initialCreatedAt, 'createdAt must remain unchanged')
    assert.ok(new Date(second.updatedAt).getTime() >= new Date(initialUpdatedAt).getTime(), 'updatedAt must be updated')

    const list = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-11', 'chrome')
    assert.equal(list.length, 1, 'Idempotent observation must not create duplicate records')
  })

  it('3. Rejects invalid or out-of-range cycle dates', async () => {
    const invalidDates = ['2026/11/11', '11-11-2026', 'today', '2026-13-01', '2026-00-10', '2026-11-35', '']

    for (const badDate of invalidDates) {
      await assert.rejects(
        async () => {
          await indexedDbStorageAdapter.recordDomainObservation({
            cycleDate: badDate,
            browserFamily: 'chrome',
            domain: 'example.com',
          })
        },
        /Invalid cycleDate|Out of range cycleDate/,
        `Should reject invalid cycleDate: ${badDate}`
      )
    }
  })

  it('4. Rejects invalid or unapproved browser families', async () => {
    const invalidFamilies = ['safari', 'opera', 'chromium', 'unknown', '']

    for (const badBf of invalidFamilies) {
      await assert.rejects(
        async () => {
          await indexedDbStorageAdapter.recordDomainObservation({
            cycleDate: '2026-11-11',
            browserFamily: badBf as BrowserFamily,
            domain: 'example.com',
          })
        },
        /Invalid browserFamily/,
        `Should reject invalid browser family: ${badBf}`
      )
    }
  })

  it('5. Rejects raw URLs, paths, query strings, ports, IPs, and internal hosts', async () => {
    const prohibitedDomains = [
      'https://github.com',
      'http://github.com',
      'github.com/profile',
      'github.com?tab=repositories',
      'github.com#heading',
      'github.com:8080',
      'user:password@github.com',
      'localhost',
      'my-app.localhost',
      'router.local',
      'server.internal',
      '127.0.0.1',
      '192.168.1.1',
      'github..com',
      '.github.com',
      'github.com.',
      'just-a-name-no-dot',
      '',
      '   ',
    ]

    for (const badDomain of prohibitedDomains) {
      await assert.rejects(
        async () => {
          await indexedDbStorageAdapter.recordDomainObservation({
            cycleDate: '2026-11-11',
            browserFamily: 'chrome',
            domain: badDomain,
          })
        },
        /Domain/,
        `Should reject prohibited/non-normalized domain: ${badDomain}`
      )
    }
  })

  it('6. Normalizes valid domains by trimming and lowercasing', async () => {
    const input: DailyDomainObservationInput = {
      cycleDate: '2026-11-11',
      browserFamily: 'chrome',
      domain: '  SubDomain.Example.Co.UK  ',
    }

    const obs = await indexedDbStorageAdapter.recordDomainObservation(input)
    assert.equal(obs.domain, 'subdomain.example.co.uk', 'Must be trimmed and lowercased')
    assert.equal(obs.id, '2026-11-11:chrome:subdomain.example.co.uk')
  })

  it('7. Multi-browser independence: same domain on multiple browsers produces distinct records', async () => {
    const cycleDate = '2026-11-11'
    const domain = 'developer.mozilla.org'

    const chromeObs = await indexedDbStorageAdapter.recordDomainObservation({
      cycleDate,
      browserFamily: 'chrome',
      domain,
    })

    const firefoxObs = await indexedDbStorageAdapter.recordDomainObservation({
      cycleDate,
      browserFamily: 'firefox',
      domain,
    })

    assert.notEqual(chromeObs.id, firefoxObs.id)
    assert.equal(chromeObs.browserFamily, 'chrome')
    assert.equal(firefoxObs.browserFamily, 'firefox')

    const chromeList = await indexedDbStorageAdapter.getDailyDomainObservations(cycleDate, 'chrome')
    assert.equal(chromeList.length, 1)
    assert.equal(chromeList[0].browserFamily, 'chrome')

    const firefoxList = await indexedDbStorageAdapter.getDailyDomainObservations(cycleDate, 'firefox')
    assert.equal(firefoxList.length, 1)
    assert.equal(firefoxList[0].browserFamily, 'firefox')

    const allList = await indexedDbStorageAdapter.getDailyDomainObservations(cycleDate)
    assert.equal(allList.length, 2)
  })

  it('8. 90-day retention pruning: hard deletes strictly where cycleDate < cutoffCycleDate', async () => {
    // Insert observations across dates
    await indexedDbStorageAdapter.recordDomainObservation({ cycleDate: '2026-08-01', browserFamily: 'chrome', domain: 'alpha.com' })
    await indexedDbStorageAdapter.recordDomainObservation({ cycleDate: '2026-08-15', browserFamily: 'firefox', domain: 'beta.com' })
    await indexedDbStorageAdapter.recordDomainObservation({ cycleDate: '2026-09-01', browserFamily: 'edge', domain: 'gamma.com' })
    await indexedDbStorageAdapter.recordDomainObservation({ cycleDate: '2026-11-11', browserFamily: 'chrome', domain: 'delta.com' })

    // Prune records older than 2026-09-01
    const prunedCount = await indexedDbStorageAdapter.pruneDailyDomainObservations('2026-09-01')
    assert.equal(prunedCount, 2, 'Exactly 2 records before 2026-09-01 should be pruned')

    // Records on or after cutoff must remain intact
    const aug01 = await indexedDbStorageAdapter.getDailyDomainObservations('2026-08-01')
    assert.equal(aug01.length, 0, '2026-08-01 must be deleted')

    const aug15 = await indexedDbStorageAdapter.getDailyDomainObservations('2026-08-15')
    assert.equal(aug15.length, 0, '2026-08-15 must be deleted')

    const sep01 = await indexedDbStorageAdapter.getDailyDomainObservations('2026-09-01')
    assert.equal(sep01.length, 1, '2026-09-01 must be preserved')

    const nov11 = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-11')
    assert.equal(nov11.length, 1, '2026-11-11 must be preserved')
  })

  it('9. User data deletion: covers daily_domain_observations for specific cycle date or full wipe', async () => {
    await indexedDbStorageAdapter.recordDomainObservation({ cycleDate: '2026-11-10', browserFamily: 'chrome', domain: 'alpha.com' })
    await indexedDbStorageAdapter.recordDomainObservation({ cycleDate: '2026-11-11', browserFamily: 'chrome', domain: 'beta.com' })
    await indexedDbStorageAdapter.recordDomainObservation({ cycleDate: '2026-11-11', browserFamily: 'firefox', domain: 'gamma.com' })

    // Delete single date
    const deletedDateCount = await indexedDbStorageAdapter.deleteDailyDomainObservations('2026-11-10')
    assert.equal(deletedDateCount, 1)

    const remNov10 = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-10')
    assert.equal(remNov10.length, 0)

    const remNov11 = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-11')
    assert.equal(remNov11.length, 2)

    // Delete all
    const deletedAllCount = await indexedDbStorageAdapter.deleteDailyDomainObservations()
    assert.equal(deletedAllCount, 2)

    const remAfterAll = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-11')
    assert.equal(remAfterAll.length, 0)
  })

  it('10. Strict privacy invariants: ZERO duration, ZERO intervals, and no sync tombstones', async () => {
    const obs = await indexedDbStorageAdapter.recordDomainObservation({
      cycleDate: '2026-11-11',
      browserFamily: 'chrome',
      domain: 'security.org',
    })

    const keys = Object.keys(obs)
    assert.deepEqual(
      keys.sort(),
      ['browserFamily', 'createdAt', 'cycleDate', 'domain', 'id', 'updatedAt'].sort(),
      'Entity must only contain confirmed identity and audit fields'
    )

    // Verification of strictly forbidden fields
    assert.equal((obs as Record<string, unknown>).durationSeconds, undefined)
    assert.equal((obs as Record<string, unknown>).totalSeconds, undefined)
    assert.equal((obs as Record<string, unknown>).firstObservedAt, undefined)
    assert.equal((obs as Record<string, unknown>).lastObservedAt, undefined)
    assert.equal((obs as Record<string, unknown>).sessionId, undefined)
    assert.equal((obs as Record<string, unknown>).url, undefined)
    assert.equal((obs as Record<string, unknown>).syncStatus, undefined)

    // Confirm local-only sync behavior
    const pendingSync = await indexedDbStorageAdapter.getPendingSync('daily_domain_observations')
    assert.equal(pendingSync.length, 0, 'daily_domain_observations must never enter sync queue')

    const purged = await indexedDbStorageAdapter.purgeAcknowledgedTombstones('daily_domain_observations', '2099-01-01T00:00:00Z')
    assert.equal(purged, 0, 'No tombstones for local-only domain observations')
  })

  it('11. Demonstration mode isolation: observations in demo mode do not leak into real store', async () => {
    // In real mode: record an observation
    await indexedDbStorageAdapter.recordDomainObservation({
      cycleDate: '2026-11-11',
      browserFamily: 'chrome',
      domain: 'real-work.com',
    })

    // Switch to demo mode
    dataModeService.setMode('demo')

    // In demo mode: real observation must NOT be visible
    const demoListInitial = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-11')
    assert.equal(demoListInitial.some((x) => x.domain === 'real-work.com'), false, 'Real observations must not be visible in demo mode')

    // Record observation in demo mode
    await indexedDbStorageAdapter.recordDomainObservation({
      cycleDate: '2026-11-11',
      browserFamily: 'chrome',
      domain: 'demo-sample.com',
    })

    const demoListAfter = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-11')
    assert.equal(demoListAfter.some((x) => x.domain === 'demo-sample.com'), true)
    assert.equal(demoListAfter.some((x) => x.domain === 'real-work.com'), false)

    // Switch back to real mode
    dataModeService.setMode('real')

    // In real mode: demo observation must NOT exist; real observation must remain
    const realList = await indexedDbStorageAdapter.getDailyDomainObservations('2026-11-11')
    assert.equal(realList.length, 1)
    assert.equal(realList[0].domain, 'real-work.com')
  })

  it('12. Universal storageAdapter proxy correctly routes observation methods', async () => {
    const obs = await storageAdapter.recordDomainObservation({
      cycleDate: '2026-11-11',
      browserFamily: 'edge',
      domain: 'microsoft.com',
    })

    assert.equal(obs.domain, 'microsoft.com')
    assert.equal(obs.browserFamily, 'edge')

    const retrieved = await storageAdapter.getDailyDomainObservations('2026-11-11', 'edge')
    assert.equal(retrieved.length, 1)
    assert.equal(retrieved[0].domain, 'microsoft.com')

    const pruned = await storageAdapter.pruneDailyDomainObservations('2026-11-10')
    assert.equal(pruned, 0)

    const deleted = await storageAdapter.deleteDailyDomainObservations('2026-11-11')
    assert.equal(deleted, 1)
  })
})

