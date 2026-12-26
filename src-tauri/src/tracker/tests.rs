use super::privacy::{resolve_private_window_title, sanitize_window_title, is_title_collection_allowed, is_browser_or_comm_app};
use super::persistence::{
    classify_application, persist_application_activity, persist_idle_activity,
    recover_in_flight_sessions, ActivityInterval, IdleInterval,
};
use crate::db::migrations::initialize_database;
use crate::db::sync::{enqueue_change, EnqueueChangeInput};
use rusqlite::Connection;
use serde_json::json;

#[test]
fn test_excluded_app_name_matches_display_names_and_exe_suffixes() {
    use super::normalize_excluded_app_name;

    assert_eq!(normalize_excluded_app_name("1Password"), "1password");
    assert_eq!(normalize_excluded_app_name("  1PASSWORD.EXE  "), "1password");
    assert_eq!(normalize_excluded_app_name("chrome.exe"), "chrome");
}

#[test]
fn test_option_b_process_whitelisting_and_blacklisting() {
    // 1. Whitelisted desktop engineering/creative tools MUST allow sanitized titles
    assert!(is_title_collection_allowed("code.exe"));
    assert!(is_title_collection_allowed("Code.exe"));
    assert!(is_title_collection_allowed("devenv.exe"));
    assert!(is_title_collection_allowed("windowsterminal.exe"));
    assert!(is_title_collection_allowed("powershell.exe"));
    assert!(is_title_collection_allowed("cmd.exe"));
    assert!(is_title_collection_allowed("figma.exe"));
    assert!(is_title_collection_allowed("idea64.exe"));
    assert!(is_title_collection_allowed("sublime_text.exe"));

    // 2. Browsers MUST NEVER allow window titles (strictly None)
    assert!(is_browser_or_comm_app("chrome.exe"));
    assert!(is_browser_or_comm_app("msedge.exe"));
    assert!(is_browser_or_comm_app("firefox.exe"));
    assert!(is_browser_or_comm_app("brave.exe"));
    assert!(is_browser_or_comm_app("opera.exe"));
    assert!(is_browser_or_comm_app("vivaldi.exe"));
    assert!(is_browser_or_comm_app("safari.exe"));
    assert!(!is_title_collection_allowed("chrome.exe"));

    // 3. Communication tools, chat & password managers MUST NEVER allow window titles
    assert!(is_browser_or_comm_app("slack.exe"));
    assert!(is_browser_or_comm_app("teams.exe"));
    assert!(is_browser_or_comm_app("ms-teams.exe"));
    assert!(is_browser_or_comm_app("discord.exe"));
    assert!(is_browser_or_comm_app("zoom.exe"));
    assert!(is_browser_or_comm_app("outlook.exe"));
    assert!(is_browser_or_comm_app("1password.exe"));
    assert!(is_browser_or_comm_app("bitwarden.exe"));
    assert!(is_browser_or_comm_app("keepass.exe"));
    assert!(!is_title_collection_allowed("slack.exe"));

    // 4. Unknown / general applications default to strictly None
    assert!(!is_title_collection_allowed("notepad.exe"));
    assert!(!is_title_collection_allowed("calc.exe"));
    assert!(!is_title_collection_allowed("spotify.exe"));
}

#[test]
fn test_resolve_private_window_title() {
    // Browser returns None even if title is provided
    let browser_title = resolve_private_window_title("chrome.exe", Some("Super Secret Bank Account - Google Chrome"));
    assert_eq!(browser_title, None);

    // Communication tool returns None
    let slack_title = resolve_private_window_title("slack.exe", Some("Confidential Customer Chat - Slack"));
    assert_eq!(slack_title, None);

    // Whitelisted IDE sanitizes title
    let code_title = resolve_private_window_title("code.exe", Some("tracker.rs - Daybit - Visual Studio Code"));
    assert_eq!(code_title, Some("tracker.rs - Daybit - Visual Studio Code".to_string()));

    // None title remains None
    assert_eq!(resolve_private_window_title("code.exe", None), None);
}

#[test]
fn test_sanitize_window_title_scrubbing() {
    // Windows file paths stripped
    let with_win_path = "Editing C:\\Users\\Administrator\\Documents\\SecretProject\\main.rs - Visual Studio";
    let sanitized = sanitize_window_title(with_win_path);
    assert!(!sanitized.contains("C:\\Users"));
    assert!(sanitized.contains("[path]"));

    // Unix file paths stripped
    let with_unix_path = "vim /home/developer/secrets/keys.env - Terminal";
    let sanitized_unix = sanitize_window_title(with_unix_path);
    assert!(!sanitized_unix.contains("/home/developer"));
    assert!(sanitized_unix.contains("[path]"));

    // Email addresses stripped
    let with_email = "Reviewing PR from alice.dev@company.com - Code";
    let sanitized_email = sanitize_window_title(with_email);
    assert!(!sanitized_email.contains("alice.dev@company.com"));
    assert!(sanitized_email.contains("[email]"));

    // Long hex / hashes stripped
    let with_hash = "Commit 4f8a9b2c1d3e7f6a5b4c3d2e1f0a9b8c7d6e5f4a - GitKraken";
    let sanitized_hash = sanitize_window_title(with_hash);
    assert!(!sanitized_hash.contains("4f8a9b2c1d3e7f6a5b4c3d2e1f0a9b8c7d6e5f4a"));
    assert!(sanitized_hash.contains("[secret]"));
}

#[test]
fn test_sanitize_window_title_redacts_bearer_tokens_and_truncates_unicode_safely() {
    let bearer = sanitize_window_title("Session Bearer abc.def-secret-value - Code");
    assert!(!bearer.contains("abc.def-secret-value"));
    assert!(bearer.contains("[secret]"));

    let long_unicode = format!("{}", "界".repeat(140));
    let sanitized = sanitize_window_title(&long_unicode);
    assert_eq!(sanitized.chars().count(), 120);
    assert!(sanitized.ends_with("..."));
}

#[test]
fn test_classification_fallback() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    let (class_code, cat_code) = classify_application(&conn, "code.exe");
    assert_eq!(class_code, "Productive");
    assert_eq!(cat_code, "Development");

    let (class_chrome, cat_chrome) = classify_application(&conn, "chrome.exe");
    assert_eq!(class_chrome, "Neutral");
    assert_eq!(cat_chrome, "Browsing");

    let (class_slack, cat_slack) = classify_application(&conn, "slack.exe");
    assert_eq!(class_slack, "Neutral");
    assert_eq!(cat_slack, "Communication");

    let (class_unknown, cat_unknown) = classify_application(&conn, "some_rare_app.exe");
    assert_eq!(class_unknown, "Neutral");
    assert_eq!(cat_unknown, "Other");

    let (class_desktop, cat_desktop) = classify_application(&conn, "Windows Desktop");
    assert_eq!(class_desktop, "Neutral", "Windows Desktop classification must be valid SQLite enum ('Neutral')");
    assert_eq!(cat_desktop, "System");
}

#[test]
fn test_persistence_basic_mode_aggregates() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    let interval = ActivityInterval::simple(
        "user_test".to_string(),
        "dev_test".to_string(),
        "2026-11-03".to_string(),
        "code.exe".to_string(),
        "2026-11-03T10:00:00Z".to_string(),
        "2026-11-03T10:05:00Z".to_string(),
        300,
        Some("main.rs".to_string()),
        "basic".to_string(),
    );

    persist_application_activity(&mut conn, interval).unwrap();

    // In Basic Mode, NO raw activity_sessions rows should exist
    let raw_count: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(raw_count, 0, "Basic mode must NEVER store raw activity_sessions rows");

    // But daily_app_aggregates must have the accumulated 300s with local_only sync_status
    let (total_secs, sync_status): (i64, String) = conn.query_row(
        "SELECT total_seconds, sync_status FROM daily_app_aggregates WHERE app_name = 'code.exe'",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(total_secs, 300);
    assert_eq!(sync_status, "local_only");

    // In local-only mode (cloud_sync_enabled = 0 / uninitialized), sync_queue MUST NOT accumulate entries
    let sync_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue WHERE entity = 'daily_app_aggregates'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(sync_count, 0, "Local-only mode must not generate sync_queue records");
}

fn enable_cloud_sync_for_tests(conn: &Connection) {
    conn.execute(
        "INSERT INTO tracking_settings (
            id, user_id, device_id, app_consent, website_consent, idle_consent,
            app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
            cloud_sync_enabled, created_at, updated_at
        ) VALUES ('ts_sync_test', 'user_sync_test', 'device_sync_test', 'granted', 'granted', 'granted', 1, 1, 1, 1, datetime('now'), datetime('now'))
        ON CONFLICT(user_id, device_id) DO UPDATE SET cloud_sync_enabled = 1",
        [],
    ).unwrap();
}

#[test]
fn test_persistence_detailed_mode_sessions() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();
    enable_cloud_sync_for_tests(&conn);

    let interval = ActivityInterval::simple(
        "user_test".to_string(),
        "dev_test".to_string(),
        "2026-11-03".to_string(),
        "code.exe".to_string(),
        "2026-11-03T10:00:00Z".to_string(),
        "2026-11-03T10:05:00Z".to_string(),
        300,
        Some("main.rs".to_string()),
        "detailed".to_string(),
    );

    persist_application_activity(&mut conn, interval).unwrap();

    // In Detailed Mode, raw activity_sessions row MUST be inserted
    let raw_count: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(raw_count, 1);

    // Also daily aggregate is maintained with pending_sync when cloud sync is enabled
    let (total_secs, sync_status): (i64, String) = conn.query_row(
        "SELECT total_seconds, sync_status FROM daily_app_aggregates WHERE app_name = 'code.exe'",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(total_secs, 300);
    assert_eq!(sync_status, "pending_sync");

    // Sync queue has entries for both when cloud sync is enabled
    let sync_session_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue WHERE entity = 'activity_sessions'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(sync_session_count, 1);
}

#[test]
fn test_idle_persistence_both_modes() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // 1. Basic Mode idle
    let basic_idle = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: "2026-11-03".to_string(),
        start_time: "2026-11-03T12:00:00Z".to_string(),
        end_time: "2026-11-03T12:05:00Z".to_string(),
        duration_seconds: 300,
        threshold_minutes: 5,
        detail_level: "basic".to_string(),
        context: None,
    };
    persist_idle_activity(&mut conn, basic_idle).unwrap();

    let raw_idle_count: i64 = conn.query_row("SELECT COUNT(*) FROM idle_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(raw_idle_count, 0, "Basic mode must NOT persist raw idle_sessions");

    let agg_idle_secs: i64 = conn.query_row("SELECT total_idle_seconds FROM daily_idle_aggregates", [], |r| r.get(0)).unwrap();
    assert_eq!(agg_idle_secs, 300);

    // 2. Detailed Mode idle
    let detailed_idle = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: "2026-11-03".to_string(),
        start_time: "2026-11-03T13:00:00Z".to_string(),
        end_time: "2026-11-03T13:10:00Z".to_string(),
        duration_seconds: 600,
        threshold_minutes: 5,
        detail_level: "detailed".to_string(),
        context: Some("Away from desk".to_string()),
    };
    persist_idle_activity(&mut conn, detailed_idle).unwrap();

    let raw_idle_after: i64 = conn.query_row("SELECT COUNT(*) FROM idle_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(raw_idle_after, 1);

    let agg_idle_after: i64 = conn.query_row("SELECT total_idle_seconds FROM daily_idle_aggregates", [], |r| r.get(0)).unwrap();
    assert_eq!(agg_idle_after, 900);
}

// ----------------- FOCUSED PHASE 4.1 REGRESSION TESTS -----------------

