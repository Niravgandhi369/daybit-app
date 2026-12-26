import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { browserBackupService } from '../../src/core/services/backup/browserBackupService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/storageRegistry'

test('NIGHT-02 subprocess abrupt SIGKILL during staged backup write leaves authoritative backup intact and recoverable', async () => {
  dataModeService.setMode('real')
  await indexedDbStorageAdapter.initialize()

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'daybit-night02-crash-'))
  try {
    const authoritativeFile = path.join(tempDir, 'authoritative-backup.json')
    const stagingFile = path.join(tempDir, 'authoritative-backup.json.tmp')

    const knownGood = {
      id: 'night02_subprocess_good_session',
      userId: 'u_night',
      deviceId: 'd_night',
      source: 'manual',
      sourceType: 'app',
      appName: 'AuthoritativeApp',
      startTime: '2026-11-29T18:00:00.000Z',
      endTime: '2026-11-29T18:30:00.000Z',
      durationSeconds: 1800,
      detailLevel: 'detailed',
      classification: 'Productive',
      category: 'Development',
      syncStatus: 'local_only',
      version: 1,
      createdAt: '2026-11-29T18:00:00.000Z',
      updatedAt: '2026-11-29T18:00:00.000Z',
      deletedAt: null,
    }
    await indexedDbStorageAdapter.insert('activity_sessions', knownGood)

    const authoritativePayload = await browserBackupService.buildBackupPayload()
    const authoritativeJson = JSON.stringify(authoritativePayload, null, 2)
    await fs.writeFile(authoritativeFile, authoritativeJson, 'utf8')

    // Spawn an independent child process that simulates an interrupted staged write
    // and gets killed abruptly with SIGKILL before atomic rename.
    const childScript = `
      const fs = require('node:fs');
      const stagingPath = process.argv[1];
      fs.writeFileSync(stagingPath, '{"formatVersion":"daybit-browser-backup-v1","stores":{"corrupted_partial":', 'utf8');
      process.stdout.write('STAGED_READY\\n');
      setInterval(() => {}, 1000);
    `

    const exitResult = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', childScript, stagingFile], {
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8')
        if (stdout.includes('STAGED_READY')) {
          child.kill('SIGKILL')
        }
      })
      child.on('error', reject)
      child.on('exit', (code, signal) => resolve({ code, signal }))
    })

    assert.ok(
      exitResult.signal === 'SIGKILL' || exitResult.code !== 0,
      `Expected abrupt termination, got code=${exitResult.code} signal=${exitResult.signal}`,
    )

    // Verify staged partial file is invalid, while authoritative backup on disk is untouched.
    const partialRaw = await fs.readFile(stagingFile, 'utf8')
    const partialValidation = browserBackupService.validateBackup(partialRaw)
    assert.equal(partialValidation.isValid, false)

    const diskAuthoritativeRaw = await fs.readFile(authoritativeFile, 'utf8')
    const diskValidation = browserBackupService.validateBackup(diskAuthoritativeRaw)
    assert.equal(diskValidation.isValid, true)

    // Simulate clean restart (orphaned .tmp removed) and restore from authoritative backup.
    await fs.rm(stagingFile, { force: true })
    await indexedDbStorageAdapter.restoreAllStores({ activity_sessions: [] })

    const restoreResult = await browserBackupService.restoreBrowserBackup(diskAuthoritativeRaw, { allowDemoInTest: true })
    assert.equal(restoreResult.success, true)

    const restoredRows = await indexedDbStorageAdapter.query<any>('activity_sessions')
    const recovered = restoredRows.find((r) => r.id === knownGood.id)
    assert.deepEqual(recovered, knownGood)
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true })
  }
})
