import path from 'node:path'
import fs from 'node:fs'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')

const target = process.argv[2] || 'all'

async function copyDir(src, dest) {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true })
  }
  const entries = fs.readdirSync(src, { withFileTypes: true })
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name)
    const destPath = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      await copyDir(srcPath, destPath)
    } else {
      fs.copyFileSync(srcPath, destPath)
    }
  }
}

/**
 * Creates a clean, standard PKZIP archive of a directory without external dependencies.
 * Deflates files using Node's built-in zlib and computes standard CRC-32 checksums.
 */
function createExtensionZip(sourceDir, outputZipPath) {
  const files = []

  function collectFiles(currentDir, relativePath = '') {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name)
      const entryRelPath = relativePath ? `${relativePath}/${entry.name}` : entry.name

      // Exclude development artifacts, hidden files, logs, and temporary caches
      if (
        entry.name.startsWith('.') ||
        entry.name.endsWith('.tmp') ||
        entry.name.endsWith('.map') ||
        entry.name.endsWith('.log') ||
        entry.name.endsWith('.ts') ||
        entry.name === 'Thumbs.db' ||
        entry.name === '.DS_Store'
      ) {
        continue
      }

      if (entry.isDirectory()) {
        collectFiles(fullPath, entryRelPath)
      } else if (entry.isFile()) {
        const stat = fs.statSync(fullPath)
        const data = fs.readFileSync(fullPath)
        files.push({
          name: entryRelPath.replace(/\\/g, '/'),
          data,
          mtime: stat.mtime,
        })
      }
    }
  }

  collectFiles(sourceDir)

  // Sort files for deterministic archive generation
  files.sort((a, b) => a.name.localeCompare(b.name))

  const localHeaders = []
  const centralHeaders = []
  let offset = 0

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8')
    const data = file.data
    const uncompressedSize = data.length
    const crc = zlib.crc32(data)
    const compressed = zlib.deflateRawSync(data)
    const compressedSize = compressed.length

    const date = file.mtime || new Date()
    const dosTime =
      ((date.getHours() & 0x1f) << 11) |
      ((date.getMinutes() & 0x3f) << 5) |
      ((Math.floor(date.getSeconds() / 2)) & 0x1f)
    const dosDate =
      (((date.getFullYear() - 1980) & 0x7f) << 9) |
      (((date.getMonth() + 1) & 0x0f) << 5) |
      (date.getDate() & 0x1f)

    // Local file header (30 bytes + nameBuf.length)
    const localHeader = Buffer.alloc(30 + nameBuf.length)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4) // Version needed (2.0)
    localHeader.writeUInt16LE(0, 6) // Flags
    localHeader.writeUInt16LE(8, 8) // Compression method: Deflate
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(compressedSize, 18)
    localHeader.writeUInt32LE(uncompressedSize, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28) // Extra field length
    nameBuf.copy(localHeader, 30)

    localHeaders.push(localHeader, compressed)

    // Central directory header (46 bytes + nameBuf.length)
    const centralHeader = Buffer.alloc(46 + nameBuf.length)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4) // Version made by
    centralHeader.writeUInt16LE(20, 6) // Version needed
    centralHeader.writeUInt16LE(0, 8) // Flags
    centralHeader.writeUInt16LE(8, 10) // Compression method: Deflate
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(compressedSize, 20)
    centralHeader.writeUInt32LE(uncompressedSize, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // Extra length
    centralHeader.writeUInt16LE(0, 32) // Comment length
    centralHeader.writeUInt16LE(0, 34) // Disk number start
    centralHeader.writeUInt16LE(0, 36) // Internal attributes
    centralHeader.writeUInt32LE(0, 38) // External attributes
    centralHeader.writeUInt32LE(offset, 42) // Relative offset of local header
    nameBuf.copy(centralHeader, 46)

    centralHeaders.push(centralHeader)

    offset += localHeader.length + compressedSize
  }

  const centralDirOffset = offset
  let centralDirSize = 0
  for (const ch of centralHeaders) centralDirSize += ch.length

  // End of central directory record (22 bytes)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralDirSize, 12)
  eocd.writeUInt32LE(centralDirOffset, 16)
  eocd.writeUInt16LE(0, 20)

  const parentDir = path.dirname(outputZipPath)
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true })
  }

  const completeArchive = Buffer.concat([...localHeaders, ...centralHeaders, eocd])
  fs.writeFileSync(outputZipPath, completeArchive)

  return files.map((f) => f.name)
}

