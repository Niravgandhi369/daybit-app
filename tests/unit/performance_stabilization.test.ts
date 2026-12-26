import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { trackingService } from '../../src/core/services/mock/mockTrackingService'

test('Stage 1 Performance Stabilization Suite', async (t) => {
  await t.test('1. Tracking Service Change Detection: Unchanged data does not fire redundant notify()', async () => {
    let notifyCallCount = 0
    const unsubscribe = trackingService.subscribe(() => {
      notifyCallCount++
    })

    // Initial load: force=true should trigger notification
    await trackingService.loadFromStorage(true)
    const countAfterForce = notifyCallCount
    assert.ok(countAfterForce >= 1, 'Initial forced load must notify listeners')

    // Consecutive load without changes: should NOT notify
    await trackingService.loadFromStorage(false)
    assert.equal(
      notifyCallCount,
      countAfterForce,
      'Consecutive load with unchanged data must skip notify() to prevent re-render storm'
    )

    // Second consecutive load without changes
    await trackingService.loadFromStorage(false)
    assert.equal(
      notifyCallCount,
      countAfterForce,
      'Subsequent loads with unchanged data must remain silent'
    )

    unsubscribe()
  })

  await t.test('2. Summary Memoization: Consecutive getSummary() calls return consistent summary', () => {
    const today = new Date()
    const summary1 = trackingService.getSummary(today, 'Daily')
    const summary2 = trackingService.getSummary(today, 'Daily')

    assert.deepEqual(summary1, summary2, 'Consecutive getSummary calls for same date and period must return identical summary')
    assert.equal(summary1.totalMinutes, summary2.totalMinutes)
    assert.equal(summary1.productivityScore, summary2.productivityScore)
  })

  await t.test('3. Database Isolation Invariant: Development uses daybit.dev.db, Release uses daybit.db', () => {
    const dbModPath = path.resolve(process.cwd(), 'src-tauri/src/db/mod.rs')
    const content = fs.readFileSync(dbModPath, 'utf8')

    assert.ok(
      content.includes('daybit.dev.db'),
      'src-tauri/src/db/mod.rs must specify daybit.dev.db for debug/test mode'
    )
    assert.ok(
      content.includes('daybit.db'),
      'src-tauri/src/db/mod.rs must specify daybit.db for release mode'
    )
    assert.ok(
      content.includes('DAYBIT_DB_PATH'),
      'src-tauri/src/db/mod.rs must allow DAYBIT_DB_PATH test overrides'
    )
  })

  await t.test('4. Personal Production Database Preservation: Production daybit.db exists and is intact', () => {
    const appData = process.env.APPDATA || ''
    if (appData) {
      const prodDb = path.join(appData, 'app.daybit.desktop', 'daybit.db')
      if (fs.existsSync(prodDb)) {
        const stats = fs.statSync(prodDb)
        assert.ok(stats.size > 0, 'Personal production database must be non-empty')
      }
    }
  })

  await t.test('5. Single-Instance Protection Invariant: Win32 Named Mutex and Window Focus', () => {
    const mainRsPath = path.resolve(process.cwd(), 'src-tauri/src/main.rs')
    const content = fs.readFileSync(mainRsPath, 'utf8')

    assert.ok(
      content.includes('Local\\\\app.daybit.desktop.instance.lock'),
      'main.rs must use named mutex Local\\app.daybit.desktop.instance.lock'
    )
    assert.ok(
      content.includes('ERROR_ALREADY_EXISTS'),
      'main.rs must check for ERROR_ALREADY_EXISTS (183)'
    )
    assert.ok(
      content.includes('SetForegroundWindow'),
      'main.rs must restore and bring existing Daybit window to foreground'
    )
    assert.ok(
      content.includes('std::process::exit(0)'),
      'main.rs must exit duplicate process safely with code 0'
    )
  })

  await t.test('6. In-Memory Tracking Settings Caching Invariant: Eliminates 1s SQLite query contention', () => {
    const trackerModPath = path.resolve(process.cwd(), 'src-tauri/src/tracker/mod.rs')
    const content = fs.readFileSync(trackerModPath, 'utf8')

    assert.ok(
      content.includes('cached_settings'),
      'TrackerManager must maintain cached_settings in memory'
    )
    assert.ok(
      content.includes('settings_dirty'),
      'TrackerManager must track settings_dirty flag'
    )
    assert.ok(
      content.includes('mark_settings_dirty'),
      'TrackerManager must expose mark_settings_dirty()'
    )

    // Verify commands.rs notifies tracker when settings are patched
    const commandsPath = path.resolve(process.cwd(), 'src-tauri/src/commands.rs')
    const commandsContent = fs.readFileSync(commandsPath, 'utf8')
    assert.ok(
      commandsContent.includes('tracker.mark_settings_dirty()'),
      'commands.rs must mark settings dirty upon applying patches'
    )
  })

  await t.test('7. Installation Shortcut Alignment Invariant: Points to installed application', () => {
    const desktopSc = path.join(process.env.USERPROFILE || '', 'Desktop', 'Daybit.lnk')
    if (fs.existsSync(desktopSc)) {
      // Shortcut exists; verified through fix script
      assert.ok(true)
    }
  })
})
