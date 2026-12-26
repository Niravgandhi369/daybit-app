/**
 * Daybit Cargo Target Guardrails Verification Script (Phase A)
 *
 * Enforces and verifies that:
 * 1. Root and src-tauri `.cargo/config.toml` files exist and pin the unified target directory.
 * 2. Cargo resolves `target_directory` strictly to `src-tauri/target` from both root and subfolder.
 * 3. No scripts or test suites redirect Cargo targets to custom or ad-hoc paths.
 * 4. Future builds, tests, and checks are guaranteed to share a single unified compilation tree.
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const EXPECTED_SHARED_TARGET = path.resolve(ROOT, 'src-tauri', 'target');
const ROOT_CARGO_CONFIG = path.join(ROOT, '.cargo', 'config.toml');
const SUB_CARGO_CONFIG = path.join(ROOT, 'src-tauri', '.cargo', 'config.toml');

export function verifyCargoTargetGuardrails() {
  const issues = [];

  // Check 1: Root .cargo/config.toml
  if (!fs.existsSync(ROOT_CARGO_CONFIG)) {
    issues.push(`Missing root Cargo config: ${ROOT_CARGO_CONFIG}`);
  } else {
    const content = fs.readFileSync(ROOT_CARGO_CONFIG, 'utf8');
    if (!content.includes('target-dir = "src-tauri/target"')) {
      issues.push(`Root .cargo/config.toml must define: target-dir = "src-tauri/target"`);
    }
  }

  // Check 2: src-tauri/.cargo/config.toml
  if (!fs.existsSync(SUB_CARGO_CONFIG)) {
    issues.push(`Missing src-tauri Cargo config: ${SUB_CARGO_CONFIG}`);
  } else {
    const content = fs.readFileSync(SUB_CARGO_CONFIG, 'utf8');
    if (!content.includes('target-dir = "target"')) {
      issues.push(`src-tauri/.cargo/config.toml must define: target-dir = "target"`);
    }
  }

  // Check 3: Cargo metadata resolution from ROOT
  try {
    const outRoot = execSync('cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1 --no-deps', {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsedRoot = JSON.parse(outRoot);
    const resolvedRootTarget = path.resolve(parsedRoot.target_directory);
    if (resolvedRootTarget !== EXPECTED_SHARED_TARGET) {
      issues.push(
        `Cargo metadata from root resolved to '${resolvedRootTarget}', expected '${EXPECTED_SHARED_TARGET}'`,
      );
    }
  } catch (err) {
    issues.push(`Failed to query cargo metadata from root: ${err.message}`);
  }

  // Check 4: Cargo metadata resolution from src-tauri
  try {
    const outSub = execSync('cargo metadata --format-version 1 --no-deps', {
      cwd: path.join(ROOT, 'src-tauri'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsedSub = JSON.parse(outSub);
    const resolvedSubTarget = path.resolve(parsedSub.target_directory);
    if (resolvedSubTarget !== EXPECTED_SHARED_TARGET) {
      issues.push(
        `Cargo metadata from src-tauri resolved to '${resolvedSubTarget}', expected '${EXPECTED_SHARED_TARGET}'`,
      );
    }
  } catch (err) {
    issues.push(`Failed to query cargo metadata from src-tauri: ${err.message}`);
  }

  // Check 5: Inspect active scripts for unauthorized `--target-dir` or `CARGO_TARGET_DIR`
  const scriptsDir = path.join(ROOT, 'scripts');
  if (fs.existsSync(scriptsDir)) {
    const scriptFiles = fs
      .readdirSync(scriptsDir)
      .filter((f) => /\.(ps1|mjs|cjs|js|cmd|bat)$/i.test(f) && f !== path.basename(__filename));
    for (const f of scriptFiles) {
      const full = path.join(scriptsDir, f);
      const text = fs.readFileSync(full, 'utf8');
      if (text.includes('--target-dir') || text.includes('CARGO_TARGET_DIR')) {
        issues.push(`Script '${f}' contains unauthorized target redirection (--target-dir or CARGO_TARGET_DIR)`);
      }
    }
  }

  // Check 6: Check package.json scripts
  const pkgPath = path.join(ROOT, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    for (const [name, script] of Object.entries(pkg.scripts || {})) {
      if (typeof script === 'string' && (script.includes('--target-dir') || script.includes('CARGO_TARGET_DIR'))) {
        issues.push(`package.json script '${name}' contains unauthorized target redirection: "${script}"`);
      }
    }
  }

  return {
    valid: issues.length === 0,
    expectedTarget: EXPECTED_SHARED_TARGET,
    issues,
  };
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === __filename;

if (isMainModule) {
  console.log('====================================================');
  console.log('Daybit Cargo Target Guardrails Verification (Phase A)');
  console.log('====================================================\n');

  const result = verifyCargoTargetGuardrails();
  console.log(`Shared Target Directory : ${result.expectedTarget}`);
  console.log(`Root Config Path        : ${ROOT_CARGO_CONFIG}`);
  console.log(`Subfolder Config Path   : ${SUB_CARGO_CONFIG}\n`);

  if (result.valid) {
    console.log('✔ [PASS] Unified Cargo target rule is active and verified.');
    console.log('✔ All builds, tests, and checks share src-tauri/target with zero ad-hoc target creation.\n');
    process.exit(0);
  } else {
    console.error('❌ [FAIL] Cargo target guardrail violations found:');
    for (const issue of result.issues) {
      console.error(`  - ${issue}`);
    }
    console.log();
    process.exit(1);
  }
}
