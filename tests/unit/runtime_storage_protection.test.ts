import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

test('Runtime Storage Protection Suite - Phase B', async (t) => {
  await t.test('1. lib.rs configures safe 5 MB log rotation and 3 generations retention', () => {
    const libPath = path.join(ROOT, 'src-tauri', 'src', 'lib.rs');
    assert.ok(fs.existsSync(libPath), 'src-tauri/src/lib.rs must exist');
    const content = fs.readFileSync(libPath, 'utf8');

    assert.match(
      content,
      /max_file_size\(5\s*\*\s*1024\s*\*\s*1024\)/,
      'Must configure 5 MB max log file size',
    );
    assert.match(
      content,
      /rotation_strategy\(tauri_plugin_log::RotationStrategy::KeepSome\(3\)\)/,
      'Must configure KeepSome(3) log rotation strategy',
    );
  });

  await t.test('2. Graceful shutdown invokes safe_shutdown_wal_checkpoint', () => {
    const libPath = path.join(ROOT, 'src-tauri', 'src', 'lib.rs');
    const content = fs.readFileSync(libPath, 'utf8');

    assert.match(
      content,
      /tracker\.stop\(\)/,
      'Must stop tracker thread before WAL checkpoint',
    );
    assert.match(
      content,
      /db::safe_shutdown_wal_checkpoint\(&conn\)/,
      'Must execute safe_shutdown_wal_checkpoint on window close',
    );
  });

  await t.test('3. db/mod.rs exports safe_shutdown_wal_checkpoint using supported SQLite API', () => {
    const modPath = path.join(ROOT, 'src-tauri', 'src', 'db', 'mod.rs');
    assert.ok(fs.existsSync(modPath), 'src-tauri/src/db/mod.rs must exist');
    const content = fs.readFileSync(modPath, 'utf8');

    assert.match(
      content,
      /pub fn safe_shutdown_wal_checkpoint/,
      'Must export safe_shutdown_wal_checkpoint',
    );
    assert.match(
      content,
      /execute_wal_checkpoint_truncate/,
      'Must use execute_wal_checkpoint_truncate',
    );
  });

  await t.test('4. db/backup.rs implements fail-closed retention policy', () => {
    const backupPath = path.join(ROOT, 'src-tauri', 'src', 'db', 'backup.rs');
    assert.ok(fs.existsSync(backupPath), 'src-tauri/src/db/backup.rs must exist');
    const content = fs.readFileSync(backupPath, 'utf8');

    assert.match(content, /pub enum BackupCategory/, 'Must define BackupCategory enum');
    assert.match(content, /PreMigration\s*\{\s*version:\s*i64\s*\}/, 'Must classify PreMigration');
    assert.match(content, /PreUpdate/, 'Must classify PreUpdate');
    assert.match(content, /PreRestoreSafety/, 'Must classify PreRestoreSafety');
    assert.match(content, /UserManaged/, 'Must classify UserManaged');
    assert.match(content, /Uncertain/, 'Must classify Uncertain for fail-closed handling');
    assert.match(content, /pub fn evaluate_and_prune_backups/, 'Must export evaluate_and_prune_backups');
  });

  await t.test('5. commands.rs registers db_prune_backups and uses safe shutdown checkpoint', () => {
    const commandsPath = path.join(ROOT, 'src-tauri', 'src', 'commands.rs');
    const content = fs.readFileSync(commandsPath, 'utf8');

    assert.match(content, /pub fn db_prune_backups/, 'Must expose db_prune_backups command');
    assert.match(
      content,
      /crate::db::safe_shutdown_wal_checkpoint\(&conn\)/,
      'Updater prepare must use safe_shutdown_wal_checkpoint',
    );
  });
});
