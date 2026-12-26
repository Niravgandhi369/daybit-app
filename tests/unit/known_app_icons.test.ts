import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  KNOWN_APP_ICONS,
  getCanonicalAppId,
  resolveKnownAppIcon,
} from '../../src/core/services/knownAppIcons'
import { appMetadataService } from '../../src/core/services/appMetadataService'

test('knownAppIcons: resolves all 8 user-mandated applications with valid data URLs', () => {
  const mandatedApps: [string, string][] = [
    ['Visual Studio Code', 'vscode'],
    ['Code.exe', 'vscode'],
    ['vscode', 'vscode'],
    ['Antigravity', 'antigravity'],
    ['antigravity ide.exe', 'antigravity'],
    ['antigravity.exe', 'antigravity'],
    ['Google Chrome', 'chrome'],
    ['chrome.exe', 'chrome'],
    ['Brave', 'brave'],
    ['brave.exe', 'brave'],
    ['VLC Media Player', 'vlc'],
    ['vlc.exe', 'vlc'],
    ['File Explorer', 'explorer'],
    ['explorer.exe', 'explorer'],
    ['Snipping Tool', 'snippingtool'],
    ['snippingtool.exe', 'snippingtool'],
    ['Daybit', 'daybit'],
    ['daybit-desktop.exe', 'daybit'],
  ]

  for (const [appName, expectedId] of mandatedApps) {
    const canonicalId = getCanonicalAppId(appName)
    assert.equal(
      canonicalId,
      expectedId,
      `Failed to canonicalize "${appName}", expected "${expectedId}", got "${canonicalId}"`
    )

    const iconUrl = resolveKnownAppIcon(appName)
    assert.ok(
      iconUrl && (iconUrl.startsWith('data:image/png;base64,') || iconUrl.startsWith('data:image/svg+xml')),
      `Expected valid icon data URL for "${appName}", got: ${iconUrl?.slice(0, 30)}...`
    )
  }
})

test('knownAppIcons: resolves additional common productivity applications', () => {
  const extraApps = ['figma', 'slack', 'notion']
  for (const id of extraApps) {
    const iconUrl = resolveKnownAppIcon(id)
    assert.ok(iconUrl, `Expected icon for ${id}`)
    assert.ok(
      iconUrl.startsWith('data:image/png;base64,') || iconUrl.startsWith('data:image/svg+xml'),
      `Valid data URL for ${id}`
    )
  }
})

test('knownAppIcons: unknown applications strictly return null without false positive branding', () => {
  const unknownApps = [
    'unknown-custom-tool.exe',
    'my-compiler.exe',
    'calculator.exe',
    'random_app',
    'internal_portal.exe',
    'chrome_extension_debugger', // must not match chrome
    'anti_gravity_simulator', // must not match antigravity
    'daybit_marketing_report.xlsx',
    '',
    '   ',
  ]

  for (const app of unknownApps) {
    const canonicalId = getCanonicalAppId(app)
    assert.equal(canonicalId, null, `Expected null canonicalId for unknown app "${app}", got "${canonicalId}"`)

    const iconUrl = resolveKnownAppIcon(app)
    assert.equal(iconUrl, null, `Expected null icon for unknown app "${app}", got "${iconUrl}"`)
  }
})

test('knownAppIcons: case, whitespace and extension insensitivity', () => {
  assert.equal(resolveKnownAppIcon('  CODE.EXE  '), resolveKnownAppIcon('vscode'))
  assert.equal(resolveKnownAppIcon('CHROME.exe'), resolveKnownAppIcon('Google Chrome'))
  assert.equal(resolveKnownAppIcon('Brave.EXE'), resolveKnownAppIcon('brave'))
  assert.equal(resolveKnownAppIcon('Vlc.exe'), resolveKnownAppIcon('VLC media player'))
  assert.equal(resolveKnownAppIcon('EXPLORER.exe'), resolveKnownAppIcon('File Explorer'))
  assert.equal(resolveKnownAppIcon('Daybit-Desktop.EXE'), resolveKnownAppIcon('daybit'))
})

test('appMetadataService: provides synchronous known icon retrieval in browser mode', () => {
  // Chrome
  const chromeIcon = appMetadataService.getIconDataUrl('chrome.exe')
  assert.ok(chromeIcon?.startsWith('data:image/png;base64,'))

  // VS Code
  const vsCodeIcon = appMetadataService.getIconDataUrl('VS Code')
  assert.ok(vsCodeIcon?.startsWith('data:image/png;base64,'))

  // Daybit
  const daybitIcon = appMetadataService.getIconDataUrl('daybit-desktop.exe')
  assert.ok(daybitIcon?.startsWith('data:image/png;base64,'))

  // Unknown app returns null gracefully
  const unknownIcon = appMetadataService.getIconDataUrl('mystery-app-xyz.exe')
  assert.equal(unknownIcon, null)
})
