import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { UpdaterService } from '../../src/core/services/updaterService'
import { releaseService } from '../../src/core/services/releaseService'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PROJECT_ROOT = path.resolve(__dirname, '../..')
const TAURI_CONF_PATH = path.join(PROJECT_ROOT, 'src-tauri/tauri.conf.json')
const TAURI_SIGNED_CONF_PATH = path.join(PROJECT_ROOT, 'src-tauri/tauri.signed.conf.json')
const SIGN_SCRIPT_PATH = path.join(PROJECT_ROOT, 'scripts/sign-windows.ps1')
const SIGN_CMD_PATH = path.join(PROJECT_ROOT, 'scripts/sign-windows.cmd')
const VERIFY_SCRIPT_PATH = path.join(PROJECT_ROOT, 'scripts/verify-release.ps1')
const POWERSHELL_COMMAND = process.env.DAYBIT_TEST_POWERSHELL || (() => {
  const candidates = process.platform === 'win32' ? ['powershell', 'pwsh'] : ['pwsh', 'powershell']
  for (const candidate of candidates) {
    try {
      execFileSync(
        candidate,
        [
          '-NoProfile',
          '-Command',
          "if ((Get-Command Get-FileHash -ErrorAction SilentlyContinue) -and (Get-Command Get-AuthenticodeSignature -ErrorAction SilentlyContinue)) { exit 0 } else { exit 1 }",
        ],
        { stdio: 'ignore' },
      )
      return candidate
    } catch {
      // Try the next installed PowerShell host when required security cmdlets are unavailable.
    }
  }
  return candidates[0]
})()

// Create a unique, isolated OS temporary directory per test execution.
// Strictly adheres to NIRAV-LEGAL-001 v2.0: NEVER touches or mutates project scratch/
function createIsolatedTestDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'daybit-sign-test-'))
}

function createReleaseFixture(parentDir: string): string {
  const root = path.join(parentDir, 'repo')
  const releaseDir = path.join(root, 'src-tauri/target/release')
  const nsisDir = path.join(releaseDir, 'bundle/nsis')
  const manifestDir = path.join(root, 'src/extension/manifests')
  const generatedNsiDir = path.join(releaseDir, 'nsis/x64')
  fs.mkdirSync(nsisDir, { recursive: true })
  fs.mkdirSync(manifestDir, { recursive: true })
  fs.mkdirSync(generatedNsiDir, { recursive: true })
  fs.mkdirSync(path.join(root, 'src-tauri/nsis'), { recursive: true })

  fs.copyFileSync(TAURI_CONF_PATH, path.join(root, 'src-tauri/tauri.conf.json'))
  fs.copyFileSync(path.join(PROJECT_ROOT, 'src-tauri/Cargo.toml'), path.join(root, 'src-tauri/Cargo.toml'))
  fs.copyFileSync(path.join(PROJECT_ROOT, 'src-tauri/nsis/installer.nsi'), path.join(root, 'src-tauri/nsis/installer.nsi'))
  fs.copyFileSync(path.join(PROJECT_ROOT, 'src-tauri/nsis/hooks.nsh'), path.join(root, 'src-tauri/nsis/hooks.nsh'))
  fs.copyFileSync(
    path.join(PROJECT_ROOT, 'src/extension/manifests/daybit-host-chrome.json'),
    path.join(manifestDir, 'daybit-host-chrome.json'),
  )
  fs.copyFileSync(
    path.join(PROJECT_ROOT, 'src/extension/manifests/daybit-host-firefox.json'),
    path.join(manifestDir, 'daybit-host-firefox.json'),
  )

  const realHost = path.join(PROJECT_ROOT, 'src-tauri/target/release/daybit-host.exe')
  assert.ok(fs.existsSync(realHost), 'local host binary is required to make isolated signature fixtures')
  fs.copyFileSync(realHost, path.join(releaseDir, 'daybit-desktop.exe'))
  fs.copyFileSync(realHost, path.join(releaseDir, 'daybit-host.exe'))
  const setupName = `Daybit_${JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf-8')).version}_x64-setup.exe`
  fs.copyFileSync(realHost, path.join(nsisDir, setupName))
  fs.writeFileSync(
    path.join(releaseDir, 'nsis/x64/installer.nsi'),
    'File /a "/oname=daybit-host.exe"\nFile /a "/oname=daybit-host-chrome.json"\nFile /a "/oname=daybit-host-firefox.json"\n',
  )
  const freshTime = new Date(Date.now() + 2000)
  fs.utimesSync(path.join(nsisDir, setupName), freshTime, freshTime)
  return root
}

function checkPowerShellCmdlet(cmdlet: string): boolean {
  try {
    const res = execFileSync(
      POWERSHELL_COMMAND,
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `try { if (-not (Get-Command ${cmdlet} -ErrorAction SilentlyContinue)) { Import-Module Microsoft.PowerShell.Security, Microsoft.PowerShell.Utility -ErrorAction SilentlyContinue; if (-not (Get-Command ${cmdlet} -ErrorAction SilentlyContinue)) { Import-Module "$PSHOME\\Modules\\Microsoft.PowerShell.Security", "$PSHOME\\Modules\\Microsoft.PowerShell.Utility" -ErrorAction SilentlyContinue } } } catch {}; if (Get-Command ${cmdlet} -ErrorAction SilentlyContinue) { "OK" } else { "NO" }`,
      ],
      { encoding: 'utf-8', env: process.env },
    ).trim()
    return res === 'OK'
  } catch {
    return false
  }
}

// -----------------------------------------------------------------------------
// Test Vector 1 & 2: Default Unsigned Release Configuration (No signCommand)
// -----------------------------------------------------------------------------
test('Windows Release Suite - 1. Default Configuration Has Zero Signing Invocation', () => {
  assert.ok(fs.existsSync(TAURI_CONF_PATH), 'tauri.conf.json must exist')
  const conf = JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf-8'))

  assert.ok(conf.bundle, 'bundle section must exist in tauri.conf.json')
  assert.ok(conf.bundle.windows, 'bundle.windows must be configured')

  const win = conf.bundle.windows
  assert.equal(win.digestAlgorithm, 'sha256', 'digestAlgorithm must be sha256')
  assert.equal(win.timestampUrl, 'http://ts.ssl.com', 'timestampUrl must point to SSL.com TSA')
  assert.equal(win.tsp, true, 'tsp must be enabled for RFC 3161 protocol')
  assert.equal(win.allowDowngrades, false, 'allowDowngrades must be false')

  // Zero-Cost Invariant: Default public release NEVER invokes signCommand
  assert.equal(
    win.signCommand,
    undefined,
    'Default tauri.conf.json must NOT contain signCommand so unsigned release builds without signing tools',
  )
  assert.equal(
    win.certificateThumbprint,
    undefined,
    'certificateThumbprint must never be committed to git',
  )
})

