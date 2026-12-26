import test from 'node:test'
import assert from 'node:assert/strict'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/storageRegistry'
import { browserBackupService } from '../../src/core/services/backup/browserBackupService'
import { dataModeService } from '../../src/core/services/dataModeService'

test('NIGHT-01: Multi-year historical records across all core categories survive initialization and backup/restore round-trip', async () => {
  dataModeService.setMode('real')
  await indexedDbStorageAdapter.initialize()

  const oldTs = '2022-05-14T08:00:00.000Z'
  const oldDate = '2022-05-14'

  const fixtures = {
    activity_sessions: {
      id: 'night01_act_2022',
      userId: 'u_night',
      deviceId: 'd_night',
      source: 'desktop_agent',
      sourceType: 'app',
      appName: 'VS Code',
      startTime: oldTs,
      endTime: '2022-05-14T09:00:00.000Z',
      durationSeconds: 3600,
      detailLevel: 'detailed',
      classification: 'Productive',
      category: 'Development',
      syncStatus: 'local_only',
      version: 1,
      createdAt: oldTs,
      updatedAt: oldTs,
      deletedAt: null,
    },
    daily_domain_observations: {
      id: 'night01_obs_2022',
      cycleDate: oldDate,
      browserFamily: 'brave',
      domain: 'docs.rs',
      observedAt: oldTs,
    },
    idle_sessions: {
      id: 'night01_idle_2022',
      userId: 'u_night',
      deviceId: 'd_night',
      startTime: '2022-05-14T10:00:00.000Z',
      endTime: '2022-05-14T10:15:00.000Z',
      durationSeconds: 900,
      status: 'Confirmed',
      isSleep: false,
      createdAt: oldTs,
      updatedAt: oldTs,
      deletedAt: null,
    },
    study_sessions: {
      id: 'night01_study_2022',
      userId: 'u_night',
      deviceId: 'd_night',
      source: 'timer',
      title: '2022 Algorithms Lecture',
      startTime: '2022-05-14T11:00:00.000Z',
      endTime: '2022-05-14T12:00:00.000Z',
      durationSeconds: 3600,
      status: 'confirmed',
      createdAt: oldTs,
      updatedAt: oldTs,
      deletedAt: null,
    },
    classification_rules: {
      id: 'night01_rule_2022',
      userId: 'u_night',
      targetType: 'app',
      matchPattern: 'Anki',
      classification: 'Study',
      category: 'Development',
      priority: 10,
      isEnabled: true,
      createdAt: oldTs,
      updatedAt: oldTs,
      deletedAt: null,
    },
    study_resources: {
      id: 'night01_res_2022',
      userId: 'u_night',
      name: 'Anki',
      type: 'Application',
      isStudyEnabled: true,
      category: 'Flashcards',
      createdAt: oldTs,
      updatedAt: oldTs,
      deletedAt: null,
    },
    goal_achievement_events: {
      id: 'night01_goal_2022',
      userId: 'u_night',
      cycleDate: oldDate,
      goalType: 'daily',
      targetSeconds: 3600,
      achievedSeconds: 3600,
      createdAt: oldTs,
    },
    saved_reports: {
      id: 'night01_rep_2022',
      userId: 'u_night',
      title: 'May 2022 Snapshot',
      period: 'Daily',
      cycleDate: oldDate,
      createdAt: oldTs,
    },
  }

  await indexedDbStorageAdapter.restoreAllStores(
    Object.fromEntries(Object.entries(fixtures).map(([store, record]) => [store, [record]]))
  )

  // Export & restore round-trip preserves every multi-year record field-for-field
  const exported = await browserBackupService.buildBackupPayload()
  const json = JSON.stringify(exported)
  const restoreRes = await browserBackupService.restoreBrowserBackup(json, { allowDemoInTest: true })
  assert.equal(restoreRes.success, true)

  for (const [store, record] of Object.entries(fixtures)) {
    const rows = await indexedDbStorageAdapter.query<any>(store as any, { includeDeleted: true })
    const found = rows.find((r) => r.id === record.id)
    assert.ok(found, `Multi-year record in ${store} must survive backup/restore`)
    assert.deepEqual(found, record, `All fields of ${store} record must remain bit-for-bit intact`)
  }
})
