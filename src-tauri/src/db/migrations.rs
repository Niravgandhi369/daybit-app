use rusqlite::{params, Connection, Transaction};
use crate::db::schema::{
    INITIAL_SCHEMA_V1, SCHEMA_V2_SYNC, SCHEMA_V3_CYCLE, SCHEMA_V4_DOMAIN_OBSERVATIONS,
    SCHEMA_V5_WEBSITE_DURATION, SCHEMA_V6_WEBSITE_DURATION_CHECKPOINTS, SCHEMA_V7_YOUTUBE_CONSENT,
    SCHEMA_V8_AUTOSTART, SCHEMA_V9_YOUTUBE_METADATA, SCHEMA_V10_FOCUS_BENCHMARKS, SCHEMA_V11_STUDY_REVIEW, MIGRATION_TABLE_DDL, PRAGMA_SETUP,
};

pub struct Migration {
    pub version: i64,
    pub name: &'static str,
    pub sql: &'static str,
    pub checksum: &'static str,
}

pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "001_initial_14_entities_schema",
        sql: INITIAL_SCHEMA_V1,
        checksum: "sha256_v1_initial_baseline",
    },
    Migration {
        version: 2,
        name: "002_sync_queue_watermarks_conflicts",
        sql: SCHEMA_V2_SYNC,
        checksum: "sha256_v2_sync_baseline",
    },
    Migration {
        version: 3,
        name: "003_cycle_configurations_and_deltas",
        sql: SCHEMA_V3_CYCLE,
        checksum: "sha256_v3_cycle_baseline",
    },
    Migration {
        version: 4,
        name: "004_daily_domain_observations",
        sql: SCHEMA_V4_DOMAIN_OBSERVATIONS,
        checksum: "sha256_v4_domain_observations_baseline",
    },
    Migration {
        version: 5,
        name: "005_website_duration_tracking",
        sql: SCHEMA_V5_WEBSITE_DURATION,
        checksum: "sha256_v5_website_duration_baseline",
    },
    Migration {
        version: 6,
        name: "006_website_duration_checkpoints",
        sql: SCHEMA_V6_WEBSITE_DURATION_CHECKPOINTS,
        checksum: "sha256_v6_website_duration_checkpoints_baseline",
    },
    Migration {
        version: 7,
        name: "007_youtube_consent_settings",
        sql: SCHEMA_V7_YOUTUBE_CONSENT,
        checksum: "sha256_v7_youtube_consent_baseline",
    },
    Migration {
        version: 8,
        name: "008_windows_autostart_preference",
        sql: SCHEMA_V8_AUTOSTART,
        checksum: "sha256_v8_windows_autostart_baseline",
    },
    Migration {
        version: 9,
        name: "009_youtube_metadata_columns",
        sql: SCHEMA_V9_YOUTUBE_METADATA,
        checksum: "sha256_v9_youtube_metadata_baseline",
    },
    Migration {
        version: 10,
        name: "010_focus_benchmarks_settings",
        sql: SCHEMA_V10_FOCUS_BENCHMARKS,
        checksum: "sha256_v10_focus_benchmarks_baseline",
    },
    Migration {
        version: 11,
        name: "011_study_review_evidence",
        sql: SCHEMA_V11_STUDY_REVIEW,
        checksum: "sha256_v11_study_review_baseline",
    },
    Migration {
        version: 12,
        name: "012_verified_channel_identity",
        sql: "ALTER TABLE activity_sessions ADD COLUMN canonical_channel_id TEXT;",
        checksum: "sha256_v12_verified_channel_identity",
    },
    Migration {
        version: 13,
        name: "013_classification_rule_history",
        sql: SCHEMA_V13_CLASSIFICATION_RULE_HISTORY,
        checksum: "sha256_v13_classification_rule_history",
    },
    Migration {
        version: 14,
        name: "014_basic_mode_classification_buckets",
        sql: SCHEMA_V14_BASIC_MODE_BUCKETS,
        checksum: "sha256_v14_basic_mode_classification_buckets",
    },
    Migration {
        version: 15,
        name: "015_study_lifecycle_cycle_integrity",
        sql: SCHEMA_V15_STUDY_LIFECYCLE,
        checksum: "sha256_v15_study_lifecycle_cycle_integrity",
    },
    Migration {
        version: 16,
        name: "016_report_metadata_scale_indexes_and_notifications",
        sql: SCHEMA_V16_SCALE_REPORT_APP_NOTIFY,
        checksum: "sha256_v16_report_metadata_scale_indexes_and_notifications",
    },
];