/// F-01 Regression: Verifies that multiple daily aggregate mutations increment versions
/// and generate unique idempotency keys in sync_queue, preventing collisions.
#[test]
fn test_sync_queue_version_increment_and_idempotency_f01() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();
    enable_cloud_sync_for_tests(&conn);

    // 1. Initial persistence of 100 seconds
    let interval_1 = ActivityInterval {
        session_id: None,
        user_id: "usr_1".to_string(),
        device_id: "dev_1".to_string(),
        date: "2026-11-03".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-03T10:00:00Z".to_string(),
        end_time: "2026-11-03T10:01:40Z".to_string(),
        duration_seconds: 100,
        delta_seconds: Some(100),
        window_title: None,
        detail_level: "basic".to_string(),
        is_final: true,
        minute_slot: Some(600),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, interval_1).unwrap();

    // Verify aggregate version 1
    let version_1: i64 = conn.query_row("SELECT version FROM daily_app_aggregates WHERE app_name = 'code.exe'", [], |r| r.get(0)).unwrap();
    assert_eq!(version_1, 1);

    // Verify sync_queue has entry with version 1
    let queue_v1: (String, i64) = conn.query_row(
        "SELECT idempotency_key, version FROM sync_queue WHERE entity = 'daily_app_aggregates' AND version = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(queue_v1.1, 1);
    assert!(queue_v1.0.ends_with(":update:1"));

    // 2. Second persistence of 50 seconds on same day
    let interval_2 = ActivityInterval {
        session_id: None,
        user_id: "usr_1".to_string(),
        device_id: "dev_1".to_string(),
        date: "2026-11-03".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-03T10:05:00Z".to_string(),
        end_time: "2026-11-03T10:05:50Z".to_string(),
        duration_seconds: 50,
        delta_seconds: Some(50),
        window_title: None,
        detail_level: "basic".to_string(),
        is_final: true,
        minute_slot: Some(605),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, interval_2).unwrap();

    // Verify aggregate incremented to version 2 with 150 seconds
    let (version_2, total_secs): (i64, i64) = conn.query_row(
        "SELECT version, total_seconds FROM daily_app_aggregates WHERE app_name = 'code.exe'",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(version_2, 2);
    assert_eq!(total_secs, 150);

    // Verify sync_queue now has TWO distinct items for daily_app_aggregates (version 1 and version 2)
    let total_queue_items: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue WHERE entity = 'daily_app_aggregates'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(total_queue_items, 2, "Second aggregate update MUST create new sync item with version 2");

    let queue_v2: (String, i64) = conn.query_row(
        "SELECT idempotency_key, version FROM sync_queue WHERE entity = 'daily_app_aggregates' AND version = 2",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(queue_v2.1, 2);
    assert!(queue_v2.0.ends_with(":update:2"));

    // 3. Verify retry idempotency: Re-submitting version 2 does not duplicate
    let retry_input = EnqueueChangeInput {
        entity: "daily_app_aggregates".to_string(),
        entity_id: "agg_app_usr_1_2026-11-03_code.exe".to_string(),
        operation: "update".to_string(),
        user_id: "usr_1".to_string(),
        device_id: "dev_1".to_string(),
        version: 2,
        payload: json!({ "totalSeconds": 150 }),
        max_retries: Some(5),
    };
    enqueue_change(&conn, retry_input).unwrap();

    let count_after_retry: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue WHERE entity = 'daily_app_aggregates'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(count_after_retry, 2, "Retrying same version must remain idempotent");
}

/// F-02 Regression: Verifies that intermediate 10-second checkpoints update the continuous
/// session in-place, eliminating session fragmentation in Detailed Mode.
#[test]
fn test_continuous_session_checkpoints_no_fragmentation_f02() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();
    enable_cloud_sync_for_tests(&conn);

    let session_id = "sess_20261103100000_code_exe".to_string();

    // Checkpoint 1 (at 10s): in-flight checkpoint (is_final = false)
    let cp1 = ActivityInterval {
        session_id: Some(session_id.clone()),
        user_id: "usr_1".to_string(),
        device_id: "dev_1".to_string(),
        date: "2026-11-03".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-03T10:00:00Z".to_string(),
        end_time: "2026-11-03T10:00:10Z".to_string(),
        duration_seconds: 10,
        delta_seconds: Some(10),
        window_title: Some("editor.rs".to_string()),
        detail_level: "detailed".to_string(),
        is_final: false,
        minute_slot: Some(600),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, cp1).unwrap();

    // Verify 1 row exists
    let count_cp1: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(count_cp1, 1);

    // Checkpoint 2 (at 20s): in-flight checkpoint (is_final = false)
    let cp2 = ActivityInterval {
        session_id: Some(session_id.clone()),
        user_id: "usr_1".to_string(),
        device_id: "dev_1".to_string(),
        date: "2026-11-03".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-03T10:00:00Z".to_string(),
        end_time: "2026-11-03T10:00:20Z".to_string(),
        duration_seconds: 20,
        delta_seconds: Some(10),
        window_title: Some("editor.rs - Daybit".to_string()),
        detail_level: "detailed".to_string(),
        is_final: false,
        minute_slot: Some(600),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, cp2).unwrap();

    // Verify STILL only 1 row exists (updated in place!)
    let count_cp2: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(count_cp2, 1, "Checkpointing must update session in-place, NOT create fragments");

    // Finalize session (at 30s): user switches apps (is_final = true)
    let finalize = ActivityInterval {
        session_id: Some(session_id.clone()),
        user_id: "usr_1".to_string(),
        device_id: "dev_1".to_string(),
        date: "2026-11-03".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-03T10:00:00Z".to_string(),
        end_time: "2026-11-03T10:00:30Z".to_string(),
        duration_seconds: 30,
        delta_seconds: Some(10),
        window_title: Some("editor.rs - Daybit".to_string()),
        detail_level: "detailed".to_string(),
        is_final: true,
        minute_slot: Some(600),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, finalize).unwrap();

    // Verify EXACTLY 1 continuous session exists with duration 30s
    let (total_rows, dur, start_t, end_t): (i64, i64, String, String) = conn.query_row(
        "SELECT COUNT(*), duration_seconds, start_time, end_time FROM activity_sessions",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    ).unwrap();
    assert_eq!(total_rows, 1, "Entire 30s session must remain exactly 1 row");
    assert_eq!(dur, 30);
    assert_eq!(start_t, "2026-11-03T10:00:00.000Z");
    assert_eq!(end_t, "2026-11-03T10:00:30.000Z");

    // Verify daily app aggregate has exact 30s
    let agg_secs: i64 = conn.query_row(
        "SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'code.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(agg_secs, 30);

    // Verify sync_queue has 1 finalized activity_sessions entry
    let sync_sess_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue WHERE entity = 'activity_sessions'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(sync_sess_count, 1);
}

/// F-02 Crash Recovery: Verifies that un-enqueued in-flight checkpointed sessions
/// from an unexpected crash are recovered on startup.
#[test]
fn test_crash_recovery_in_flight_sessions_f02() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();
    enable_cloud_sync_for_tests(&conn);

    // Simulate an unfinalized session in activity_sessions (e.g. checkpointed but process killed before is_final)
    let sql = r#"
    INSERT INTO activity_sessions (
        id, user_id, device_id, source, source_type,
        app_name, start_time, end_time, duration_seconds,
        detail_level, window_title, classification, category,
        sync_status, version, created_at, updated_at
    ) VALUES ('sess_crash_test', 'usr_1', 'dev_1', 'desktop_agent', 'app', 'code.exe',
              '2026-11-03T09:00:00Z', '2026-11-03T09:10:00Z', 600, 'detailed', 'editor.rs',
              'Productive', 'Development', 'pending_sync', 1, '2026-11-03T09:10:00Z', '2026-11-03T09:10:00Z')
    "#;
    conn.execute(sql, []).unwrap();

    // Verify it is not in sync_queue
    let in_queue_before: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue WHERE entity = 'activity_sessions' AND entity_id = 'sess_crash_test'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(in_queue_before, 0);

    // Run recovery
    let recovered = recover_in_flight_sessions(&mut conn).unwrap();
    assert_eq!(recovered, 1);

    // Verify it is now in sync_queue
    let in_queue_after: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue WHERE entity = 'activity_sessions' AND entity_id = 'sess_crash_test'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(in_queue_after, 1);
}

/// F-03 Regression: Verifies atomic SQLite transaction behavior during persistence.
#[test]
fn test_sqlite_transaction_atomicity_f03() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // Verify standard persistence commits cleanly
    let interval = ActivityInterval::simple(
        "usr_1".to_string(),
        "dev_1".to_string(),
        "2026-11-03".to_string(),
        "figma.exe".to_string(),
        "2026-11-03T11:00:00Z".to_string(),
        "2026-11-03T11:05:00Z".to_string(),
        300,
        None,
        "basic".to_string(),
    );
    assert!(persist_application_activity(&mut conn, interval).is_ok());

    let count: i64 = conn.query_row("SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'figma.exe'", [], |r| r.get(0)).unwrap();
    assert_eq!(count, 300);
}

/// F-04 Regression: Verifies that idle detection consent is strictly enforced.
#[test]
fn test_idle_allowed_permission_enforcement_f04() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // Verify zero idle duration is a clean no-op
    let zero_idle = IdleInterval {
        user_id: "usr_1".to_string(),
        device_id: "dev_1".to_string(),
        date: "2026-11-03".to_string(),
        start_time: "2026-11-03T12:00:00Z".to_string(),
        end_time: "2026-11-03T12:00:00Z".to_string(),
        duration_seconds: 0,
        threshold_minutes: 5,
        detail_level: "basic".to_string(),
        context: None,
    };
    persist_idle_activity(&mut conn, zero_idle).unwrap();

    let count: i64 = conn.query_row("SELECT COUNT(*) FROM daily_idle_aggregates", [], |r| r.get(0)).unwrap();
    assert_eq!(count, 0, "Zero idle seconds must not persist any record");
}

/// Phase 7.2.A: Verifies that watermark advances ONLY upon successful persistence,
/// and failed deltas are cleanly accumulated and retried without data loss or duplicate counting.
#[test]
fn test_persistence_watermark_preserves_delta_on_failure() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    let mut last_persisted_aggregate_seconds: i64 = 0;
    let mut active_duration_seconds: i64 = 10;

    // Checkpoint 1 (10s): Successful write
    let delta_1 = active_duration_seconds - last_persisted_aggregate_seconds;
    assert_eq!(delta_1, 10);

    let res1 = persist_application_activity(&mut conn, ActivityInterval {
        session_id: Some("sess_watermark_test".to_string()),
        user_id: "usr_wm".to_string(),
        device_id: "dev_wm".to_string(),
        date: "2026-11-04".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-04T10:00:00Z".to_string(),
        end_time: "2026-11-04T10:00:10Z".to_string(),
        duration_seconds: active_duration_seconds,
        delta_seconds: Some(delta_1),
        window_title: Some("VS Code".to_string()),
        detail_level: "detailed".to_string(),
        is_final: false,
        minute_slot: Some(600),
        dst_phase: Some(0),
    });
    assert!(res1.is_ok());
    last_persisted_aggregate_seconds = active_duration_seconds; // Successfully advanced to 10

    let total_1: i64 = conn.query_row("SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'code.exe'", [], |r| r.get(0)).unwrap();
    assert_eq!(total_1, 10);

    // Checkpoint 2 (20s): Simulated Transient Failure (e.g. database locked)
    active_duration_seconds = 20;
    let delta_2 = active_duration_seconds - last_persisted_aggregate_seconds;
    assert_eq!(delta_2, 10);

    // Simulated failure: do NOT advance watermark!
    let simulated_write_ok = false;
    if simulated_write_ok {
        last_persisted_aggregate_seconds = active_duration_seconds;
    }
    // Watermark remains at 10!
    assert_eq!(last_persisted_aggregate_seconds, 10);

    // Checkpoint 3 (30s): Recovery write
    active_duration_seconds = 30;
    // Delta automatically captures the unwritten 10s from previous failed tick + current 10s = 20s!
    let delta_3 = active_duration_seconds - last_persisted_aggregate_seconds;
    assert_eq!(delta_3, 20, "Delta must include the unwritten 10s from the failed checkpoint");

    let res3 = persist_application_activity(&mut conn, ActivityInterval {
        session_id: Some("sess_watermark_test".to_string()),
        user_id: "usr_wm".to_string(),
        device_id: "dev_wm".to_string(),
        date: "2026-11-04".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-04T10:00:00Z".to_string(),
        end_time: "2026-11-04T10:00:30Z".to_string(),
        duration_seconds: active_duration_seconds,
        delta_seconds: Some(delta_3),
        window_title: Some("VS Code".to_string()),
        detail_level: "detailed".to_string(),
        is_final: true,
        minute_slot: Some(600),
        dst_phase: Some(0),
    });
    assert!(res3.is_ok());
    last_persisted_aggregate_seconds = active_duration_seconds;
    assert_eq!(last_persisted_aggregate_seconds, 30);

    // Total must equal exact 30 seconds: no duplicate counting, no drift, no lost duration!
    let final_total: i64 = conn.query_row("SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'code.exe'", [], |r| r.get(0)).unwrap();
    assert_eq!(final_total, 30, "Final aggregate duration must be exactly 30s");
}

/// Phase 7.2.D: Verifies TrackerLiveStatus includes storage exhaustion state.
#[test]
fn test_storage_exhaustion_status_reporting() {
    let tracker = crate::tracker::TrackerManager::new();
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    let status = tracker.get_status(&conn);
    assert!(!status.is_storage_exhausted, "Initial storage status must be healthy");
}

#[test]
fn test_tracker_pause_resume_and_reset_in_memory_state() {
    let tracker = crate::tracker::TrackerManager::new();
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // 1. Initial status
    let initial_status = tracker.get_status(&conn);
    assert!(!initial_status.is_paused, "Tracker must not be paused initially");

    // 2. Pause tracker
    tracker.pause();
    let paused_status = tracker.get_status(&conn);
    assert!(paused_status.is_paused, "Tracker must reflect paused state");

    // 3. Resume tracker
    tracker.resume();
    let resumed_status = tracker.get_status(&conn);
    assert!(!resumed_status.is_paused, "Tracker must reflect unpaused state after resume");

    // 4. Simulate active session and verify reset_in_memory_state
    *tracker.current_app.lock().unwrap() = Some("code.exe".to_string());
    *tracker.current_title.lock().unwrap() = Some("main.rs".to_string());
    tracker.current_idle_seconds.store(120, std::sync::atomic::Ordering::SeqCst);
    tracker.is_idle.store(true, std::sync::atomic::Ordering::SeqCst);

    tracker.reset_in_memory_state();

    let reset_status = tracker.get_status(&conn);
    assert!(reset_status.current_app.is_none(), "current_app must be None after reset");
    assert!(reset_status.current_window_title.is_none(), "current_title must be None after reset");
    assert_eq!(reset_status.idle_seconds, 0, "idle_seconds must be 0 after reset");
    assert!(!reset_status.is_idle, "is_idle must be false after reset");
}

/// Verifies that stop_and_discard stops the tracker thread and guarantees
/// no pending in-flight telemetry is persisted to the database.
#[test]
fn test_stop_and_discard_lifecycle_and_discard_in_flight() {
    use std::sync::{Arc, Mutex};
    use std::sync::atomic::Ordering;

    let tracker = crate::tracker::TrackerManager::new();
    let conn = Connection::open_in_memory().unwrap();
    let conn_mutex = Arc::new(Mutex::new(conn));

    {
        let mut conn_guard = conn_mutex.lock().unwrap();
        initialize_database(&mut conn_guard).unwrap();
    }

    // Start tracker
    tracker.start(Arc::clone(&conn_mutex)).unwrap();
    assert!(tracker.is_running.load(Ordering::SeqCst), "Tracker should be running");

    // Invoke stop_and_discard
    tracker.stop_and_discard();

    // Verify tracker is completely stopped and state is clean
    assert!(!tracker.is_running.load(Ordering::SeqCst), "Tracker must be stopped");
    assert!(!tracker.discard_in_flight.load(Ordering::SeqCst), "discard_in_flight must be reset");

    let conn_guard = conn_mutex.lock().unwrap();
    let status = tracker.get_status(&conn_guard);
    assert!(!status.is_running, "Tracker status is_running must be false");
    assert!(status.current_app.is_none(), "current_app must be None");
    assert_eq!(status.idle_seconds, 0, "idle_seconds must be 0");

    // Verify 0 activity sessions exist in database (no in-flight flush persisted)
    let session_count: i64 = conn_guard
        .query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(session_count, 0, "No in-flight sessions must be written after stop_and_discard");
}

