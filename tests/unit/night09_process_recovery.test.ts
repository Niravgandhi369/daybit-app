import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const ISOLATED_EXE =
  process.env.DAYBIT_ISOLATED_EXE ||
  path.resolve(process.cwd(), '.cargo-target', 'debug', 'daybit-desktop.exe')

async function waitForFile(filePath: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await fs.access(filePath)
      return true
    } catch {
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  return false
}

function killProcessTree(pid: number): void {
  spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' })
}

test('NIGHT-09: Isolated native binary recovers after abrupt termination, handles orphaned temp files, and blocks duplicate instances', async (t) => {
  try {
    await fs.access(ISOLATED_EXE)
  } catch {
    t.skip(`Isolated native binary not found at ${ISOLATED_EXE}`)
    return
  }

  const runDir = await fs.mkdtemp(path.join(os.tmpdir(), 'daybit-night09-recovery-'))
  const dbPath = path.join(runDir, 'daybit.night09.db')
  const udfDir = path.join(runDir, 'ebwebview')
  const logDir = path.join(runDir, 'logs')
  await fs.mkdir(udfDir, { recursive: true })
  await fs.mkdir(logDir, { recursive: true })

  const env = {
    ...process.env,
    DAYBIT_DB_PATH: dbPath,
    DAYBIT_INSTANCE_MUTEX: `Local\\app.daybit.desktop.night09_${process.pid}_${Date.now()}.lock`,
    DAYBIT_LOG_DIR: logDir,
    WEBVIEW2_USER_DATA_FOLDER: udfDir,
  }

  try {
    // 1. Start isolated native process and kill it abruptly after DB initialization
    const p1 = spawn(ISOLATED_EXE, [], { env, stdio: 'ignore' })
    assert.ok(p1.pid, 'First isolated native process must have PID')
    const dbCreated = await waitForFile(dbPath, 20_000)
    assert.equal(dbCreated, true, 'Isolated SQLite database must be created on startup')
    await new Promise((r) => setTimeout(r, 1000))
    killProcessTree(p1.pid)
    await new Promise((r) => setTimeout(r, 600))

    // 2. Leave an orphaned temp file next to DB, then restart and verify recovery + duplicate-instance blocking
    const orphanTmp = `${dbPath}.tmp`
    await fs.writeFile(orphanTmp, 'partial-interrupted-temp-bytes', 'utf8')

    const p2 = spawn(ISOLATED_EXE, [], { env, stdio: 'ignore' })
    assert.ok(p2.pid, 'Restarted isolated native process must have PID')
    await new Promise((r) => setTimeout(r, 2500))

    // Duplicate instance with same DAYBIT_INSTANCE_MUTEX must exit 0 immediately
    const dup = spawnSync(ISOLATED_EXE, [], { env, timeout: 6000, stdio: 'ignore' })
    assert.equal(dup.status, 0, 'Duplicate isolated instance must exit cleanly with code 0')

    // Cleanly terminate p2
    killProcessTree(p2.pid)
    await new Promise((r) => setTimeout(r, 500))

    // Verify no fatal DB/init errors in isolated logs
    const logFiles = await fs.readdir(logDir)
    for (const lf of logFiles) {
      if (!lf.endsWith('.log')) continue
      const content = await fs.readFile(path.join(logDir, lf), 'utf8')
      assert.equal(/\[PANIC\]|init_database|FATAL/i.test(content), false, `Unexpected fatal error in ${lf}`)
    }
  } finally {
    await fs.rm(runDir, { recursive: true, force: true })
  }
})