/**
 * Validates the contents and structure of a packaged extension.
 */
function validateExtensionPackage(distDir, browserName) {
  const manifestPath = path.join(distDir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`[${browserName}] Missing manifest.json in ${distDir}`)
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  if (manifest.manifest_version !== 3) {
    throw new Error(`[${browserName}] Invalid manifest_version: ${manifest.manifest_version}`)
  }

  if (!Array.isArray(manifest.permissions) || !manifest.permissions.includes('nativeMessaging')) {
    throw new Error(`[${browserName}] Missing required 'nativeMessaging' permission in manifest.json`)
  }

  if (browserName === 'Chromium') {
    if (!manifest.key || typeof manifest.key !== 'string') {
      throw new Error(`[Chromium] Missing pinned public 'key' in manifest.json for deterministic extension identity`)
    }
    const der = Buffer.from(manifest.key, 'base64')
    const hash = crypto.createHash('sha256').update(der).digest()
    const extId = Array.from(hash.subarray(0, 16))
      .map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 0x0f)))
      .join('')
    console.log(`  ✔ [Chromium] Deterministic Extension ID verified: ${extId}`)
  } else if (browserName === 'Firefox') {
    const geckoId = manifest.browser_specific_settings?.gecko?.id
    if (!geckoId || geckoId !== 'daybit-tracker@daybit.app') {
      throw new Error(`[Firefox] Missing or invalid gecko id in manifest.json (expected 'daybit-tracker@daybit.app', got '${geckoId}')`)
    }
    console.log(`  ✔ [Firefox] Pinned Gecko Extension ID verified: ${geckoId}`)
  }

  const bgPath = path.join(distDir, 'background.js')
  if (!fs.existsSync(bgPath)) {
    throw new Error(`[${browserName}] Missing background.js in ${distDir}`)
  }

  const ytContentPath = path.join(distDir, 'youtubeIdentity.js')
  if (!fs.existsSync(ytContentPath)) {
    throw new Error(`[${browserName}] Missing youtubeIdentity.js in ${distDir}`)
  }

  const popupPath = path.join(distDir, 'popup/index.html')
  if (!fs.existsSync(popupPath)) {
    throw new Error(`[${browserName}] Missing popup/index.html in ${distDir}`)
  }

  const icon128Path = path.join(distDir, 'icons/icon-128.png')
  if (!fs.existsSync(icon128Path)) {
    throw new Error(`[${browserName}] Missing icons/icon-128.png in ${distDir}`)
  }

  return manifest.version || '1.0.0'
}