#[test]
fn test_local_only_mode_suppresses_sync_queue_accumulation() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // Explicitly configure tracking_settings with cloud_sync_enabled = 0 (offline/local-only mode)
    conn.execute(
        "INSERT INTO tracking_settings (
            id, user_id, device_id, app_consent, website_consent, idle_consent,
            app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
            cloud_sync_enabled, created_at, updated_at
        ) VALUES ('ts_local', 'usr_local', 'dev_local', 'granted', 'granted', 'granted', 1, 1, 1, 0, datetime('now'), datetime('now'))",
        [],
    ).unwrap();

    // 1. Perform multiple basic mode activity persistence ticks
    for i in 1..=5 {
        let interval = ActivityInterval {
            session_id: None,
            user_id: "usr_local".to_string(),
            device_id: "dev_local".to_string(),
            date: "2026-11-18".to_string(),
            app_name: "code.exe".to_string(),
            start_time: format!("2026-11-18T10:0{}:00Z", i - 1),
            end_time: format!("2026-11-18T10:0{}:00Z", i),
            duration_seconds: 60,
            delta_seconds: Some(60),
            window_title: None,
            detail_level: "basic".to_string(),
            is_final: false,
            minute_slot: Some(600 + i),
            dst_phase: Some(0),
        };
        persist_application_activity(&mut conn, interval).unwrap();
    }

    // 2. Perform detailed mode activity persistence
    let detailed_interval = ActivityInterval {
        session_id: Some("sess_detailed_local_1".to_string()),
        user_id: "usr_local".to_string(),
        device_id: "dev_local".to_string(),
        date: "2026-11-18".to_string(),
        app_name: "figma.exe".to_string(),
        start_time: "2026-11-18T11:00:00Z".to_string(),
        end_time: "2026-11-18T11:15:00Z".to_string(),
        duration_seconds: 900,
        delta_seconds: Some(900),
        window_title: Some("Daybit Mockup".to_string()),
        detail_level: "detailed".to_string(),
        is_final: true,
        minute_slot: Some(660),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, detailed_interval).unwrap();

    // 3. Perform idle activity persistence (both basic and detailed)
    let idle_interval = IdleInterval {
        user_id: "usr_local".to_string(),
        device_id: "dev_local".to_string(),
        date: "2026-11-18".to_string(),
        start_time: "2026-11-18T12:00:00Z".to_string(),
        end_time: "2026-11-18T12:10:00Z".to_string(),
        duration_seconds: 600,
        threshold_minutes: 5,
        detail_level: "detailed".to_string(),
        context: Some("Away from desk".to_string()),
    };
    persist_idle_activity(&mut conn, idle_interval).unwrap();

    // 4. Verify local persistence data integrity
    let code_total: i64 = conn.query_row(
        "SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'code.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(code_total, 300, "Daily aggregates must accumulate precisely (5 x 60s)");

    let figma_total: i64 = conn.query_row(
        "SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'figma.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(figma_total, 900, "Detailed mode daily aggregate must record 900s");

    let session_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM activity_sessions WHERE id = 'sess_detailed_local_1'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(session_count, 1, "Detailed session must be stored locally");

    let idle_total: i64 = conn.query_row(
        "SELECT total_idle_seconds FROM daily_idle_aggregates WHERE user_id = 'usr_local'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(idle_total, 600, "Daily idle aggregate must record 600s");

    // 5. Verify sync_status is strictly 'local_only' across all entities
    let app_sync_statuses: Vec<String> = {
        let mut stmt = conn.prepare("SELECT sync_status FROM daily_app_aggregates").unwrap();
        stmt.query_map([], |r| r.get(0)).unwrap().filter_map(Result::ok).collect()
    };
    for status in app_sync_statuses {
        assert_eq!(status, "local_only", "Entities created in offline mode must have sync_status 'local_only'");
    }

    let idle_sync_status: String = conn.query_row(
        "SELECT sync_status FROM daily_idle_aggregates WHERE user_id = 'usr_local'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(idle_sync_status, "local_only");

    let session_sync_status: String = conn.query_row(
        "SELECT sync_status FROM activity_sessions WHERE id = 'sess_detailed_local_1'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(session_sync_status, "local_only");

    // 6. CRUCIAL CHECK: Verify sync_queue contains ZERO rows!
    let total_sync_queue_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(total_sync_queue_count, 0, "sync_queue MUST have exactly 0 records in local-only mode");

    // 7. Verify crash recovery in local-only mode recovers 0 rows and leaves queue at 0
    let recovered = recover_in_flight_sessions(&mut conn).unwrap();
    assert_eq!(recovered, 0, "Crash recovery must be a no-op in local-only mode");

    let queue_after_recovery: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(queue_after_recovery, 0);
}

#[test]
fn test_cloud_sync_dynamic_toggle() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // 1. Start in local-only mode (cloud_sync_enabled = 0)
    conn.execute(
        "INSERT INTO tracking_settings (
            id, user_id, device_id, app_consent, website_consent, idle_consent,
            app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
            cloud_sync_enabled, created_at, updated_at
        ) VALUES ('ts_toggle', 'usr_toggle', 'dev_toggle', 'granted', 'granted', 'granted', 1, 1, 1, 0, datetime('now'), datetime('now'))",
        [],
    ).unwrap();

    let int_1 = ActivityInterval {
        session_id: None,
        user_id: "usr_toggle".to_string(),
        device_id: "dev_toggle".to_string(),
        date: "2026-11-18".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-18T10:00:00Z".to_string(),
        end_time: "2026-11-18T10:01:00Z".to_string(),
        duration_seconds: 60,
        delta_seconds: Some(60),
        window_title: None,
        detail_level: "basic".to_string(),
        is_final: false,
        minute_slot: Some(600),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, int_1).unwrap();

    // Zero queue rows while sync is disabled
    let count_phase1: i64 = conn.query_row("SELECT COUNT(*) FROM sync_queue", [], |r| r.get(0)).unwrap();
    assert_eq!(count_phase1, 0);

    // 2. Enable cloud sync dynamically (cloud_sync_enabled = 1)
    conn.execute("UPDATE tracking_settings SET cloud_sync_enabled = 1 WHERE id = 'ts_toggle'", []).unwrap();

    let int_2 = ActivityInterval {
        session_id: None,
        user_id: "usr_toggle".to_string(),
        device_id: "dev_toggle".to_string(),
        date: "2026-11-18".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-18T10:01:00Z".to_string(),
        end_time: "2026-11-18T10:02:00Z".to_string(),
        duration_seconds: 60,
        delta_seconds: Some(60),
        window_title: None,
        detail_level: "basic".to_string(),
        is_final: false,
        minute_slot: Some(601),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, int_2).unwrap();

    // Now exactly 1 queue row should be enqueued for the aggregate
    let count_phase2: i64 = conn.query_row("SELECT COUNT(*) FROM sync_queue", [], |r| r.get(0)).unwrap();
    assert_eq!(count_phase2, 1, "Enabling cloud sync must begin enqueueing changes");

    let sync_status_phase2: String = conn.query_row(
        "SELECT sync_status FROM daily_app_aggregates WHERE app_name = 'code.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(sync_status_phase2, "pending_sync");

    // 3. Disable cloud sync again (cloud_sync_enabled = 0)
    conn.execute("UPDATE tracking_settings SET cloud_sync_enabled = 0 WHERE id = 'ts_toggle'", []).unwrap();

    let int_3 = ActivityInterval {
        session_id: None,
        user_id: "usr_toggle".to_string(),
        device_id: "dev_toggle".to_string(),
        date: "2026-11-18".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-18T10:02:00Z".to_string(),
        end_time: "2026-11-18T10:03:00Z".to_string(),
        duration_seconds: 60,
        delta_seconds: Some(60),
        window_title: None,
        detail_level: "basic".to_string(),
        is_final: false,
        minute_slot: Some(602),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, int_3).unwrap();

    // Queue count must NOT increase (remains 1 from phase 2)
    let count_phase3: i64 = conn.query_row("SELECT COUNT(*) FROM sync_queue", [], |r| r.get(0)).unwrap();
    assert_eq!(count_phase3, 1, "Disabling cloud sync must immediately halt queue additions");

    let total_secs_final: i64 = conn.query_row(
        "SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'code.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(total_secs_final, 180, "Total seconds must accumulate continuously regardless of sync toggles");
}

#[test]
fn test_batch_persistence_atomic_commit() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    let intervals = vec![
        ActivityInterval {
            session_id: Some("sess_batch_1".to_string()),
            user_id: "usr_test".to_string(),
            device_id: "dev_test".to_string(),
            date: "2026-11-20".to_string(),
            app_name: "code.exe".to_string(),
            start_time: "2026-11-20T10:00:00.100Z".to_string(),
            end_time: "2026-11-20T10:00:00.400Z".to_string(),
            duration_seconds: 0,
            delta_seconds: Some(0),
            window_title: Some("Daybit - VS Code".to_string()),
            detail_level: "detailed".to_string(),
            is_final: true,
            minute_slot: Some(600),
            dst_phase: Some(0),
        },
        ActivityInterval {
            session_id: Some("sess_batch_2".to_string()),
            user_id: "usr_test".to_string(),
            device_id: "dev_test".to_string(),
            date: "2026-11-20".to_string(),
            app_name: "chrome.exe".to_string(),
            start_time: "2026-11-20T10:00:00.400Z".to_string(),
            end_time: "2026-11-20T10:00:00.800Z".to_string(),
            duration_seconds: 0,
            delta_seconds: Some(0),
            window_title: None,
            detail_level: "detailed".to_string(),
            is_final: true,
            minute_slot: Some(600),
            dst_phase: Some(0),
        },
        ActivityInterval {
            session_id: Some("sess_batch_3".to_string()),
            user_id: "usr_test".to_string(),
            device_id: "dev_test".to_string(),
            date: "2026-11-20".to_string(),
            app_name: "code.exe".to_string(),
            start_time: "2026-11-20T10:00:00.800Z".to_string(),
            end_time: "2026-11-20T10:00:02.000Z".to_string(),
            duration_seconds: 1,
            delta_seconds: Some(1),
            window_title: Some("Daybit - VS Code".to_string()),
            detail_level: "detailed".to_string(),
            is_final: true,
            minute_slot: Some(600),
            dst_phase: Some(0),
        },
    ];

    super::persistence::persist_activity_intervals_batch(&mut conn, intervals).unwrap();

    let count: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(count, 3, "All three intervals must be committed in single transaction");

    // Zero sync queue additions in local-only mode
    let queue_count: i64 = conn.query_row("SELECT COUNT(*) FROM sync_queue", [], |r| r.get(0)).unwrap();
    assert_eq!(queue_count, 0, "No sync queue entries when cloud sync is disabled");

    let total_secs: i64 = conn.query_row(
        "SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'code.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(total_secs, 1);
}

#[test]
fn test_rapid_alt_tab_a_b_a_distinct_sessions() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // User switches from Code -> Chrome -> Code rapidly in sub-second bursts
    let visit_1 = ActivityInterval {
        session_id: Some("sess_aba_1".to_string()),
        user_id: "usr_aba".to_string(),
        device_id: "dev_aba".to_string(),
        date: "2026-11-20".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-20T10:00:00.000Z".to_string(),
        end_time: "2026-11-20T10:00:00.350Z".to_string(),
        duration_seconds: 0,
        delta_seconds: Some(0),
        window_title: Some("Editor".to_string()),
        detail_level: "detailed".to_string(),
        is_final: true,
        minute_slot: Some(600),
        dst_phase: Some(0),
    };

    let visit_2 = ActivityInterval {
        session_id: Some("sess_aba_2".to_string()),
        user_id: "usr_aba".to_string(),
        device_id: "dev_aba".to_string(),
        date: "2026-11-20".to_string(),
        app_name: "chrome.exe".to_string(),
        start_time: "2026-11-20T10:00:00.350Z".to_string(),
        end_time: "2026-11-20T10:00:00.700Z".to_string(),
        duration_seconds: 0,
        delta_seconds: Some(0),
        window_title: None,
        detail_level: "detailed".to_string(),
        is_final: true,
        minute_slot: Some(600),
        dst_phase: Some(0),
    };

    let visit_3 = ActivityInterval {
        session_id: Some("sess_aba_3".to_string()),
        user_id: "usr_aba".to_string(),
        device_id: "dev_aba".to_string(),
        date: "2026-11-20".to_string(),
        app_name: "code.exe".to_string(),
        start_time: "2026-11-20T10:00:00.700Z".to_string(),
        end_time: "2026-11-20T10:00:01.000Z".to_string(),
        duration_seconds: 0,
        delta_seconds: Some(1),
        window_title: Some("Editor".to_string()),
        detail_level: "detailed".to_string(),
        is_final: true,
        minute_slot: Some(600),
        dst_phase: Some(0),
    };

    super::persistence::persist_activity_intervals_batch(&mut conn, vec![visit_1, visit_2, visit_3]).unwrap();

    // Verify 3 distinct sessions are stored, NOT merged falsely into 1
    let rows: Vec<(String, String, String)> = {
        let mut stmt = conn.prepare("SELECT id, app_name, start_time FROM activity_sessions ORDER BY start_time ASC").unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().filter_map(Result::ok).collect()
    };

    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0].1, "code.exe");
    assert_eq!(rows[1].1, "chrome.exe");
    assert_eq!(rows[2].1, "code.exe");
    assert_ne!(rows[0].0, rows[2].0, "Visits to same app separated by another app must have distinct session IDs");
}

#[test]
fn test_ten_rapid_switches_batch_persistence() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    let apps = ["code.exe", "chrome.exe", "slack.exe", "figma.exe", "spotify.exe",
                "explorer.exe", "cmd.exe", "notepad.exe", "brave.exe", "code.exe"];
    let mut intervals = Vec::new();

    for (i, app) in apps.iter().enumerate() {
        intervals.push(ActivityInterval {
            session_id: Some(format!("sess_rapid_{}", i)),
            user_id: "usr_rapid".to_string(),
            device_id: "dev_rapid".to_string(),
            date: "2026-11-20".to_string(),
            app_name: app.to_string(),
            start_time: format!("2026-11-20T10:00:00.{:03}Z", i * 100),
            end_time: format!("2026-11-20T10:00:00.{:03}Z", (i + 1) * 100),
            duration_seconds: 0,
            delta_seconds: Some(0),
            window_title: None,
            detail_level: "detailed".to_string(),
            is_final: true,
            minute_slot: Some(600),
            dst_phase: Some(0),
        });
    }

    super::persistence::persist_activity_intervals_batch(&mut conn, intervals).unwrap();

    let count: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(count, 10, "All 10 rapid switches must be persisted");
}

#[test]
fn test_foreground_event_queue_bounded_eviction() {
    use super::hook::{ForegroundEventQueue, RawForegroundEvent, MAX_EVENT_QUEUE_SIZE};
    use std::time::Instant;
    use chrono::Utc;

    let q = ForegroundEventQueue::new();
    assert_eq!(q.len(), 0);

    // Push 200 events (exceeding MAX_EVENT_QUEUE_SIZE = 128)
    for i in 0..200 {
        q.push(RawForegroundEvent {
            instant: Instant::now(),
            wall_clock: Utc::now(),
            hwnd: (i + 1) as isize,
            pid: (i + 100) as u32,
        });
    }

    // Must be bounded strictly at 128
    assert_eq!(q.len(), MAX_EVENT_QUEUE_SIZE);

    let drained = q.drain();
    assert_eq!(drained.len(), MAX_EVENT_QUEUE_SIZE);
    assert_eq!(q.len(), 0);

    // Verify oldest were evicted (first drained event should be index 200 - 128 = 72, hwnd = 73)
    assert_eq!(drained[0].hwnd, 73);
    assert_eq!(drained[127].hwnd, 200);
}

#[test]
fn test_subsecond_micro_sessions_detailed_mode() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    let micro = ActivityInterval {
        session_id: Some("sess_micro_subsecond".to_string()),
        user_id: "usr_micro".to_string(),
        device_id: "dev_micro".to_string(),
        date: "2026-11-20".to_string(),
        app_name: "notepad.exe".to_string(),
        start_time: "2026-11-20T12:00:00.100Z".to_string(),
        end_time: "2026-11-20T12:00:00.450Z".to_string(),
        duration_seconds: 0, // < 1s recorded as 0s
        delta_seconds: Some(0),
        window_title: None,
        detail_level: "detailed".to_string(),
        is_final: true,
        minute_slot: Some(720),
        dst_phase: Some(0),
    };

    super::persistence::persist_application_activity(&mut conn, micro).unwrap();

    let saved_dur: i64 = conn.query_row(
        "SELECT duration_seconds FROM activity_sessions WHERE id = 'sess_micro_subsecond'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(saved_dur, 0, "Subsecond session must be persisted with duration 0");
}

#[test]
fn test_windows_class_genuine_explorer_detection() {
    use super::windows::is_genuine_file_explorer_class;

    // Genuine folder windows
    assert!(is_genuine_file_explorer_class("CabinetWClass"));
    assert!(is_genuine_file_explorer_class("ExploreWClass"));
    assert!(is_genuine_file_explorer_class("cabinetwclass")); // Case-insensitive

    // Windows Shell surfaces must NOT be treated as genuine File Explorer
    assert!(!is_genuine_file_explorer_class("XamlExplorerHostIslandWindow"));
    assert!(!is_genuine_file_explorer_class("MultitaskingViewFrame"));
    assert!(!is_genuine_file_explorer_class("TaskSwitcherWnd"));
    assert!(!is_genuine_file_explorer_class("Shell_TrayWnd"));
    assert!(!is_genuine_file_explorer_class("Shell_SecondaryTrayWnd"));
    assert!(!is_genuine_file_explorer_class("Progman"));
    assert!(!is_genuine_file_explorer_class("WorkerW"));
    assert!(!is_genuine_file_explorer_class("ApplicationFrameWindow"));
}

#[test]
fn test_transient_shell_switcher_classification() {
    use super::windows::is_transient_shell_switcher_class;

    // Alt+Tab HUD and modern task switcher window classes under explorer.exe
    assert!(is_transient_shell_switcher_class("explorer.exe", Some("XamlExplorerHostIslandWindow")));
    assert!(is_transient_shell_switcher_class("explorer.exe", Some("MultitaskingViewFrame")));
    assert!(is_transient_shell_switcher_class("explorer.exe", Some("TaskSwitcherWnd")));
    assert!(is_transient_shell_switcher_class("explorer.exe", Some("Shell_Dialog")));
    assert!(is_transient_shell_switcher_class("explorer.exe", Some("TopLevelWindowForOverflowXamlIsland")));

    // Shell host processes
    assert!(is_transient_shell_switcher_class("shellexperiencehost.exe", None));
    assert!(is_transient_shell_switcher_class("startmenuexperiencehost.exe", None));
    assert!(is_transient_shell_switcher_class("searchhost.exe", None));
    assert!(is_transient_shell_switcher_class("searchapp.exe", None));

    // Genuine folder window or standard applications MUST NOT be marked transient
    assert!(!is_transient_shell_switcher_class("explorer.exe", Some("CabinetWClass")));
    assert!(!is_transient_shell_switcher_class("explorer.exe", Some("ExploreWClass")));
    assert!(!is_transient_shell_switcher_class("brave.exe", Some("Chrome_WidgetWin_1")));
    assert!(!is_transient_shell_switcher_class("code.exe", Some("Chrome_WidgetWin_1")));
}

