import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, execSync, spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'

const repoRoot = path.resolve(import.meta.dirname, '..')
const exePath = path.join(repoRoot, 'src-tauri', 'target', 'debug', 'daybit-desktop.exe')
assert.ok(fs.existsSync(exePath), `Missing ${exePath}`)

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daybit-act03-scale-'))
const dbPath = path.join(tmpDir, 'daybit.act03.91k.db')
const logDir = path.join(tmpDir, 'logs')
const webviewDir = path.join(tmpDir, 'wv2')
fs.mkdirSync(logDir, { recursive: true })
fs.mkdirSync(webviewDir, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForDbInit(targetDb, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (fs.existsSync(targetDb) && fs.statSync(targetDb).size > 0) {
      try {
        const db = new DatabaseSync(targetDb)
        const row = db.prepare('SELECT MAX(version) AS v FROM _schema_migrations').get()
        db.close()
        if (row && Number(row.v) >= 16) return Number(row.v)
      } catch {}
    }
    await sleep(300)
  }
  throw new Error(`Timed out waiting for SQLite init at ${targetDb}`)
}

function getProcessTreeStats(rootPid) {
  try {
    const ps = `
      $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, WorkingSetSize
      $ids = New-Object System.Collections.Generic.HashSet[int]
      [void]$ids.Add(${rootPid})
      $added = $true
      while ($added) {
        $added = $false
        foreach ($p in $all) {
          if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) {
            [void]$ids.Add([int]$p.ProcessId)
            $added = $true
          }
        }
      }
      $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $ids.Contains($_.Id) }
      $wsMB = [math]::Round((($procs | Measure-Object WorkingSet64 -Sum).Sum) / 1MB, 2)
      $privMB = [math]::Round((($procs | Measure-Object PrivateMemorySize64 -Sum).Sum) / 1MB, 2)
      $cpuS = [math]::Round((($procs | Measure-Object CPU -Sum).Sum), 3)
      $cnt = ($procs | Measure-Object).Count
      Write-Output "$cnt|$wsMB|$privMB|$cpuS"
    `
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim()
    const [count, wsMB, privMB, cpuS] = out.split('|').map(Number)
    return { count, wsMB, privMB, cpuS }
  } catch {
    return { count: 0, wsMB: 0, privMB: 0, cpuS: 0 }
  }
}

function killPidTree(pid) {
  if (!pid) return
  try { execSync(`taskkill.exe /PID ${pid} /T /F`, { stdio: 'ignore' }) } catch {}
}

async function run() {
  const vite = spawn('cmd.exe', ['/c', 'npx.cmd', 'vite', 'preview', '--port', '4194', '--host', '127.0.0.1', '--strictPort'], {
    cwd: repoRoot,
    stdio: 'ignore',
    windowsHide: true,
  })
  await sleep(1200)

  const env = {
    ...process.env,
    DAYBIT_INSTANCE_MUTEX: `DaybitAct03Scale_${Date.now()}`,
    DAYBIT_DB_PATH: dbPath,
    DAYBIT_LOG_DIR: logDir,
    WEBVIEW2_USER_DATA_FOLDER: webviewDir,
    DAYBIT_ISOLATED_FRONTEND_URL: 'http://127.0.0.1:4194/',
  }

  let initChild = null
  let child = null
  try {
    // 1. Cold launch initializes V16 schema cleanly
    initChild = spawn(exePath, [], { cwd: repoRoot, env, stdio: 'ignore', windowsHide: true })
    const ver = await waitForDbInit(dbPath)
    assert.equal(ver, 16)
    await sleep(1000)
    killPidTree(initChild.pid)
    initChild = null
    await sleep(800)

    // 2. Seed 91,250 activity_sessions (50/day * 1,825 days)
    const tSeed = performance.now()
    const db = new DatabaseSync(dbPath)
    db.exec('PRAGMA journal_mode=WAL;')
    db.exec('BEGIN TRANSACTION;')
    const stmt = db.prepare(`
      INSERT INTO activity_sessions (
        id, user_id, device_id, source, source_type, app_name,
        start_time, end_time, duration_seconds, detail_level,
        classification, category, sync_status, version, created_at, updated_at
      ) VALUES (?, 'usr-1', 'dev-1', 'desktop_agent', 'app', 'Code.exe', ?, ?, 600, 'detailed', 'Productive', 'Development', 'local_only', 1, ?, ?)
    `)
    const baseSec = Math.floor(Date.UTC(2022, 0, 1, 0, 0, 0) / 1000)
    for (let day = 0; day < 1825; day++) {
      const dSec = baseSec + day * 86400
      for (let slot = 0; slot < 50; slot++) {
        const s = dSec + slot * 900
        const e = s + 600
        const sIso = new Date(s * 1000).toISOString()
        const eIso = new Date(e * 1000).toISOString()
        stmt.run(`act03-${day}-${slot}`, sIso, eIso, sIso, eIso)
      }
    }
    db.exec('COMMIT;')
    const seedMs = +(performance.now() - tSeed).toFixed(2)
    const dbBytes = fs.statSync(dbPath).size
    const walPath = `${dbPath}-wal`
    const walBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0
    db.close()

    // 3. Launch native daybit-desktop.exe against 91,250-row V16 DB & measure process tree
    const tStart = performance.now()
    child = spawn(exePath, [], { cwd: repoRoot, env, stdio: 'ignore', windowsHide: true })
    await sleep(4500)
    const startupStats = getProcessTreeStats(child.pid)
    const startupElapsedMs = +(performance.now() - tStart).toFixed(1)

    await sleep(4000)
    const idleStats = getProcessTreeStats(child.pid)
    const cpuDeltaSteady = +(idleStats.cpuS - startupStats.cpuS).toFixed(3)

    killPidTree(child.pid)
    child = null
    await sleep(800)

    const checkDb = new DatabaseSync(dbPath)
    const integrity = checkDb.prepare('PRAGMA integrity_check;').get()
    const rowCount = checkDb.prepare('SELECT COUNT(*) as c FROM activity_sessions;').get().c
    checkDb.close()
    assert.equal(integrity.integrity_check, 'ok')
    assert.equal(rowCount, 91250)

    console.log(JSON.stringify({
      rows: rowCount,
      seedMs,
      dbMB: +(dbBytes / (1024 * 1024)).toFixed(2),
      walMB: +(walBytes / (1024 * 1024)).toFixed(2),
      startupElapsedMs,
      startupTree: startupStats,
      steadyTree: idleStats,
      steadyCpuDeltaSecOver4s: cpuDeltaSteady,
    }, null, 2))
  } finally {
    killPidTree(initChild?.pid)
    killPidTree(child?.pid)
    killPidTree(vite?.pid)
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
