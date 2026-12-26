/// Daybit Phase 3A.2 - SQLite Database Schema Definition
/// Authoritative DDL for all 14 Daybit domain entities and system migration tracking.
/// Standard: NUPSF v0.1 & NIRAV-LEGAL-001 v2.0 & Daybit Phase 2.6 Approved Baseline.

pub const PRAGMA_SETUP: &str = r#"
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
"#;

pub const MIGRATION_TABLE_DDL: &str = r#"
CREATE TABLE IF NOT EXISTS _schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL,
    checksum TEXT NOT NULL
);
"#;

pub const INITIAL_SCHEMA_V1: &str = r#"
-- 1. Devices (Multi-Device node tracking)
CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_name TEXT NOT NULL,
    os_type TEXT NOT NULL CHECK(os_type IN ('windows', 'macos', 'linux')),
    os_version TEXT NOT NULL,
    architecture TEXT NOT NULL CHECK(architecture IN ('x64', 'arm64')),
    agent_version TEXT NOT NULL,
    last_heartbeat_at TEXT NOT NULL,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);
CREATE INDEX IF NOT EXISTS idx_devices_sync ON devices(sync_status, deleted_at);

-- 2. Browser Installations
CREATE TABLE IF NOT EXISTS browser_installations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    browser_type TEXT NOT NULL CHECK(browser_type IN ('chrome', 'edge', 'firefox', 'brave')),
    extension_version TEXT NOT NULL,
    extension_installed INTEGER NOT NULL DEFAULT 1,
    is_standalone INTEGER NOT NULL DEFAULT 0,
    last_sync_at TEXT NOT NULL,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_browser_installations_user_device ON browser_installations(user_id, device_id);

-- 3. Tracking Settings (4-tier privacy controls & exclusions)
CREATE TABLE IF NOT EXISTS tracking_settings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    app_consent TEXT NOT NULL CHECK(app_consent IN ('granted', 'revoked', 'prompt')) DEFAULT 'prompt',
    website_consent TEXT NOT NULL CHECK(website_consent IN ('granted', 'revoked', 'prompt')) DEFAULT 'prompt',
    idle_consent TEXT NOT NULL CHECK(idle_consent IN ('granted', 'revoked', 'prompt')) DEFAULT 'prompt',
    app_tracking_enabled INTEGER NOT NULL DEFAULT 0,
    website_tracking_enabled INTEGER NOT NULL DEFAULT 0,
    idle_detection_enabled INTEGER NOT NULL DEFAULT 0,
    idle_threshold_minutes INTEGER NOT NULL DEFAULT 5,
    ask_when_returning INTEGER NOT NULL DEFAULT 1,
    focus_reminders_enabled INTEGER NOT NULL DEFAULT 0,
    tracking_detail_level TEXT NOT NULL CHECK(tracking_detail_level IN ('basic', 'detailed')) DEFAULT 'basic',
    is_paused INTEGER NOT NULL DEFAULT 0,
    pause_until TEXT,
    excluded_apps TEXT NOT NULL DEFAULT '[]',
    excluded_domains TEXT NOT NULL DEFAULT '[]',
    local_retention_days INTEGER NOT NULL DEFAULT 0, -- 0 = Indefinite / Permanent retention by default
    tombstone_retention_days INTEGER NOT NULL DEFAULT 30,
    cloud_sync_enabled INTEGER NOT NULL DEFAULT 0,
    encrypt_at_rest INTEGER NOT NULL DEFAULT 1,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tracking_settings_user_device ON tracking_settings(user_id, device_id);

-- 4. Daily App Aggregates (Basic Mode Privacy Invariant)
CREATE TABLE IF NOT EXISTS daily_app_aggregates (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    date TEXT NOT NULL,
    app_name TEXT NOT NULL,
    category TEXT NOT NULL,
    classification TEXT NOT NULL CHECK(classification IN ('Productive', 'Unproductive', 'Neutral', 'Undefined')),
    total_seconds INTEGER NOT NULL CHECK(total_seconds >= 0),
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    UNIQUE(user_id, device_id, date, app_name)
);
CREATE INDEX IF NOT EXISTS idx_daily_app_aggregates_date ON daily_app_aggregates(user_id, date);
CREATE INDEX IF NOT EXISTS idx_daily_app_aggregates_sync ON daily_app_aggregates(sync_status, deleted_at);