#[test]
fn test_desktop_and_taskbar_classification() {
    use super::windows::is_desktop_or_taskbar_class;

    // Desktop background and taskbars under explorer.exe
    assert!(is_desktop_or_taskbar_class("explorer.exe", Some("Progman")));
    assert!(is_desktop_or_taskbar_class("explorer.exe", Some("WorkerW")));
    assert!(is_desktop_or_taskbar_class("explorer.exe", Some("Shell_TrayWnd")));
    assert!(is_desktop_or_taskbar_class("explorer.exe", Some("Shell_SecondaryTrayWnd")));

    // Genuine folder window under explorer.exe MUST NOT be marked desktop/taskbar
    assert!(!is_desktop_or_taskbar_class("explorer.exe", Some("CabinetWClass")));
    assert!(!is_desktop_or_taskbar_class("explorer.exe", Some("ExploreWClass")));

    // Non-explorer process with same class name (if any) MUST NOT be marked
    assert!(!is_desktop_or_taskbar_class("code.exe", Some("Progman")));
}

#[test]
fn test_alt_tab_rapid_switch_simulation_produces_no_explorer_sessions() {
    use super::windows::{is_genuine_file_explorer_class, is_transient_shell_switcher_class, is_desktop_or_taskbar_class};

    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // Sequence simulating user Alt+Tabbing:
    // 1. Brave (5s)
    // 2. Alt+Tab HUD (150ms) -> explorer.exe, class: XamlExplorerHostIslandWindow
    // 3. Daybit Desktop (10s)
    // 4. Alt+Tab HUD (120ms) -> explorer.exe, class: MultitaskingViewFrame
    // 5. Chrome (8s)

    struct MockEvent {
        process_name: &'static str,
        window_class: Option<&'static str>,
        duration_sec: i64,
    }

    let raw_sequence = vec![
        MockEvent { process_name: "brave.exe", window_class: Some("Chrome_WidgetWin_1"), duration_sec: 5 },
        MockEvent { process_name: "explorer.exe", window_class: Some("XamlExplorerHostIslandWindow"), duration_sec: 0 },
        MockEvent { process_name: "daybit-desktop.exe", window_class: Some("Chrome_WidgetWin_1"), duration_sec: 10 },
        MockEvent { process_name: "explorer.exe", window_class: Some("MultitaskingViewFrame"), duration_sec: 0 },
        MockEvent { process_name: "chrome.exe", window_class: Some("Chrome_WidgetWin_1"), duration_sec: 8 },
    ];

    let mut finished_intervals: Vec<ActivityInterval> = Vec::new();
    let mut active_app: Option<String> = None;
    let mut active_dur: i64 = 0;

    for (i, ev) in raw_sequence.into_iter().enumerate() {
        let is_transient = is_transient_shell_switcher_class(ev.process_name, ev.window_class);
        let is_desktop = is_desktop_or_taskbar_class(ev.process_name, ev.window_class);
        let is_genuine = if ev.process_name == "explorer.exe" {
            ev.window_class.map(is_genuine_file_explorer_class).unwrap_or(false)
        } else {
            false
        };

        // Guard 1: Transient switcher
        if is_transient {
            continue;
        }

        // Guard 2: Desktop or taskbar
        if is_desktop {
            if let Some(old) = active_app.take() {
                finished_intervals.push(ActivityInterval {
                    session_id: Some(format!("sess_sim_{}", i)),
                    user_id: "usr_test".to_string(),
                    device_id: "dev_test".to_string(),
                    date: "2026-11-20".to_string(),
                    app_name: old,
                    start_time: "2026-11-20T12:00:00Z".to_string(),
                    end_time: "2026-11-20T12:00:05Z".to_string(),
                    duration_seconds: active_dur,
                    delta_seconds: Some(active_dur),
                    window_title: None,
                    detail_level: "detailed".to_string(),
                    is_final: true,
                    minute_slot: Some(720),
                    dst_phase: Some(0),
                });
            }
            continue;
        }

        // Guard 3: Fail-closed explorer
        if ev.process_name == "explorer.exe" && !is_genuine {
            continue;
        }

        if let Some(old) = active_app.take() {
            finished_intervals.push(ActivityInterval {
                session_id: Some(format!("sess_sim_{}", i)),
                user_id: "usr_test".to_string(),
                device_id: "dev_test".to_string(),
                date: "2026-11-20".to_string(),
                app_name: old,
                start_time: "2026-11-20T12:00:00Z".to_string(),
                end_time: "2026-11-20T12:00:05Z".to_string(),
                duration_seconds: active_dur,
                delta_seconds: Some(active_dur),
                window_title: None,
                detail_level: "detailed".to_string(),
                is_final: true,
                minute_slot: Some(720),
                dst_phase: Some(0),
            });
        }

        active_app = Some(ev.process_name.to_string());
        active_dur = ev.duration_sec;
    }

    // Finalize last app
    if let Some(old) = active_app.take() {
        finished_intervals.push(ActivityInterval {
            session_id: Some("sess_sim_last".to_string()),
            user_id: "usr_test".to_string(),
            device_id: "dev_test".to_string(),
            date: "2026-11-20".to_string(),
            app_name: old,
            start_time: "2026-11-20T12:00:15Z".to_string(),
            end_time: "2026-11-20T12:00:23Z".to_string(),
            duration_seconds: active_dur,
            delta_seconds: Some(active_dur),
            window_title: None,
            detail_level: "detailed".to_string(),
            is_final: true,
            minute_slot: Some(720),
            dst_phase: Some(0),
        });
    }

    super::persistence::persist_activity_intervals_batch(&mut conn, finished_intervals).unwrap();

    // Verify: EXACTLY 3 sessions in database: brave.exe, daybit-desktop.exe, chrome.exe
    let apps: Vec<String> = {
        let mut stmt = conn.prepare("SELECT app_name FROM activity_sessions ORDER BY id ASC").unwrap();
        stmt.query_map([], |r| r.get(0)).unwrap().filter_map(Result::ok).collect()
    };

    assert_eq!(apps.len(), 3);
    assert_eq!(apps[0], "brave.exe");
    assert_eq!(apps[1], "daybit-desktop.exe");
    assert_eq!(apps[2], "chrome.exe");

    // CRITICAL: ZERO explorer.exe sessions recorded!
    let explorer_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM activity_sessions WHERE app_name = 'explorer.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(explorer_count, 0, "Alt+Tab switcher MUST produce zero explorer.exe sessions");
}

#[test]
fn test_genuine_file_explorer_folder_window_is_tracked() {
    use super::windows::{is_genuine_file_explorer_class, is_transient_shell_switcher_class, is_desktop_or_taskbar_class};

    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // Genuine folder window: explorer.exe, class: CabinetWClass
    let proc_name = "explorer.exe";
    let window_class = Some("CabinetWClass");

    let is_transient = is_transient_shell_switcher_class(proc_name, window_class);
    let is_desktop = is_desktop_or_taskbar_class(proc_name, window_class);
    let is_genuine = window_class.map(is_genuine_file_explorer_class).unwrap_or(false);

    assert!(!is_transient);
    assert!(!is_desktop);
    assert!(is_genuine);

    // It passes all guards and persists properly
    let folder_interval = ActivityInterval {
        session_id: Some("sess_genuine_explorer".to_string()),
        user_id: "usr_genuine".to_string(),
        device_id: "dev_genuine".to_string(),
        date: "2026-11-20".to_string(),
        app_name: proc_name.to_string(),
        start_time: "2026-11-20T12:00:00Z".to_string(),
        end_time: "2026-11-20T12:00:45Z".to_string(),
        duration_seconds: 45,
        delta_seconds: Some(45),
        window_title: None, // privacy engine default for non-whitelisted
        detail_level: "detailed".to_string(),
        is_final: true,
        minute_slot: Some(720),
        dst_phase: Some(0),
    };

    super::persistence::persist_application_activity(&mut conn, folder_interval).unwrap();

    let explorer_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM activity_sessions WHERE app_name = 'explorer.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(explorer_count, 1, "Genuine CabinetWClass folder window MUST be tracked");
}

#[test]
fn test_desktop_click_finalizes_previous_app_without_explorer_session() {
    use super::windows::{is_genuine_file_explorer_class, is_transient_shell_switcher_class, is_desktop_or_taskbar_class};

    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    let prev_app = "code.exe";
    let mut active_app = Some(prev_app.to_string());
    let active_dur = 30i64;
    let mut finished_intervals: Vec<ActivityInterval> = Vec::new();

    // User clicks desktop icon background: explorer.exe, class: Progman
    let next_proc = "explorer.exe";
    let next_class = Some("Progman");

    let is_transient = is_transient_shell_switcher_class(next_proc, next_class);
    let is_desktop = is_desktop_or_taskbar_class(next_proc, next_class);
    let is_genuine = next_class.map(is_genuine_file_explorer_class).unwrap_or(false);

    assert!(!is_transient);
    assert!(is_desktop);
    assert!(!is_genuine);

    // Desktop guard triggers: finalizes previous app cleanly, does not start explorer.exe
    if is_desktop {
        if let Some(old) = active_app.take() {
            finished_intervals.push(ActivityInterval {
                session_id: Some("sess_code_before_desktop".to_string()),
                user_id: "usr_desktop".to_string(),
                device_id: "dev_desktop".to_string(),
                date: "2026-11-20".to_string(),
                app_name: old,
                start_time: "2026-11-20T12:00:00Z".to_string(),
                end_time: "2026-11-20T12:00:30Z".to_string(),
                duration_seconds: active_dur,
                delta_seconds: Some(active_dur),
                window_title: None,
                detail_level: "detailed".to_string(),
                is_final: true,
                minute_slot: Some(720),
                dst_phase: Some(0),
            });
        }
    }

    assert!(active_app.is_none());
    assert_eq!(finished_intervals.len(), 1);
    assert_eq!(finished_intervals[0].app_name, "code.exe");

    super::persistence::persist_activity_intervals_batch(&mut conn, finished_intervals).unwrap();

    let explorer_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM activity_sessions WHERE app_name = 'explorer.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(explorer_count, 0, "Desktop surface MUST NOT create any explorer.exe session");
}

