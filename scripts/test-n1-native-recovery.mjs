import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const ROOT = path.resolve(import.meta.dirname, '..')
const EXE = path.join(ROOT, 'src-tauri', 'target', 'debug', 'daybit-desktop.exe')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForDbInit(dbPath, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0) {
      try {
        const db = new DatabaseSync(dbPath)
        const row = db.prepare('SELECT MAX(version) AS v FROM _schema_migrations').get()
        db.close()
        if (row && Number(row.v) >= 15) return Number(row.v)
      } catch {
        // DB may be mid-init
      }
    }
    await sleep(300)
  }
  throw new Error(`Timed out waiting for SQLite init at ${dbPath}`)
}

function killPidTree(pid) {
  try {
    execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {}
}

async function main() {
  assert.ok(fs.existsSync(EXE), `Expected isolated binary at ${EXE}`)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daybit-n1-'))
  const dbPath = path.join(tmpDir, 'daybit.n1.db')
  const logDir = path.join(tmpDir, 'logs')
  const wv2Dir = path.join(tmpDir, 'wv2')
  fs.mkdirSync(logDir, { recursive: true })
  fs.mkdirSync(wv2Dir, { recursive: true })

  // Start isolated vite preview on disposable port 4193
  const vite = spawn('cmd.exe', ['/c', 'npx.cmd', 'vite', 'preview', '--port', '4193', '--host', '127.0.0.1', '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
    windowsHide: true,
  })

  const env = {
    ...process.env,
    DAYBIT_INSTANCE_MUTEX: `DaybitNight02N1_${Date.now()}`,
    DAYBIT_DB_PATH: dbPath,
    DAYBIT_LOG_DIR: logDir,
    WEBVIEW2_USER_DATA_FOLDER: wv2Dir,
    DAYBIT_ISOLATED_FRONTEND_URL: 'http://127.0.0.1:4193/',
  }

  let proc1 = null
  let proc2 = null
  try {
    // Launch 1: Cold native startup & SQLite initialization
    proc1 = spawn(EXE, [], { cwd: ROOT, env, stdio: 'ignore', windowsHide: true })
    const schemaVer = await waitForDbInit(dbPath)
    assert.ok(schemaVer >= 15, `Expected schema >= 15, got ${schemaVer}`)
    await sleep(1500)
    killPidTree(proc1.pid)
    proc1 = null
    await sleep(800)

    // Seed Study timer + partial terminal review batch (1 confirmed, 1 pending_review)
    const nowIso = new Date().toISOString()
    const db = new DatabaseSync(dbPath)
    db.exec(`
      INSERT INTO study_timer_state (
        id, user_id, timer_id, mode, is_running, is_paused, started_at, accumulated_seconds,
        title, target_duration_seconds, alarm_fired, alarm_fired_at, alarm_dismissed, alarm_event_id, updated_at
      ) VALUES (
        'active-timer', 'usr-n1', 'timer-n1', 'timed', 1, 0, '${nowIso}', 1500,
        'N1 Recovery Focus', 1500, 1, '${nowIso}', 0, 'alarm-n1-1', '${nowIso}'
      );
      INSERT INTO study_sessions (
        id, user_id, device_id, resource_id, title, start_time, end_time, duration_seconds,
        source, status, origin_type, cycle_date, parent_batch_id, is_historically_locked,
        sync_status, version, created_at, updated_at, deleted_at
      ) VALUES
      (
        'ss-n1-confirmed', 'usr-n1', 'dev-n1', NULL, 'Cycle 1 Confirmed', '${nowIso}', '${nowIso}', 900,
        'manual', 'confirmed', 'timer_focus', '2026-12-01', 'batch-n1', 0,
        'local_only', 1, '${nowIso}', '${nowIso}', NULL
      ),
      (
        'ss-n1-pending', 'usr-n1', 'dev-n1', NULL, 'Cycle 2 Pending', '${nowIso}', '${nowIso}', 600,
        'manual', 'pending_review', 'timer_focus', '2026-12-02', 'batch-n1', 0,
        'local_only', 1, '${nowIso}', '${nowIso}', NULL
      );
    `)
    db.close()

    // Launch 2: Native relaunch after forced termination
    proc2 = spawn(EXE, [], { cwd: ROOT, env, stdio: 'ignore', windowsHide: true })
    await sleep(3000)
    assert.ok(proc2.exitCode === null, 'Relaunched native process must stay alive')
    killPidTree(proc2.pid)
    proc2 = null
    await sleep(800)

    // Verify DB state post-relaunch: zero duplicated logs, zero fabricated credit, alarm + pending_review preserved
    const dbVerify = new DatabaseSync(dbPath)
    const integrity = dbVerify.prepare('PRAGMA integrity_check').get()
    assert.equal(integrity.integrity_check, 'ok')

    const timerRow = dbVerify.prepare('SELECT * FROM study_timer_state WHERE id = ?').get('active-timer')
    assert.ok(timerRow, 'Running study_timer_state must survive native termination & relaunch')
    assert.equal(timerRow.is_running, 1)
    assert.equal(timerRow.alarm_fired, 1)
    assert.equal(timerRow.alarm_event_id, 'alarm-n1-1')
    assert.equal(timerRow.alarm_dismissed, 0)

    const sessions = dbVerify.prepare("SELECT id, status, duration_seconds FROM study_sessions WHERE parent_batch_id = 'batch-n1' ORDER BY id").all()
    assert.equal(sessions.length, 2, 'No duplicated or fabricated study_sessions rows allowed')
    assert.equal(sessions[0].id, 'ss-n1-confirmed')
    assert.equal(sessions[0].status, 'confirmed')
    assert.equal(sessions[0].duration_seconds, 900)
    assert.equal(sessions[1].id, 'ss-n1-pending')
    assert.equal(sessions[1].status, 'pending_review')
    assert.equal(sessions[1].duration_seconds, 600)
    dbVerify.close()

    console.log('PASS [N1]: Isolated native daybit-desktop.exe startup, termination, relaunch, WAL integrity & Study/alarm recovery verified!')
  } finally {
    if (proc1?.pid) killPidTree(proc1.pid)
    if (proc2?.pid) killPidTree(proc2.pid)
    if (vite?.pid) killPidTree(vite.pid)
    await sleep(500)
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
  }
}

main().catch((err) => {
  console.error('N1 native recovery test failed:', err)
  process.exit(1)
})
