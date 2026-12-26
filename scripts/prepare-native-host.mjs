import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const HOST_BIN_NAME = 'daybit-host';
const CARGO_MANIFEST_PATH = path.join(ROOT, 'src-tauri', 'Cargo.toml');
const TAURI_CONF_PATH = path.join(ROOT, 'src-tauri', 'tauri.conf.json');
const RELEASE_HOST_EXE = path.join(ROOT, 'src-tauri', 'target', 'release', `${HOST_BIN_NAME}.exe`);

const CHROME_MANIFEST_PATH = path.join(ROOT, 'src', 'extension', 'manifests', 'daybit-host-chrome.json');
const FIREFOX_MANIFEST_PATH = path.join(ROOT, 'src', 'extension', 'manifests', 'daybit-host-firefox.json');

export function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

export function validateNativeHostManifestTemplates(
  chromeManifestPath = CHROME_MANIFEST_PATH,
  firefoxManifestPath = FIREFOX_MANIFEST_PATH,
) {
  for (const manifestPath of [chromeManifestPath, firefoxManifestPath]) {
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing native host manifest template: ${manifestPath}`);
    }
  }

  const chrome = JSON.parse(fs.readFileSync(chromeManifestPath, 'utf8'));
  const firefox = JSON.parse(fs.readFileSync(firefoxManifestPath, 'utf8'));

  for (const [label, manifest] of [
    ['Chromium', chrome],
    ['Firefox', firefox],
  ]) {
    if (manifest.name !== 'app.daybit.desktop') {
      throw new Error(`${label} host manifest must have name "app.daybit.desktop", got "${manifest.name}"`);
    }
    if (manifest.path !== 'daybit-host.exe') {
      throw new Error(`${label} host manifest must reference sibling path "daybit-host.exe", got "${manifest.path}"`);
    }
    if (manifest.type !== 'stdio') {
      throw new Error(`${label} host manifest must have type "stdio", got "${manifest.type}"`);
    }
    if (typeof manifest.description !== 'string' || manifest.description.trim().length === 0) {
      throw new Error(`${label} host manifest must have a non-empty description`);
    }
  }

  if (!Array.isArray(chrome.allowed_origins) || chrome.allowed_origins.length === 0) {
    throw new Error('Chromium host manifest must define non-empty allowed_origins');
  }
  for (const origin of chrome.allowed_origins) {
    if (typeof origin !== 'string' || !/^chrome-extension:\/\/[a-p]{32}\/$/.test(origin)) {
      throw new Error(`Invalid Chromium allowed_origins entry: "${origin}"`);
    }
  }
  if ('allowed_extensions' in chrome) {
    throw new Error('Chromium host manifest must not include Firefox-only allowed_extensions');
  }

  if (!Array.isArray(firefox.allowed_extensions) || firefox.allowed_extensions.length === 0) {
    throw new Error('Firefox host manifest must define non-empty allowed_extensions');
  }
  for (const extId of firefox.allowed_extensions) {
    if (typeof extId !== 'string' || extId.trim().length === 0 || extId.includes('://')) {
      throw new Error(`Invalid Firefox allowed_extensions entry: "${extId}"`);
    }
  }
  if ('allowed_origins' in firefox) {
    throw new Error('Firefox host manifest must not include Chromium-only allowed_origins');
  }

  return { chrome, firefox };
}

export function validateTauriNativeHostBundleConfig(tauriConfPath = TAURI_CONF_PATH) {
  if (!fs.existsSync(tauriConfPath)) {
    throw new Error(`Missing Tauri config: ${tauriConfPath}`);
  }
  const conf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));

  const targets = conf?.bundle?.targets;
  if (!Array.isArray(targets) || targets.length !== 1 || targets[0] !== 'nsis') {
    throw new Error(
      `src-tauri/tauri.conf.json bundle.targets must be strictly ["nsis"] for Windows beta release, got ${JSON.stringify(targets)}`,
    );
  }

  const resources = conf?.bundle?.resources;
  if (!resources || typeof resources !== 'object' || Array.isArray(resources)) {
    throw new Error('src-tauri/tauri.conf.json bundle.resources must be an explicit sibling mapping object');
  }
  if (resources['../src/extension/manifests/daybit-host-chrome.json'] !== 'daybit-host-chrome.json') {
    throw new Error(
      'bundle.resources must map ../src/extension/manifests/daybit-host-chrome.json to daybit-host-chrome.json',
    );
  }
  if (resources['../src/extension/manifests/daybit-host-firefox.json'] !== 'daybit-host-firefox.json') {
    throw new Error(
      'bundle.resources must map ../src/extension/manifests/daybit-host-firefox.json to daybit-host-firefox.json',
    );
  }

  const nsis = conf?.bundle?.windows?.nsis;
  if (!nsis || typeof nsis !== 'object') {
    throw new Error('src-tauri/tauri.conf.json bundle.windows.nsis configuration is required');
  }
  if (nsis.template !== 'nsis/installer.nsi') {
    throw new Error(
      `bundle.windows.nsis.template must point to sanitized 'nsis/installer.nsi', got ${JSON.stringify(nsis.template)}`,
    );
  }
  if (nsis.installerHooks !== 'nsis/hooks.nsh') {
    throw new Error(
      `bundle.windows.nsis.installerHooks must point to 'nsis/hooks.nsh', got ${JSON.stringify(nsis.installerHooks)}`,
    );
  }

  const tauriDir = path.dirname(tauriConfPath);
  const templatePath = path.resolve(tauriDir, nsis.template);
  const hooksPath = path.resolve(tauriDir, nsis.installerHooks);

  if (!fs.existsSync(templatePath)) {
    throw new Error(`Configured NSIS template not found: ${templatePath}`);
  }
  const templateContent = fs.readFileSync(templatePath, 'utf8');
  if (
    templateContent.includes('deleteAppData') ||
    templateContent.includes('DeleteAppDataCheckbox') ||
    templateContent.includes('RmDir /r "$APPDATA\\${BUNDLEID}"') ||
    templateContent.includes('RmDir /r "$LOCALAPPDATA\\${BUNDLEID}"')
  ) {
    throw new Error(`NSIS template contains forbidden app-data deletion routines: ${templatePath}`);
  }

  if (!fs.existsSync(hooksPath)) {
    throw new Error(`Configured NSIS installer hooks not found: ${hooksPath}`);
  }
  const hooksContent = fs.readFileSync(hooksPath, 'utf8');
  for (const hookName of [
    'NSIS_HOOK_PREINSTALL',
    'NSIS_HOOK_POSTINSTALL',
    'NSIS_HOOK_PREUNINSTALL',
    'NSIS_HOOK_POSTUNINSTALL',
  ]) {
    if (!hooksContent.includes(`!macro ${hookName}`)) {
      throw new Error(`NSIS installer hooks missing required hook macro: ${hookName}`);
    }
  }
  if (/taskkill\s+\/F/i.test(hooksContent) || /TerminateProcess/i.test(hooksContent)) {
    throw new Error('NSIS installer hooks must not use force-kill commands');
  }

  return conf;
}

export function prepareNativeHostArtifacts(options = {}) {
  const skipCargoBuild = Boolean(options.skipCargoBuild);
  const cargoManifestPath = options.cargoManifestPath ?? CARGO_MANIFEST_PATH;
  const tauriConfPath = options.tauriConfPath ?? TAURI_CONF_PATH;
  const releaseHostExe = options.releaseHostExe ?? RELEASE_HOST_EXE;
  const chromeManifestPath = options.chromeManifestPath ?? CHROME_MANIFEST_PATH;
  const firefoxManifestPath = options.firefoxManifestPath ?? FIREFOX_MANIFEST_PATH;

  validateTauriNativeHostBundleConfig(tauriConfPath);
  validateNativeHostManifestTemplates(chromeManifestPath, firefoxManifestPath);

  if (!skipCargoBuild) {
    const cargoResult = spawnSync(
      'cargo',
      ['build', '--release', '--manifest-path', cargoManifestPath, '--bin', HOST_BIN_NAME],
      { cwd: ROOT, stdio: 'inherit', shell: false },
    );
    if (cargoResult.error) {
      throw cargoResult.error;
    }
    if (cargoResult.status !== 0) {
      throw new Error(`cargo build --release --bin ${HOST_BIN_NAME} failed with exit code ${cargoResult.status}`);
    }
  }

  if (!fs.existsSync(releaseHostExe)) {
    throw new Error(`Compiled native host binary not found: ${releaseHostExe}`);
  }

  const releaseStat = fs.statSync(releaseHostExe);
  if (releaseStat.size <= 0) {
    throw new Error(`Compiled native host binary is empty (0 bytes): ${releaseHostExe}`);
  }

  const releaseSha256 = sha256File(releaseHostExe);

  return {
    releaseHostExe,
    sizeBytes: releaseStat.size,
    sha256: releaseSha256,
    chromeManifestPath,
    firefoxManifestPath,
  };
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === __filename;

if (isMainModule) {
  const skipCargoBuild = process.argv.includes('--skip-cargo-build');
  const result = prepareNativeHostArtifacts({ skipCargoBuild });
  console.log('[prepare-native-host] Native host binary and sibling manifests verified:');
  console.log(`  Release binary  : ${result.releaseHostExe}`);
  console.log(`  Size (bytes)    : ${result.sizeBytes}`);
  console.log(`  SHA-256         : ${result.sha256}`);
  console.log(`  Chrome manifest : ${result.chromeManifestPath}`);
  console.log(`  Firefox manifest: ${result.firefoxManifestPath}`);
}