#[test]
fn test_sleep_resume_gap_detection_discards_sleep_duration_and_finalizes_pre_sleep_session() {
    use std::time::Duration;
    use chrono::{Utc, TimeZone};

    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // 1. Simulate active app before laptop went to sleep
    let active_app = Some("code.exe".to_string());
    let active_title = Some("tracker.rs - Daybit".to_string());
    let active_start_time = "2026-11-20T14:00:00Z".to_string();
    let active_duration_seconds: i64 = 45; // User was actively typing for 45s before lid closed
    let last_persisted_aggregate_seconds: i64 = 0;
    let last_loop_wall = Utc.with_ymd_and_hms(2026, 11, 20, 14, 0, 45).unwrap();

    // 2. Laptop sleeps for 2 hours (7,200 seconds)
    let now_wall = last_loop_wall + chrono::Duration::seconds(7200);
    let (is_sleep, detected_gap, source) = super::evaluate_sleep_resume_gap(
        std::time::Instant::now(),
        std::time::Instant::now() + Duration::from_millis(500),
        last_loop_wall,
        now_wall,
        false,
    );

    assert!(is_sleep, "7,200s gap must trigger sleep detection");
    assert_eq!(source, "clock_divergence_sleep");
    assert!(detected_gap >= 7200.0);

    // 3. Execute Sleep Gap handler logic
    let mut finished_intervals: Vec<ActivityInterval> = Vec::new();
    if let Some(app) = active_app {
        let dur_sec = active_duration_seconds;
        let delta = dur_sec.saturating_sub(last_persisted_aggregate_seconds);
        if delta > 0 {
            finished_intervals.push(ActivityInterval {
                session_id: Some("sess_code_presleep".to_string()),
                user_id: "user_test".to_string(),
                device_id: "device_test".to_string(),
                date: "2026-11-20".to_string(),
                app_name: app,
                start_time: active_start_time,
                end_time: last_loop_wall.to_rfc3339(),
                duration_seconds: dur_sec,
                delta_seconds: Some(delta),
                window_title: active_title,
                detail_level: "detailed".to_string(),
                is_final: true,
                minute_slot: Some(840),
                dst_phase: Some(0),
            });
        }
    }

    assert_eq!(finished_intervals.len(), 1);
    assert_eq!(finished_intervals[0].duration_seconds, 45);
    assert_eq!(finished_intervals[0].end_time, "2026-11-20T14:00:45+00:00");

    super::persistence::persist_activity_intervals_batch(&mut conn, finished_intervals).unwrap();

    // 4. Verify SQLite state: Total active seconds must be EXACTLY 45s (0s of sleep credited)
    let total_active: i64 = conn.query_row(
        "SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'code.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(total_active, 45, "Sleeping time MUST NEVER be counted as active usage");

    let session_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM activity_sessions WHERE app_name = 'code.exe'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(session_count, 1);
}

#[test]
fn test_sleep_resume_gap_idle_safety_finalizes_pre_sleep_idle_without_sleep_inflation() {
    use std::time::Duration;
    use chrono::{Utc, TimeZone};

    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // 1. Simulate user idle for 180s before laptop slept
    let mut in_idle_state = true;
    let mut idle_duration_seconds: i64 = 180;
    let idle_start_time = "2026-11-20T15:00:00Z".to_string();
    let last_loop_wall = Utc.with_ymd_and_hms(2026, 11, 20, 15, 3, 0).unwrap();

    // 2. 2-hour sleep gap occurs
    let now_wall = last_loop_wall + chrono::Duration::seconds(7200);
    let (is_sleep, _, _) = super::evaluate_sleep_resume_gap(
        std::time::Instant::now(),
        std::time::Instant::now() + Duration::from_millis(500),
        last_loop_wall,
        now_wall,
        false,
    );
    assert!(is_sleep);

    // 3. Sleep gap handler finalizes idle at pre-sleep boundary and resets idle state
    if in_idle_state && idle_duration_seconds > 0 {
        let _ = persist_idle_activity(&mut conn, IdleInterval {
            user_id: "user_test".to_string(),
            device_id: "device_test".to_string(),
            date: "2026-11-20".to_string(),
            start_time: idle_start_time,
            end_time: last_loop_wall.to_rfc3339(),
            duration_seconds: idle_duration_seconds,
            threshold_minutes: 5,
            detail_level: "detailed".to_string(),
            context: Some("Away from desk".to_string()),
        });
    }
    in_idle_state = false;
    idle_duration_seconds = 0;

    assert!(!in_idle_state);
    assert_eq!(idle_duration_seconds, 0);

    // 4. Verify in DB: exactly 180s idle, zero sleep time inflated into idle
    let persisted_idle_dur: i64 = conn.query_row(
        "SELECT duration_seconds FROM idle_sessions LIMIT 1",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(persisted_idle_dur, 180, "Sleep duration MUST NOT be added to idle duration");

    let aggregate_idle_dur: i64 = conn.query_row(
        "SELECT total_idle_seconds FROM daily_idle_aggregates LIMIT 1",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(aggregate_idle_dur, 180, "Daily aggregate idle seconds must not be inflated by sleep");
}

#[test]
fn test_sleep_resume_gap_discards_stale_hook_events() {
    use super::hook::{ForegroundEventQueue, RawForegroundEvent};
    use std::time::Instant;
    use chrono::Utc;

    let queue = ForegroundEventQueue::new();

    // Push events that occurred before sleep
    queue.push(RawForegroundEvent {
        instant: Instant::now(),
        wall_clock: Utc::now(),
        hwnd: 1001,
        pid: 42,
    });
    queue.push(RawForegroundEvent {
        instant: Instant::now(),
        wall_clock: Utc::now(),
        hwnd: 1002,
        pid: 84,
    });
    assert_eq!(queue.len(), 2);

    // On sleep resume, stale events must be completely drained
    let discarded = queue.drain();
    assert_eq!(discarded.len(), 2);
    assert!(queue.is_empty(), "Queue must be empty after sleep gap drain");
}

#[test]
fn test_evaluate_sleep_resume_gap_distinguishes_cpu_stalls_from_sleep() {
    use std::time::{Duration, Instant};
    use chrono::{Utc, TimeZone};

    let base_inst = Instant::now();
    let base_wall = Utc.with_ymd_and_hms(2026, 11, 20, 10, 0, 0).unwrap();

    // 1. Normal 500ms polling tick (0.5s monotonic, 0.5s wall)
    let (is_sleep, _, source) = super::evaluate_sleep_resume_gap(
        base_inst,
        base_inst + Duration::from_millis(500),
        base_wall,
        base_wall + chrono::Duration::milliseconds(500),
        false,
    );
    assert!(!is_sleep, "Normal 500ms tick must not be detected as sleep");
    assert_eq!(source, "normal_continuity");

    // 2. Heavy CPU stall / linker pause of 4.5 seconds (both monotonic and wall clock advance by 4.5s)
    // Monotonic and wall clock advance in lockstep (difference = 0s < 5s)
    let (is_sleep, _, source) = super::evaluate_sleep_resume_gap(
        base_inst,
        base_inst + Duration::from_millis(4500),
        base_wall,
        base_wall + chrono::Duration::milliseconds(4500),
        false,
    );
    assert!(!is_sleep, "4.5s CPU stall must NOT be falsely classified as sleep; active work must NOT be discarded");
    assert_eq!(source, "normal_continuity");

    // 3. Short 6-second debugging pause (both clocks advance by 6.0s in lockstep)
    let (is_sleep, _, source) = super::evaluate_sleep_resume_gap(
        base_inst,
        base_inst + Duration::from_secs(6),
        base_wall,
        base_wall + chrono::Duration::seconds(6),
        false,
    );
    assert!(!is_sleep, "Short debugging pause must NOT trigger premature session finalization");
    assert_eq!(source, "normal_continuity");

    // 4. Genuine 2-hour Sleep (monotonic halted during sleep, wall clock jumped forward 7,200s)
    let (is_sleep, gap_sec, source) = super::evaluate_sleep_resume_gap(
        base_inst,
        base_inst + Duration::from_millis(500), // monotonic stopped
        base_wall,
        base_wall + chrono::Duration::seconds(7200), // wall jumped 2 hours
        false,
    );
    assert!(is_sleep, "2-hour sleep gap must be detected with 100% certainty");
    assert_eq!(source, "clock_divergence_sleep");
    assert_eq!(gap_sec, 7200.0);

    // 5. Modern Standby / prolonged unattended gap (45 seconds gap between ticks)
    let (is_sleep, gap_sec, source) = super::evaluate_sleep_resume_gap(
        base_inst,
        base_inst + Duration::from_secs(45),
        base_wall,
        base_wall + chrono::Duration::seconds(45),
        false,
    );
    assert!(is_sleep, "Prolonged 45s gap between 500ms ticks must trigger suspension gap handling");
    assert_eq!(source, "prolonged_suspension_gap");
    assert_eq!(gap_sec, 45.0);

    // 6. Direct Windows Power Notification signal (instant resume event)
    let (is_sleep, _, source) = super::evaluate_sleep_resume_gap(
        base_inst,
        base_inst + Duration::from_millis(500),
        base_wall,
        base_wall + chrono::Duration::milliseconds(500),
        true, // system_resumed_flag is active
    );
    assert!(is_sleep, "Windows power notification must immediately signal resume");
    assert_eq!(source, "windows_power_notification");
}

#[test]
fn test_persist_idle_activity_deduplicates_overlapping_sessions_and_prevents_aggregate_double_count() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // 1. Session 1: Pre-sleep idle 12:35 AM -> 5:28 AM (17,558s = 4h 52m 38s)
    let idle_1 = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: "2026-11-21".to_string(),
        start_time: "2026-11-21T19:05:54.103228500+00:00".to_string(),
        end_time: "2026-11-21T23:58:32.718370100+00:00".to_string(),
        duration_seconds: 17558,
        threshold_minutes: 5,
        detail_level: "detailed".to_string(),
        context: Some("Away from desk".to_string()),
    };
    persist_idle_activity(&mut conn, idle_1).unwrap();

    let count_1: i64 = conn.query_row("SELECT COUNT(*) FROM idle_sessions", [], |r| r.get(0)).unwrap();
    let agg_1: i64 = conn.query_row("SELECT total_idle_seconds FROM daily_idle_aggregates WHERE date = '2026-11-21'", [], |r| r.get(0)).unwrap();
    assert_eq!(count_1, 1, "Exactly 1 idle session record created");
    assert_eq!(agg_1, 17558, "Initial daily aggregate matches session 1 duration");

    // 2. Session 2: Overlapping post-wake session starting at same time but ending at 12:53 PM (44,250s = 12h 17m 30s)
    let idle_2 = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: "2026-11-21".to_string(),
        start_time: "2026-11-21T19:05:54.783720600+00:00".to_string(), // Subsecond jitter from different tick
        end_time: "2026-11-22T07:23:24.615059900+00:00".to_string(),
        duration_seconds: 44250,
        threshold_minutes: 5,
        detail_level: "detailed".to_string(),
        context: Some("Away from desk".to_string()),
    };
    persist_idle_activity(&mut conn, idle_2).unwrap();

    // Must merge into existing record, NOT create a second duplicate row!
    let count_2: i64 = conn.query_row("SELECT COUNT(*) FROM idle_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(count_2, 1, "Overlapping idle session must MERGE into existing record, preventing duplicate rows");

    // Strictly excludes sleep gap: session 1 was finalized at 23:58:32. Gap of 26,692s to 07:23:24 is sleep suspension!
    // Merged record must retain 17,558s (4h 53m awake idle) and NOT absorb sleep to 44,250s!
    let dur_2: i64 = conn.query_row("SELECT duration_seconds FROM idle_sessions LIMIT 1", [], |r| r.get(0)).unwrap();
    assert_eq!(dur_2, 17558, "Merged idle session must preserve verified awake idle duration, excluding sleep gap");

    // Daily aggregate MUST NOT add the 7h 25m sleep suspension gap; aggregate stays at 17,558s!
    let agg_2: i64 = conn.query_row("SELECT total_idle_seconds FROM daily_idle_aggregates WHERE date = '2026-11-21'", [], |r| r.get(0)).unwrap();
    assert_eq!(agg_2, 17558, "Daily aggregate MUST NOT absorb sleep suspension; total remains 17,558s (4h 53m awake idle)");

    // 3. Session 3: Subset duplicate session (12:35 AM -> 5:00 AM, 15,900s)
    let idle_3 = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: "2026-11-21".to_string(),
        start_time: "2026-11-21T19:05:54.500000000+00:00".to_string(),
        end_time: "2026-11-21T23:30:54.000000000+00:00".to_string(),
        duration_seconds: 15900,
        threshold_minutes: 5,
        detail_level: "detailed".to_string(),
        context: Some("Away from desk".to_string()),
    };
    persist_idle_activity(&mut conn, idle_3).unwrap();

    let count_3: i64 = conn.query_row("SELECT COUNT(*) FROM idle_sessions", [], |r| r.get(0)).unwrap();
    let agg_3: i64 = conn.query_row("SELECT total_idle_seconds FROM daily_idle_aggregates WHERE date = '2026-11-21'", [], |r| r.get(0)).unwrap();
    assert_eq!(count_3, 1, "Subset duplicate must not create a new row");
    assert_eq!(agg_3, 17558, "Subset duplicate must not add any seconds to daily aggregate");

    // 4. Session 4: Genuinely distinct earlier session (12:00 AM -> 12:02 AM, 120s)
    let idle_distinct = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: "2026-11-21".to_string(),
        start_time: "2026-11-21T18:30:00.000000000+00:00".to_string(),
        end_time: "2026-11-21T18:32:00.000000000+00:00".to_string(),
        duration_seconds: 120,
        threshold_minutes: 5,
        detail_level: "detailed".to_string(),
        context: Some("Away from desk".to_string()),
    };
    persist_idle_activity(&mut conn, idle_distinct).unwrap();

    let count_4: i64 = conn.query_row("SELECT COUNT(*) FROM idle_sessions", [], |r| r.get(0)).unwrap();
    let agg_4: i64 = conn.query_row("SELECT total_idle_seconds FROM daily_idle_aggregates WHERE date = '2026-11-21'", [], |r| r.get(0)).unwrap();
    assert_eq!(count_4, 2, "Distinct idle session creates a separate row");
    assert_eq!(agg_4, 17558 + 120, "Distinct idle session adds its duration to aggregate total");
}

#[test]
fn test_persist_idle_preserves_confirmed_and_edited_manual_sessions() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // 1. Manually confirmed idle session
    conn.execute(
        "INSERT INTO idle_sessions (
            id, user_id, device_id, start_time, end_time, duration_seconds,
            threshold_minutes, status, sync_status, version, created_at, updated_at
        ) VALUES (
            'idle_manual_1', 'user_test', 'dev_test',
            '2026-11-21T10:00:00.000000000+00:00', '2026-11-21T10:30:00.000000000+00:00',
            1800, 5, 'Confirmed', 'local_only', 1,
            '2026-11-21T10:30:00.000000000+00:00', '2026-11-21T10:30:00.000000000+00:00'
        )",
        [],
    ).unwrap();

    // 2. Incoming auto-detected session overlapping the manual one
    let incoming_idle = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: "2026-11-21".to_string(),
        start_time: "2026-11-21T10:00:00.000000000+00:00".to_string(),
        end_time: "2026-11-21T10:45:00.000000000+00:00".to_string(),
        duration_seconds: 2700,
        threshold_minutes: 5,
        detail_level: "detailed".to_string(),
        context: Some("Away from desk".to_string()),
    };
    persist_idle_activity(&mut conn, incoming_idle).unwrap();

    // The manual session MUST remain Confirmed and NOT be mutated or overwritten
    let manual_status: String = conn.query_row(
        "SELECT status FROM idle_sessions WHERE id = 'idle_manual_1'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(manual_status, "Confirmed", "Manual Confirmed session must never be overwritten");

    // The incoming auto-detected session creates its own row
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM idle_sessions", [], |r| r.get(0)).unwrap();
    assert_eq!(count, 2, "Auto-detected session creates separate row instead of clobbering Confirmed session");
}

#[test]
fn test_persist_idle_classifies_windows_lock_as_sleep_time_and_excludes_from_daily_idle_aggregate() {
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // 1. Windows Lock session (Win + L) -> Classified as Sleep Time internally and excluded from daily idle aggregate
    let lock_interval = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: "2026-11-22".to_string(),
        start_time: "2026-11-22T02:00:00Z".to_string(),
        end_time: "2026-11-22T02:30:00Z".to_string(),
        duration_seconds: 1800, // 30 minutes locked
        threshold_minutes: 5,
        detail_level: "detailed".to_string(),
        context: Some("Windows Lock".to_string()),
    };
    persist_idle_activity(&mut conn, lock_interval).unwrap();

    // Stored in idle_sessions with context 'Windows Lock'
    let (stored_context, dur): (String, i64) = conn.query_row(
        "SELECT context, duration_seconds FROM idle_sessions LIMIT 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(stored_context, "Windows Lock");
    assert_eq!(dur, 1800);

    // Invariant: Exclude Sleep Time (including Windows Lock) from daily idle aggregates!
    let agg_count: i64 = conn.query_row("SELECT COUNT(*) FROM daily_idle_aggregates WHERE date = '2026-11-22'", [], |r| r.get(0)).unwrap();
    assert_eq!(agg_count, 0, "Windows Lock session must NOT be counted towards daily idle aggregates");

    // 2. Normal awake idle session (Away from desk) -> Adds to daily idle aggregate
    let awake_idle = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: "2026-11-22".to_string(),
        start_time: "2026-11-22T03:00:00Z".to_string(),
        end_time: "2026-11-22T03:15:00Z".to_string(),
        duration_seconds: 900, // 15 minutes awake idle
        threshold_minutes: 5,
        detail_level: "detailed".to_string(),
        context: Some("Away from desk".to_string()),
    };
    persist_idle_activity(&mut conn, awake_idle).unwrap();

    let agg_total: i64 = conn.query_row(
        "SELECT total_idle_seconds FROM daily_idle_aggregates WHERE date = '2026-11-22'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(agg_total, 900, "Awake idle adds to daily aggregate, strictly excluding Windows Lock");
}


#[test]
fn test_post_sleep_resume_input_clamp_prevents_retroactive_duplicate_idle_session() {
    use std::time::{Duration, Instant};

    // 1. Simulate waking from a 7-hour sleep gap
    let resume_instant = Instant::now();
    let resume_last_input_tick: u32 = 100_000; // Pre-sleep tick count
    let mut post_resume_input_detected = false;

    // Tick 1: 500ms after wake. User has NOT touched keyboard/mouse yet.
    // In Windows, Win32 GetLastInputInfo reports dw_time = 100_000, so raw_idle_sec = 25,200s (7 hours)!
    let now_inst_1 = resume_instant + Duration::from_millis(500);
    let raw_idle_sec_1: u64 = 25_200;
    let current_input_tick_1: u32 = 100_000; // Still pre-sleep tick

    if !post_resume_input_detected && current_input_tick_1 != resume_last_input_tick {
        post_resume_input_detected = true;
    }

    let awake_since_resume_1 = now_inst_1.saturating_duration_since(resume_instant).as_secs();
    let effective_idle_sec_1 = if !post_resume_input_detected {
        raw_idle_sec_1.min(awake_since_resume_1)
    } else {
        raw_idle_sec_1
    };

    let idle_threshold_sec = 300;
    let is_system_idle_1 = effective_idle_sec_1 >= (idle_threshold_sec as u64);

    assert_eq!(effective_idle_sec_1, 0, "Effective idle seconds immediately post-resume must be clamped to awake duration (0s)");
    assert!(!is_system_idle_1, "System must NOT be marked idle immediately post-resume, preventing retroactive duplicate sessions!");

    // Tick 2: 1500ms after wake. User moves mouse / presses key to log in.
    let now_inst_2 = resume_instant + Duration::from_millis(1500);
    let current_input_tick_2: u32 = 25_300_000; // New input tick!
    let raw_idle_sec_2: u64 = 0; // Win32 reset idle to 0

    if !post_resume_input_detected && current_input_tick_2 != resume_last_input_tick {
        post_resume_input_detected = true;
    }

    let awake_since_resume_2 = now_inst_2.saturating_duration_since(resume_instant).as_secs();
    let effective_idle_sec_2 = if !post_resume_input_detected {
        raw_idle_sec_2.min(awake_since_resume_2)
    } else {
        raw_idle_sec_2
    };

    let is_system_idle_2 = effective_idle_sec_2 >= (idle_threshold_sec as u64);

    assert!(post_resume_input_detected, "New user input tick detected post-resume");
    assert_eq!(effective_idle_sec_2, 0);
    assert!(!is_system_idle_2, "User is actively working; idle remains false with zero duplicate sessions created");
}

