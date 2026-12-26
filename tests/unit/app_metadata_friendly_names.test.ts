import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  formatFriendlyAppName,
  KNOWN_BROWSER_FRIENDLY_NAMES,
  desktopBridge,
  type AppMetadata,
} from '../../src/core/desktop/desktopBridge'
import {
  AppMetadataService,
  appMetadataService,
} from '../../src/core/services/appMetadataService'

test('formatFriendlyAppName: resolves all canonical user-requested applications', () => {
  const testCases: [string, string][] = [
    ['brave.exe', 'Brave'],
    ['vlc.exe', 'VLC media player'],
    ['daybit-desktop.exe', 'Daybit'],
    ['antigravity ide.exe', 'Antigravity'],
    ['explorer.exe', 'File Explorer'],
    ['telegram.exe', 'Telegram'],
    ['shellhost.exe', 'Windows Shell Host'],
    ['notion.exe', 'Notion'],
  ]

  for (const [input, expected] of testCases) {
    const result = formatFriendlyAppName(input)
    assert.equal(
      result,
      expected,
      `Expected ${input} to resolve to "${expected}", got "${result}"`
    )
  }
})

test('formatFriendlyAppName: case-insensitive matching', () => {
  assert.equal(formatFriendlyAppName('BRAVE.EXE'), 'Brave')
  assert.equal(formatFriendlyAppName('VlC.Exe'), 'VLC media player')
  assert.equal(formatFriendlyAppName('Explorer.EXE'), 'File Explorer')
  assert.equal(formatFriendlyAppName('TeLeGrAm.exe'), 'Telegram')
  assert.equal(formatFriendlyAppName('NOTION.EXE'), 'Notion')
  assert.equal(formatFriendlyAppName('Daybit-Desktop.exe'), 'Daybit')
})

test('formatFriendlyAppName: general developer and productivity software curation', () => {
  const commonApps: [string, string][] = [
    ['code.exe', 'Visual Studio Code'],
    ['chrome.exe', 'Google Chrome'],
    ['firefox.exe', 'Mozilla Firefox'],
    ['msedge.exe', 'Microsoft Edge'],
    ['slack.exe', 'Slack'],
    ['spotify.exe', 'Spotify'],
    ['discord.exe', 'Discord'],
    ['obs64.exe', 'OBS Studio'],
    ['devenv.exe', 'Visual Studio'],
    ['windowsterminal.exe', 'Windows Terminal'],
    ['cmd.exe', 'Command Prompt'],
    ['powershell.exe', 'Windows PowerShell'],
    ['pwsh.exe', 'PowerShell'],
  ]

  for (const [input, expected] of commonApps) {
    assert.equal(
      formatFriendlyAppName(input),
      expected,
      `Failed on ${input}`
    )
  }
})

test('formatFriendlyAppName: algorithmic fallback heuristic for unknown apps', () => {
  assert.equal(formatFriendlyAppName('custom-video-editor.exe'), 'Custom Video Editor')
  assert.equal(formatFriendlyAppName('cool_productivity_tool.exe'), 'Cool Productivity Tool')
  assert.equal(formatFriendlyAppName('simpleapp.exe'), 'Simpleapp')
  assert.equal(formatFriendlyAppName(''), '')
  assert.equal(formatFriendlyAppName('   '), '')
})

test('AppMetadataService: singleton instance guarantees consistent state', () => {
  const instance1 = AppMetadataService.getInstance()
  const instance2 = AppMetadataService.getInstance()
  assert.equal(instance1, instance2)
  assert.equal(instance1, appMetadataService)
})

test('AppMetadataService: synchronous friendly name retrieval without network or delay', () => {
  assert.equal(appMetadataService.getFriendlyName('brave.exe'), 'Brave')
  assert.equal(appMetadataService.getFriendlyName('vlc.exe'), 'VLC media player')
  assert.equal(appMetadataService.getFriendlyName('notion.exe'), 'Notion')
  assert.equal(appMetadataService.getFriendlyName('explorer.exe'), 'File Explorer')
  assert.equal(appMetadataService.getFriendlyName(''), '')
})

test('AppMetadataService: initial icon retrieval returns null gracefully', () => {
  assert.equal(appMetadataService.getIconDataUrl('unknown-app-xyz.exe'), null)
})

test('AppMetadataService: getCachedMetadata returns valid structured representation', () => {
  const meta = appMetadataService.getCachedMetadata('telegram.exe')
  assert.equal(meta.executableName, 'telegram.exe')
  assert.equal(meta.friendlyName, 'Telegram')
  assert.ok(meta.iconDataUrl)
  assert.ok(meta.source)

  const unknownMeta = appMetadataService.getCachedMetadata('unknown-custom-tool.exe')
  assert.equal(unknownMeta.iconDataUrl, null)
})

test('AppMetadataService: batch resolution with in-memory caching and notification', async () => {
  let notifiedCount = 0
  const unsubscribe = appMetadataService.subscribe(() => {
    notifiedCount++
  })

  try {
    const list = ['brave.exe', 'vlc.exe', 'telegram.exe', 'notion.exe']
    const results = await appMetadataService.resolveBatch(list)

    assert.ok(results)
    assert.equal(results['brave.exe'].friendlyName, 'Brave')
    assert.equal(results['vlc.exe'].friendlyName, 'VLC media player')
    assert.equal(results['telegram.exe'].friendlyName, 'Telegram')
    assert.equal(results['notion.exe'].friendlyName, 'Notion')

    // Second call should hit the cache immediately without error
    const cachedResults = await appMetadataService.resolveBatch(list)
    assert.equal(cachedResults['brave.exe'].friendlyName, 'Brave')
  } finally {
    unsubscribe()
  }
})

test('AppMetadataService: batch resolution handles empty, duplicated, and whitespace names', async () => {
  const list = ['', '   ', 'explorer.exe', 'explorer.exe', '   ']
  const results = await appMetadataService.resolveBatch(list)
  assert.ok(results['explorer.exe'])
  assert.equal(results['explorer.exe'].friendlyName, 'File Explorer')
})

test('desktopBridge: getAppMetadata gracefully defaults in non-Tauri browser environments', async () => {
  // In the Node test runner, window.__TAURI_INTERNALS__ is not defined
  assert.equal(desktopBridge.isRunningInDesktop(), false)

  // Unknown application gracefully falls back without brand icon
  const unknownMeta = await desktopBridge.getAppMetadata('unknown-custom-tool.exe')
  assert.equal(unknownMeta.executableName, 'unknown-custom-tool.exe')
  assert.equal(unknownMeta.friendlyName, 'Unknown Custom Tool')
  assert.equal(unknownMeta.iconDataUrl, null)
  assert.equal(unknownMeta.source, 'browser_fallback')

  // Known application resolves bundled authentic icon
  const knownMeta = await desktopBridge.getAppMetadata('brave.exe')
  assert.equal(knownMeta.executableName, 'brave.exe')
  assert.equal(knownMeta.friendlyName, 'Brave')
  assert.ok(knownMeta.iconDataUrl?.startsWith('data:image/png;base64,'))
  assert.equal(knownMeta.source, 'bundled_known_icon')
})
