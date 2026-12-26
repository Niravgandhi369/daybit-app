import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import test from 'node:test'
import { browserBackupService } from '../../src/core/services/backup/browserBackupService'
import { dataModeService } from '../../src/core/services/dataModeService'
import { indexedDbStorageAdapter } from '../../src/core/services/storage/storageRegistry'

function buildMultiYearActivitySessions(years: number, sessionsPerDay: number) {
  const days = years * 365
  const baseMs = Date.parse('2022-01-01T08:00:00.000Z')
  const rows: any[] = []
  const apps = ['Code.exe', 'Brave.exe', 'WindowsTerminal.exe', 'Obsidian.exe']
  for (let d = 0; d < days; d++) {
    const dayStart = baseMs + d * 86400_000
    for (let k = 0; k < sessionsPerDay; k++) {
      const s = dayStart + k * 900_000
      const e = s + 600_000
      rows.push({
        id: `y${years}_d${d}_s${k}`,
        userId: 'u_scale',
        deviceId: 'd_scale',
        source: 'desktop_agent',
        sourceType: 'app',
        appName: apps[k % apps.length],
        startTime: new Date(s).toISOString(),
        endTime: new Date(e).toISOString(),
        durationSeconds: 600,
        detailLevel: 'detailed',
        classification: k % 4 === 0 ? 'Productive' : 'Neutral',
        category: 'Development',
        syncStatus: 'local_only',
        version: 1,
        createdAt: new Date(s).toISOString(),
        updatedAt: new Date(e).toISOString(),
        deletedAt: null,
      })
    }
  }
  return rows
}

test('NIGHT-11: 3-year and 5-year synthetic histories scale cleanly for backup export, validation, and restore with field-level integrity', async () => {
  dataModeService.setMode('real')
  await indexedDbStorageAdapter.initialize()

  for (const years of [3, 5]) {
    const sessions = buildMultiYearActivitySessions(years, 25)
    const oldest = sessions[0]
    const mid = sessions[Math.floor(sessions.length / 2)]
    const newest = sessions[sessions.length - 1]

    await indexedDbStorageAdapter.restoreAllStores({ activity_sessions: sessions })

    const tExport0 = performance.now()
    const payload = await browserBackupService.buildBackupPayload()
    const json = JSON.stringify(payload)
    const exportMs = Number((performance.now() - tExport0).toFixed(2))
    const payloadMb = Number((Buffer.byteLength(json, 'utf8') / (1024 * 1024)).toFixed(2))

    const tVal0 = performance.now()
    const val = browserBackupService.validateBackup(json)
    const validateMs = Number((performance.now() - tVal0).toFixed(2))
    assert.equal(val.isValid, true, `${years}-year backup must validate cleanly`)

    const tRestore0 = performance.now()
    const res = await browserBackupService.restoreBrowserBackup(json, { allowDemoInTest: true })
    const restoreMs = Number((performance.now() - tRestore0).toFixed(2))
    assert.equal(res.success, true)

    const restored = await indexedDbStorageAdapter.query<any>('activity_sessions')
    assert.equal(restored.length, sessions.length)
    assert.deepEqual(restored[0], oldest)
    assert.deepEqual(restored[Math.floor(restored.length / 2)], mid)
    assert.deepEqual(restored[restored.length - 1], newest)

    // Bounded latency sanity (<15s per phase on 5-year dataset)
    assert.ok(exportMs < 15_000 && validateMs < 15_000 && restoreMs < 15_000)
    console.log(JSON.stringify({ years, records: sessions.length, payloadMb, exportMs, validateMs, restoreMs }))
  }
})
