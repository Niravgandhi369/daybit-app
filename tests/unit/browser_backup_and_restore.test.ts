import { test } from 'node:test'
import assert from 'node:assert/strict'

// Polyfill in-memory localStorage for Node test runner
const memoryStore: Record<string, string> = {}
;(globalThis as any).localStorage = {
  getItem: (k: string) => memoryStore[k] ?? null,
  setItem: (k: string, v: string) => {
    memoryStore[k] = v
  },
  removeItem: (k: string) => {
    delete memoryStore[k]
  },
  clear: () => {
    Object.keys(memoryStore).forEach((k) => delete memoryStore[k])
  },
  length: 0,
  key: () => null,
}
;(globalThis as any).window = globalThis

// Polyfill minimal Blob and URL for Node test runner if needed
if (typeof (globalThis as any).Blob === 'undefined') {
  ;(globalThis as any).Blob = class MockBlob {
    content: string
    size: number
    type: string
    constructor(parts: any[], opts?: any) {
      this.content = parts.join('')
      this.size = Buffer.byteLength(this.content, 'utf8')
      this.type = opts?.type || ''
    }
  }
}

import {
  browserBackupService,
  DAYBIT_BACKUP_FORMAT,
  DAYBIT_BACKUP_FORMAT_VERSION,
  DAYBIT_SUPPORTED_SCHEMA_VERSION,
  EXPECTED_BACKUP_STORES,
  type DaybitBrowserBackupPayload,
} from '../../src/core/services/backup/browserBackupService'
import {
  indexedDbStorageAdapter,
  DB_NAME,
  DB_VERSION,
} from '../../src/core/services/storage/IndexedDbStorageAdapter'
import { storageAdapter } from '../../src/core/services/storage/storageRegistry'
import { dataModeService } from '../../src/core/services/dataModeService'
import { desktopBridge } from '../../src/core/desktop/desktopBridge'