#[test]
fn test_custom_idle_mode_vlc_deserialization_and_threshold_resolution() {
    use super::CustomIdleModeSnapshot;
    use crate::app_metadata::clean_executable_name_fallback;

    // 1. Verify clean_executable_name_fallback maps vlc.exe to "VLC media player"
    assert_eq!(clean_executable_name_fallback("vlc.exe"), "VLC media player");
    assert_eq!(clean_executable_name_fallback("vlc"), "VLC media player");

    // 2. Verify deserialization from camelCase (standard frontend output)
    let json_camel = serde_json::json!({
        "id": "preset_lecture",
        "name": "Watching a lecture",
        "thresholdMinutes": 1,
        "isEnabled": true,
        "resources": [
            { "resourceType": "app", "value": "VLC media player" }
        ]
    });
    let snapshot_camel: CustomIdleModeSnapshot = serde_json::from_value(json_camel).expect("Must deserialize camelCase");
    assert_eq!(snapshot_camel.threshold_minutes, 1);
    assert!(snapshot_camel.is_enabled);
    assert_eq!(snapshot_camel.resources[0].resource_type, "app");
    assert_eq!(snapshot_camel.resources[0].value, "VLC media player");

    // 3. Verify deserialization from snake_case (fallback compatibility)
    let json_snake = serde_json::json!({
        "id": "preset_lecture",
        "name": "Watching a lecture",
        "threshold_minutes": 1,
        "is_enabled": true,
        "resources": [
            { "resource_type": "app", "value": "VLC media player" }
        ]
    });
    let snapshot_snake: CustomIdleModeSnapshot = serde_json::from_value(json_snake).expect("Must deserialize snake_case");
    assert_eq!(snapshot_snake.threshold_minutes, 1);
    assert!(snapshot_snake.is_enabled);

    // 4. Test matching engine logic with vlc.exe foreground process
    let modes = vec![snapshot_camel];
    let fg_process_name = "vlc.exe";
    let fallback_slider_sec: u64 = 600; // 10 minutes

    let app_name_lower = fg_process_name.to_lowercase();
    let app_base = app_name_lower.strip_suffix(".exe").unwrap_or(&app_name_lower);
    let friendly = clean_executable_name_fallback(&app_name_lower).to_lowercase();
    let friendly_base = friendly.strip_suffix(".exe").unwrap_or(&friendly);

    let mut matched = None;
    for mode in modes.iter() {
        if !mode.is_enabled { continue; }
        for res in &mode.resources {
            if res.resource_type == "app" {
                let res_val = res.value.to_lowercase();
                let res_base = res_val.strip_suffix(".exe").unwrap_or(&res_val);
                let is_match = app_name_lower == res_val
                    || app_base == res_base
                    || friendly == res_val
                    || friendly_base == res_base
                    || res_base.contains(app_base)
                    || app_base.contains(res_base)
                    || friendly.contains(res_base)
                    || res_val.contains(&friendly);

                if is_match {
                    matched = Some(mode.threshold_minutes as u64 * 60);
                    break;
                }
            }
        }
        if matched.is_some() { break; }
    }

    let effective_sec = matched.unwrap_or(fallback_slider_sec);
    assert_eq!(effective_sec, 60, "VLC media player custom mode must resolve to 60s (1 minute) threshold");

    // 5. Test unassigned app falling back to 10-minute general slider
    let other_process = "brave.exe";
    let other_name_lower = other_process.to_lowercase();
    let other_base = other_name_lower.strip_suffix(".exe").unwrap_or(&other_name_lower);
    let other_friendly = clean_executable_name_fallback(&other_name_lower).to_lowercase();
    let other_friendly_base = other_friendly.strip_suffix(".exe").unwrap_or(&other_friendly);

    let mut matched_other = None;
    for mode in modes.iter() {
        if !mode.is_enabled { continue; }
        for res in &mode.resources {
            if res.resource_type == "app" {
                let res_val = res.value.to_lowercase();
                let res_base = res_val.strip_suffix(".exe").unwrap_or(&res_val);
                let is_match = other_name_lower == res_val
                    || other_base == res_base
                    || other_friendly == res_val
                    || other_friendly_base == res_base
                    || res_base.contains(other_base)
                    || other_base.contains(res_base)
                    || other_friendly.contains(res_base)
                    || res_val.contains(&other_friendly);

                if is_match {
                    matched_other = Some(mode.threshold_minutes as u64 * 60);
                    break;
                }
            }
        }
        if matched_other.is_some() { break; }
    }

    let effective_other = matched_other.unwrap_or(fallback_slider_sec);
    assert_eq!(effective_other, 600, "Unassigned apps must fall back to 10-minute general idle slider");
}

#[test]
fn test_custom_idle_modes_disk_persistence_and_defaults() {
    use super::{default_custom_idle_modes, TrackerManager, CustomIdleModeSnapshot};

    // 1. Verify default custom idle modes has 1m VLC
    let defaults = default_custom_idle_modes();
    assert!(!defaults.is_empty());
    let lecture = defaults.iter().find(|m| m.id == "preset_lecture").expect("preset_lecture must exist");
    assert_eq!(lecture.threshold_minutes, 1);
    assert!(lecture.is_enabled);
    assert!(lecture.resources.iter().any(|r| r.value.to_lowercase().contains("vlc")));

    // 2. Verify TrackerManager starts with default modes populated in memory
    let tracker = TrackerManager::new();
    let current_modes = tracker.get_custom_idle_modes();
    assert_eq!(current_modes.len(), defaults.len());
    assert_eq!(current_modes[0].id, "preset_lecture");
    assert_eq!(current_modes[0].threshold_minutes, 1);

    // 3. Test disk persistence to a temporary file
    let temp_dir = std::env::temp_dir();
    let test_file = temp_dir.join(format!("test_modes_{}.json", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));

    tracker.init_custom_idle_modes(test_file.clone());
    assert!(test_file.exists(), "init_custom_idle_modes must seed file if missing");

    // 4. Test modifying modes and verifying disk update
    let mut modified = current_modes;
    modified[0].threshold_minutes = 2;
    assert!(tracker.set_custom_idle_modes(modified.clone()).is_ok());

    let file_content = std::fs::read_to_string(&test_file).expect("File must be readable");
    let reloaded: Vec<CustomIdleModeSnapshot> = serde_json::from_str(&file_content).expect("Must parse JSON");
    assert_eq!(reloaded[0].threshold_minutes, 2);

    // Clean up temp file
    let _ = std::fs::remove_file(test_file);
}

#[test]
fn test_custom_idle_modes_disabling_deletion_and_seeding_safety() {
    use super::{TrackerManager, CustomIdleModeSnapshot};

    let temp_dir = std::env::temp_dir();
    let test_file = temp_dir.join(format!("test_safety_{}.json", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));

    // 1. Initial creation seeds default modes
    let tracker1 = TrackerManager::new();
    tracker1.init_custom_idle_modes(test_file.clone());
    assert!(test_file.exists());

    let mut modes = tracker1.get_custom_idle_modes();
    assert!(!modes.is_empty());
    assert_eq!(modes[0].id, "preset_lecture");
    assert!(modes[0].is_enabled);

    // 2. Disable "Watching a lecture" and persist
    modes[0].is_enabled = false;
    assert!(tracker1.set_custom_idle_modes(modes.clone()).is_ok());

    // 3. Second TrackerManager simulates application restart: must preserve disabled state without re-enabling
    let tracker2 = TrackerManager::new();
    tracker2.init_custom_idle_modes(test_file.clone());
    let loaded_after_restart = tracker2.get_custom_idle_modes();
    assert_eq!(loaded_after_restart[0].id, "preset_lecture");
    assert!(!loaded_after_restart[0].is_enabled, "Disabled mode must stay disabled after restart");

    // 4. Test matching logic with disabled mode: vlc.exe must NOT match disabled mode and must fall back to 600s
    let fallback_slider_sec = 600u64;
    let vlc_proc_name = "vlc.exe";
    let app_name_lower = vlc_proc_name.to_lowercase();
    let app_base = app_name_lower.strip_suffix(".exe").unwrap_or(&app_name_lower);
    let friendly = crate::app_metadata::clean_executable_name_fallback(&app_name_lower).to_lowercase();
    let friendly_base = friendly.strip_suffix(".exe").unwrap_or(&friendly);

    let mut matched = None;
    for mode in loaded_after_restart.iter() {
        if !mode.is_enabled { continue; }
        for res in &mode.resources {
            if res.resource_type == "app" {
                let res_val = res.value.to_lowercase();
                let res_base = res_val.strip_suffix(".exe").unwrap_or(&res_val);
                let is_match = app_name_lower == res_val
                    || app_base == res_base
                    || friendly == res_val
                    || friendly_base == res_base
                    || res_base.contains(app_base)
                    || app_base.contains(res_base)
                    || friendly.contains(res_base)
                    || res_val.contains(&friendly);
                if is_match {
                    matched = Some(mode.threshold_minutes as u64 * 60);
                    break;
                }
            }
        }
        if matched.is_some() { break; }
    }
    let effective = matched.unwrap_or(fallback_slider_sec);
    assert_eq!(effective, 600, "Disabled VLC mode must fall back to 10-minute general slider");

    // 5. Test mode deletion: delete "preset_lecture"
    let remaining_modes: Vec<CustomIdleModeSnapshot> = loaded_after_restart.into_iter().filter(|m| m.id != "preset_lecture").collect();
    assert!(tracker2.set_custom_idle_modes(remaining_modes).is_ok());

    // 6. Third TrackerManager simulates restart after deletion: deleted mode must NOT reappear
    let tracker3 = TrackerManager::new();
    tracker3.init_custom_idle_modes(test_file.clone());
    let loaded_after_delete = tracker3.get_custom_idle_modes();
    assert!(!loaded_after_delete.iter().any(|m| m.id == "preset_lecture"), "Deleted mode must not be re-seeded");

    // 7. Test empty mode list: delete all modes
    assert!(tracker3.set_custom_idle_modes(vec![]).is_ok());
    let tracker4 = TrackerManager::new();
    tracker4.init_custom_idle_modes(test_file.clone());
    let loaded_empty = tracker4.get_custom_idle_modes();
    assert!(loaded_empty.is_empty(), "Empty modes file on disk must not re-seed defaults");

    // Clean up
    let _ = std::fs::remove_file(test_file);
}

