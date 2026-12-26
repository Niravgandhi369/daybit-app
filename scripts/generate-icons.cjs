/**
 * Daybit Platform Icon Generation Wrapper
 *
 * Eliminates the unreliable headless Chrome screenshot approach.
 * Deterministically delegates to scripts/generate-platform-icons.py,
 * which uses Pillow to generate all platform icons directly
 * from the authoritative reference: daybit-official-platform-icon.png.
 */

const { execSync } = require('child_process')
const path = require('path')

const projectRoot = path.resolve(__dirname, '..')
const pyScript = path.join(projectRoot, 'scripts', 'generate-platform-icons.py')

console.log('[generate-icons.cjs] Running deterministic platform icon generation...')
try {
  execSync(`python "${pyScript}"`, { stdio: 'inherit', cwd: projectRoot })
  console.log('[generate-icons.cjs] Icon generation complete and validated.')
} catch (err) {
  console.error('[generate-icons.cjs] Icon generation failed:', err)
  process.exit(1)
}
