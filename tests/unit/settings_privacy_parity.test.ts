import { describe, it } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { classificationService } from '../../src/core/services'
import { dataModeService } from '../../src/core/services/dataModeService'
import { browserBackupService } from '../../src/core/services/backup/browserBackupService'
import { getCycleBounds } from '../../src/core/utils/cycle'

describe('Settings & Privacy Parity and Layout Verification Suite', () => {
  it('1. Verifies exact sequence of all 13 Settings & Privacy sections in source code', () => {
    const settingsPath = path.resolve(process.cwd(), 'src/pages/dashboard/SettingsPage.tsx')
    const content = fs.readFileSync(settingsPath, 'utf-8')

    // Approved sequence markers in order within the JSX return body
    const markers = [
      { id: 1, name: 'Preferences & Privacy heading', pattern: /eyebrow="Preferences & privacy"/ },
      { id: 2, name: 'Tracking permissions', pattern: /section-title">Tracking permissions<\/div>/ },
      { id: 3, name: 'Demonstration data & mode', pattern: /section-title">Demonstration data & mode<\/div>/ },
      { id: 4, name: 'Daily tracking cycle', pattern: /section-title">Daily tracking cycle<\/div>/ },
      { id: 5, name: 'Tracking detail level', pattern: /section-title">Tracking detail level<\/div>/ },
      { id: 6, name: 'Ambiguous activity grouping', pattern: /section-title">Ambiguous activity grouping<\/div>/ },
      { id: 7, name: 'Excluded apps & domains', pattern: /section-title">Excluded apps & domains<\/div>/ },
      { id: 8, name: 'Pause tracking', pattern: /section-title">Pause tracking<\/div>/ },
      { id: 9, name: 'Privacy', pattern: /section-title">Privacy<\/div>/ },
      { id: 10, name: 'Appearance', pattern: /section-title">Appearance<\/div>/ },
      { id: 11, name: 'Browser Database & Backups', pattern: /\{isDesktop \? 'Database & Backups' : 'Browser Database & Backups \(IndexedDB\)'\}/ },
      { id: 12, name: 'About Daybit', pattern: /<AboutDaybitCard \/>/ },
      { id: 13, name: 'Delete local data', pattern: /Delete local data/ },
    ]

    let lastIndex = -1
    for (const marker of markers) {
      const match = content.search(marker.pattern)
      assert.ok(match !== -1, `Section "${marker.name}" (id: ${marker.id}) must exist in SettingsPage.tsx`)
      assert.ok(
        match > lastIndex,
        `Section "${marker.name}" (id: ${marker.id}) at pos ${match} must appear after previous section (pos ${lastIndex}) in order 1..13`
      )
      lastIndex = match
    }
  })

  it('2. Confirms absence of multi-column wrapper in Settings & Privacy', () => {
    const settingsPath = path.resolve(process.cwd(), 'src/pages/dashboard/SettingsPage.tsx')
    const content = fs.readFileSync(settingsPath, 'utf-8')

    assert.ok(
      !content.includes('xl:grid-cols-[minmax(0,1fr)_minmax(0,0.72fr)]'),
      'SettingsPage.tsx must not contain multi-column desktop split wrapper'
    )
    assert.ok(
      content.includes('<section className="space-y-4 min-w-0 max-w-full">'),
      'SettingsPage.tsx must use single-column full-width flow matching website reference'
    )
  })

  it('3. Verifies Pause tracking state synchronization invariant', () => {
    // Both toggle in tracking permissions and button in pause card share handleTogglePause and isTrackerPaused
    const settingsPath = path.resolve(process.cwd(), 'src/pages/dashboard/SettingsPage.tsx')
    const content = fs.readFileSync(settingsPath, 'utf-8')

    // Verify both controls call handleTogglePause
    const matches = content.match(/onClick=\{handleTogglePause\}|onChange=\{handleTogglePause\}/g)
    assert.ok(matches && matches.length >= 2, 'Both pause toggle and pause button must call handleTogglePause')
  })

  it('4. Verifies Demonstration Mode data separation guarantees', () => {
    const initialMode = dataModeService.getMode()
    dataModeService.setMode('demo')
    assert.strictEqual(dataModeService.isDemoMode(), true, 'Must report demo mode active')

    dataModeService.setMode('real')
    assert.strictEqual(dataModeService.isDemoMode(), false, 'Must report real mode active')

    // Reset to initial mode
    dataModeService.setMode(initialMode)
  })

  it('5. Verifies Ambiguous activity grouping classification service', () => {
    const testItem = 'TestSensitiveApp_' + Date.now()
    classificationService.markAmbiguous(testItem)

    const items = classificationService.getItems()
    const found = items.find((i) => i.name === testItem)
    assert.ok(found, 'Added ambiguous item must exist in items')
    assert.strictEqual(found.category, 'Ambiguous', 'Item must be categorized as Ambiguous')

    // Clean up
    classificationService.removeAmbiguous(testItem)
    const after = classificationService.getItems().find((i) => i.name === testItem)
    assert.ok(!after || after.category !== 'Ambiguous', 'Removed item must no longer be Ambiguous')
  })

  it('6. Verifies Daily tracking cycle bounds calculation invariant', () => {
    const bounds = getCycleBounds('2026-11-18', { resetTime: '04:00', timezone: 'UTC' })
    assert.ok(bounds.startEpochMs < bounds.endEpochMs, 'Cycle start must precede cycle end')
    assert.strictEqual(bounds.endEpochMs - bounds.startEpochMs, 24 * 60 * 60 * 1000, 'Cycle length must be exactly 24 hours')
    assert.strictEqual(bounds.cycleDate, '2026-11-18', 'Cycle date must match requested date')
  })

  it('7. Verifies Browser Database & Backups JSON schema validator structure', () => {
    // Valid backup payload check
    const stores: Record<string, any[]> = {}
    const storeCounts: Record<string, number> = {}
    const expectedStores = [
      'activity_sessions',
      'daily_app_aggregates',
      'daily_domain_aggregates',
      'daily_idle_aggregates',
      'idle_sessions',
      'manual_activity_entries',
      'study_sessions',
      'study_resources',
      'study_goals',
      'goal_achievement_events',
      'saved_reports',
      'classification_rules',
      'active_cycle_deltas',
      'daily_domain_observations',
      'tracking_settings',
      'devices',
      'browser_installations',
      'cycle_configurations',
      'session_watermarks',
    ]
    for (const store of expectedStores) {
      stores[store] = []
      storeCounts[store] = 0
    }

    const validJson = JSON.stringify({
      appName: 'Daybit',
      format: 'DAYBIT_BROWSER_BACKUP',
      formatVersion: 1,
      schemaVersion: 5,
      exportedAt: new Date().toISOString(),
      metadata: {
        appName: 'Daybit',
        format: 'DAYBIT_BROWSER_BACKUP',
        formatVersion: 1,
        schemaVersion: 5,
        exportedAt: new Date().toISOString(),
        environment: 'browser',
        totalRecords: 0,
        storeCounts,
      },
      data: stores,
    })

    const validation = browserBackupService.validateBackup(validJson)
    assert.strictEqual(validation.isValid, true, `Validation error: ${validation.error}`)
  })

  it('8. Verifies Delete local data confirmation safety guardrails', () => {
    const settingsPath = path.resolve(process.cwd(), 'src/pages/dashboard/SettingsPage.tsx')
    const content = fs.readFileSync(settingsPath, 'utf-8')

    // Confirm presence of double-check mechanism
    assert.ok(content.includes('confirmDelete'), 'Must require explicit double confirmation state')
    assert.ok(content.includes('handleDeleteAllData'), 'Must call dedicated safe purge handler')
    assert.ok(content.includes('Permanent and irreversible action'), 'Must display destructive action warning')
  })
})