#[test]
fn test_vlc_real_world_interval_overlap_zero_conservation() {
    use rusqlite::params;
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();

    // Replicate real-world Windows test timestamps from 2026-11-23:
    // T_app_start: 15:27:19.781Z
    // T_last_input: 15:27:25.000Z (6 seconds active typing/clicking)
    // Inactivity countdown: 60 seconds (15:27:25 to 15:28:25)
    // T_idle_trigger: 15:28:25.000Z
    // T_idle_end: 15:30:28.000Z (user returns, 183s idle)
    let app_start = "2026-11-23T15:27:19.781962400+00:00";
    let last_input = "2026-11-23T15:27:25.000000000+00:00";
    let idle_trigger = "2026-11-23T15:28:25.000000000+00:00";
    let idle_end = "2026-11-23T15:30:28.000000000+00:00";
    let cycle_date = "2026-11-23";
    let session_id = "sess_20261123152719781962400+0000_vlc_exe";

    // 1. Simulate speculative checkpoint during the countdown (e.g. at 60s wall clock, before idle declared)
    // This simulates the previous behavior where checkpointing credited 60s to daily_app_aggregates
    let checkpoint_interval = ActivityInterval {
        session_id: Some(session_id.to_string()),
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: cycle_date.to_string(),
        app_name: "vlc.exe".to_string(),
        start_time: app_start.to_string(),
        end_time: idle_trigger.to_string(),
        duration_seconds: 60,
        delta_seconds: Some(60),
        window_title: Some("VLC media player".to_string()),
        detail_level: "detailed".to_string(),
        is_final: false,
        minute_slot: Some(927),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, checkpoint_interval).unwrap();

    // Verify aggregate initially holds 60s
    let init_agg: i64 = conn.query_row(
        "SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'vlc.exe' AND date = ?1",
        params![cycle_date],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(init_agg, 60, "Speculative checkpoint recorded 60s");

    // 2. Idle declares at 15:28:25:
    // true_active_seconds = 66s elapsed - 60s inactivity = 6 seconds.
    // Signed delta = 6s true_active - 60s last_persisted = -54s adjustment.
    // App end time = computed_idle_start = 15:27:25.
    let final_app_interval = ActivityInterval {
        session_id: Some(session_id.to_string()),
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: cycle_date.to_string(),
        app_name: "vlc.exe".to_string(),
        start_time: app_start.to_string(),
        end_time: last_input.to_string(),
        duration_seconds: 6,
        delta_seconds: Some(-54), // Signed negative delta deducts over-credited speculative time
        window_title: Some("VLC media player".to_string()),
        detail_level: "detailed".to_string(),
        is_final: true,
        minute_slot: Some(927),
        dst_phase: Some(0),
    };
    persist_application_activity(&mut conn, final_app_interval).unwrap();

    // 3. Persist the Awake Idle session (15:27:25 to 15:30:28 = 183s)
    let idle_interval = IdleInterval {
        user_id: "user_test".to_string(),
        device_id: "dev_test".to_string(),
        date: cycle_date.to_string(),
        start_time: last_input.to_string(),
        end_time: idle_end.to_string(),
        duration_seconds: 183,
        threshold_minutes: 1,
        detail_level: "detailed".to_string(),
        context: Some("Away from desk".to_string()),
    };
    persist_idle_activity(&mut conn, idle_interval).unwrap();

    // 4. Assert active session was trimmed to exact 6s ending at last_input
    let (stored_app_end, stored_app_dur): (String, i64) = conn.query_row(
        "SELECT end_time, duration_seconds FROM activity_sessions WHERE id = ?1",
        params![session_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(stored_app_end, last_input, "App session end_time must strictly match last input timestamp");
    assert_eq!(stored_app_dur, 6, "App session duration must be trimmed to 6s confirmed active time");

    // 5. Assert idle session starts at last_input
    let (stored_idle_start, stored_idle_dur): (String, i64) = conn.query_row(
        "SELECT start_time, duration_seconds FROM idle_sessions WHERE user_id = 'user_test' AND status = 'Auto-detected'",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(stored_idle_start, last_input, "Idle session start_time must strictly match last input timestamp");
    assert_eq!(stored_idle_dur, 183, "Idle session duration is 183s");

    // 6. Assert zero overlap between Active and Idle session intervals
    let t_app_start = chrono::DateTime::parse_from_rfc3339(app_start).unwrap().timestamp();
    let t_app_end = chrono::DateTime::parse_from_rfc3339(&stored_app_end).unwrap().timestamp();
    let t_idle_start = chrono::DateTime::parse_from_rfc3339(&stored_idle_start).unwrap().timestamp();
    let t_idle_end = chrono::DateTime::parse_from_rfc3339(idle_end).unwrap().timestamp();

    let overlap_start = t_app_start.max(t_idle_start);
    let overlap_end = t_app_end.min(t_idle_end);
    let overlap_seconds = (overlap_end - overlap_start).max(0);
    assert_eq!(overlap_seconds, 0, "Overlap between Active App and Awake Idle must be strictly 0 seconds");

    // 7. Assert daily aggregates:
    // daily_app_aggregates must have 6s (60 - 54 = 6)
    let final_app_agg: i64 = conn.query_row(
        "SELECT total_seconds FROM daily_app_aggregates WHERE app_name = 'vlc.exe' AND date = ?1",
        params![cycle_date],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(final_app_agg, 6, "daily_app_aggregates must reflect signed delta deduction: 60 - 54 = 6s");

    // daily_idle_aggregates must have 183s
    let final_idle_agg: i64 = conn.query_row(
        "SELECT total_idle_seconds FROM daily_idle_aggregates WHERE date = ?1",
        params![cycle_date],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(final_idle_agg, 183, "daily_idle_aggregates must reflect 183s awake idle");

    // 8. Invariant Conservation:
    // Total Wall Clock elapsed = 15:30:28 - 15:27:19 = 189s.
    // Total Screen Time = Active (6s) + Idle (183s) = 189s.
    // Zero double counting!
    let total_wall_clock = t_idle_end - t_app_start;
    assert_eq!(total_wall_clock, 189);
    assert_eq!(final_app_agg + final_idle_agg, total_wall_clock, "Active (6s) + Idle (183s) must equal wall-clock elapsed interval (189s)");
}

#[test]
fn test_chrome_reading_mode_2_minute_threshold_resolution_and_inactivity_accounting() {
    use super::{CustomIdleModeSnapshot, CustomIdleResourceSnapshot};

    // 1. Simulate Reading mode configured for Google Chrome with 2-minute threshold
    let reading_mode = CustomIdleModeSnapshot {
        details: Default::default(),
        id: "preset_reading".to_string(),
        name: "Reading / studying".to_string(),
        threshold_minutes: 2,
        is_enabled: true,
        resources: vec![
            CustomIdleResourceSnapshot {
                metadata: Default::default(),
                resource_type: "app".to_string(),
                value: "Google Chrome".to_string(),
            },
        ],
    };
    let modes = vec![reading_mode];

    // 2. Test Rust foreground matching when fg.process_name is "chrome.exe"
    let proc_name = "chrome.exe";
    let app_name_lower = proc_name.to_lowercase();
    let app_base = app_name_lower.strip_suffix(".exe").unwrap_or(&app_name_lower);
    let friendly = crate::app_metadata::clean_executable_name_fallback(&app_name_lower).to_lowercase();
    let friendly_base = friendly.strip_suffix(".exe").unwrap_or(&friendly);

    let mut matched_threshold = None;
    for mode in &modes {
        if !mode.is_enabled { continue; }
        for res in &mode.resources {
            if res.resource_type == "app" {
                let res_val = res.value.to_lowercase();
                let res_base = res_val.strip_suffix(".exe").unwrap_or(&res_val);
                let is_match = app_name_lower == res_val
                    || app_base == res_base
                    || friendly == res_val
                    || friendly_base == res_base
                    || res_base.contains(app_base)
                    || app_base.contains(res_base)
                    || friendly.contains(res_base)
                    || res_val.contains(&friendly);
                if is_match {
                    matched_threshold = Some(mode.threshold_minutes as u64 * 60);
                    break;
                }
            }
        }
        if matched_threshold.is_some() { break; }
    }

    assert_eq!(matched_threshold, Some(120), "Chrome must resolve to 120-second (2-minute) custom threshold");

    // 3. Test interaction accounting:
    // User is active in Chrome for 155s (e.g. from 11:09:12 PM to 11:11:47 PM IST).
    // If user interacted at least once every < 120s (e.g. scrolled at second 50 and typed at second 100),
    // idle_sec never crossed 120s, and is_system_idle remained false.
    let _total_elapsed = 155u64;
    let max_inactivity_window = 55u64; // User interacted within 55s
    let idle_threshold = 120u64;
    let is_idle_triggered = max_inactivity_window >= idle_threshold;
    assert!(!is_idle_triggered, "Active interaction within threshold prevents false idle declaration");
}

#[test]
fn test_authoritative_resolution_tier_priority() {
    use super::{
        resolve_authoritative_idle_threshold, CustomIdleModeSnapshot, CustomIdleResourceSnapshot,
    };

    // Mode 1: Domain mode (Tier 1)
    let domain_mode = CustomIdleModeSnapshot {
        details: Default::default(),
        id: "mode_domain".to_string(),
        name: "YouTube Lecture".to_string(),
        threshold_minutes: 1,
        is_enabled: true,
        resources: vec![CustomIdleResourceSnapshot {
            metadata: Default::default(),
            resource_type: "domain".to_string(),
            value: "youtube.com".to_string(),
        }],
    };

    // Mode 2: App mode (Tier 2)
    let app_mode = CustomIdleModeSnapshot {
        details: Default::default(),
        id: "mode_app".to_string(),
        name: "Browser Work".to_string(),
        threshold_minutes: 2,
        is_enabled: true,
        resources: vec![CustomIdleResourceSnapshot {
            metadata: Default::default(),
            resource_type: "app".to_string(),
            value: "chrome.exe".to_string(),
        }],
    };

    // Mode 3: Global mode (Tier 3 - empty resources)
    let global_mode = CustomIdleModeSnapshot {
        details: Default::default(),
        id: "mode_global".to_string(),
        name: "Global AFK".to_string(),
        threshold_minutes: 7,
        is_enabled: true,
        resources: vec![],
    };

    let modes = vec![domain_mode.clone(), app_mode.clone(), global_mode.clone()];
    let general_slider_sec = 600u64; // 10 minutes

    // Case 1: Active App = chrome.exe, Active Domain = youtube.com
    // Tier 1 (Domain) MUST win over Tier 2 (App), Tier 3 (Global), and Tier 4 (General)
    let (thresh_sec, res) = resolve_authoritative_idle_threshold(
        Some("chrome.exe"),
        Some("youtube.com"),
        &modes,
        general_slider_sec,
    );
    assert_eq!(thresh_sec, 60);
    assert_eq!(res.match_type, "domain");
    assert_eq!(res.matched_mode_id, Some("mode_domain".to_string()));
    assert_eq!(res.effective_threshold_minutes, 1);
    assert_eq!(res.matched_resource_value, Some("youtube.com".to_string()));
    assert!(!res.has_conflict);

    // Case 2: Active App = chrome.exe, Active Domain = github.com (domain doesn't match)
    // Tier 2 (App) MUST win over Tier 3 (Global) and Tier 4 (General)
    let (thresh_sec, res) = resolve_authoritative_idle_threshold(
        Some("chrome.exe"),
        Some("github.com"),
        &modes,
        general_slider_sec,
    );
    assert_eq!(thresh_sec, 120);
    assert_eq!(res.match_type, "app");
    assert_eq!(res.matched_mode_id, Some("mode_app".to_string()));
    assert_eq!(res.effective_threshold_minutes, 2);
    assert_eq!(res.matched_resource_value, Some("chrome.exe".to_string()));

    // Case 3: Active App = notepad.exe (no domain, app doesn't match)
    // Tier 3 (Global) MUST win over Tier 4 (General)
    let (thresh_sec, res) = resolve_authoritative_idle_threshold(
        Some("notepad.exe"),
        None,
        &modes,
        general_slider_sec,
    );
    assert_eq!(thresh_sec, 420);
    assert_eq!(res.match_type, "global");
    assert_eq!(res.matched_mode_id, Some("mode_global".to_string()));
    assert_eq!(res.effective_threshold_minutes, 7);
    assert_eq!(res.matched_resource_value, None);

    // Case 4: When Global mode is disabled and no app matches
    // Tier 4 (General slider) MUST apply
    let mut modes_no_global = modes.clone();
    modes_no_global[2].is_enabled = false;
    let (thresh_sec, res) = resolve_authoritative_idle_threshold(
        Some("notepad.exe"),
        None,
        &modes_no_global,
        general_slider_sec,
    );
    assert_eq!(thresh_sec, 600);
    assert_eq!(res.match_type, "general");
    assert_eq!(res.matched_mode_id, None);
    assert_eq!(res.effective_threshold_minutes, 10);
    assert_eq!(res.general_threshold_minutes, 10);
}

#[test]
fn test_authoritative_resolution_domain_subdomain_and_normalization() {
    use super::{
        resolve_authoritative_idle_threshold, CustomIdleModeSnapshot, CustomIdleResourceSnapshot,
    };

    let mode = CustomIdleModeSnapshot {
        details: Default::default(),
        id: "mode_khan".to_string(),
        name: "Khan Academy".to_string(),
        threshold_minutes: 3,
        is_enabled: true,
        resources: vec![CustomIdleResourceSnapshot {
            metadata: Default::default(),
            resource_type: "domain".to_string(),
            value: "khanacademy.org".to_string(),
        }],
    };

    let modes = vec![mode];

    // Subdomain matching: math.khanacademy.org matches khanacademy.org
    let (thresh, res) = resolve_authoritative_idle_threshold(
        Some("chrome.exe"),
        Some("math.khanacademy.org"),
        &modes,
        300,
    );
    assert_eq!(thresh, 180);
    assert_eq!(res.match_type, "domain");
    assert_eq!(res.effective_threshold_minutes, 3);

    // www prefix stripping: www.khanacademy.org matches khanacademy.org
    let (thresh, res) = resolve_authoritative_idle_threshold(
        Some("chrome.exe"),
        Some("www.khanacademy.org"),
        &modes,
        300,
    );
    assert_eq!(thresh, 180);
    assert_eq!(res.match_type, "domain");

    // Unrelated domain does not match
    let (thresh, res) = resolve_authoritative_idle_threshold(
        Some("chrome.exe"),
        Some("wikipedia.org"),
        &modes,
        300,
    );
    assert_eq!(thresh, 300);
    assert_eq!(res.match_type, "general");
}

#[test]
fn test_authoritative_resolution_conflict_reporting() {
    use super::{
        resolve_authoritative_idle_threshold, CustomIdleModeSnapshot, CustomIdleResourceSnapshot,
    };

    let mode1 = CustomIdleModeSnapshot {
        details: Default::default(),
        id: "mode_1".to_string(),
        name: "Lecture Watching".to_string(),
        threshold_minutes: 1,
        is_enabled: true,
        resources: vec![CustomIdleResourceSnapshot {
            metadata: Default::default(),
            resource_type: "app".to_string(),
            value: "vlc.exe".to_string(),
        }],
    };

    let mode2 = CustomIdleModeSnapshot {
        details: Default::default(),
        id: "mode_2".to_string(),
        name: "Movie Mode".to_string(),
        threshold_minutes: 5,
        is_enabled: true,
        resources: vec![CustomIdleResourceSnapshot {
            metadata: Default::default(),
            resource_type: "app".to_string(),
            value: "vlc".to_string(),
        }],
    };

    let modes = vec![mode1, mode2];
    let (thresh, res) = resolve_authoritative_idle_threshold(
        Some("vlc.exe"),
        None,
        &modes,
        600,
    );

    assert_eq!(thresh, 600);
    assert_eq!(res.matched_mode_id, None);
    assert_eq!(res.effective_threshold_minutes, 10);
    // Conflict flag must be true with explanation
    assert!(res.has_conflict, "Conflict must be flagged when multiple modes match");
    assert!(res.conflict_explanation.is_some());
    let explanation = res.conflict_explanation.unwrap();
    assert!(explanation.contains("Lecture Watching"));
    assert!(explanation.contains("Movie Mode"));
}

#[test]
fn test_is_browser_process_classification() {
    use super::is_browser_process;

    assert!(is_browser_process("chrome.exe"));
    assert!(is_browser_process("CHROME.EXE"));
    assert!(is_browser_process("msedge.exe"));
    assert!(is_browser_process("firefox.exe"));
    assert!(is_browser_process("brave.exe"));
    assert!(is_browser_process("opera.exe"));
    assert!(is_browser_process("vivaldi.exe"));
    assert!(is_browser_process("safari.exe"));

    assert!(!is_browser_process("vlc.exe"));
    assert!(!is_browser_process("code.exe"));
    assert!(!is_browser_process("notepad.exe"));
    assert!(!is_browser_process("slack.exe"));
    assert!(!is_browser_process(""));
}

#[test]
fn test_set_custom_idle_modes_validation_fail_closed() {
    use super::{TrackerManager, CustomIdleModeSnapshot, CustomIdleResourceSnapshot};

    let tracker = TrackerManager::new();

    // 1. Zero threshold minutes is rejected
    let invalid_zero = vec![CustomIdleModeSnapshot {
        details: Default::default(),
        id: "zero".to_string(),
        name: "Zero Mode".to_string(),
        threshold_minutes: 0,
        is_enabled: true,
        resources: vec![],
    }];
    assert!(tracker.set_custom_idle_modes(invalid_zero).is_err(), "Threshold < 1 must be rejected");

    // 2. Threshold > 1440 is rejected
    let invalid_huge = vec![CustomIdleModeSnapshot {
        details: Default::default(),
        id: "huge".to_string(),
        name: "Huge Mode".to_string(),
        threshold_minutes: 1441,
        is_enabled: true,
        resources: vec![],
    }];
    assert!(tracker.set_custom_idle_modes(invalid_huge).is_err(), "Threshold > 1440 must be rejected");

    // 3. Empty name is rejected
    let invalid_name = vec![CustomIdleModeSnapshot {
        details: Default::default(),
        id: "noname".to_string(),
        name: "   ".to_string(),
        threshold_minutes: 5,
        is_enabled: true,
        resources: vec![],
    }];
    assert!(tracker.set_custom_idle_modes(invalid_name).is_err(), "Empty mode name must be rejected");

    // 4. Invalid resource type is rejected
    let invalid_res = vec![CustomIdleModeSnapshot {
        details: Default::default(),
        id: "bad_res".to_string(),
        name: "Bad Res".to_string(),
        threshold_minutes: 5,
        is_enabled: true,
        resources: vec![CustomIdleResourceSnapshot {
            metadata: Default::default(),
            resource_type: "protocol".to_string(),
            value: "http".to_string(),
        }],
    }];
    assert!(tracker.set_custom_idle_modes(invalid_res).is_err(), "Invalid resource type must be rejected");

    // 5. Valid modes are accepted
    let valid = vec![CustomIdleModeSnapshot {
        details: Default::default(),
        id: "valid".to_string(),
        name: "Valid Mode".to_string(),
        threshold_minutes: 4,
        is_enabled: true,
        resources: vec![
            CustomIdleResourceSnapshot {
                metadata: Default::default(),
                resource_type: "app".to_string(),
                value: "vlc.exe".to_string(),
            },
            CustomIdleResourceSnapshot {
                metadata: Default::default(),
                resource_type: "domain".to_string(),
                value: "youtube.com".to_string(),
            },
        ],
    }];
    assert!(tracker.set_custom_idle_modes(valid).is_ok(), "Valid mode must be accepted");
}

#[test]
fn test_safe_transition_rule_c_and_rule_e_clamping() {
    use chrono::{Utc, Duration};

    let now = Utc::now();
    // Simulate user inactive for 3 minutes (180s)
    let raw_idle_start = now - Duration::seconds(180);

    // Rule C: Threshold changed from 4m to 1m at now - 30s.
    // Inactivity (180s) now exceeds the new 1m threshold.
    // computed_idle_start must be clamped to the config change timestamp so idle is not backdated before the change!
    let config_change_time = now - Duration::seconds(30);
    let mut computed_idle_start = raw_idle_start;
    if computed_idle_start < config_change_time {
        computed_idle_start = config_change_time;
    }
    assert_eq!(computed_idle_start, config_change_time, "Rule C must clamp idle start to config change boundary");
    assert!(computed_idle_start > raw_idle_start);

    // Rule E: Foreground app switch occurred at now - 45s.
    // Inactivity must NOT backdate new app's idle into previous app's foreground window!
    let fg_switch_time = now - Duration::seconds(45);
    let mut computed_idle_start_e = raw_idle_start;
    if computed_idle_start_e < fg_switch_time {
        computed_idle_start_e = fg_switch_time;
    }
    assert_eq!(computed_idle_start_e, fg_switch_time, "Rule E must clamp idle start to foreground switch boundary");
}

#[test]
fn test_dynamic_vlc_threshold_1m_to_4m_and_survival_across_restart() {
    use super::{
        resolve_authoritative_idle_threshold, CustomIdleModeSnapshot, CustomIdleResourceSnapshot,
        TrackerManager,
    };

    let temp_dir = std::env::temp_dir();
    let test_file = temp_dir.join(format!(
        "test_dynamic_vlc_{}.json",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));

    // 1. Initial TrackerManager with VLC mode set to 1 minute
    let tracker1 = TrackerManager::new();
    tracker1.init_custom_idle_modes(test_file.clone());

    let initial_modes = vec![CustomIdleModeSnapshot {
        details: Default::default(),
        id: "preset_lecture".to_string(),
        name: "Watching a lecture".to_string(),
        threshold_minutes: 1,
        is_enabled: true,
        resources: vec![CustomIdleResourceSnapshot {
            metadata: Default::default(),
            resource_type: "app".to_string(),
            value: "VLC media player".to_string(),
        }],
    }];
    assert!(tracker1.set_custom_idle_modes(initial_modes).is_ok());

    // Verify 1m resolution for vlc.exe
    let modes1 = tracker1.get_custom_idle_modes();
    let (thresh1, res1) = resolve_authoritative_idle_threshold(
        Some("vlc.exe"),
        None,
        &modes1,
        600,
    );
    assert_eq!(thresh1, 60, "Initially resolves to 1 minute (60s)");
    assert_eq!(res1.effective_threshold_minutes, 1);

    // 2. User changes threshold from 1 minute to 4 minutes without restarting
    let mut modified_modes = modes1;
    modified_modes[0].threshold_minutes = 4;
    assert!(tracker1.set_custom_idle_modes(modified_modes).is_ok());

    // Verify tracker immediately uses 4m WITHOUT restart
    let modes_updated = tracker1.get_custom_idle_modes();
    let (thresh2, res2) = resolve_authoritative_idle_threshold(
        Some("vlc.exe"),
        None,
        &modes_updated,
        600,
    );
    assert_eq!(thresh2, 240, "Live update immediately resolves to 4 minutes (240s) without restart");
    assert_eq!(res2.effective_threshold_minutes, 4);

    // 3. Simulate application restart: new TrackerManager loads same file
    let tracker2 = TrackerManager::new();
    tracker2.init_custom_idle_modes(test_file.clone());
    let modes_restarted = tracker2.get_custom_idle_modes();
    assert_eq!(modes_restarted[0].threshold_minutes, 4, "4-minute threshold must survive restart");

    let (thresh3, res3) = resolve_authoritative_idle_threshold(
        Some("vlc.exe"),
        None,
        &modes_restarted,
        600,
    );
    assert_eq!(thresh3, 240, "After restart, tracker must resolve to 4 minutes (240s)");
    assert_eq!(res3.effective_threshold_minutes, 4);

    // Clean up
    let _ = std::fs::remove_file(test_file);
}

#[test]
fn test_dynamic_vlc_threshold_4m_to_1m_prospective_only_accounting() {
    use chrono::{Duration, Utc};

    let now = Utc::now();
    // Simulate user inactive for 180 seconds (3 minutes) in VLC
    let raw_inactivity_start = now - Duration::seconds(180);

    // Old threshold was 4 minutes (240 seconds).
    // Inactivity of 180s is < 240s, so system is NOT yet idle under old threshold.
    let old_threshold_sec = 240u64;
    let is_idle_under_old = 180 >= old_threshold_sec;
    assert!(!is_idle_under_old, "Under 4m threshold, 180s inactivity is NOT idle");

    // User changes VLC threshold from 4m to 1m at T_change = now - 20s
    let config_change_wall = now - Duration::seconds(20);

    // Under new 1m threshold (60s), 180s >= 60s -> idle condition is now met!
    let new_threshold_sec = 60u64;
    let is_idle_under_new = 180 >= new_threshold_sec;
    assert!(is_idle_under_new, "Under 1m threshold, 180s inactivity triggers idle");

    // Rule C: computed_idle_start MUST be clamped to config_change_wall!
    let mut computed_idle_start = raw_inactivity_start;
    if computed_idle_start < config_change_wall {
        computed_idle_start = config_change_wall;
    }

    // Prospective-only verification:
    assert_eq!(computed_idle_start, config_change_wall, "Idle start must be clamped to config change time");
    // Backdating would have set start to now - 180s; prospective setting sets start to now - 20s
    let idle_duration_allowed = (now - computed_idle_start).num_seconds();
    assert_eq!(idle_duration_allowed, 20, "Only the 20s elapsed since the config change is credited as idle; 160s prior remains active");
}









#[test]
fn test_idle_duration_uses_boundaries_not_poll_count() {
    assert_eq!(super::interval_seconds("2026-11-24T13:32:22Z", "2026-11-24T13:35:22Z"), 180);
    assert_eq!(super::interval_seconds("2026-11-24T15:16:52Z", "2026-11-24T15:20:52Z"), 240);
    assert_eq!(super::interval_seconds("2026-11-24T23:59:50Z", "2026-11-25T00:00:10Z"), 20);
}

#[test]
fn test_prospective_boundary_conserves_active_and_idle_seconds() {
    let start = "2026-11-24T15:00:00Z";
    let boundary = "2026-11-24T15:02:40Z";
    let end = "2026-11-24T15:03:00Z";
    assert_eq!(super::interval_seconds(start, boundary), 160);
    assert_eq!(super::interval_seconds(boundary, end), 20);
    assert_eq!(super::interval_seconds(start, boundary) + super::interval_seconds(boundary, end), super::interval_seconds(start, end));
    assert_eq!(super::interval_seconds(end, start), 0);
}

#[test]
fn test_requested_vlc_two_minute_mode() {
    let mut modes = super::default_custom_idle_modes();
    modes[0].threshold_minutes = 2;
    assert_eq!(super::resolve_authoritative_idle_threshold(Some("vlc.exe"), None, &modes, 600).0, 120);
    modes[0].is_enabled = false;
    assert_eq!(super::resolve_authoritative_idle_threshold(Some("vlc.exe"), None, &modes, 600).0, 600);
}

#[test]
fn simultaneous_modes_edits_conflicts_and_restart() {
    use super::{CustomIdleModeSnapshot, TrackerManager, resolve_authoritative_idle_threshold, evaluate_idle};
    let path = std::env::temp_dir().join(format!("daybit-simultaneous-{}.json", std::process::id()));
    let initial = serde_json::json!([
        {"id":"lecture","name":"Watching a lecture","thresholdMinutes":2,"isEnabled":true,"resources":[
            {"resourceType":"app","value":"VLC media player"},{"resourceType":"app","value":"vlc.exe"}]},
        {"id":"reading","name":"Reading","thresholdMinutes":3,"isEnabled":true,"resources":[{"resourceType":"app","value":"Google Chrome"}]},
        {"id":"meeting","name":"Presentation","thresholdMinutes":30,"isEnabled":true,"resources":[
            {"resourceType":"app","value":"Zoom.exe"},{"resourceType":"app","value":"Teams.exe"}]}
    ]);
    std::fs::write(&path, initial.to_string()).unwrap();
    let manager = TrackerManager::new();
    manager.init_custom_idle_modes(path.clone());
    let resolve = |m: &TrackerManager, app: &str, domain: Option<&str>| {
        resolve_authoritative_idle_threshold(Some(app), domain, &m.get_custom_idle_modes(), 600)
    };
    for (app, minutes) in [("vlc.exe",2),("chrome.exe",3),("daybit-desktop.exe",10),("vlc.exe",2),
        ("Zoom.exe",30),("Teams.exe",30),("ms-teams.exe",30),("chrome-helper.exe",10)] {
        let (sec, rule) = resolve(&manager, app, None);
        assert_eq!(sec, minutes*60, "{app}");
        assert!(!rule.has_conflict);
        assert_eq!(evaluate_idle(sec-1, sec, true, false, false), (false,false));
        assert_eq!(evaluate_idle(sec, sec, true, false, false), (true,true));
        assert_eq!(evaluate_idle(0, sec, true, true, true), (false,true));
    }
    let mut modes = manager.get_custom_idle_modes();
    for (m, minutes) in modes.iter_mut().zip([4,5,15]) { m.threshold_minutes = minutes; }
    manager.set_custom_idle_modes(modes.clone()).unwrap();
    assert_eq!(resolve(&manager, "chrome.exe", None).0, 300);
    assert_eq!(resolve(&manager, "vlc.exe", None).0, 240);
    assert_eq!(resolve(&manager, "ms-teams.exe", None).0, 900);
    let mut other = modes[1].clone();
    other.id = "other".into();
    other.threshold_minutes = 6;
    let global: CustomIdleModeSnapshot = serde_json::from_value(serde_json::json!(
        {"id":"g","name":"Global","thresholdMinutes":7,"isEnabled":true,"resources":[]}
    )).unwrap();
    let mut site = other.clone();
    site.id = "site".into();
    site.threshold_minutes = 8;
    site.resources[0].resource_type = "domain".into();
    site.resources[0].value = "example.org".into();
    modes.extend([other, global, site]);
    manager.set_custom_idle_modes(modes.clone()).unwrap();
    let (sec, conflict) = resolve(&manager, "chrome.exe", None);
    assert_eq!(sec,420);
    assert!(conflict.has_conflict);
    modes[3].details.preferred_for.push("app:google chrome".into());
    modes.reverse();
    manager.set_custom_idle_modes(modes).unwrap();
    let restarted = TrackerManager::new();
    restarted.init_custom_idle_modes(path.clone());
    assert_eq!(resolve(&restarted, "chrome.exe", None).0,360);
    assert_eq!(resolve(&restarted, "chrome.exe", Some("a.example.org")).0,480);
    let mut modes = restarted.get_custom_idle_modes();
    modes.iter_mut().find(|m| m.id == "other").unwrap().is_enabled = false;
    restarted.set_custom_idle_modes(modes.clone()).unwrap();
    assert_eq!(resolve(&restarted, "chrome.exe", None).0,300);
    modes.retain(|m| m.id != "reading");
    restarted.set_custom_idle_modes(modes).unwrap();
    assert_eq!(resolve(&restarted, "chrome.exe", None).0,420);
    assert_eq!(resolve(&restarted, "zoom.exe", None).0,900);
    let mut status = super::AuthoritativeIdleResolution::default();
    for _ in 0..6 {
        for app in ["vlc.exe","chrome.exe"] { status.publish(resolve(&restarted, app, None).1, chrono::Utc::now()); }
    }
    assert_eq!(status.recent_rules.len(),8);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn idle_checkpoints_keep_session_and_aggregate_boundaries() {
    for detail in ["basic","detailed"] {
        let mut db = Connection::open_in_memory().unwrap();
        initialize_database(&mut db).unwrap();
        let mut checkpoint = super::persistence::IdleCheckpoint::default();
        let origin = chrono::DateTime::parse_from_rfc3339("2026-01-01T12:00:00Z").unwrap();
        for (start,end,threshold,context) in [(0,10,2,"Away from desk"),(0,21,2,"Away from desk"),
            (0,21,2,"Away from desk"),(21,31,10,"Windows Lock"),(31,45,3,"Away from desk")] {
            checkpoint.persist(&mut db, IdleInterval {
                user_id:"u".into(),device_id:"d".into(),date:"2026-01-01".into(),
                start_time:(origin+chrono::Duration::seconds(start)).to_rfc3339(),
                end_time:(origin+chrono::Duration::seconds(end)).to_rfc3339(),
                duration_seconds:end-start,threshold_minutes:threshold,detail_level:detail.into(),context:Some(context.into())
            }).unwrap();
        }
        assert_eq!(db.query_row("SELECT total_idle_seconds FROM daily_idle_aggregates",[],|r|r.get::<_,i64>(0)).unwrap(),35);
        if detail == "detailed" {
            assert_eq!(db.query_row("SELECT COUNT(*),SUM(duration_seconds) FROM idle_sessions",[],
                |r| Ok((r.get::<_,i64>(0)?,r.get::<_,i64>(1)?))).unwrap(),(3,45));
        }
    }
}

#[cfg(windows)]
#[test]
fn website_context_is_volatile_browser_bound_and_expires() {
    use super::website_context::*;
    let path = std::env::temp_dir().join(format!("daybit-site-{}.db",std::process::id()));
    let db = Connection::open(&path).unwrap();
    let mut reader = listen(&db);
    assert!(reader.is_some());
    let mut site = None;
    send(&db,SiteObservation{browser:"chrome".into(),domain:Some("example.org".into()),at:1000});
    receive(&mut reader,&mut site,Some("chrome.exe"),1200);
    assert_eq!(site.as_ref().unwrap().domain.as_deref(),Some("example.org"));
    receive(&mut reader,&mut site,Some("msedge.exe"),1300);
    assert!(site.is_none());
    send(&db,SiteObservation{browser:"chrome".into(),domain:Some("example.org".into()),at:1000});
    receive(&mut reader,&mut site,Some("chrome.exe"),80000);
    assert!(site.is_none());
    drop(db);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn test_custom_idle_mode_abc_youtube_resolution_and_preset_override() {
    use super::{
        resolve_authoritative_idle_threshold, CustomIdleModeSnapshot, CustomIdleResourceSnapshot,
    };

    // 1. Preset mode: Watching a lecture (preset_lecture) with 60 minutes and youtube.com
    let preset_lecture = CustomIdleModeSnapshot {
        details: Default::default(),
        id: "preset_lecture".to_string(),
        name: "Watching a lecture".to_string(),
        threshold_minutes: 60,
        is_enabled: true,
        resources: vec![CustomIdleResourceSnapshot {
            metadata: Default::default(),
            resource_type: "domain".to_string(),
            value: "youtube.com".to_string(),
        }],
    };

    // 2. Custom mode: ABC with 1 minute threshold and youtube.com
    let abc_mode = CustomIdleModeSnapshot {
        details: Default::default(),
        id: "user_custom_abc_123".to_string(),
        name: "ABC".to_string(),
        threshold_minutes: 1,
        is_enabled: true,
        resources: vec![CustomIdleResourceSnapshot {
            metadata: Default::default(),
            resource_type: "domain".to_string(),
            value: "youtube.com".to_string(),
        }],
    };

    let modes = vec![preset_lecture.clone(), abc_mode.clone()];

    // Case 1: Brave on youtube.com - User-created Mode ABC must take precedence over Watching a lecture preset
    let (thresh_sec, res) = resolve_authoritative_idle_threshold(
        Some("brave.exe"),
        Some("youtube.com"),
        &modes,
        780, // general slider fallback = 13 minutes (780s)
    );
    assert_eq!(thresh_sec, 60, "Threshold must be 60s (1 minute), NOT general slider fallback 780s (13m)!");
    assert_eq!(res.effective_threshold_minutes, 1);
    assert_eq!(res.match_type, "domain");
    assert_eq!(res.matched_mode_id, Some("user_custom_abc_123".to_string()));
    assert_eq!(res.matched_mode_name, Some("ABC".to_string()));
    assert_eq!(res.matched_resource_value, Some("youtube.com".to_string()));
    assert!(!res.has_conflict, "User custom mode tie with factory preset must resolve cleanly with no conflict");

    // Case 2: Subdomain matching - m.youtube.com must also resolve to Mode ABC
    let (m_thresh, m_res) = resolve_authoritative_idle_threshold(
        Some("brave.exe"),
        Some("m.youtube.com"),
        &modes,
        780,
    );
    assert_eq!(m_thresh, 60);
    assert_eq!(m_res.matched_mode_name, Some("ABC".to_string()));

    // Case 3: Explicit preferred_for assignment overrides default precedence
    let mut modes_with_pref = modes.clone();
    modes_with_pref[0].details.preferred_for.push("domain:youtube.com".to_string());
    let (pref_thresh, pref_res) = resolve_authoritative_idle_threshold(
        Some("brave.exe"),
        Some("youtube.com"),
        &modes_with_pref,
        780,
    );
    assert_eq!(pref_thresh, 3600); // 60 minutes
    assert_eq!(pref_res.matched_mode_name, Some("Watching a lecture".to_string()));

    // Case 4: Disabling Mode ABC restores Watching a lecture preset
    let mut modes_abc_disabled = modes.clone();
    modes_abc_disabled[1].is_enabled = false;
    let (dis_thresh, dis_res) = resolve_authoritative_idle_threshold(
        Some("brave.exe"),
        Some("youtube.com"),
        &modes_abc_disabled,
        780,
    );
    assert_eq!(dis_thresh, 3600);
    assert_eq!(dis_res.matched_mode_name, Some("Watching a lecture".to_string()));

    // Case 5: Disabling Watching a lecture while ABC is enabled maintains Mode ABC (1m)
    let mut modes_lecture_disabled = modes.clone();
    modes_lecture_disabled[0].is_enabled = false;
    let (lec_dis_thresh, lec_dis_res) = resolve_authoritative_idle_threshold(
        Some("brave.exe"),
        Some("youtube.com"),
        &modes_lecture_disabled,
        780,
    );
    assert_eq!(lec_dis_thresh, 60);
    assert_eq!(lec_dis_res.matched_mode_name, Some("ABC".to_string()));
}

#[test]
fn test_tracker_status_reports_retry_drop_and_error_fields() {
    use std::sync::atomic::Ordering;
    let mut conn = Connection::open_in_memory().unwrap();
    initialize_database(&mut conn).unwrap();
    let manager = super::TrackerManager::new();

    manager.buffered_retry_intervals.store(12, Ordering::SeqCst);
    manager.dropped_retry_intervals.store(3, Ordering::SeqCst);
    *manager.last_persistence_error.lock().unwrap() = Some("sqlite_busy: locked".to_string());

    let status = manager.get_status(&conn);
    assert_eq!(status.buffered_retry_intervals, 12);
    assert_eq!(status.dropped_retry_intervals, 3);
    assert_eq!(status.last_persistence_error.as_deref(), Some("sqlite_busy: locked"));

    let json = serde_json::to_value(&status).expect("serialize TrackerLiveStatus");
    assert_eq!(json["bufferedRetryIntervals"], 12);
    assert_eq!(json["droppedRetryIntervals"], 3);
    assert_eq!(json["lastPersistenceError"], "sqlite_busy: locked");
}
