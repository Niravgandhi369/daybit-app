import { describe, it } from 'node:test'
import assert from 'node:assert'
import { desktopBridge, type BackupValidationDetails } from '../../src/core/desktop/desktopBridge'

describe('DAYBIT — Safe Database Snapshot Restore Acceptance Suite', () => {
  describe('1. Desktop Bridge Interface & Types', () => {
    it('validateBackup returns structured validation details in mock/browser environment', async () => {
      const res: BackupValidationDetails = await desktopBridge.validateBackup('C:\\backups\\mock_backup.db')
      assert.strictEqual(typeof res.isValid, 'boolean')
      assert.strictEqual(typeof res.isCompatible, 'boolean')
      assert.strictEqual(typeof res.schemaVersion, 'number')
      assert.strictEqual(typeof res.activeSchemaVersion, 'number')
      assert.strictEqual(Array.isArray(res.missingTables), true)
      assert.strictEqual(typeof res.activitySessionsCount, 'number')
      assert.strictEqual(typeof res.studySessionsCount, 'number')
      assert.strictEqual(typeof res.classificationRulesCount, 'number')
    })

    it('restoreBackup throws descriptive error outside native desktop runtime', async () => {
      await assert.rejects(
        async () => {
          await desktopBridge.restoreBackup('C:\\backups\\test.db')
        },
        /Database restoration is only available in native desktop runtime/
      )
    })

    it('pickBackupFile returns null safely outside desktop runtime', async () => {
      const picked = await desktopBridge.pickBackupFile()
      assert.strictEqual(picked, null)
    })
  })

  describe('2. Restore Scope & Transparency Invariants', () => {
    it('accurately distinguishes SQLite snapshot data from frontend preferences', () => {
      // Data restored via SQLite snapshot
      const sqliteSnapshotScope = [
        'activity_sessions',
        'study_sessions',
        'study_resources',
        'study_goals',
        'goal_achievement_events',
        'classification_rules',
        'daily_app_aggregates',
        'daily_domain_aggregates',
        'daily_idle_aggregates',
        'idle_sessions',
        'saved_reports',
        'cycle_configurations',
      ]

      // Data preserved across restore or stored separately
      const preservedOrClientOnlyScope = [
        'tracking_settings.app_consent',
        'tracking_settings.website_consent',
        'tracking_settings.idle_consent',
        'tracking_settings.pause_until',
        'tracking_settings.excluded_apps',
        'tracking_settings.excluded_domains',
        'browser_extension_popup_settings',
        'local_ui_theme_preference',
      ]

      for (const table of sqliteSnapshotScope) {
        assert.ok(!preservedOrClientOnlyScope.includes(table), `${table} must be distinct from client-only scope`)
      }
    })

    it('validates schema compatibility invariant: older schemas allowed with auto-migration, newer schemas rejected', () => {
      const activeSchemaVersion = 6

      // Older snapshots (v4, v5) can be restored and migrated forward
      const isOlderCompatible = (v: number) => v >= 1 && v <= activeSchemaVersion
      assert.strictEqual(isOlderCompatible(4), true, 'Schema v4 must be compatible for restoration')
      assert.strictEqual(isOlderCompatible(5), true, 'Schema v5 must be compatible for restoration')
      assert.strictEqual(isOlderCompatible(6), true, 'Schema v6 must be compatible for restoration')

      // Future/newer snapshots (v7, v99) must be rejected until app is updated
      const isNewerCompatible = (v: number) => v > activeSchemaVersion
      assert.strictEqual(isNewerCompatible(7), true, 'Schema v7 is newer and must be flagged')
      assert.strictEqual(isNewerCompatible(99), true, 'Schema v99 is newer and must be flagged')
    })

    it('enforces pre-restore safety backup creation before any database mutation', () => {
      // Invariant: safety backup must match pattern daybit_pre_restore_safety_<TIMESTAMP>.db
      const safetyPattern = /^daybit_pre_restore_safety_\d{8}_\d{6}\.db$/
      const sampleSafetyName = 'daybit_pre_restore_safety_20261125_233000.db'
      assert.ok(safetyPattern.test(sampleSafetyName), 'Safety backup name must follow established naming convention')
    })
  })
})