// -----------------------------------------------------------------------------
// Test Vector 3 & 4: Optional Signed Mode Isolation (tauri.signed.conf.json)
// -----------------------------------------------------------------------------
test('Windows Release Suite - 2. Optional Authenticode Mode Remains Isolated', () => {
  assert.ok(fs.existsSync(TAURI_SIGNED_CONF_PATH), 'tauri.signed.conf.json must exist')
  const signedConf = JSON.parse(fs.readFileSync(TAURI_SIGNED_CONF_PATH, 'utf-8'))

  assert.ok(signedConf.bundle?.windows?.signCommand, 'signCommand must be isolated in tauri.signed.conf.json')
  assert.equal(signedConf.bundle.windows.signCommand.cmd, 'cmd')
  assert.ok(
    signedConf.bundle.windows.signCommand.args.some((a: string) => a.includes('%1')),
    'signCommand must include %1 placeholder for target files',
  )

  // Verify scripts/sign-windows.cmd exists and can be dispatched
  assert.ok(fs.existsSync(SIGN_CMD_PATH), 'scripts/sign-windows.cmd must exist')
  assert.ok(fs.existsSync(SIGN_SCRIPT_PATH), 'scripts/sign-windows.ps1 must exist')
})

// -----------------------------------------------------------------------------
// Test Vector 5: Real Installer Artifact & Authenticode Inspection
// -----------------------------------------------------------------------------
test('Windows Release Suite - 3. Real NSIS Installer Artifact & Checksum Invariants', (t) => {
  const installerPath = path.join(
    PROJECT_ROOT,
    'src-tauri/target/release/bundle/nsis/Daybit_1.0.0_x64-setup.exe',
  )
  assert.ok(fs.existsSync(installerPath), 'Real NSIS setup installer must exist')

  const stat = fs.statSync(installerPath)
  assert.ok(stat.size > 1024 * 1024, `Installer size must be > 1MB (actual: ${stat.size} bytes)`)

  if (!checkPowerShellCmdlet('Get-AuthenticodeSignature')) {
    t.skip('Authenticode cmdlet is unavailable in this PowerShell host; artifact signature status was not verified.')
    return
  }

  // Inspect Authenticode signature on real artifact: MUST be Unsigned
  const sigOut = execFileSync(
    POWERSHELL_COMMAND,
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `try { if (-not (Get-Command Get-AuthenticodeSignature -ErrorAction SilentlyContinue)) { Import-Module Microsoft.PowerShell.Security -ErrorAction SilentlyContinue; if (-not (Get-Command Get-AuthenticodeSignature -ErrorAction SilentlyContinue)) { Import-Module "$PSHOME\\Modules\\Microsoft.PowerShell.Security" -ErrorAction SilentlyContinue } } } catch {}; (Get-AuthenticodeSignature -LiteralPath '${installerPath}').Status.ToString()`,
    ],
    { encoding: 'utf-8', env: process.env },
  ).trim()

  assert.equal(sigOut, 'NotSigned', 'Real installer must be strictly unsigned in zero-cost release mode')
})

