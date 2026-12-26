import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

test('NIGHT-12: Independent private Windows distribution prerequisites, NSIS safety, notices, and fail-closed release verification', async () => {
  // 1. License & third-party notices
  const licensesMd = await fs.readFile(path.join(ROOT, 'THIRD-PARTY-LICENSES.md'), 'utf8')
  const notices = await fs.readFile(path.join(ROOT, 'THIRD-PARTY-NOTICES.txt'), 'utf8')
  assert.ok(licensesMd.trim().length > 1000, 'THIRD-PARTY-LICENSES.md must be populated')
  assert.ok(notices.trim().length > 1000, 'THIRD-PARTY-NOTICES.txt must be populated')

  // 2. Tauri bundle & NSIS safety configuration
  const tauriConf = JSON.parse(await fs.readFile(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'))
  assert.deepEqual(tauriConf.bundle?.targets, ['nsis'])
  assert.equal(tauriConf.bundle?.windows?.nsis?.template, 'nsis/installer.nsi')
  assert.equal(tauriConf.bundle?.windows?.nsis?.installerHooks, 'nsis/hooks.nsh')

  const nsi = await fs.readFile(path.join(ROOT, 'src-tauri', 'nsis', 'installer.nsi'), 'utf8')
  assert.equal(/DeleteAppDataCheckbox|RmDir\s+\/r\s+.*APPDATA/i.test(nsi), false, 'NSIS must never wipe user app data')

  // 3. PowerShell syntax check for verify-release.ps1 & package-mpl-source.ps1 + fail-closed StrictUnsigned check
  const psCheck = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `
      $err = $null
      foreach ($f in @('scripts\\verify-release.ps1', 'scripts\\package-mpl-source.ps1')) {
        $tokens = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $f).Path, [ref]$tokens, [ref]$err)
        if ($err -and $err.Count -gt 0) { throw "Parse error in $f" }
      }
      `,
    ],
    { cwd: ROOT, encoding: 'utf8' },
  )
  assert.equal(psCheck.status, 0, `PowerShell parser check failed: ${psCheck.stderr}`)

  // 4. Verify verify-release.ps1 fails closed when expected manifest/artifacts are missing
  const failClosed = spawnSync(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts\\verify-release.ps1', '-Mode', 'StrictUnsigned', '-ProjectRoot', ROOT],
    { cwd: ROOT, encoding: 'utf8' },
  )
  assert.notEqual(failClosed.status, 0, 'StrictUnsigned must fail closed when release artifacts/manifest are absent')
})
