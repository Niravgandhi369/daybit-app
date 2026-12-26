import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCargoTargetGuardrails } from '../../scripts/verify-cargo-target-guardrails.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

test('Cargo Target Guardrails Suite - Phase A', async (t) => {
  await t.test('1. Root .cargo/config.toml strictly configures unified src-tauri/target', () => {
    const rootConfigPath = path.join(ROOT, '.cargo', 'config.toml');
    assert.ok(fs.existsSync(rootConfigPath), 'Root .cargo/config.toml must exist');
    const content = fs.readFileSync(rootConfigPath, 'utf8');
    assert.match(
      content,
      /target-dir\s*=\s*"src-tauri\/target"/,
      'Root .cargo/config.toml must define target-dir = "src-tauri/target"',
    );
  });

  await t.test('2. Subfolder src-tauri/.cargo/config.toml configures unified target', () => {
    const subConfigPath = path.join(ROOT, 'src-tauri', '.cargo', 'config.toml');
    assert.ok(fs.existsSync(subConfigPath), 'src-tauri/.cargo/config.toml must exist');
    const content = fs.readFileSync(subConfigPath, 'utf8');
    assert.match(
      content,
      /target-dir\s*=\s*"target"/,
      'src-tauri/.cargo/config.toml must define target-dir = "target"',
    );
  });

  await t.test('3. Verification guardrail function passes with zero violations', () => {
    const result = verifyCargoTargetGuardrails();
    assert.strictEqual(result.valid, true, `Guardrails verification failed: ${result.issues.join('; ')}`);
    assert.strictEqual(result.issues.length, 0, 'Must have zero guardrail issues');
    assert.strictEqual(
      result.expectedTarget,
      path.resolve(ROOT, 'src-tauri', 'target'),
      'Must point to src-tauri/target',
    );
  });

  await t.test('4. No scripts in scripts/ redirect Cargo targets', () => {
    const scriptsDir = path.join(ROOT, 'scripts');
    const scriptFiles = fs
      .readdirSync(scriptsDir)
      .filter((f) => /\.(ps1|mjs|cjs|js|cmd|bat)$/i.test(f) && f !== 'verify-cargo-target-guardrails.mjs');

    for (const f of scriptFiles) {
      const text = fs.readFileSync(path.join(scriptsDir, f), 'utf8');
      assert.strictEqual(
        text.includes('--target-dir'),
        false,
        `Script ${f} must not contain --target-dir redirection`,
      );
      assert.strictEqual(
        text.includes('CARGO_TARGET_DIR'),
        false,
        `Script ${f} must not override CARGO_TARGET_DIR`,
      );
    }
  });

  await t.test('5. package.json scripts contain zero custom target redirections', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    for (const [name, script] of Object.entries(pkg.scripts || {})) {
      if (typeof script === 'string') {
        assert.strictEqual(
          script.includes('--target-dir'),
          false,
          `package.json script '${name}' must not contain --target-dir`,
        );
        assert.strictEqual(
          script.includes('CARGO_TARGET_DIR'),
          false,
          `package.json script '${name}' must not override CARGO_TARGET_DIR`,
        );
      }
    }
  });
});