test('Daybit Browser Backup & Restore Test Suite', async (t) => {
  await storageAdapter.initialize()

  // Setup sample test user records in real storage
  await t.test('Vector 1: Export produces valid versioned JSON with correct envelope metadata', async () => {
    dataModeService.setMode('real')

    // Seed a couple of records in real storage
    await storageAdapter.insert('activity_sessions', {
      id: 'sess_test_001',
      userId: 'usr_test',
      deviceId: 'dev_test',
      appName: 'VS Code',
      category: 'Development',
      classification: 'Productive',
      durationSeconds: 1200,
      startTime: '2026-03-18T10:00:00.000Z',
      endTime: '2026-03-18T10:20:00.000Z',
      sourceType: 'app',
      detailLevel: 'detailed',
      syncStatus: 'local_only',
      isDemo: false,
      createdAt: '2026-03-18T10:00:00.000Z',
      updatedAt: '2026-03-18T10:20:00.000Z',
    })

    await storageAdapter.insert('classification_rules', {
      id: 'rule_test_001',
      userId: 'usr_test',
      pattern: 'github.com',
      target: 'domain',
      classification: 'Productive',
      category: 'Development',
      priority: 10,
      isStudy: false,
      syncStatus: 'local_only',
      createdAt: '2026-03-18T10:00:00.000Z',
      updatedAt: '2026-03-18T10:00:00.000Z',
    })

    const backupInfo = await browserBackupService.exportBrowserBackup({ allowDemoInTest: true })

    assert.ok(backupInfo.fileName.startsWith('daybit-browser-backup-'))
    assert.ok(backupInfo.fileName.endsWith('.json'))
    assert.ok(backupInfo.sizeBytes > 0)
    assert.equal(backupInfo.schemaVersion, DAYBIT_SUPPORTED_SCHEMA_VERSION)
    assert.equal(backupInfo.isValid, true)
  })

  await t.test('Vector 2: Export covers all 19 supported IndexedDB stores and preserves record integrity', async () => {
    dataModeService.setMode('real')
    const rawStores = await indexedDbStorageAdapter.exportAllStores({ allowDemoInTest: true })

    // Verify all expected stores are present in the export
    for (const store of EXPECTED_BACKUP_STORES) {
      assert.ok(Array.isArray(rawStores[store]), `Store '${store}' must be an array in exported raw stores`)
    }

    // Verify seeded record preservation
    const sessions = rawStores.activity_sessions as any[]
    const foundSess = sessions.find((s) => s.id === 'sess_test_001')
    assert.ok(foundSess, 'Seeded session must be present in exported stores')
    assert.equal(foundSess.appName, 'VS Code')
    assert.equal(foundSess.durationSeconds, 1200)

    const rules = rawStores.classification_rules as any[]
    const foundRule = rules.find((r) => r.id === 'rule_test_001')
    assert.ok(foundRule, 'Seeded rule must be present in exported stores')
    assert.equal(foundRule.pattern, 'github.com')
  })

  await t.test('Vector 3: Export handles empty stores gracefully', async () => {
    dataModeService.setMode('real')
    const rawStores = await indexedDbStorageAdapter.exportAllStores({ allowDemoInTest: true })

    // Non-seeded stores should be empty arrays, not null or undefined
    assert.ok(Array.isArray(rawStores.idle_sessions))
    assert.ok(Array.isArray(rawStores.study_goals))
    assert.ok(Array.isArray(rawStores.saved_reports))
  })

  await t.test('Vector 4: DesktopBridge delegates to real export and returns accurate size in browser', async () => {
    dataModeService.setMode('real')
    assert.equal(desktopBridge.isRunningInDesktop(), false)

    const bridgeResult = await desktopBridge.exportDatabase()
    assert.ok(bridgeResult.fileName.startsWith('daybit-browser-backup-'))
    assert.ok(bridgeResult.sizeBytes > 50, 'Size must reflect genuine serialized JSON bytes, not 1024 mock bytes')
    assert.notEqual(bridgeResult.filePath, 'browser-indexeddb-simulated-export.db', 'Must not return simulated path')
    assert.equal(bridgeResult.isValid, true)
  })

  await t.test('Vector 5: Validation succeeds on authentic Daybit backup payload', () => {
    const validPayload: DaybitBrowserBackupPayload = {
      format: DAYBIT_BACKUP_FORMAT,
      formatVersion: DAYBIT_BACKUP_FORMAT_VERSION,
      appName: 'Daybit',
      appVersion: '1.0.0',
      schemaVersion: DAYBIT_SUPPORTED_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      metadata: {
        appName: 'Daybit',
        format: DAYBIT_BACKUP_FORMAT,
        formatVersion: DAYBIT_BACKUP_FORMAT_VERSION,
        schemaVersion: DAYBIT_SUPPORTED_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        environment: 'browser',
        totalRecords: 2,
        storeCounts: {
          activity_sessions: 1,
          classification_rules: 1,
        },
      },
      data: {
        activity_sessions: [{ id: 'sess_1', appName: 'Daybit', durationSeconds: 600 }],
        classification_rules: [{ id: 'rule_1', pattern: 'daybit.app', classification: 'Productive' }],
        daily_app_aggregates: [],
        daily_domain_aggregates: [],
        daily_idle_aggregates: [],
        idle_sessions: [],
        manual_activity_entries: [],
        study_sessions: [],
        study_resources: [],
        study_goals: [],
        goal_achievement_events: [],
        saved_reports: [],
        active_cycle_deltas: [],
        daily_domain_observations: [],
        tracking_settings: [],
        devices: [],
        browser_installations: [],
        cycle_configurations: [],
        session_watermarks: [],
      },
    }

    const validation = browserBackupService.validateBackup(validPayload)
    assert.equal(validation.isValid, true)
    assert.equal(validation.metadata?.totalRecords, 2)
    assert.equal(validation.metadata?.schemaVersion, DAYBIT_SUPPORTED_SCHEMA_VERSION)
  })

  await t.test('Vector 6: Validation rejects malformed JSON string', () => {
    const badJson = '{"format": "DAYBIT_BROWSER_BACKUP", unclosed:'
    const validation = browserBackupService.validateBackup(badJson)
    assert.equal(validation.isValid, false)
    assert.ok(validation.error?.includes('Invalid JSON format'))
  })

  await t.test('Vector 7: Validation rejects empty string or empty file', () => {
    const validation = browserBackupService.validateBackup('   ')
    assert.equal(validation.isValid, false)
    assert.ok(validation.error?.includes('completely empty'))
  })

  await t.test('Vector 8: Validation rejects invalid format identifier', () => {
    const fake = {
      format: 'SOME_OTHER_APP_BACKUP',
      formatVersion: 1,
      appName: 'Daybit',
      schemaVersion: 5,
      exportedAt: new Date().toISOString(),
      metadata: {},
      data: {},
    }
    const validation = browserBackupService.validateBackup(fake)
    assert.equal(validation.isValid, false)
    assert.ok(validation.error?.includes('Unrecognized backup format'))
  })

  await t.test('Vector 9: Validation rejects unsupported future schema version', () => {
    const future = {
      format: DAYBIT_BACKUP_FORMAT,
      formatVersion: 1,
      appName: 'Daybit',
      schemaVersion: 99, // Future unsupported version
      exportedAt: new Date().toISOString(),
      metadata: {},
      data: {},
    }
    const validation = browserBackupService.validateBackup(future)
    assert.equal(validation.isValid, false)
    assert.ok(validation.error?.includes('Unsupported schema version: 99'))
  })

  await t.test('Vector 10: Validation rejects missing primary key (id) in records', () => {
    const missingId = {
      format: DAYBIT_BACKUP_FORMAT,
      formatVersion: 1,
      appName: 'Daybit',
      schemaVersion: 5,
      exportedAt: new Date().toISOString(),
      metadata: {},
      data: {
        activity_sessions: [{ appName: 'Orphan App' }], // missing 'id'
      },
    }
    const validation = browserBackupService.validateBackup(missingId)
    assert.equal(validation.isValid, false)
    assert.ok(validation.error?.includes("Missing or invalid primary key ('id')"))
  })

  await t.test('Vector 11: Validation rejects duplicate primary keys in the same collection', () => {
    const duplicateIds = {
      format: DAYBIT_BACKUP_FORMAT,
      formatVersion: 1,
      appName: 'Daybit',
      schemaVersion: 5,
      exportedAt: new Date().toISOString(),
      metadata: {},
      data: {
        activity_sessions: [
          { id: 'dup_id_01', appName: 'App A' },
          { id: 'dup_id_01', appName: 'App B' },
        ],
      },
    }
    const validation = browserBackupService.validateBackup(duplicateIds)
    assert.equal(validation.isValid, false)
    assert.ok(validation.error?.includes("Duplicate primary key 'dup_id_01'"))
  })

  await t.test('Vector 12: Validation rejects prototype pollution attacks', () => {
    const maliciousJson =
      '{"format":"DAYBIT_BROWSER_BACKUP","formatVersion":1,"appName":"Daybit","schemaVersion":5,"exportedAt":"2026-03-18T10:00:00Z","__proto__":{"isAdmin":true},"metadata":{},"data":{}}'
    const validation = browserBackupService.validateBackup(maliciousJson)
    assert.equal(validation.isValid, false)
    assert.ok(validation.error?.includes('prototype modification properties detected'))
  })

  await t.test('Vector 13: Atomic restore safely replaces database and synchronizes caches', async () => {
    dataModeService.setMode('real')

    const restorePayload: DaybitBrowserBackupPayload = {
      format: DAYBIT_BACKUP_FORMAT,
      formatVersion: DAYBIT_BACKUP_FORMAT_VERSION,
      appName: 'Daybit',
      schemaVersion: DAYBIT_SUPPORTED_SCHEMA_VERSION,
      exportedAt: '2026-03-18T12:00:00.000Z',
      metadata: {
        appName: 'Daybit',
        format: DAYBIT_BACKUP_FORMAT,
        formatVersion: DAYBIT_BACKUP_FORMAT_VERSION,
        schemaVersion: DAYBIT_SUPPORTED_SCHEMA_VERSION,
        exportedAt: '2026-03-18T12:00:00.000Z',
        environment: 'browser',
        totalRecords: 2,
        storeCounts: {
          activity_sessions: 1,
          study_resources: 1,
        },
      },
      data: {
        activity_sessions: [
          {
            id: 'restored_sess_99',
            userId: 'usr_restored',
            deviceId: 'dev_restored',
            appName: 'Restored Code Editor',
            category: 'Development',
            classification: 'Productive',
            durationSeconds: 3600,
            startTime: '2026-03-18T09:00:00.000Z',
            endTime: '2026-03-18T10:00:00.000Z',
            sourceType: 'app',
            detailLevel: 'detailed',
            syncStatus: 'local_only',
            isDemo: false,
            createdAt: '2026-03-18T09:00:00.000Z',
            updatedAt: '2026-03-18T10:00:00.000Z',
          },
        ],
        study_resources: [
          {
            id: 'res_restored_01',
            userId: 'usr_restored',
            name: 'Linear Algebra Lecture',
            type: 'Application',
            isStudyEnabled: true,
            category: 'Mathematics',
            syncStatus: 'local_only',
            createdAt: '2026-03-18T09:00:00.000Z',
            updatedAt: '2026-03-18T09:00:00.000Z',
          },
        ],
        daily_app_aggregates: [],
        daily_domain_aggregates: [],
        daily_idle_aggregates: [],
        idle_sessions: [],
        manual_activity_entries: [],
        study_sessions: [],
        study_goals: [],
        goal_achievement_events: [],
        saved_reports: [],
        classification_rules: [],
        active_cycle_deltas: [],
        daily_domain_observations: [],
        tracking_settings: [],
        devices: [],
        browser_installations: [],
        cycle_configurations: [],
        session_watermarks: [],
      },
    }

    const result = await browserBackupService.restoreBrowserBackup(restorePayload, {
      allowDemoInTest: true,
    })

    assert.equal(result.success, true)
    assert.equal(result.restoredRecords, 2)
    assert.equal(result.preRestoreSnapshotTaken, true)

    // Verify stored data now reflects restored contents
    const activeSessions = await storageAdapter.query('activity_sessions')
    const restoredSess = activeSessions.find((s) => s.id === 'restored_sess_99')
    assert.ok(restoredSess, 'Restored session must be present in storage')
    assert.equal(restoredSess.appName, 'Restored Code Editor')

    const oldSess = activeSessions.find((s) => s.id === 'sess_test_001')
    assert.equal(oldSess, undefined, 'Old records must be safely replaced in Replace Mode')
  })

  await t.test('Vector 14: Failed validation aborts before modifying database', async () => {
    dataModeService.setMode('real')

    // Snapshot current state
    const beforeSessions = await storageAdapter.query('activity_sessions')
    const countBefore = beforeSessions.length

    const corruptedPayload = '{"format":"DAYBIT_BROWSER_BACKUP", "corrupted": true}'

    await assert.rejects(
      async () => {
        await browserBackupService.restoreBrowserBackup(corruptedPayload, { allowDemoInTest: true })
      },
      (err: Error) => {
        return err.message.includes('Invalid application name') || err.message.includes('validation failed')
      }
    )

    // Verify database was NOT touched
    const afterSessions = await storageAdapter.query('activity_sessions')
    assert.equal(afterSessions.length, countBefore, 'Database must remain untouched when validation fails')
  })

  await t.test('Vector 15: Demo Mode isolation prevents exporting sample data as real user backup', async () => {
    dataModeService.setMode('demo')
    assert.equal(dataModeService.isDemoMode(), true)

    // Attempting export in demo mode must fail closed
    await assert.rejects(
      async () => {
        await browserBackupService.exportBrowserBackup({ allowDemoInTest: false })
      },
      (err: Error) => {
        return err.message.includes('Cannot export database while in Demonstration Mode')
      }
    )

    // Restore in demo mode must also fail closed
    await assert.rejects(
      async () => {
        await browserBackupService.restoreBrowserBackup(
          {
            format: DAYBIT_BACKUP_FORMAT,
            formatVersion: 1,
            appName: 'Daybit',
            schemaVersion: 5,
            exportedAt: new Date().toISOString(),
            metadata: {} as any,
            data: {} as any,
          },
          { allowDemoInTest: false }
        )
      },
      (err: Error) => {
        return err.message.includes('Database restoration is disabled while in Demonstration Mode')
      }
    )

    dataModeService.setMode('real')
  })

  await t.test('Vector 16: Windows SQLite isolation remains completely intact', () => {
    assert.equal(desktopBridge.isRunningInDesktop(), false)
    assert.equal(DB_NAME, 'daybit_browser_db')
    assert.equal(DB_VERSION, 7)
  })
})