async function buildExtension() {
  console.log(`\n========================================`)
  console.log(`[Daybit Extension Builder] Target: ${target}`)
  console.log(`========================================\n`)

  const distBase = path.resolve(projectRoot, 'dist-extension')
  const chromiumDist = path.resolve(distBase, 'chromium')
  const firefoxDist = path.resolve(distBase, 'firefox')

  const shouldBuildChromium = target === 'all' || target === 'chromium'
  const shouldBuildFirefox = target === 'all' || target === 'firefox'

  if (shouldBuildChromium) {
    // Clean chromium dist
    if (fs.existsSync(chromiumDist)) {
      fs.rmSync(chromiumDist, { recursive: true, force: true })
    }
    fs.mkdirSync(chromiumDist, { recursive: true })

    // 1. Build Popup UI (React + Tailwind)
    console.log('1. Building Chromium Popup UI (React + Tailwind)...')
    const popupSrcDir = path.resolve(projectRoot, 'src/extension/popup')
    await build({
      root: popupSrcDir,
      publicDir: false, // Ensure app root public/ assets do not leak into extension
      configFile: false,
      plugins: [react(), tailwindcss()],
      resolve: {
        alias: {
          '@': path.resolve(projectRoot, 'src'),
        },
      },
      base: './',
      build: {
        outDir: path.resolve(chromiumDist, 'popup'),
        emptyOutDir: true,
        rollupOptions: {
          input: path.resolve(popupSrcDir, 'index.html'),
        },
      },
    })

    // 2. Build Background Service Worker
    console.log('\n2. Building Chromium Background Service Worker...')
    await build({
      root: projectRoot,
      publicDir: false, // Do not copy app public assets
      configFile: false,
      resolve: {
        alias: {
          '@': path.resolve(projectRoot, 'src'),
        },
      },
      build: {
        outDir: chromiumDist,
        emptyOutDir: false,
        lib: {
          entry: path.resolve(projectRoot, 'src/extension/background/index.ts'),
          formats: ['es'],
          fileName: () => 'background.js',
        },
        rollupOptions: {
          output: {
            codeSplitting: false,
          },
        },
      },
    })

    // 2b. Build YouTube Watch-Page Identity Content Script
    console.log('\n2b. Building Chromium YouTube Content Script...')
    await build({
      root: projectRoot,
      publicDir: false,
      configFile: false,
      resolve: {
        alias: {
          '@': path.resolve(projectRoot, 'src'),
        },
      },
      build: {
        outDir: chromiumDist,
        emptyOutDir: false,
        lib: {
          entry: path.resolve(projectRoot, 'src/extension/content/youtubeIdentity.ts'),
          name: 'DaybitYouTubeIdentity',
          formats: ['iife'],
          fileName: () => 'youtubeIdentity.js',
        },
        rollupOptions: {
          output: {
            codeSplitting: false,
          },
        },
      },
    })

    // 3. Copy Chromium Manifest and Icons
    console.log('\n3. Copying Chromium Manifest and Assets...')
    fs.copyFileSync(
      path.resolve(projectRoot, 'src/extension/manifests/manifest.chromium.json'),
      path.resolve(chromiumDist, 'manifest.json')
    )

    // Copy Native Messaging Host Manifest for Chrome/Edge
    fs.copyFileSync(
      path.resolve(projectRoot, 'src/extension/manifests/daybit-host-chrome.json'),
      path.resolve(distBase, 'daybit-host-chrome.json')
    )
    fs.copyFileSync(
      path.resolve(projectRoot, 'src/extension/manifests/daybit-host-chrome.json'),
      path.resolve(chromiumDist, 'daybit-host-chrome.json')
    )

    const iconsSrc = path.resolve(projectRoot, 'src/extension/icons')
    const chromiumIconsDest = path.resolve(chromiumDist, 'icons')
    await copyDir(iconsSrc, chromiumIconsDest)

    // Validate Chromium Unpacked
    const version = validateExtensionPackage(chromiumDist, 'Chromium')
    console.log(`✔ Chromium unpacked extension verified at: ${chromiumDist}`)

    // 4. Package Chromium Store ZIP Archives
    console.log('\n4. Packaging Chromium Extension ZIP archives...')
    const versionedZip = path.resolve(distBase, `daybit-chromium-v${version}.zip`)
    const canonicalZip = path.resolve(distBase, 'daybit-chromium.zip')

    const chromiumFiles = createExtensionZip(chromiumDist, versionedZip)
    fs.copyFileSync(versionedZip, canonicalZip)

    const zipStat = fs.statSync(canonicalZip)
    console.log(`✔ Generated Chromium ZIP: ${canonicalZip} (${(zipStat.size / 1024).toFixed(1)} KB, ${chromiumFiles.length} files)`)
    console.log(`  Archived files: [${chromiumFiles.join(', ')}]`)
  }

  if (shouldBuildFirefox) {
    console.log('\n5. Assembling Mozilla Firefox Extension...')
    if (fs.existsSync(firefoxDist)) {
      fs.rmSync(firefoxDist, { recursive: true, force: true })
    }
    fs.mkdirSync(firefoxDist, { recursive: true })

    // If chromium was not built in this run, build popup & background for firefox
    if (!fs.existsSync(path.resolve(chromiumDist, 'popup'))) {
      const popupSrcDir = path.resolve(projectRoot, 'src/extension/popup')
      await build({
        root: popupSrcDir,
        publicDir: false,
        configFile: false,
        plugins: [react(), tailwindcss()],
        resolve: {
          alias: {
            '@': path.resolve(projectRoot, 'src'),
          },
        },
        base: './',
        build: {
          outDir: path.resolve(firefoxDist, 'popup'),
          emptyOutDir: true,
          rollupOptions: {
            input: path.resolve(popupSrcDir, 'index.html'),
          },
        },
      })

      await build({
        root: projectRoot,
        publicDir: false,
        configFile: false,
        resolve: {
          alias: {
            '@': path.resolve(projectRoot, 'src'),
          },
        },
        build: {
          outDir: firefoxDist,
          emptyOutDir: false,
          lib: {
            entry: path.resolve(projectRoot, 'src/extension/background/index.ts'),
            formats: ['es'],
            fileName: () => 'background.js',
          },
          rollupOptions: {
            output: {
              codeSplitting: false,
            },
          },
        },
      })

      await build({
        root: projectRoot,
        publicDir: false,
        configFile: false,
        resolve: {
          alias: {
            '@': path.resolve(projectRoot, 'src'),
          },
        },
        build: {
          outDir: firefoxDist,
          emptyOutDir: false,
          lib: {
            entry: path.resolve(projectRoot, 'src/extension/content/youtubeIdentity.ts'),
            name: 'DaybitYouTubeIdentity',
            formats: ['iife'],
            fileName: () => 'youtubeIdentity.js',
          },
          rollupOptions: {
            output: {
              codeSplitting: false,
            },
          },
        },
      })
    } else {
      // Re-use popup, background, and youtubeIdentity content script from chromium build
      await copyDir(path.resolve(chromiumDist, 'popup'), path.resolve(firefoxDist, 'popup'))
      fs.copyFileSync(
        path.resolve(chromiumDist, 'background.js'),
        path.resolve(firefoxDist, 'background.js')
      )
      fs.copyFileSync(
        path.resolve(chromiumDist, 'youtubeIdentity.js'),
        path.resolve(firefoxDist, 'youtubeIdentity.js')
      )
    }

    // Copy Firefox manifest
    fs.copyFileSync(
      path.resolve(projectRoot, 'src/extension/manifests/manifest.firefox.json'),
      path.resolve(firefoxDist, 'manifest.json')
    )

    // Copy Native Messaging Host Manifest for Firefox
    fs.copyFileSync(
      path.resolve(projectRoot, 'src/extension/manifests/daybit-host-firefox.json'),
      path.resolve(distBase, 'daybit-host-firefox.json')
    )
    fs.copyFileSync(
      path.resolve(projectRoot, 'src/extension/manifests/daybit-host-firefox.json'),
      path.resolve(firefoxDist, 'daybit-host-firefox.json')
    )

    // Copy icons
    const iconsSrc = path.resolve(projectRoot, 'src/extension/icons')
    const firefoxIconsDest = path.resolve(firefoxDist, 'icons')
    await copyDir(iconsSrc, firefoxIconsDest)

    // Validate Firefox Unpacked
    const version = validateExtensionPackage(firefoxDist, 'Firefox')
    console.log(`✔ Firefox unpacked extension verified at: ${firefoxDist}`)

    // 6. Package Firefox Store ZIP Archives
    console.log('\n6. Packaging Firefox Extension ZIP archives...')
    const versionedZip = path.resolve(distBase, `daybit-firefox-v${version}.zip`)
    const canonicalZip = path.resolve(distBase, 'daybit-firefox.zip')

    const firefoxFiles = createExtensionZip(firefoxDist, versionedZip)
    fs.copyFileSync(versionedZip, canonicalZip)

    const zipStat = fs.statSync(canonicalZip)
    console.log(`✔ Generated Firefox ZIP: ${canonicalZip} (${(zipStat.size / 1024).toFixed(1)} KB, ${firefoxFiles.length} files)`)
    console.log(`  Archived files: [${firefoxFiles.join(', ')}]`)
  }

  console.log('\n========================================')
  console.log('Daybit Extension Build Finished Successfully!')
  console.log('========================================\n')
}

buildExtension().catch((err) => {
  console.error('\n❌ Extension Build Failed:', err)
  process.exit(1)
})