const SCHEMA_V13_CLASSIFICATION_RULE_HISTORY: &str = r#"
CREATE TABLE IF NOT EXISTS classification_rule_history (
    history_id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    match_pattern TEXT NOT NULL,
    classification TEXT NOT NULL,
    category TEXT NOT NULL,
    priority INTEGER NOT NULL,
    is_enabled INTEGER NOT NULL,
    deleted_at TEXT,
    effective_from TEXT NOT NULL,
    effective_to TEXT,
    is_backfilled INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_crh_rule_effective
    ON classification_rule_history(rule_id, effective_from);

CREATE INDEX IF NOT EXISTS idx_crh_pattern_effective
    ON classification_rule_history(target_type, match_pattern, effective_from);

CREATE INDEX IF NOT EXISTS idx_crh_effective_from
    ON classification_rule_history(effective_from);

CREATE INDEX IF NOT EXISTS idx_crh_effective_to
    ON classification_rule_history(effective_to)
    WHERE effective_to IS NOT NULL;

INSERT INTO classification_rule_history (
    rule_id, target_type, match_pattern, classification, category, priority, is_enabled, deleted_at, effective_from, effective_to, is_backfilled
)
SELECT
    id,
    target_type,
    match_pattern,
    classification,
    category,
    priority,
    is_enabled,
    deleted_at,
    COALESCE(NULLIF(updated_at, ''), created_at),
    NULL,
    1
FROM classification_rules
WHERE NOT EXISTS (
    SELECT 1 FROM classification_rule_history h WHERE h.rule_id = classification_rules.id
);

CREATE TRIGGER IF NOT EXISTS trg_cr_history_insert
AFTER INSERT ON classification_rules
BEGIN
    INSERT INTO classification_rule_history (
        rule_id, target_type, match_pattern, classification, category, priority, is_enabled, deleted_at, effective_from, effective_to, is_backfilled
    )
    VALUES (
        NEW.id,
        NEW.target_type,
        NEW.match_pattern,
        NEW.classification,
        NEW.category,
        NEW.priority,
        NEW.is_enabled,
        NEW.deleted_at,
        COALESCE(NULLIF(NEW.updated_at, ''), NEW.created_at),
        NULL,
        0
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_cr_history_update
AFTER UPDATE ON classification_rules
BEGIN
    UPDATE classification_rule_history
    SET effective_to = COALESCE(NULLIF(NEW.updated_at, ''), NEW.deleted_at, NEW.created_at)
    WHERE rule_id = NEW.id AND effective_to IS NULL;

    INSERT INTO classification_rule_history (
        rule_id, target_type, match_pattern, classification, category, priority, is_enabled, deleted_at, effective_from, effective_to, is_backfilled
    )
    VALUES (
        NEW.id,
        NEW.target_type,
        NEW.match_pattern,
        NEW.classification,
        NEW.category,
        NEW.priority,
        NEW.is_enabled,
        NEW.deleted_at,
        COALESCE(NULLIF(NEW.updated_at, ''), NEW.deleted_at, NEW.created_at),
        NULL,
        0
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_cr_history_delete
AFTER DELETE ON classification_rules
BEGIN
    UPDATE classification_rule_history
    SET effective_to = COALESCE(NULLIF(OLD.deleted_at, ''), OLD.updated_at, OLD.created_at)
    WHERE rule_id = OLD.id AND effective_to IS NULL;
END;
"#;

const SCHEMA_V14_BASIC_MODE_BUCKETS: &str = r#"
CREATE TABLE daily_browser_domain_aggregates_v14 (
    cycle_date TEXT NOT NULL,
    browser_family TEXT NOT NULL CHECK(browser_family IN ('chrome', 'firefox', 'edge', 'brave', 'opera', 'vivaldi')),
    domain TEXT NOT NULL,
    active_seconds INTEGER NOT NULL DEFAULT 0 CHECK(active_seconds >= 0),
    category TEXT NOT NULL DEFAULT 'Browsing',
    classification TEXT NOT NULL DEFAULT 'Neutral' CHECK(classification IN ('Study', 'Productive', 'Unproductive', 'Neutral', 'Undefined')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (cycle_date, browser_family, domain, classification, category)
);

INSERT INTO daily_browser_domain_aggregates_v14 (
    cycle_date, browser_family, domain, active_seconds, category, classification, created_at, updated_at
)
SELECT
    cycle_date,
    browser_family,
    domain,
    SUM(active_seconds),
    category,
    classification,
    MIN(created_at),
    MAX(updated_at)
FROM daily_browser_domain_aggregates
GROUP BY cycle_date, browser_family, domain, classification, category;

DROP TABLE daily_browser_domain_aggregates;
ALTER TABLE daily_browser_domain_aggregates_v14 RENAME TO daily_browser_domain_aggregates;

CREATE INDEX IF NOT EXISTS idx_browser_domain_agg_cycle ON daily_browser_domain_aggregates(cycle_date);
CREATE INDEX IF NOT EXISTS idx_browser_domain_agg_domain ON daily_browser_domain_aggregates(domain, cycle_date);
"#;

const SCHEMA_V15_STUDY_LIFECYCLE: &str = r#"
ALTER TABLE study_sessions ADD COLUMN origin_type TEXT;
ALTER TABLE study_sessions ADD COLUMN cycle_date TEXT;
ALTER TABLE study_sessions ADD COLUMN cycle_config_snapshot TEXT;
ALTER TABLE study_sessions ADD COLUMN historical_daily_goal_seconds INTEGER;
ALTER TABLE study_sessions ADD COLUMN historical_goal_earned INTEGER;
ALTER TABLE study_sessions ADD COLUMN is_historically_locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE study_sessions ADD COLUMN correction_deadline_utc TEXT;
ALTER TABLE study_sessions ADD COLUMN parent_batch_id TEXT;
ALTER TABLE study_sessions ADD COLUMN evidence_revision TEXT;
ALTER TABLE study_sessions ADD COLUMN timer_mode TEXT;
ALTER TABLE study_sessions ADD COLUMN target_duration_seconds INTEGER;
ALTER TABLE study_sessions ADD COLUMN alarm_fired INTEGER NOT NULL DEFAULT 0;
ALTER TABLE study_sessions ADD COLUMN alarm_event_id TEXT;

CREATE INDEX IF NOT EXISTS idx_study_sessions_cycle ON study_sessions(cycle_date, status, deleted_at);
CREATE INDEX IF NOT EXISTS idx_study_sessions_batch ON study_sessions(parent_batch_id) WHERE parent_batch_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS study_timer_state (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    timer_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('timed', 'stopwatch')),
    is_running INTEGER NOT NULL DEFAULT 0,
    is_paused INTEGER NOT NULL DEFAULT 0,
    started_at TEXT,
    paused_at TEXT,
    accumulated_seconds INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL,
    target_duration_seconds INTEGER,
    alarm_enabled INTEGER NOT NULL DEFAULT 0,
    alarm_sound TEXT NOT NULL DEFAULT 'chime',
    alarm_volume REAL NOT NULL DEFAULT 0.85,
    alarm_fired INTEGER NOT NULL DEFAULT 0,
    alarm_fired_at TEXT,
    alarm_dismissed INTEGER NOT NULL DEFAULT 0,
    alarm_dismissed_at TEXT,
    alarm_event_id TEXT,
    ended_at TEXT,
    pending_batch_id TEXT,
    updated_at TEXT NOT NULL
);

UPDATE study_sessions
SET origin_type = COALESCE(origin_type, CASE WHEN source = 'automatic' THEN 'automatic' ELSE 'manual_entry' END)
WHERE origin_type IS NULL;
"#;

const SCHEMA_V16_SCALE_REPORT_APP_NOTIFY: &str = r#"
ALTER TABLE saved_reports ADD COLUMN source TEXT;
ALTER TABLE saved_reports ADD COLUMN report_origin TEXT;
ALTER TABLE saved_reports ADD COLUMN period_start TEXT;
ALTER TABLE saved_reports ADD COLUMN period_end TEXT;
ALTER TABLE saved_reports ADD COLUMN period_end_month TEXT;
ALTER TABLE saved_reports ADD COLUMN study_seconds INTEGER DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_saved_reports_period_end_month ON saved_reports(period_end_month);
CREATE INDEX IF NOT EXISTS idx_saved_reports_created_at ON saved_reports(created_at);
CREATE INDEX IF NOT EXISTS idx_activity_sessions_end_start ON activity_sessions(end_time, start_time);
CREATE INDEX IF NOT EXISTS idx_idle_sessions_end_start ON idle_sessions(end_time, start_time);

ALTER TABLE tracking_settings ADD COLUMN notifications_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tracking_settings ADD COLUMN notification_sound_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tracking_settings ADD COLUMN notify_goal_achieved INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tracking_settings ADD COLUMN notify_streak_milestones INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS notification_events (
    id TEXT PRIMARY KEY,
    event_key TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    cycle_date TEXT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    delivery_status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    delivered_at TEXT
);

CREATE TABLE IF NOT EXISTS app_icon_cache (
    app_key TEXT PRIMARY KEY,
    executable_path TEXT,
    icon_data_url TEXT,
    status TEXT NOT NULL DEFAULT 'unavailable',
    updated_at TEXT NOT NULL
);

UPDATE saved_reports
SET report_origin = COALESCE(report_origin, 'auto_weekly'),
    source = COALESCE(source, 'system'),
    period_start = COALESCE(
        period_start,
        CASE
            WHEN length(id) >= 22 AND substr(id, 1, 12) = 'auto-weekly-' THEN substr(id, 13, 10)
            ELSE NULL
        END
    ),
    period_end = COALESCE(
        period_end,
        CASE
            WHEN date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
            THEN substr(date, length(date) - 9, 10)
            ELSE NULL
        END
    ),
    period_end_month = COALESCE(
        period_end_month,
        CASE
            WHEN period_end GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
            THEN substr(period_end, 1, 7)
            WHEN date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
            THEN substr(date, length(date) - 9, 7)
            ELSE NULL
        END
    )
WHERE id LIKE 'auto-weekly-%' AND (report_origin IS NULL OR period_end_month IS NULL);
"#;

pub fn initialize_database(conn: &mut Connection) -> Result<i64, String> {
    initialize_database_with_app(conn, None)
}

pub fn initialize_database_with_app(conn: &mut Connection, app: Option<&tauri::AppHandle>) -> Result<i64, String> {
    // 1. Enforce SQLite runtime PRAGMAs
    conn.execute_batch(PRAGMA_SETUP)
        .map_err(|e| format!("Failed to apply SQLite PRAGMAs: {}", e))?;

    // 2. Ensure migration registry exists
    conn.execute_batch(MIGRATION_TABLE_DDL)
        .map_err(|e| format!("Failed to initialize migration table: {}", e))?;

    // 3. Run all pending migrations
    run_migrations_with_app(conn, None, app)
}

pub fn get_current_schema_version(conn: &Connection) -> Result<i64, String> {
    let mut stmt = conn
        .prepare("SELECT COALESCE(MAX(version), 0) FROM _schema_migrations")
        .map_err(|e| format!("Failed to prepare schema version query: {}", e))?;

    let version: i64 = stmt
        .query_row([], |row| row.get(0))
        .unwrap_or(0);

    Ok(version)
}

pub fn run_migrations(conn: &mut Connection, target_version: Option<i64>) -> Result<i64, String> {
    run_migrations_with_app(conn, target_version, None)
}

pub fn run_migrations_with_app(
    conn: &mut Connection,
    target_version: Option<i64>,
    app: Option<&tauri::AppHandle>,
) -> Result<i64, String> {
    let current_version = get_current_schema_version(conn)?;
    let mut latest_applied = current_version;

    // Check if any migration will actually be applied
    let pending_exists = MIGRATIONS
        .iter()
        .any(|m| m.version > current_version && target_version.map_or(true, |t| m.version <= t));

    if pending_exists && current_version > 0 {
        // Automatic pre-migration backup safeguard (Phase 7.3.A)
        if let Err(e) = crate::db::backup::create_pre_migration_backup(conn, app, current_version) {
            return Err(format!(
                "Pre-migration backup failed: {}. Database migration aborted safely to prevent data loss.",
                e
            ));
        }
    }

    for migration in MIGRATIONS {
        if migration.version <= current_version {
            // Verify stored checksum matches binary definition (addresses audit observation)
            let stored_checksum: Option<String> = conn
                .query_row(
                    "SELECT checksum FROM _schema_migrations WHERE version = ?1",
                    params![migration.version],
                    |r| r.get(0),
                )
                .ok();
            if let Some(ref sc) = stored_checksum {
                if sc != migration.checksum {
                    return Err(format!(
                        "Database integrity error: Migration v{} checksum mismatch. Expected '{}', got '{}'",
                        migration.version, migration.checksum, sc
                    ));
                }
            }
            continue;
        }

        if let Some(target) = target_version {
            if migration.version > target {
                break;
            }
        }

        // Execute each migration within an atomic, safe transaction
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin migration transaction for v{}: {}", migration.version, e))?;

        execute_single_migration(&tx, migration)?;

        tx.commit()
            .map_err(|e| format!("Failed to commit migration v{}: {}", migration.version, e))?;

        latest_applied = migration.version;
        log::info!("Successfully applied SQLite migration v{}: {}", migration.version, migration.name);
    }

    Ok(latest_applied)
}

fn execute_single_migration(tx: &Transaction, migration: &Migration) -> Result<(), String> {
    tx.execute_batch(migration.sql)
        .map_err(|e| format!("Migration v{} ('{}') SQL failed: {}", migration.version, migration.name, e))?;

    tx.execute(
        "INSERT INTO _schema_migrations (version, name, applied_at, checksum) VALUES (?1, ?2, datetime('now'), ?3)",
        params![migration.version, migration.name, migration.checksum],
    )
    .map_err(|e| format!("Failed to record migration v{}: {}", migration.version, e))?;

    Ok(())
}