-- 5. Daily Domain Aggregates (Basic Mode Privacy Invariant)
CREATE TABLE IF NOT EXISTS daily_domain_aggregates (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    date TEXT NOT NULL,
    domain TEXT NOT NULL,
    category TEXT NOT NULL,
    classification TEXT NOT NULL CHECK(classification IN ('Productive', 'Unproductive', 'Neutral', 'Undefined')),
    total_seconds INTEGER NOT NULL CHECK(total_seconds >= 0),
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    UNIQUE(user_id, device_id, date, domain)
);
CREATE INDEX IF NOT EXISTS idx_daily_domain_aggregates_date ON daily_domain_aggregates(user_id, date);
CREATE INDEX IF NOT EXISTS idx_daily_domain_aggregates_sync ON daily_domain_aggregates(sync_status, deleted_at);

-- 6. Daily Idle Aggregates (Basic Mode Cumulative Idle)
CREATE TABLE IF NOT EXISTS daily_idle_aggregates (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    date TEXT NOT NULL,
    total_idle_seconds INTEGER NOT NULL CHECK(total_idle_seconds >= 0),
    threshold_minutes INTEGER NOT NULL,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    UNIQUE(user_id, device_id, date)
);
CREATE INDEX IF NOT EXISTS idx_daily_idle_aggregates_date ON daily_idle_aggregates(user_id, date);

