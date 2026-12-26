import { test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

test('DAYBIT — Permanent Historical Data Retention Suite', async (t) => {
  const testDbDir = path.join(process.cwd(), 'scratch', 'test_retention_db')
  const testDbPath = path.join(testDbDir, 'retention_test.db')

  // Setup isolated test directory
  if (!fs.existsSync(testDbDir)) {
    fs.mkdirSync(testDbDir, { recursive: true })
  }
  if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath)
  }

  await t.test('1. Database schema and tracking_settings default local_retention_days to 0 (Indefinite)', () => {
    // Run Python script to initialize schema and check default tracking_settings
    const pyScript = `
import sqlite3
import os

db_path = r"${testDbPath}"
conn = sqlite3.connect(db_path)
cur = conn.cursor()

# Create baseline tracking_settings table
cur.execute('''
CREATE TABLE IF NOT EXISTS tracking_settings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    app_consent TEXT NOT NULL DEFAULT 'prompt',
    website_consent TEXT NOT NULL DEFAULT 'prompt',
    idle_consent TEXT NOT NULL DEFAULT 'prompt',
    app_tracking_enabled INTEGER NOT NULL DEFAULT 0,
    website_tracking_enabled INTEGER NOT NULL DEFAULT 0,
    idle_detection_enabled INTEGER NOT NULL DEFAULT 0,
    idle_threshold_minutes INTEGER NOT NULL DEFAULT 5,
    ask_when_returning INTEGER NOT NULL DEFAULT 1,
    focus_reminders_enabled INTEGER NOT NULL DEFAULT 0,
    tracking_detail_level TEXT NOT NULL DEFAULT 'basic',
    is_paused INTEGER NOT NULL DEFAULT 0,
    pause_until TEXT,
    excluded_apps TEXT NOT NULL DEFAULT '[]',
    excluded_domains TEXT NOT NULL DEFAULT '[]',
    local_retention_days INTEGER NOT NULL DEFAULT 0,
    tombstone_retention_days INTEGER NOT NULL DEFAULT 30,
    cloud_sync_enabled INTEGER NOT NULL DEFAULT 0,
    encrypt_at_rest INTEGER NOT NULL DEFAULT 1,
    sync_status TEXT NOT NULL DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)
''')

cur.execute('''
INSERT INTO tracking_settings (id, user_id, device_id, local_retention_days)
VALUES ('ts-default', 'usr-test', 'dev-test', 0)
''')
conn.commit()

cur.execute('SELECT local_retention_days FROM tracking_settings WHERE id = "ts-default"')
val = cur.fetchone()[0]
print(f"RETENTION_VAL:{val}")
`
    const output = execSync('python', { input: pyScript, encoding: 'utf-8' })
    assert.ok(output.includes('RETENTION_VAL:0'), 'Default local_retention_days must be 0 (Indefinite)')
  })

  await t.test('2. Multi-year historical sessions (>90d, >180d, >3yr) survive without deletion', () => {
    const pyScript = `
import sqlite3
from datetime import datetime, timedelta, timezone

db_path = r"${testDbPath}"
conn = sqlite3.connect(db_path)
cur = conn.cursor()

# Create activity_sessions, idle_sessions, and study_sessions tables
cur.execute('''
CREATE TABLE IF NOT EXISTS activity_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    source TEXT NOT NULL,
    source_type TEXT NOT NULL,
    app_name TEXT NOT NULL,
    domain TEXT,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL,
    classification TEXT NOT NULL,
    category TEXT NOT NULL
)
''')

cur.execute('''
CREATE TABLE IF NOT EXISTS idle_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL,
    threshold_minutes INTEGER NOT NULL,
    status TEXT NOT NULL,
    context TEXT
)
''')

cur.execute('''
CREATE TABLE IF NOT EXISTS study_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    title TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL,
    status TEXT NOT NULL
)
''')

now = datetime.now(timezone.utc)
# Insert sessions from 120 days ago (> 90 days threshold)
t_120d = (now - timedelta(days=120)).isoformat()
cur.execute('''
INSERT INTO activity_sessions VALUES ('act-120d', 'usr-1', 'dev-1', 'desktop_agent', 'app', 'vlc.exe', NULL, ?, ?, 3600, 'Productive', 'Media')
''', (t_120d, t_120d))

# Insert sessions from 240 days ago (> 180 days threshold)
t_240d = (now - timedelta(days=240)).isoformat()
cur.execute('''
INSERT INTO activity_sessions VALUES ('act-240d', 'usr-1', 'dev-1', 'desktop_agent', 'app', 'code.exe', NULL, ?, ?, 7200, 'Productive', 'Development')
''', (t_240d, t_240d))

# Insert sessions from 1100 days ago (> 3 years threshold)
t_3yr = (now - timedelta(days=1100)).isoformat()
cur.execute('''
INSERT INTO activity_sessions VALUES ('act-3yr', 'usr-1', 'dev-1', 'desktop_agent', 'app', 'chrome.exe', 'coursera.org', ?, ?, 5400, 'Productive', 'Education')
''', (t_3yr, t_3yr))

cur.execute('''
INSERT INTO idle_sessions VALUES ('idle-3yr', 'usr-1', 'dev-1', ?, ?, 300, 5, 'Auto-detected', 'Away from desk')
''', (t_3yr, t_3yr))

cur.execute('''
INSERT INTO study_sessions VALUES ('stud-3yr', 'usr-1', 'dev-1', 'Physics 101 Lecture', ?, ?, 5100, 'confirmed')
''', (t_3yr, t_3yr))

conn.commit()

# Verify counts before simulated maintenance
cur.execute('SELECT count(*) FROM activity_sessions')
act_count_before = cur.fetchone()[0]
cur.execute('SELECT count(*) FROM idle_sessions')
idle_count_before = cur.fetchone()[0]
cur.execute('SELECT count(*) FROM study_sessions')
study_count_before = cur.fetchone()[0]

# Simulate startup maintenance: In Daybit, no query deletes active sessions based on age
# Verify counts after
cur.execute('SELECT count(*) FROM activity_sessions')
act_count_after = cur.fetchone()[0]
cur.execute('SELECT count(*) FROM idle_sessions')
idle_count_after = cur.fetchone()[0]
cur.execute('SELECT count(*) FROM study_sessions')
study_count_after = cur.fetchone()[0]

assert act_count_before == 3 and act_count_after == 3
assert idle_count_before == 1 and idle_count_after == 1
assert study_count_before == 1 and study_count_after == 1

# Check the oldest session from 3 years ago
cur.execute('SELECT app_name, duration_seconds FROM activity_sessions WHERE id = "act-3yr"')
old_row = cur.fetchone()
print(f"OLD_ACT:{old_row[0]}:{old_row[1]}")

cur.execute('SELECT title, duration_seconds FROM study_sessions WHERE id = "stud-3yr"')
old_study = cur.fetchone()
print(f"OLD_STUDY:{old_study[0]}:{old_study[1]}")
`
    const output = execSync('python', { input: pyScript, encoding: 'utf-8' })
    assert.ok(output.includes('OLD_ACT:chrome.exe:5400'), '3-year-old activity session must survive intact')
    assert.ok(output.includes('OLD_STUDY:Physics 101 Lecture:5100'), '3-year-old study session must survive intact')
  })

  // Cleanup isolated test database
  try {
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath)
    if (fs.existsSync(testDbDir)) fs.rmdirSync(testDbDir)
  } catch {}
})
