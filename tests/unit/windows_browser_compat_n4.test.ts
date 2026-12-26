import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

test('NIGHT-02 N4: Windows & Browser Compatibility Readiness', async () => {
  // 1. Verify non-ASCII & space-containing paths work cleanly for isolated manifest/storage resolution
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'daybit-n4-'))
  const unicodeDir = path.join(tmpBase, 'Nîráv Test User', 'AppData Local', 'Daybit')
  fs.mkdirSync(unicodeDir, { recursive: true })
  const manifestPath = path.join(unicodeDir, 'daybit-host-chrome.json')

  const chromeManifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src', 'extension', 'manifests', 'daybit-host-chrome.json'), 'utf8')
  )
  const firefoxManifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src', 'extension', 'manifests', 'daybit-host-firefox.json'), 'utf8')
  )

  assert.equal(chromeManifest.name, 'app.daybit.desktop')
  assert.equal(chromeManifest.path, 'daybit-host.exe')
  assert.ok(
    Array.isArray(chromeManifest.allowed_origins) &&
      chromeManifest.allowed_origins.includes('chrome-extension://mkiklibmjakkbpdlalfdabocieimhjcj/'),
    'Chrome/Edge/Brave deterministic extension ID must be pinned'
  )
  assert.equal(firefoxManifest.name, 'app.daybit.desktop')
  assert.equal(firefoxManifest.path, 'daybit-host.exe')
  assert.ok(
    Array.isArray(firefoxManifest.allowed_extensions) &&
      firefoxManifest.allowed_extensions.includes('daybit-tracker@daybit.app'),
    'Firefox Gecko ID must be pinned'
  )

  // Write & read back manifest in space + non-ASCII directory
  const resolvedManifest = { ...chromeManifest, path: path.join(unicodeDir, 'daybit-host.exe') }
  fs.writeFileSync(manifestPath, JSON.stringify(resolvedManifest, null, 2), 'utf8')
  const roundTrip = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  assert.equal(roundTrip.path, path.join(unicodeDir, 'daybit-host.exe'))

  // 2. Verify NSIS installer & hooks preserve user databases ($APPDATA / $LOCALAPPDATA) on uninstall
  const installerNsi = fs.readFileSync(path.join(ROOT, 'src-tauri', 'nsis', 'installer.nsi'), 'utf8')
  const hooksNsh = fs.readFileSync(path.join(ROOT, 'src-tauri', 'nsis', 'hooks.nsh'), 'utf8')
  assert.ok(
    !installerNsi.includes('RmDir /r "$APPDATA') && !installerNsi.includes('RmDir /r "$LOCALAPPDATA'),
    'Installer must never delete user $APPDATA or $LOCALAPPDATA'
  )
  assert.ok(hooksNsh.includes('NSIS_HOOK_PREUNINSTALL') && hooksNsh.includes('NSIS_HOOK_POSTUNINSTALL'))
  assert.ok(hooksNsh.includes('DAYBIT_CHROME_JSON') && hooksNsh.includes('DAYBIT_FIREFOX_JSON'))

  // 3. Verify tauri.conf.json offline CSP & standalone frontendDist
  const tauriConf = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'))
  assert.equal(tauriConf.build.frontendDist, '../dist')
  assert.equal(tauriConf.bundle.windows.allowDowngrades, false)
  assert.ok(tauriConf.app.security.csp.includes("default-src 'self'"))

  fs.rmSync(tmpBase, { recursive: true, force: true })
})
