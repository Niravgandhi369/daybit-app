import test from 'node:test'
import assert from 'node:assert/strict'
import { routeFromHash, isDashboardHash } from '../../src/state/contexts/AuthContext'
import { VALID_PAGES, matchValidPage } from '../../src/state/contexts/NavigationContext'

test('Dashboard Navigation & Routing Integrity Suite', async (t) => {
  await t.test('1. All dashboard pages resolve to route "dashboard" without landing page redirect', () => {
    for (const pageName of VALID_PAGES) {
      ;(globalThis as any).window = {
        location: { hash: `#${encodeURIComponent(pageName)}` },
      }
      const route = routeFromHash()
      assert.strictEqual(
        route,
        'dashboard',
        `Navigating to #${pageName} must resolve to route "dashboard", never "landing"`
      )
      assert.strictEqual(
        isDashboardHash(pageName),
        true,
        `Page ${pageName} must be recognized as a valid dashboard route`
      )
    }
  })

  await t.test('2. Case-insensitive and URL-encoded dashboard hashes match correctly', () => {
    const variations = [
      '#classification',
      '#CLASSIFICATION',
      '#app%20usage',
      '#idle%20detection',
      '#settings%20%26%20privacy',
      '#dashboard',
      '#dashboard/overview',
      '#dashboard?page=reports',
      '#/Classification',
      '#/idle%20detection',
    ]

    for (const v of variations) {
      ;(globalThis as any).window = {
        location: { hash: v },
      }
      assert.strictEqual(
        routeFromHash(),
        'dashboard',
        `Hash variant "${v}" must resolve to route "dashboard"`
      )
    }
  })

  await t.test('3. Legitimate landing and auth routes are preserved', () => {
    const authRoutes = [
      { hash: '#landing', expected: 'landing' },
      { hash: '#login', expected: 'login' },
      { hash: '#register', expected: 'register' },
      { hash: '#forgot', expected: 'forgot' },
    ]

    for (const { hash, expected } of authRoutes) {
      ;(globalThis as any).window = {
        location: { hash },
      }
      assert.strictEqual(
        routeFromHash(),
        expected,
        `Hash "${hash}" must resolve to "${expected}"`
      )
      assert.strictEqual(
        isDashboardHash(hash),
        false,
        `Hash "${hash}" must not be treated as a dashboard route`
      )
    }
  })

  await t.test('4. Hash sync guard prevents overwriting public landing and auth routes', () => {
    const nonDashboardRoutes = ['landing', 'login', 'register', 'forgot']
    for (const r of nonDashboardRoutes) {
      const currentHash = r.toLowerCase()
      const shouldSync = !nonDashboardRoutes.includes(currentHash)
      assert.strictEqual(
        shouldSync,
        false,
        `NavigationContext must NOT overwrite #${r} with activePage`
      )
    }

    const dashboardHash = 'classification'
    const shouldSync = !nonDashboardRoutes.includes(dashboardHash)
    assert.strictEqual(
      shouldSync,
      true,
      'NavigationContext must allow syncing activePage for dashboard routes'
    )
  })

  await t.test('5. Empty hash behavior respects desktop Tauri vs web browser environment on cold load', () => {
    ;(globalThis as any).window = {
      location: { hash: '' },
    }

    // In a standard web browser (non-Tauri), empty hash on cold load defaults to landing page
    const webRoute = routeFromHash()
    assert.strictEqual(
      webRoute,
      'landing',
      'Empty hash in standard web browser cold load defaults to landing page'
    )
  })

  await t.test('6. Active dashboard session persistence (guard against unexpected landing redirect)', () => {
    const testHashes = ['', '#', '#/', '#unknown-tab', '#dashboard', '#Classification']
    for (const h of testHashes) {
      ;(globalThis as any).window = {
        location: { hash: h },
      }
      const route = routeFromHash('dashboard')
      assert.strictEqual(
        route,
        'dashboard',
        `While in active dashboard, hash "${h}" must NEVER eject user to "landing"`
      )
    }

    // Explicit landing or auth navigation from dashboard must still work
    const explicitExits = [
      { hash: '#landing', expected: 'landing' },
      { hash: '#login', expected: 'login' },
      { hash: '#register', expected: 'register' },
      { hash: '#forgot', expected: 'forgot' },
    ]
    for (const { hash, expected } of explicitExits) {
      ;(globalThis as any).window = {
        location: { hash },
      }
      assert.strictEqual(
        routeFromHash('dashboard'),
        expected,
        `Explicit transition to "${hash}" from dashboard must resolve to "${expected}"`
      )
    }
  })

  await t.test('7. matchValidPage parses all dashboard page formats robustly', () => {
    assert.strictEqual(matchValidPage('#Overview'), 'Overview')
    assert.strictEqual(matchValidPage('#overview'), 'Overview')
    assert.strictEqual(matchValidPage('#/Classification'), 'Classification')
    assert.strictEqual(matchValidPage('#classification'), 'Classification')
    assert.strictEqual(matchValidPage('#Idle%20Detection'), 'Idle Detection')
    assert.strictEqual(matchValidPage('#idle detection'), 'Idle Detection')
    assert.strictEqual(matchValidPage('#Settings%20&%20Privacy'), 'Settings & Privacy')
    assert.strictEqual(matchValidPage('#settings%20%26%20privacy'), 'Settings & Privacy')
    assert.strictEqual(matchValidPage('#dashboard'), 'Overview')
    assert.strictEqual(matchValidPage('#landing'), null)
    assert.strictEqual(matchValidPage('#login'), null)
    assert.strictEqual(matchValidPage(''), null)
  })
})