-- 7. Manual Activity Entries (Both Basic and Detailed Modes)
CREATE TABLE IF NOT EXISTS manual_activity_entries (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    date TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    classification TEXT NOT NULL CHECK(classification IN ('Productive', 'Unproductive', 'Neutral', 'Undefined')),
    intent TEXT NOT NULL CHECK(intent IN ('offline_meeting', 'onscreen_reclassification')),
    duration_seconds INTEGER NOT NULL CHECK(duration_seconds > 0),
    start_time TEXT,
    end_time TEXT,
    notes TEXT,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_manual_activity_date ON manual_activity_entries(user_id, date);
CREATE INDEX IF NOT EXISTS idx_manual_activity_sync ON manual_activity_entries(sync_status, deleted_at);

-- 8. Activity Sessions (Detailed Mode Only - Option B Window Privacy)
CREATE TABLE IF NOT EXISTS activity_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('desktop_agent', 'browser_extension', 'manual')),
    source_type TEXT NOT NULL CHECK(source_type IN ('app', 'website')),
    app_id TEXT,
    app_name TEXT NOT NULL,
    domain_id TEXT,
    domain TEXT,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL CHECK(duration_seconds >= 0),
    detail_level TEXT NOT NULL CHECK(detail_level IN ('basic', 'detailed')) DEFAULT 'detailed',
    window_title TEXT,
    url TEXT,
    classification TEXT NOT NULL CHECK(classification IN ('Productive', 'Unproductive', 'Neutral', 'Undefined')),
    category TEXT NOT NULL,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_activity_sessions_time ON activity_sessions(user_id, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_activity_sessions_app ON activity_sessions(user_id, app_name);
CREATE INDEX IF NOT EXISTS idx_activity_sessions_domain ON activity_sessions(user_id, domain);
CREATE INDEX IF NOT EXISTS idx_activity_sessions_sync ON activity_sessions(sync_status, deleted_at);

-- 9. Idle Sessions (Detailed Mode Only)
CREATE TABLE IF NOT EXISTS idle_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL CHECK(duration_seconds >= 0),
    threshold_minutes INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('Confirmed', 'Auto-detected', 'Edited', 'Discarded')),
    context TEXT,
    notes TEXT,
    classified_as TEXT,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_idle_sessions_time ON idle_sessions(user_id, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_idle_sessions_sync ON idle_sessions(sync_status, deleted_at);

-- 10. Classification Rules
CREATE TABLE IF NOT EXISTS classification_rules (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    target_type TEXT NOT NULL CHECK(target_type IN ('app', 'domain', 'window_title_pattern', 'url_pattern')),
    match_pattern TEXT NOT NULL,
    classification TEXT NOT NULL CHECK(classification IN ('Productive', 'Unproductive', 'Neutral', 'Undefined')),
    category TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 100,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_classification_rules_user ON classification_rules(user_id, priority);

-- 11. Saved Reports
CREATE TABLE IF NOT EXISTS saved_reports (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    date TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('Weekly report', 'Monthly report')),
    range TEXT NOT NULL CHECK(range IN ('Weekly', 'Monthly')),
    score REAL NOT NULL,
    focus_seconds INTEGER NOT NULL CHECK(focus_seconds >= 0),
    screen_seconds INTEGER NOT NULL CHECK(screen_seconds >= 0),
    best_day TEXT NOT NULL,
    summary_note TEXT NOT NULL,
    trend TEXT NOT NULL DEFAULT '[]',
    top_apps TEXT DEFAULT '[]',
    is_archived INTEGER NOT NULL DEFAULT 0,
    is_sample INTEGER NOT NULL DEFAULT 0,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_saved_reports_user ON saved_reports(user_id, date);

-- 12. Study Resources
CREATE TABLE IF NOT EXISTS study_resources (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('Application', 'Website')),
    is_study_enabled INTEGER NOT NULL DEFAULT 1,
    category TEXT NOT NULL,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_study_resources_user ON study_resources(user_id);

-- 13. Study Sessions
CREATE TABLE IF NOT EXISTS study_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('automatic', 'manual')),
    resource_id TEXT REFERENCES study_resources(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL CHECK(duration_seconds >= 0),
    notes TEXT,
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_study_sessions_time ON study_sessions(user_id, start_time);
CREATE INDEX IF NOT EXISTS idx_study_sessions_sync ON study_sessions(sync_status, deleted_at);

-- 14. Study Goals
CREATE TABLE IF NOT EXISTS study_goals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    daily_goal_seconds INTEGER NOT NULL CHECK(daily_goal_seconds >= 0),
    weekly_goal_seconds INTEGER NOT NULL CHECK(weekly_goal_seconds >= 0),
    sync_status TEXT NOT NULL CHECK(sync_status IN ('local_only', 'pending_sync', 'synced')) DEFAULT 'local_only',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_study_goals_user ON study_goals(user_id);
"#;

pub const SCHEMA_V2_SYNC: &str = r#"
-- 1. Offline Sync Queue (Durable, FIFO, bounded retry backoff)
CREATE TABLE IF NOT EXISTS sync_queue (
    id TEXT PRIMARY KEY,
    idempotency_key TEXT UNIQUE NOT NULL,
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK(operation IN ('create', 'update', 'delete', 'restore')),
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    payload TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending', 'processing', 'synced', 'retryable_failure', 'permanent_failure')) DEFAULT 'pending',
    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 5,
    next_retry_at TEXT,
    last_attempted_at TEXT,
    error_details TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_queue_status_retry ON sync_queue(status, next_retry_at, created_at);
CREATE INDEX IF NOT EXISTS idx_sync_queue_entity ON sync_queue(entity, entity_id);

-- 2. Entity Sync Watermarks
CREATE TABLE IF NOT EXISTS sync_watermarks (
    entity TEXT PRIMARY KEY,
    last_synced_position TEXT NOT NULL,
    last_synced_at TEXT NOT NULL
);

-- 3. Sync Conflict Records (Offline audit trail)
CREATE TABLE IF NOT EXISTS sync_conflicts (
    id TEXT PRIMARY KEY,
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    local_record TEXT NOT NULL,
    remote_record TEXT NOT NULL,
    resolution_strategy TEXT NOT NULL,
    resolved_record TEXT,
    conflict_details TEXT NOT NULL,
    occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_entity ON sync_conflicts(entity, entity_id);
"#;

pub const SCHEMA_V3_CYCLE: &str = r#"
-- 1. Extend tracking_settings
ALTER TABLE tracking_settings ADD COLUMN cycle_reset_time TEXT NOT NULL DEFAULT '00:00';
ALTER TABLE tracking_settings ADD COLUMN cycle_timezone TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE tracking_settings ADD COLUMN cycle_configuration_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tracking_settings ADD COLUMN week_start_day TEXT NOT NULL CHECK(week_start_day IN ('monday', 'sunday')) DEFAULT 'monday';

-- 2. Versioned cycle_configurations table (D-04, D-10 Approved)
CREATE TABLE IF NOT EXISTS cycle_configurations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    configuration_version INTEGER NOT NULL,
    reset_time TEXT NOT NULL,
    timezone TEXT NOT NULL,
    week_start_day TEXT NOT NULL DEFAULT 'monday',
    effective_timestamp TEXT NOT NULL,
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'pending_sync',
    UNIQUE(user_id, configuration_version)
);
CREATE INDEX IF NOT EXISTS idx_cycle_config_user_ver ON cycle_configurations(user_id, configuration_version DESC);

-- 3. Ephemeral Basic Mode DST-Aware Discrete Minute Accumulator (D-11 Approved)
CREATE TABLE IF NOT EXISTS active_cycle_deltas (
    user_id TEXT NOT NULL,
    cycle_date TEXT NOT NULL,
    minute_slot INTEGER NOT NULL CHECK(minute_slot BETWEEN 0 AND 1439),
    dst_phase INTEGER NOT NULL DEFAULT 0 CHECK(dst_phase IN (0, 1)),
    app_name TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL,
    PRIMARY KEY(user_id, cycle_date, minute_slot, dst_phase, app_name)
);
CREATE INDEX IF NOT EXISTS idx_active_deltas_cycle ON active_cycle_deltas(user_id, cycle_date);

-- 4. Goal Achievement Audit History Table (D-13 Approved Option B)
CREATE TABLE IF NOT EXISTS goal_achievement_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    cycle_date TEXT NOT NULL,
    goal_type TEXT NOT NULL CHECK(goal_type IN ('daily', 'weekly')),
    target_seconds INTEGER NOT NULL,
    achieved_at TEXT NOT NULL,
    revoked_at TEXT,
    celebrated INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_goal_events_cycle ON goal_achievement_events(user_id, cycle_date, goal_type);
"#;

pub const SCHEMA_V4_DOMAIN_OBSERVATIONS: &str = r#"
-- Daybit Phase 2 (DB-01) - Daily Unique Domain Observations
CREATE TABLE IF NOT EXISTS daily_domain_observations (
    cycle_date TEXT NOT NULL,
    browser_family TEXT NOT NULL CHECK(browser_family IN ('chrome', 'firefox', 'edge', 'brave')),
    domain TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (cycle_date, browser_family, domain)
);
CREATE INDEX IF NOT EXISTS idx_domain_obs_date_browser ON daily_domain_observations(cycle_date, browser_family);
CREATE INDEX IF NOT EXISTS idx_domain_obs_cycle_date ON daily_domain_observations(cycle_date);
"#;

pub const SCHEMA_V5_WEBSITE_DURATION: &str = r#"
-- Daybit Phase 5 - Multi-Browser Website Duration Tracking & Attribution
CREATE TABLE IF NOT EXISTS daily_browser_domain_aggregates (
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
CREATE INDEX IF NOT EXISTS idx_browser_domain_agg_cycle ON daily_browser_domain_aggregates(cycle_date);
CREATE INDEX IF NOT EXISTS idx_browser_domain_agg_domain ON daily_browser_domain_aggregates(domain, cycle_date);

-- Website Detailed Mode Sessions Table
CREATE TABLE IF NOT EXISTS website_sessions (
    id TEXT PRIMARY KEY,
    cycle_date TEXT NOT NULL,
    browser_family TEXT NOT NULL,
    domain TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL CHECK(duration_seconds >= 0),
    is_final INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_website_sess_cycle_browser ON website_sessions(cycle_date, browser_family);
CREATE INDEX IF NOT EXISTS idx_website_sess_domain ON website_sessions(domain, cycle_date);
"#;

pub const SCHEMA_V6_WEBSITE_DURATION_CHECKPOINTS: &str = r#"
-- Checkpoint Deduplication Store (Guarantees Idempotency in both Basic and Detailed modes without exposing URLs or granular browsing history)
CREATE TABLE IF NOT EXISTS website_duration_checkpoints (
    checkpoint_id TEXT PRIMARY KEY,
    cycle_date TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_website_checkpoints_date ON website_duration_checkpoints(cycle_date);
"#;

pub const SCHEMA_V7_YOUTUBE_CONSENT: &str = r#"
-- Daybit V7 - Authoritative SQLite-backed YouTube Smart Classification Consent
ALTER TABLE tracking_settings ADD COLUMN youtube_consent TEXT NOT NULL CHECK(youtube_consent IN ('granted', 'revoked', 'denied', 'prompt')) DEFAULT 'prompt';
ALTER TABLE tracking_settings ADD COLUMN youtube_tracking_enabled INTEGER NOT NULL DEFAULT 0;
"#;

pub const SCHEMA_V8_AUTOSTART: &str = r#"
-- Daybit V8 - Persistent Windows Auto-Start opt-in preference (defaults to 0 / OFF)
ALTER TABLE tracking_settings ADD COLUMN launch_on_windows_startup INTEGER NOT NULL DEFAULT 0;
"#;

pub const SCHEMA_V9_YOUTUBE_METADATA: &str = r#"
-- Daybit V9 - Persist verified YouTube video/playlist/channel IDs on activity_sessions
ALTER TABLE activity_sessions ADD COLUMN video_id TEXT;
ALTER TABLE activity_sessions ADD COLUMN playlist_id TEXT;
ALTER TABLE activity_sessions ADD COLUMN channel_id TEXT;
"#;

pub const SCHEMA_V10_FOCUS_BENCHMARKS: &str = r#"
-- Daybit V10 - User-configurable Focus Goal and Continuous Focus Target benchmarks
ALTER TABLE tracking_settings ADD COLUMN focus_goal_minutes INTEGER NOT NULL DEFAULT 300;
ALTER TABLE tracking_settings ADD COLUMN continuous_focus_target_minutes INTEGER NOT NULL DEFAULT 90;
"#;





pub const SCHEMA_V11_STUDY_REVIEW: &str = r#"
ALTER TABLE study_sessions ADD COLUMN status TEXT;
ALTER TABLE study_sessions ADD COLUMN review TEXT;
ALTER TABLE study_sessions ADD COLUMN gross_duration_seconds INTEGER;
"#;
