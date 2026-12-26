import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawnSync } from 'node:child_process'

const repoRoot = path.resolve(import.meta.dirname, '../..')
const launcherPath = path.join(repoRoot, 'scripts', 'launch-dev-preview.ps1')

test('1. launch-dev-preview.ps1 passes PowerShell AST syntax check and enforces ownership/mutex/tree cleanup', () => {
  const src = fs.readFileSync(launcherPath, 'utf8')
  assert.ok(src.includes('Local\\DaybitDevPreviewLauncherMutex_'), 'Must serialize concurrent shortcut invocations via named mutex')
  assert.ok(src.includes('Stop-OwnedProcessTree'), 'Must clean up owned wrapper + child Node process tree on timeout')
  assert.ok(src.includes('Test-OwnedViteListener'), 'Must verify Vite listener ownership against Daybit repository')
  assert.ok(src.includes('expectedExePath'), 'Must match exact canonical daybit-desktop.exe path')
  assert.ok(src.includes('$timeoutSeconds = 60'), 'Vite readiness timeout must be 60s')

  const astCheck = spawnSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${launcherPath.replace(/'/g, "''")}',[ref]$t,[ref]$e);if($e.Count -gt 0){exit 1}`,
  ])
  assert.equal(astCheck.status, 0, 'PowerShell AST parser must report 0 syntax errors')
})

test('2. launch-dev-preview.ps1 aborts safely without killing an unrelated process occupying the target port', async () => {
  const port = 4181
  const server = http.createServer((_req, res) => {
    res.writeHead(200)
    res.end('unrelated app')
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  try {
    const res = spawnSync('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      launcherPath,
      '-Port',
      String(port),
      '-ProjectRootOverride',
      repoRoot,
    ], { encoding: 'utf8' })
    assert.notEqual(res.status, 0, 'Launcher must abort when port is occupied by unrelated server')
    assert.ok(res.stdout.includes('unrelated or non-Daybit'), 'Must log unrelated port occupancy')

    // Confirm unrelated server is still alive and serving
    const probe = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(probe.status, 200)
    assert.equal(await probe.text(), 'unrelated app')
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