// -----------------------------------------------------------------------------
// Test Vector 6: Release Checksum Manifest Generation (verify-release.ps1)
// -----------------------------------------------------------------------------
test('Windows Release Suite - 4. Portable manifest generation and read-only strict verification', (t) => {
  if (!checkPowerShellCmdlet('Get-AuthenticodeSignature') || !checkPowerShellCmdlet('Get-FileHash')) {
    t.skip('PowerShell security/hash cmdlets are unavailable in the selected host; release verification cannot be executed.')
    return
  }

  const tempDir = createIsolatedTestDir()
  try {
    const fixtureRoot = createReleaseFixture(tempDir)
    const manifestOutPath = path.join(tempDir, 'expected_release_checksums.json')
    const sha256SumsOutPath = path.join(tempDir, 'expected_SHA256SUMS.txt')
    const run = (args: string[]) => {
      try {
        return execFileSync(
          POWERSHELL_COMMAND,
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', VERIFY_SCRIPT_PATH, ...args],
          { encoding: 'utf-8', env: process.env, stdio: 'pipe' },
        )
      } catch (error: any) {
        error.message = `${error.message}\n${error.stdout ?? ''}\n${error.stderr ?? ''}`
        throw error
      }
    }

    const output = run([
      '-Mode', 'GenerateManifest',
        '-ProjectRoot',
      fixtureRoot,
      '-ManifestPath', manifestOutPath,
      '-Sha256SumsPath', sha256SumsOutPath,
    ])
    assert.ok(output.includes('Generated portable manifest'))

    assert.ok(fs.existsSync(manifestOutPath), 'JSON manifest must exist')
    const manifest = JSON.parse(fs.readFileSync(manifestOutPath, 'utf-8').replace(/^\uFEFF/, ''))
    assert.equal(manifest.productName, 'Daybit')
    assert.equal(manifest.schemaVersion, 1)
    assert.equal(manifest.artifacts.length, 5)
    assert.ok(manifest.artifacts.every((a: any) => !path.isAbsolute(a.path) && !a.path.includes('\\')))
    assert.ok(manifest.artifacts.every((a: any) => /^[a-f0-9]{64}$/.test(a.sha256)))

    const manifestBefore = fs.readFileSync(manifestOutPath)
    const verified = run([
      '-Mode', 'StrictUnsigned',
      '-ProjectRoot', fixtureRoot,
      '-ExpectedManifestPath', manifestOutPath,
    ])
    assert.ok(verified.includes('[PASS] StrictUnsigned verified exact artifact set (5 files)'))
    assert.deepEqual(fs.readFileSync(manifestOutPath), manifestBefore, 'verification must not rewrite expected values')

    assert.throws(
      () => run(['-Mode', 'StrictSigned', '-ProjectRoot', fixtureRoot, '-ExpectedManifestPath', manifestOutPath]),
      (error: any) => String(error.stderr ?? error.message).includes('not validly'),
      'strict signed mode must reject unsigned fixture artifacts',
    )

    assert.ok(fs.existsSync(sha256SumsOutPath), 'SHA256SUMS.txt must exist')
    const sumsContent = fs.readFileSync(sha256SumsOutPath, 'utf-8')
    assert.ok(sumsContent.includes('src-tauri/target/release/bundle/nsis/Daybit_1.0.0_x64-setup.exe'))

    assert.throws(
      () => run(['-Mode', 'GenerateManifest', '-ProjectRoot', fixtureRoot, '-ManifestPath', manifestOutPath]),
      /Refusing to overwrite existing manifest/s,
      'generation must refuse to overwrite a previously generated expected manifest',
    )
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

// -----------------------------------------------------------------------------
// Test Vector 7: Missing & Empty Installer Detection
// -----------------------------------------------------------------------------
test('Windows Release Suite - 5. Verification requires an explicit mode and complete non-empty artifact set', () => {
  assert.throws(
    () => execFileSync(POWERSHELL_COMMAND, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', VERIFY_SCRIPT_PATH], { encoding: 'utf-8', stdio: 'pipe' }),
    (err: any) => {
      assert.equal(err.status, 1)
      assert.match(`${err.stderr || ''}${err.stdout || ''}`, /Mode/)
      return true
    },
  )

  const tempDir = createIsolatedTestDir()
  try {
    const fixtureRoot = createReleaseFixture(tempDir)
    const missingHost = path.join(fixtureRoot, 'src-tauri/target/release/daybit-host.exe')
    fs.rmSync(missingHost)
    assert.throws(
      () => execFileSync(POWERSHELL_COMMAND, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', VERIFY_SCRIPT_PATH, '-Mode', 'GenerateManifest', '-ProjectRoot', fixtureRoot, '-ManifestPath', path.join(tempDir, 'missing.json')], { encoding: 'utf-8', stdio: 'pipe' }),
      /Required artifact .*daybit-host\.exe.*missing/s,
    )
    fs.copyFileSync(path.join(PROJECT_ROOT, 'src-tauri/target/release/daybit-host.exe'), missingHost)
    fs.writeFileSync(missingHost, '')

    assert.throws(
      () => execFileSync(POWERSHELL_COMMAND, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', VERIFY_SCRIPT_PATH, '-Mode', 'GenerateManifest', '-ProjectRoot', fixtureRoot, '-ManifestPath', path.join(tempDir, 'empty.json')], { encoding: 'utf-8', stdio: 'pipe' }),
      /Required artifact .*daybit-host\.exe.*empty/s,
    )
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

// -----------------------------------------------------------------------------
// Test Vector 8: Optional Signed Mode Fail-Closed Invariants
// -----------------------------------------------------------------------------
test('Windows Release Suite - 6. Explicitly Requested Production Signing Fails Closed', () => {
  assert.throws(
    () => {
      execFileSync(
        POWERSHELL_COMMAND,
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          SIGN_SCRIPT_PATH,
          '-Mode',
          'Production',
          '-ProjectRoot',
          PROJECT_ROOT,
        ],
        { encoding: 'utf-8', stdio: 'pipe' },
      )
    },
    (err: any) => {
      assert.equal(err.status, 1, 'Production mode without thumbprint must exit with code 1')
      const stderr = err.stderr || err.stdout || ''
      assert.ok(stderr.includes('CRITICAL CONFIGURATION ERROR'))
      return true
    },
  )

  assert.throws(
    () => {
      execFileSync(
        POWERSHELL_COMMAND,
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          SIGN_SCRIPT_PATH,
          '-Mode',
          'Production',
          '-CertThumbprint',
          '0123456789ABCDEF0123456789ABCDEF01234567',
          '-ProjectRoot',
          PROJECT_ROOT,
        ],
        { encoding: 'utf-8', stdio: 'pipe' },
      )
    },
    (err: any) => {
      assert.equal(err.status, 1, 'Production mode with missing cert must exit with code 1')
      const stderr = err.stderr || err.stdout || ''
      assert.ok(stderr.includes('CRITICAL SIGNING ERROR'))
      return true
    },
  )
})

// -----------------------------------------------------------------------------
// Test Vector 9: Unsigned Development Mode Invariant
// -----------------------------------------------------------------------------
test('Windows Release Suite - 7. Development and Dry-Run Workflows Remain Functional', () => {
  const output = execFileSync(
    POWERSHELL_COMMAND,
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      SIGN_SCRIPT_PATH,
      '-Mode',
      'UnsignedDevelopment',
      '-ProjectRoot',
      PROJECT_ROOT,
    ],
    { encoding: 'utf-8', env: process.env },
  )

  assert.ok(output.includes('Mode: UnsignedDevelopment'))
  assert.ok(output.includes('Execution completed successfully in UnsignedDevelopment mode.'))
})

// -----------------------------------------------------------------------------
// Test Vector 10: Accurate Unsigned Release Metadata in releaseService
// -----------------------------------------------------------------------------
test('Windows Release Suite - 8. Accurate Unsigned Metadata & SmartScreen Guidance', () => {
  const manifest = releaseService.getManifest()
  const windows = manifest.artifacts.windows

  assert.equal(windows.signingStatus, 'unsigned')
  assert.equal(windows.downloadUrl, undefined, 'Downloads must not be activated until release approval')
  assert.ok(windows.smartScreenNotice?.includes('Unknown Publisher'))
  assert.ok(windows.smartScreenNotice?.includes('More info'))
  assert.ok(windows.smartScreenNotice?.includes('Run anyway'))
  assert.ok(windows.installInstructions.some((i: string) => i.includes('Unknown Publisher')))
})

// -----------------------------------------------------------------------------
// Test Vector 11: In-App Updater Ed25519 & SQLite Backup Invariant
// -----------------------------------------------------------------------------
test('Windows Release Suite - 9. In-App Updater Ed25519 Cryptographic Verification Preserved', async () => {
  const updater = UpdaterService.getInstance()
  assert.equal(updater.getStatus(), 'idle')

  const downgradeCandidate = {
    version: '0.9.0',
    releaseDate: '2026-10-01',
    releaseNotes: 'Downgrade attempt',
    packageUrl: 'https://releases.daybit.app/v0.9.0/update.tar.gz',
    packageSizeBytes: 50 * 1024 * 1024,
    sha256: 'a'.repeat(64),
    signature: 'b'.repeat(64),
    mandatory: false,
  }

  const success = await updater.startSafeUpdate(downgradeCandidate)
  assert.equal(success, false, 'Downgrade updates must be strictly rejected')
  assert.equal(updater.getLastError()?.code, 'SIGNATURE_INVALID')
})

// -----------------------------------------------------------------------------
// Test Vector 12: Strict Tauri Windows Schema Validation
// -----------------------------------------------------------------------------
test('Windows Release Suite - 10. Strict Schema Compliance (bundle.windows)', () => {
  const schemaPath = path.join(PROJECT_ROOT, 'node_modules/@tauri-apps/cli/config.schema.json')
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf-8'))
  const conf = JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf-8'))

  const winConfigSchema = schema.definitions.WindowsConfig
  assert.equal(winConfigSchema.additionalProperties, false)

  const configuredKeys = Object.keys(conf.bundle.windows)
  const allowedKeys = Object.keys(winConfigSchema.properties)

  for (const key of configuredKeys) {
    assert.ok(allowedKeys.includes(key), `Property '${key}' must be valid in Tauri WindowsConfig`)
  }

  assert.equal(conf.bundle.windows.allowDowngrades, false)
})

// -----------------------------------------------------------------------------
// Test Vector 13: Native Host Packaging Configuration & Manifest Separation (Task 6.2)
// -----------------------------------------------------------------------------
test('Windows Release Suite - 11. Native Host Resources & Sibling Manifest Configuration', async () => {
  const conf = JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf-8'))
  const cargoToml = fs.readFileSync(path.join(PROJECT_ROOT, 'src-tauri/Cargo.toml'), 'utf-8')

  assert.match(cargoToml, /name\s*=\s*"daybit-host"/, 'Cargo.toml must declare daybit-host binary')
  assert.equal(
    conf.bundle.externalBin,
    undefined,
    'bundle.externalBin must not duplicate Cargo [[bin]] daybit-host target',
  )
  assert.deepEqual(
    conf.bundle.targets,
    ['nsis'],
    'src-tauri/tauri.conf.json bundle.targets must be strictly ["nsis"] for approved Windows release',
  )

  assert.ok(
    conf.bundle.resources && typeof conf.bundle.resources === 'object' && !Array.isArray(conf.bundle.resources),
    'bundle.resources must map native host manifests explicitly as $INSTDIR siblings',
  )
  assert.equal(
    conf.bundle.resources['../src/extension/manifests/daybit-host-chrome.json'],
    'daybit-host-chrome.json',
  )
  assert.equal(
    conf.bundle.resources['../src/extension/manifests/daybit-host-firefox.json'],
    'daybit-host-firefox.json',
  )
  assert.equal(
    conf.bundle.windows?.nsis?.template,
    'nsis/installer.nsi',
    'NSIS template must be configured to sanitized nsis/installer.nsi for Phase 6 Task 6.3',
  )
  assert.equal(
    conf.bundle.windows?.nsis?.installerHooks,
    'nsis/hooks.nsh',
    'NSIS installerHooks must be configured to nsis/hooks.nsh for Phase 6 Task 6.3',
  )

  const { validateNativeHostManifestTemplates, validateTauriNativeHostBundleConfig } = await import(
    '../../scripts/prepare-native-host.mjs'
  )
  validateTauriNativeHostBundleConfig(TAURI_CONF_PATH)
  const { chrome, firefox } = validateNativeHostManifestTemplates()
  assert.equal(chrome.path, 'daybit-host.exe')
  assert.equal(firefox.path, 'daybit-host.exe')
  assert.ok(Array.isArray(chrome.allowed_origins) && chrome.allowed_origins.length > 0)
  assert.ok(Array.isArray(firefox.allowed_extensions) && firefox.allowed_extensions.length > 0)
  assert.equal('allowed_extensions' in chrome, false)
  assert.equal('allowed_origins' in firefox, false)
})

// -----------------------------------------------------------------------------
// Test Vector 14: prepare-native-host Validation & Negative Rejection
// -----------------------------------------------------------------------------
test('Windows Release Suite - 12. prepare-native-host Validation & Rejection Rules', async () => {
  const { prepareNativeHostArtifacts, sha256File } = await import('../../scripts/prepare-native-host.mjs')
  const tempDir = createIsolatedTestDir()

  try {
    const releaseExe = path.join(tempDir, 'daybit-host.exe')
    const chromeManifest = path.join(tempDir, 'daybit-host-chrome.json')
    const firefoxManifest = path.join(tempDir, 'daybit-host-firefox.json')

    fs.writeFileSync(releaseExe, Buffer.from('MZ-daybit-host-test-payload'))
    fs.writeFileSync(
      chromeManifest,
      JSON.stringify({
        name: 'app.daybit.desktop',
        description: 'Daybit host',
        path: 'daybit-host.exe',
        type: 'stdio',
        allowed_origins: ['chrome-extension://mkiklibmjakkbpdlalfdabocieimhjcj/'],
      }),
    )
    fs.writeFileSync(
      firefoxManifest,
      JSON.stringify({
        name: 'app.daybit.desktop',
        description: 'Daybit host',
        path: 'daybit-host.exe',
        type: 'stdio',
        allowed_extensions: ['daybit-tracker@daybit.app'],
      }),
    )

    const result = prepareNativeHostArtifacts({
      skipCargoBuild: true,
      tauriConfPath: TAURI_CONF_PATH,
      releaseHostExe: releaseExe,
      chromeManifestPath: chromeManifest,
      firefoxManifestPath: firefoxManifest,
    })

    assert.equal(result.sha256, sha256File(releaseExe))

    // Reject Firefox manifest contaminated with Chromium allowed_origins
    fs.writeFileSync(
      firefoxManifest,
      JSON.stringify({
        name: 'app.daybit.desktop',
        description: 'Daybit host',
        path: 'daybit-host.exe',
        type: 'stdio',
        allowed_extensions: ['daybit-tracker@daybit.app'],
        allowed_origins: ['chrome-extension://mkiklibmjakkbpdlalfdabocieimhjcj/'],
      }),
    )
    assert.throws(
      () =>
        prepareNativeHostArtifacts({
          skipCargoBuild: true,
          tauriConfPath: TAURI_CONF_PATH,
          releaseHostExe: releaseExe,
          chromeManifestPath: chromeManifest,
          firefoxManifestPath: firefoxManifest,
        }),
      /must not include Chromium-only allowed_origins/,
    )

    // Restore Firefox manifest, reject empty 0-byte release executable
    fs.writeFileSync(
      firefoxManifest,
      JSON.stringify({
        name: 'app.daybit.desktop',
        description: 'Daybit host',
        path: 'daybit-host.exe',
        type: 'stdio',
        allowed_extensions: ['daybit-tracker@daybit.app'],
      }),
    )
    fs.writeFileSync(releaseExe, Buffer.alloc(0))
    assert.throws(
      () =>
        prepareNativeHostArtifacts({
          skipCargoBuild: true,
          tauriConfPath: TAURI_CONF_PATH,
          releaseHostExe: releaseExe,
          chromeManifestPath: chromeManifest,
          firefoxManifestPath: firefoxManifest,
        }),
      /empty \(0 bytes\)/,
    )
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

// -----------------------------------------------------------------------------
// Test Vector 15: Signing Pipeline Covers daybit-host.exe, Excludes MSI & Handles Paths with Spaces
// -----------------------------------------------------------------------------
test('Windows Release Suite - 13. Signing Pipeline Covers Host, Excludes MSI & Exercises Paths with Spaces', () => {
  const tempDir = createIsolatedTestDir()

  try {
    const releaseDir = path.join(tempDir, 'src-tauri/target/release')
    const bundleNsisDir = path.join(releaseDir, 'bundle/nsis')
    const bundleMsiDir = path.join(releaseDir, 'bundle/msi')
    fs.mkdirSync(bundleNsisDir, { recursive: true })
    fs.mkdirSync(bundleMsiDir, { recursive: true })
    fs.mkdirSync(path.join(tempDir, 'src-tauri'), { recursive: true })
    fs.copyFileSync(TAURI_CONF_PATH, path.join(tempDir, 'src-tauri/tauri.conf.json'))

    fs.writeFileSync(path.join(releaseDir, 'daybit-desktop.exe'), Buffer.from('desktop'))
    const hostExePath = path.join(releaseDir, 'daybit-host.exe')
    fs.writeFileSync(hostExePath, Buffer.from('host'))
    fs.writeFileSync(path.join(bundleNsisDir, 'Daybit_1.0.0_x64-setup.exe'), Buffer.from('setup'))

    const reportPath = path.join(tempDir, 'sign-report.json')
    const dryRunOutput = execFileSync(
      POWERSHELL_COMMAND,
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        SIGN_SCRIPT_PATH,
        '-Mode',
        'DryRun',
        '-ProjectRoot',
        tempDir,
        '-ReportPath',
        reportPath,
      ],
      { encoding: 'utf-8', env: process.env },
    )

    // Approved release binaries are enumerated explicitly; no MSI is present.
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf-8'))
    const fileNames = new Set(report.map((entry: { FileName: string }) => entry.FileName))
    assert.ok(fileNames.has('daybit-desktop.exe'))
    assert.ok(fileNames.has('daybit-host.exe'))
    assert.ok(fileNames.has('Daybit_1.0.0_x64-setup.exe'))
    assert.equal(fileNames.has('Daybit_1.0.0_x64_en-US.msi'), false, 'MSI must never be included in signing')

    // Verify explicit MSI target alone fails with a nonzero exit
    const msiFilePath = path.join(bundleMsiDir, 'Daybit_1.0.0_x64_en-US.msi')
    fs.writeFileSync(msiFilePath, Buffer.from('incidental-msi'))
    assert.throws(
      () => execFileSync(POWERSHELL_COMMAND, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SIGN_SCRIPT_PATH, '-Mode', 'DryRun', '-ProjectRoot', tempDir], { encoding: 'utf-8', env: process.env, stdio: 'pipe' }),
      /MSI files are not valid release-signing inputs/s,
      'Incidental MSI files must make automatic signing discovery fail closed',
    )
    assert.throws(
      () =>
        execFileSync(
          POWERSHELL_COMMAND,
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            SIGN_SCRIPT_PATH,
            '-Mode',
            'DryRun',
            '-ProjectRoot',
            tempDir,
            '-TargetFiles',
            msiFilePath,
          ],
          { encoding: 'utf-8', env: process.env, stdio: 'pipe' },
        ),
      (err: any) => {
        const combined = `${err.stdout || ''}\n${err.stderr || ''}`
        assert.notEqual(err.status, 0, 'Explicit MSI target alone must terminate with nonzero exit code')
        assert.match(combined, /UNSUPPORTED ARTIFACT ERROR/)
        assert.match(combined, /is an MSI package/i)
        assert.match(combined, /MSI is unsupported/i)
        assert.match(combined, /strictly excluded/i)
        return true
      },
    )

    // Verify explicit MSI target supplied alongside valid PE artifacts also fails with a nonzero exit
    assert.throws(
      () =>
        execFileSync(
          POWERSHELL_COMMAND,
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            SIGN_SCRIPT_PATH,
            '-Mode',
            'DryRun',
            '-ProjectRoot',
            tempDir,
            '-TargetFiles',
            `${hostExePath},${msiFilePath}`,
          ],
          { encoding: 'utf-8', env: process.env, stdio: 'pipe' },
        ),
      (err: any) => {
        const combined = `${err.stdout || ''}\n${err.stderr || ''}`
        assert.notEqual(err.status, 0, 'Explicit MSI target alongside valid PE artifacts must terminate with nonzero exit code')
        assert.match(combined, /UNSUPPORTED ARTIFACT ERROR/)
        assert.match(combined, /is an MSI package/i)
        assert.match(combined, /MSI is unsupported/i)
        assert.match(combined, /strictly excluded/i)
        return true
      },
    )

    // Verify explicit MSI target supplied first alongside valid PE artifacts also fails with a nonzero exit
    assert.throws(
      () =>
        execFileSync(
          POWERSHELL_COMMAND,
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            SIGN_SCRIPT_PATH,
            '-Mode',
            'DryRun',
            '-ProjectRoot',
            tempDir,
            '-TargetFiles',
            `${msiFilePath},${hostExePath}`,
          ],
          { encoding: 'utf-8', env: process.env, stdio: 'pipe' },
        ),
      (err: any) => {
        const combined = `${err.stdout || ''}\n${err.stderr || ''}`
        assert.notEqual(err.status, 0, 'Explicit MSI target first alongside valid PE artifacts must terminate with nonzero exit code')
        assert.match(combined, /UNSUPPORTED ARTIFACT ERROR/)
        assert.match(combined, /is an MSI package/i)
        assert.match(combined, /MSI is unsupported/i)
        assert.match(combined, /strictly excluded/i)
        return true
      },
    )

    // Verify explicit valid PE target alone succeeds with exit code 0
    const validOnlyOutput = execFileSync(
      POWERSHELL_COMMAND,
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        SIGN_SCRIPT_PATH,
        '-Mode',
        'DryRun',
        '-ProjectRoot',
        tempDir,
        '-TargetFiles',
        hostExePath,
      ],
      { encoding: 'utf-8', env: process.env },
    )
    assert.ok(validOnlyOutput.includes('daybit-host.exe'))
    assert.ok(validOnlyOutput.includes('Execution completed successfully in DryRun mode.'))

    // Direct PowerShell invocation accepts an allowlisted host path below a project root containing spaces.
    const spaceRoot = path.join(tempDir, 'Daybit Release Directory With Spaces')
    const spaceHost = path.join(spaceRoot, 'src-tauri/target/release/daybit-host.exe')
    fs.mkdirSync(path.dirname(spaceHost), { recursive: true })
    fs.mkdirSync(path.join(spaceRoot, 'src-tauri'), { recursive: true })
    fs.copyFileSync(TAURI_CONF_PATH, path.join(spaceRoot, 'src-tauri/tauri.conf.json'))
    fs.writeFileSync(spaceHost, Buffer.from('allowlisted-host-with-spaces'))
    const directOutput = execFileSync(POWERSHELL_COMMAND, [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SIGN_SCRIPT_PATH,
      '-Mode', 'DryRun', '-ProjectRoot', spaceRoot, '-TargetFiles', spaceHost,
    ], { encoding: 'utf-8', env: process.env })
    assert.ok(directOutput.includes('daybit-host.exe'))

    // The actual Tauri command uses the Production-only dispatcher. It must fail without a production certificate.
    const signedConf = JSON.parse(fs.readFileSync(TAURI_SIGNED_CONF_PATH, 'utf-8'))
    const tauriCmd = signedConf.bundle.windows.signCommand.cmd
    const tauriArgs = signedConf.bundle.windows.signCommand.args.map((arg: string) => arg.replace('%1', spaceHost))
    assert.ok(fs.readFileSync(SIGN_CMD_PATH, 'utf-8').includes('-Mode Production'))
    assert.throws(
      () => execFileSync(tauriCmd, tauriArgs, { cwd: path.join(PROJECT_ROOT, 'src-tauri'), encoding: 'utf-8', env: process.env, stdio: 'pipe' }),
      (err: any) => {
        const combined = `${err.stdout || ''}\n${err.stderr || ''}`
        assert.notEqual(err.status, 0)
        assert.match(combined, /CRITICAL CONFIGURATION ERROR|CRITICAL SIGNING ERROR/)
        assert.doesNotMatch(combined, /Execution completed successfully in DryRun mode/)
        return true
      },
      'Tauri signed dispatch must fail closed when production signing is unavailable',
    )
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

// -----------------------------------------------------------------------------
// Test Vector 16: Strict release manifest verification, allowlist and MSI rejection
// -----------------------------------------------------------------------------
test('Windows Release Suite - 14. Strict release verification rejects incomplete, altered, extra and MSI artifacts', () => {
  const tempDir = createIsolatedTestDir()
  try {
    const fixtureRoot = createReleaseFixture(tempDir)
    const manifestPath = path.join(tempDir, 'expected-release.json')
    const sumsPath = path.join(tempDir, 'expected-SHA256SUMS.txt')
    const run = (mode: string, extraArgs: string[] = []) => {
      try {
        return execFileSync(
          POWERSHELL_COMMAND,
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', VERIFY_SCRIPT_PATH, '-Mode', mode, '-ProjectRoot', fixtureRoot, ...extraArgs],
          { encoding: 'utf-8', env: process.env, stdio: 'pipe' },
        )
      } catch (error: any) {
        error.message = `${error.message}\n${error.stdout ?? ''}\n${error.stderr ?? ''}`
        throw error
      }
    }
    const generate = (extraArgs: string[] = []) => run('GenerateManifest', ['-ManifestPath', manifestPath, '-Sha256SumsPath', sumsPath, ...extraArgs])
    generate()
    const baselineManifest = fs.readFileSync(manifestPath)
    const pass = run('StrictUnsigned', ['-ExpectedManifestPath', manifestPath])
    assert.ok(pass.includes('verified exact artifact set (5 files)'))
    assert.deepEqual(fs.readFileSync(manifestPath), baselineManifest, 'verification must not rewrite expected values')

    // Expected values with an incomplete artifact set must not qualify.
    const parsed = JSON.parse(baselineManifest.toString('utf-8'))
    const completeRecords = JSON.parse(JSON.stringify(parsed.artifacts))
    parsed.artifacts = parsed.artifacts.slice(1)
    fs.writeFileSync(manifestPath, JSON.stringify(parsed))
    assert.throws(() => run('StrictUnsigned', ['-ExpectedManifestPath', manifestPath]), /artifact sets differ/s)
    // Restore a detached copy: later negative cases mutate individual records.
    parsed.artifacts = JSON.parse(JSON.stringify(completeRecords))
    fs.writeFileSync(manifestPath, JSON.stringify(parsed))

    // Altered trusted hash and unsafe machine-specific paths both fail.
    parsed.artifacts[0].sha256 = '0'.repeat(64)
    fs.writeFileSync(manifestPath, JSON.stringify(parsed))
    assert.throws(() => run('StrictUnsigned', ['-ExpectedManifestPath', manifestPath]), /SHA-256 mismatch/s)
    parsed.artifacts[0].sha256 = completeRecords[0].sha256
    parsed.artifacts[0].path = path.join(fixtureRoot, 'src-tauri/target/release/daybit-host.exe')
    fs.writeFileSync(manifestPath, JSON.stringify(parsed))
    assert.throws(() => run('StrictUnsigned', ['-ExpectedManifestPath', manifestPath]), /safe portable repository-relative path/s)
    parsed.artifacts = JSON.parse(JSON.stringify(completeRecords))
    fs.writeFileSync(manifestPath, JSON.stringify(parsed))

    // Stale/extra executable and MSI packages cannot be ignored.
    const nsisDir = path.join(fixtureRoot, 'src-tauri/target/release/bundle/nsis')
    fs.copyFileSync(path.join(PROJECT_ROOT, 'src-tauri/target/release/daybit-host.exe'), path.join(nsisDir, 'stale-setup.exe'))
    assert.throws(() => run('StrictUnsigned', ['-ExpectedManifestPath', manifestPath]), /Unexpected or stale executable/s)
    fs.rmSync(path.join(nsisDir, 'stale-setup.exe'))
    const msiDir = path.join(fixtureRoot, 'src-tauri/target/release/bundle/msi')
    fs.mkdirSync(msiDir, { recursive: true })
    fs.writeFileSync(path.join(msiDir, 'unauthorized.msi'), 'fixture')
    assert.throws(() => run('StrictUnsigned', ['-ExpectedManifestPath', manifestPath]), /MSI artifact.*unsupported/s)
    fs.rmSync(msiDir, { recursive: true, force: true })

    // An altered artifact cannot pass; restoring the fixture permits the baseline check.
    const host = path.join(fixtureRoot, 'src-tauri/target/release/daybit-host.exe')
    const savedHost = fs.readFileSync(path.join(PROJECT_ROOT, 'src-tauri/target/release/daybit-host.exe'))
    fs.writeFileSync(host, 'altered-content')
    assert.throws(() => run('StrictUnsigned', ['-ExpectedManifestPath', manifestPath]), /SHA-256 mismatch/s)
    fs.writeFileSync(host, savedHost)
    assert.ok(run('StrictUnsigned', ['-ExpectedManifestPath', manifestPath]).includes('verified exact artifact set'))

    // Extension archives are an explicit technical option, not an implied release decision.
    fs.mkdirSync(path.join(fixtureRoot, 'dist-extension'), { recursive: true })
    fs.writeFileSync(path.join(fixtureRoot, 'dist-extension/daybit-chromium-v1.0.0.zip'), 'chromium fixture')
    fs.writeFileSync(path.join(fixtureRoot, 'dist-extension/daybit-firefox-v1.0.0.zip'), 'firefox fixture')
    const optionalManifest = path.join(tempDir, 'expected-with-extensions.json')
    run('GenerateManifest', ['-ManifestPath', optionalManifest, '-IncludeExtensionArchives'])
    assert.throws(() => run('StrictUnsigned', ['-ExpectedManifestPath', optionalManifest]), /artifact sets differ/s)
    assert.ok(run('StrictUnsigned', ['-ExpectedManifestPath', optionalManifest, '-IncludeExtensionArchives']).includes('(7 files)'))
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})
// Test Vector 17: Workspace Native Host & NSIS Sibling Layout Verification
// -----------------------------------------------------------------------------
test('Windows Release Suite - 15. Workspace Native Host Binary & NSIS Sibling Layout', () => {
  const releaseHost = path.join(PROJECT_ROOT, 'src-tauri/target/release/daybit-host.exe')
  assert.ok(fs.existsSync(releaseHost), 'src-tauri/target/release/daybit-host.exe must exist')
  assert.ok(fs.statSync(releaseHost).size > 0)

  const nsisScript = path.join(PROJECT_ROOT, 'src-tauri/target/release/nsis/x64/installer.nsi')
  if (fs.existsSync(nsisScript)) {
    const content = fs.readFileSync(nsisScript, 'utf-8')
    assert.ok(content.includes('File /a "/oname=daybit-host.exe"'), 'NSIS must install daybit-host.exe into $INSTDIR')
    assert.ok(
      content.includes('File /a "/oname=daybit-host-chrome.json"'),
      'NSIS must install daybit-host-chrome.json into $INSTDIR',
    )
    assert.ok(
      content.includes('File /a "/oname=daybit-host-firefox.json"'),
      'NSIS must install daybit-host-firefox.json into $INSTDIR',
    )
    assert.ok(content.includes('Delete "$INSTDIR\\daybit-host.exe"'), 'NSIS uninstall must delete daybit-host.exe')
    assert.ok(
      content.includes('Delete "$INSTDIR\\daybit-host-chrome.json"'),
      'NSIS uninstall must delete daybit-host-chrome.json',
    )
    assert.ok(
      content.includes('Delete "$INSTDIR\\daybit-host-firefox.json"'),
      'NSIS uninstall must delete daybit-host-firefox.json',
    )
  }
})

// -----------------------------------------------------------------------------
// Test Vector 18: NSIS Installer Lifecycle & Browser Registration (Task 6.3)
// -----------------------------------------------------------------------------
test('Windows Release Suite - 16. NSIS Installer Lifecycle & Browser Registration (Task 6.3)', (t) => {
  const nsiTemplatePath = path.join(PROJECT_ROOT, 'src-tauri/nsis/installer.nsi')
  const nshHooksPath = path.join(PROJECT_ROOT, 'src-tauri/nsis/hooks.nsh')
  const tauriConf = JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf-8'))

  // 1. Configuration check
  assert.equal(
    tauriConf.bundle?.windows?.nsis?.template,
    'nsis/installer.nsi',
    'tauri.conf.json must point bundle.windows.nsis.template to nsis/installer.nsi',
  )
  assert.equal(
    tauriConf.bundle?.windows?.nsis?.installerHooks,
    'nsis/hooks.nsh',
    'tauri.conf.json must point bundle.windows.nsis.installerHooks to nsis/hooks.nsh',
  )

  // 2. Custom Sanitized Template check (F17 compliance)
  assert.ok(fs.existsSync(nsiTemplatePath), 'Sanitized installer.nsi template must exist')
  const nsiContent = fs.readFileSync(nsiTemplatePath, 'utf-8')
  assert.ok(nsiContent.length > 10000, 'installer.nsi must be a complete NSIS template')

  assert.equal(nsiContent.includes('deleteAppData'), false, 'installer.nsi must excise deleteAppData')
  assert.equal(nsiContent.includes('DeleteAppDataCheckbox'), false, 'installer.nsi must excise DeleteAppDataCheckbox')
  assert.equal(
    /RmDir\s+\/r\s+"\$APPDATA\\\$\{BUNDLEID\}"/.test(nsiContent),
    false,
    'installer.nsi must never delete $APPDATA directory during uninstall',
  )
  assert.equal(
    /RmDir\s+\/r\s+"\$LOCALAPPDATA\\\$\{BUNDLEID\}"/.test(nsiContent),
    false,
    'installer.nsi must never recursively delete $LOCALAPPDATA directory during uninstall',
  )
  assert.ok(nsiContent.includes('!insertmacro NSIS_HOOK_PREINSTALL'))
  assert.ok(nsiContent.includes('!insertmacro NSIS_HOOK_POSTINSTALL'))
  assert.ok(nsiContent.includes('!insertmacro NSIS_HOOK_PREUNINSTALL'))
  assert.ok(nsiContent.includes('!insertmacro NSIS_HOOK_POSTUNINSTALL'))

  // 3. Lifecycle Hooks check (F18, F19, Decision 5, Decision 8)
  assert.ok(fs.existsSync(nshHooksPath), 'hooks.nsh must exist')
  const nshContent = fs.readFileSync(nshHooksPath, 'utf-8')
  assert.ok(nshContent.length > 5000, 'hooks.nsh must be a complete lifecycle hooks implementation')

  // Hook macros
  for (const hook of ['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_POSTINSTALL', 'NSIS_HOOK_PREUNINSTALL', 'NSIS_HOOK_POSTUNINSTALL']) {
    assert.ok(nshContent.includes(`!macro ${hook}`), `hooks.nsh must define macro ${hook}`)
  }

  // Helper and business logic macros
  const requiredMacros = [
    'DaybitStripQuotes',
    'DaybitQueryRegType',
    'DaybitCheckHostProcess',
    'DaybitEnforceHostClosed',
    'DaybitRecordBaseline',
    'DaybitRegisterBrowser',
    'DaybitExecuteRollback',
    'DaybitUnregisterBrowser',
  ]
  for (const m of requiredMacros) {
    assert.ok(nshContent.includes(`!macro ${m}`), `hooks.nsh must define macro ${m}`)
  }

  // Parameterized registry roots
  for (const root of ['REG_PREFIX_CHROME', 'REG_PREFIX_EDGE', 'REG_PREFIX_BRAVE', 'REG_PREFIX_FIREFOX']) {
    assert.ok(nshContent.includes(root), `hooks.nsh must support parameterized root ${root}`)
  }

  // Browser vendor subkeys
  assert.ok(nshContent.includes('Software\\Google\\Chrome\\NativeMessagingHosts'))
  assert.ok(nshContent.includes('Software\\Microsoft\\Edge\\NativeMessagingHosts'))
  assert.ok(nshContent.includes('Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts'))
  assert.ok(nshContent.includes('Software\\Mozilla\\NativeMessagingHosts'))
  assert.ok(nshContent.includes('app.daybit.desktop'))

  // Zero force-kill mandate
  assert.equal(/taskkill\s+\/F/i.test(nshContent), false, 'hooks.nsh must strictly forbid taskkill /F')
  assert.equal(/TerminateProcess/i.test(nshContent), false, 'hooks.nsh must strictly forbid TerminateProcess')

  // F18: advapi32::RegGetValueW usage
  assert.ok(nshContent.includes('advapi32::RegGetValueW'), 'hooks.nsh must call advapi32::RegGetValueW for type check')
  assert.ok(nshContent.includes('0x1000FFFF'), 'hooks.nsh must use RRF_RT_ANY | RRF_NOEXPAND (0x1000FFFF)')

  // 4. Execute Tier 2 Lifecycle Test Harness
  const lifecycleScriptPath = path.join(PROJECT_ROOT, 'scripts/test-installer-lifecycle.ps1')
  assert.ok(fs.existsSync(lifecycleScriptPath), 'scripts/test-installer-lifecycle.ps1 must exist')
  const candidateMakensis = [
    process.env.MAKENSIS_PATH,
    'C:/Users/91756/AppData/Local/tauri/NSIS/makensis.exe',
    'C:/Users/91756/AppData/Local/tauri/NSIS/Bin/makensis.exe',
  ].filter(Boolean) as string[]
  let makensisAvailable = candidateMakensis.some((p) => fs.existsSync(p))
  if (!makensisAvailable) {
    try {
      execFileSync('where.exe', ['makensis.exe'], { encoding: 'utf-8', stdio: 'pipe' })
      makensisAvailable = true
    } catch {
      makensisAvailable = false
    }
  }
  if (!makensisAvailable) {
    t.skip('makensis.exe is unavailable; Tier 2 lifecycle execution was not run by this unit test.')
    return
  }
  const lifecycleResult = execFileSync(
    POWERSHELL_COMMAND,
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', lifecycleScriptPath, '-ProjectRoot', PROJECT_ROOT],
    { encoding: 'utf-8', stdio: 'pipe' },
  )
  assert.ok(lifecycleResult.includes('Tier 2 Installer Lifecycle Test Results'))
  assert.ok(lifecycleResult.includes('Failed: 0'))
})
