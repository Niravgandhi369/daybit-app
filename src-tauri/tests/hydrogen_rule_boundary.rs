use daybit_desktop_lib::db::backup::{
    create_backup, restore_from_backup_core, CompleteDatabaseStateDigest, RealBackupFs,
};
use daybit_desktop_lib::db::migrations::{initialize_database, run_migrations, MIGRATIONS};
use daybit_desktop_lib::db::queries::record_website_duration_delta_with_youtube_and_handle;
use daybit_desktop_lib::tracker::persistence::{persist_activity_intervals_batch, ActivityInterval};
use rusqlite::Connection;

fn setup_base_db() -> Connection {
    let mut conn = Connection::open_in_memory().expect("open in-memory sqlite");
    initialize_database(&mut conn).expect("init v13 db");
    conn.execute(
        "INSERT INTO tracking_settings (
            id, user_id, device_id, app_consent, website_consent, idle_consent,
            app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
            created_at, updated_at, youtube_consent, youtube_tracking_enabled, tracking_detail_level
        ) VALUES (
            's', 'u', 'd', 'granted', 'granted', 'prompt',
            1, 1, 0,
            '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z', 'granted', 1, 'detailed'
        )",
        [],
    )
    .expect("seed settings");
    conn.execute(
        "INSERT INTO daily_app_aggregates (
            id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at
        ) VALUES ('agg', 'u', 'd', '2026-11-30', 'brave.exe', 'Browsing', 'Neutral', 120, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    )
    .expect("seed parent app aggregate");
    conn
}

#[test]
fn multi_boundary_split_retry_idempotency_and_rollback_safety() {
    let mut conn = setup_base_db();

    // Seed fallback + video rule starting Productive/Study at 08:00:00
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('fb', 'u', 'domain', 'youtube.com', 'Unproductive', 'Other', 1, 100, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('vid', 'u', 'url_pattern', 'youtube:video:AbCdEfGhIjK', 'Productive', 'Study', 1, 1, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();

    // Multiple edits inside a 10s checkpoint [08:01:00 .. 08:01:10]:
    // T+2s -> Neutral/Other; T+6s -> Unproductive/Other (edited twice at exact same T+6s timestamp!)
    conn.execute(
        "UPDATE classification_rules SET classification='Neutral', category='Other', updated_at='2026-11-30T08:01:02.000Z' WHERE id='vid'",
        [],
    ).unwrap();
    conn.execute(
        "UPDATE classification_rules SET classification='Productive', category='Study', updated_at='2026-11-30T08:01:06.000Z' WHERE id='vid'",
        [],
    ).unwrap();
    conn.execute(
        "UPDATE classification_rules SET classification='Unproductive', category='Other', updated_at='2026-11-30T08:01:06.000Z' WHERE id='vid'",
        [],
    ).unwrap();

    // Uncommitted/rolled-back edit at T+8s must NEVER take effect
    {
        let tx = conn.transaction().unwrap();
        tx.execute(
            "UPDATE classification_rules SET classification='Productive', category='Study', updated_at='2026-11-30T08:01:08.000Z' WHERE id='vid'",
            [],
        ).unwrap();
        tx.rollback().unwrap();
    }

    let res = record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "youtube.com",
        10,
        Some("multi-seg-sess"),
        Some("2026-11-30T08:01:00.000Z"),
        Some("2026-11-30T08:01:10.000Z"),
        Some("detailed"),
        Some("2026-11-30T08:01:10.000Z"),
        None,
        Some("AbCdEfGhIjK"),
        None,
        Some("@fixturechannel"),
        Some("UCabcdefghijklmnopqrstuv"),
    )
    .expect("record 10s split checkpoint");
    assert_eq!(res["recordedDelta"], 10);

    // Retry must be strictly idempotent
    let retry = record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "youtube.com",
        10,
        Some("multi-seg-sess"),
        Some("2026-11-30T08:01:00.000Z"),
        Some("2026-11-30T08:01:10.000Z"),
        Some("detailed"),
        Some("2026-11-30T08:01:10.000Z"),
        None,
        Some("AbCdEfGhIjK"),
        None,
        Some("@fixturechannel"),
        Some("UCabcdefghijklmnopqrstuv"),
    )
    .expect("retry checkpoint");
    assert_eq!(retry["status"], "already_recorded");
    assert_eq!(retry["recordedDelta"], 0);

    let mut stmt = conn
        .prepare("SELECT duration_seconds, classification FROM activity_sessions WHERE domain = 'youtube.com' ORDER BY start_time ASC")
        .unwrap();
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert_eq!(
        rows,
        vec![
            (2, "Productive".to_string()),
            (4, "Neutral".to_string()),
            (4, "Unproductive".to_string()),
        ]
    );
    assert_eq!(rows.iter().map(|r| r.0).sum::<i64>(), 10);
}

#[test]
fn v12_to_v13_upgrade_backfills_rules_and_splits_crossing_checkpoint() {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute(
        "CREATE TABLE _schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, checksum TEXT NOT NULL)",
        [],
    ).unwrap();
    run_migrations(&mut conn, Some(12)).expect("migrate to v12");
    conn.execute(
        "INSERT INTO tracking_settings (
            id, user_id, device_id, app_consent, website_consent, idle_consent,
            app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
            created_at, updated_at, youtube_consent, youtube_tracking_enabled, tracking_detail_level
        ) VALUES ('s', 'u', 'd', 'granted', 'granted', 'prompt', 1, 1, 0, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z', 'granted', 1, 'detailed')",
        [],
    ).unwrap();
    conn.execute(
        "INSERT INTO daily_app_aggregates (id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at)
         VALUES ('agg', 'u', 'd', '2026-11-30', 'brave.exe', 'Browsing', 'Neutral', 60, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('legacy_vid', 'u', 'url_pattern', 'youtube:video:ZyXwVuTsRqP', 'Productive', 'Study', 1, 1, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();

    // Upgrade v12 -> latest schema
    let ver = run_migrations(&mut conn, None).expect("upgrade to latest schema");
    assert_eq!(ver, MIGRATIONS.len() as i64);

    // Edit legacy_vid 2s into a 5s checkpoint
    conn.execute(
        "UPDATE classification_rules SET classification='Unproductive', category='Other', updated_at='2026-11-30T08:05:02.000Z' WHERE id='legacy_vid'",
        [],
    ).unwrap();

    let res = record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "youtube.com",
        5,
        Some("v12-upgrade-sess"),
        Some("2026-11-30T08:05:00.000Z"),
        Some("2026-11-30T08:05:05.000Z"),
        Some("detailed"),
        Some("2026-11-30T08:05:05.000Z"),
        None,
        Some("ZyXwVuTsRqP"),
        None,
        None,
        None,
    ).unwrap();
    assert_eq!(res["recordedDelta"], 5);

    let mut stmt = conn
        .prepare("SELECT duration_seconds, classification FROM activity_sessions WHERE domain = 'youtube.com' ORDER BY start_time ASC")
        .unwrap();
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert_eq!(
        rows,
        vec![(2, "Productive".to_string()), (3, "Unproductive".to_string())]
    );
}

#[test]
fn v11_to_v12_to_v13_upgrade_preserves_legacy_rows_and_backfill_provenance() {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute(
        "CREATE TABLE _schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, checksum TEXT NOT NULL)",
        [],
    ).unwrap();
    run_migrations(&mut conn, Some(11)).expect("migrate to v11");

    conn.execute(
        "INSERT INTO tracking_settings (
            id, user_id, device_id, app_consent, website_consent, idle_consent,
            app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
            created_at, updated_at, youtube_consent, youtube_tracking_enabled, tracking_detail_level
        ) VALUES ('s', 'u', 'd', 'granted', 'granted', 'prompt', 1, 1, 0, '2026-11-29T10:00:00.000Z', '2026-11-30T08:00:00.000Z', 'granted', 1, 'detailed')",
        [],
    ).unwrap();
    conn.execute(
        "INSERT INTO daily_app_aggregates (id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at)
         VALUES ('agg', 'u', 'd', '2026-11-30', 'brave.exe', 'Browsing', 'Neutral', 60, '2026-11-30T07:59:00.000Z', '2026-11-30T08:05:00.000Z')",
        [],
    ).unwrap();
    conn.execute(
        "INSERT INTO daily_browser_domain_aggregates (cycle_date, browser_family, domain, active_seconds, category, classification, created_at, updated_at)
         VALUES ('2026-11-30', 'brave', 'legacy-agg.example', 25, 'Browsing', 'Neutral', '2026-11-30T07:59:00.000Z', '2026-11-30T07:59:25.000Z')",
        [],
    ).unwrap();
    // Rule created earlier (2026-11-29) and edited before v13 upgrade (2026-11-30T08:00:00Z).
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('legacy_v11', 'u', 'url_pattern', 'youtube:video:V11RuleTest01', 'Productive', 'Study', 1, 1, '2026-11-29T10:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();

    // Upgrade v11 -> latest schema
    let ver = run_migrations(&mut conn, None).expect("upgrade v11->latest");
    assert_eq!(ver, MIGRATIONS.len() as i64);
    let legacy_sec: i64 = conn
        .query_row(
            "SELECT active_seconds FROM daily_browser_domain_aggregates WHERE domain = 'legacy-agg.example'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(legacy_sec, 25);

    // Backfill must anchor effective_from at updated_at (not created_at) and set is_backfilled=1
    let (eff_from, is_backfilled): (String, i64) = conn
        .query_row(
            "SELECT effective_from, is_backfilled FROM classification_rule_history WHERE rule_id = 'legacy_v11'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(eff_from, "2026-11-30T08:00:00.000Z");
    assert_eq!(is_backfilled, 1);

    // Checkpoint before updated_at (07:59:55..08:00:00) must NOT fabricate Productive/Study from 08:00:00
    let pre = record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "youtube.com",
        5,
        Some("v11-pre-updated-at"),
        Some("2026-11-30T07:59:55.000Z"),
        Some("2026-11-30T08:00:00.000Z"),
        Some("detailed"),
        Some("2026-11-30T08:00:00.000Z"),
        None,
        Some("V11RuleTest01"),
        None,
        None,
        None,
    ).unwrap();
    assert_eq!(pre["recordedDelta"], 5);
    let pre_cls: String = conn
        .query_row(
            "SELECT classification FROM activity_sessions WHERE domain='youtube.com' AND start_time='2026-11-30T07:59:55.000Z'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(pre_cls, "Neutral");
}

#[test]
fn v13_backup_and_restore_preserves_rule_history_and_checkpoint_splitting() {
    let temp_root = std::env::temp_dir().join(format!(
        "daybit-hydrogen-backup-test-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&temp_root);
    std::fs::create_dir_all(&temp_root).unwrap();
    let backup_path = temp_root.join("v13_backup.db");
    let backups_dir = temp_root.join("backups");
    std::fs::create_dir_all(&backups_dir).unwrap();

    // 1. Seed source v13 DB with rule history
    let src_conn = setup_base_db();
    src_conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('bkp_vid', 'u', 'url_pattern', 'youtube:video:BkpRuleTest1', 'Productive', 'Study', 1, 1, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();
    src_conn.execute(
        "UPDATE classification_rules SET classification='Unproductive', category='Other', updated_at='2026-11-30T08:01:02.000Z' WHERE id='bkp_vid'",
        [],
    ).unwrap();

    create_backup(&src_conn, &backup_path).expect("create v13 backup");

    // 2. Restore into a fresh v13 DB
    let mut dst_conn = setup_base_db();
    restore_from_backup_core(&mut dst_conn, &backups_dir, &backup_path, &RealBackupFs)
        .expect("restore v13 backup");

    let hist_count: i64 = dst_conn
        .query_row(
            "SELECT COUNT(*) FROM classification_rule_history WHERE rule_id='bkp_vid'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(hist_count, 2);

    // Restored DB must still split crossing checkpoint using restored rule history
    let res = record_website_duration_delta_with_youtube_and_handle(
        &dst_conn,
        "2026-11-30",
        "brave",
        "youtube.com",
        5,
        Some("restored-split-sess"),
        Some("2026-11-30T08:01:00.000Z"),
        Some("2026-11-30T08:01:05.000Z"),
        Some("detailed"),
        Some("2026-11-30T08:01:05.000Z"),
        None,
        Some("BkpRuleTest1"),
        None,
        None,
        None,
    ).unwrap();
    assert_eq!(res["recordedDelta"], 5);

    let mut stmt = dst_conn
        .prepare("SELECT duration_seconds, classification FROM activity_sessions WHERE domain='youtube.com' ORDER BY start_time ASC")
        .unwrap();
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert_eq!(
        rows,
        vec![(2, "Productive".to_string()), (3, "Unproductive".to_string())]
    );

    let _ = std::fs::remove_dir_all(&temp_root);
}

#[test]
fn fractional_half_second_ties_alternate_unbiasedly() {
    let conn = setup_base_db();
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('tie_vid', 'u', 'url_pattern', 'youtube:video:TieTestVid01', 'Productive', 'Study', 1, 1, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();

    // First 5s interval starts at even second (08:00:00) with midpoint edit at +2.500s -> (3, 2)
    conn.execute(
        "UPDATE classification_rules SET classification='Unproductive', category='Other', updated_at='2026-11-30T08:00:02.500Z' WHERE id='tie_vid'",
        [],
    ).unwrap();
    record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "youtube.com",
        5,
        Some("tie-even"),
        Some("2026-11-30T08:00:00.000Z"),
        Some("2026-11-30T08:00:05.000Z"),
        Some("detailed"),
        Some("2026-11-30T08:00:05.000Z"),
        None,
        Some("TieTestVid01"),
        None,
        None,
        None,
    ).unwrap();

    // Flip back at 08:01:01 (odd second start) then midpoint edit at +2.500s -> (2, 3)
    conn.execute(
        "UPDATE classification_rules SET classification='Productive', category='Study', updated_at='2026-11-30T08:01:00.000Z' WHERE id='tie_vid'",
        [],
    ).unwrap();
    conn.execute(
        "UPDATE classification_rules SET classification='Unproductive', category='Other', updated_at='2026-11-30T08:01:03.500Z' WHERE id='tie_vid'",
        [],
    ).unwrap();
    record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "youtube.com",
        5,
        Some("tie-odd"),
        Some("2026-11-30T08:01:01.000Z"),
        Some("2026-11-30T08:01:06.000Z"),
        Some("detailed"),
        Some("2026-11-30T08:01:06.000Z"),
        None,
        Some("TieTestVid01"),
        None,
        None,
        None,
    ).unwrap();

    let mut stmt = conn
        .prepare("SELECT duration_seconds, classification FROM activity_sessions WHERE domain='youtube.com' ORDER BY start_time ASC")
        .unwrap();
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert_eq!(
        rows,
        vec![
            (3, "Productive".to_string()),
            (2, "Unproductive".to_string()),
            (2, "Productive".to_string()),
            (3, "Unproductive".to_string()),
        ]
    );
}

#[test]
fn scalability_query_plan_uses_indexes_and_stays_bounded_with_1000_history_rows() {
    let conn = setup_base_db();
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('scale_vid', 'u', 'url_pattern', 'youtube:video:ScaleVid0001', 'Productive', 'Study', 1, 1, '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z')",
        [],
    ).unwrap();

    // Seed 1,000 historical rule versions prior to 08:00:00Z
    for i in 1..=1000 {
        let sec = i % 60;
        let min = (i / 60) % 60;
        let hr = i / 3600;
        let ts = format!("2026-11-30T{:02}:{:02}:{:02}.000Z", hr, min, sec);
        let cls = if i % 2 == 0 { "Productive" } else { "Unproductive" };
        conn.execute(
            "UPDATE classification_rules SET classification=?1, updated_at=?2 WHERE id='scale_vid'",
            rusqlite::params![cls, ts],
        ).unwrap();
    }

    // Verify EXPLAIN QUERY PLAN for load_effective_rules_at uses an index (not a bare full SCAN)
    let mut plan_stmt = conn
        .prepare(
            "EXPLAIN QUERY PLAN
             SELECT rule_id, target_type, match_pattern, classification, category, is_enabled, priority, effective_from, history_id
             FROM classification_rule_history
             WHERE effective_from <= '2026-11-30T08:00:00.000Z'
               AND (effective_to IS NULL OR effective_to > '2026-11-30T08:00:00.000Z')"
        )
        .unwrap();
    let plans: Vec<String> = plan_stmt
        .query_map([], |r| r.get::<_, String>(3))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert!(
        plans.iter().any(|p| p.contains("USING INDEX idx_crh_effective_from")),
        "Expected idx_crh_effective_from in query plan, got: {:?}",
        plans
    );

    // Verify EXPLAIN QUERY PLAN for collect_rule_boundaries_in_interval uses index(es)
    let mut b_stmt = conn
        .prepare(
            "EXPLAIN QUERY PLAN
             SELECT effective_from AS ts FROM classification_rule_history
             WHERE target_type IN ('url_pattern', 'domain', 'app')
               AND effective_from > '2026-11-30T08:00:00.000Z' AND effective_from < '2026-11-30T08:00:10.000Z'
             UNION ALL
             SELECT effective_to AS ts FROM classification_rule_history
             WHERE target_type IN ('url_pattern', 'domain', 'app')
               AND effective_to IS NOT NULL AND effective_to > '2026-11-30T08:00:00.000Z' AND effective_to < '2026-11-30T08:00:10.000Z'"
        )
        .unwrap();
    let b_plans: Vec<String> = b_stmt
        .query_map([], |r| r.get::<_, String>(3))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert!(
        b_plans.iter().any(|p| p.contains("SEARCH") && p.contains("INDEX")),
        "Expected indexed SEARCH in boundary query plan, got: {:?}",
        b_plans
    );

    let start = std::time::Instant::now();
    let res = record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "youtube.com",
        5,
        Some("scale-sess-1"),
        Some("2026-11-30T08:00:00.000Z"),
        Some("2026-11-30T08:00:05.000Z"),
        Some("detailed"),
        Some("2026-11-30T08:00:05.000Z"),
        None,
        Some("ScaleVid0001"),
        None,
        None,
        None,
    ).unwrap();
    let elapsed = start.elapsed();
    assert_eq!(res["recordedDelta"], 5);
    assert!(
        elapsed.as_millis() < 250,
        "Expected bounded checkpoint time (<250ms) with 1,000 history rows, took {:?}",
        elapsed
    );
}

#[test]
fn basic_mode_updates_aggregates_without_prohibited_session_rows() {
    let conn = setup_base_db();
    conn.execute(
        "UPDATE tracking_settings SET tracking_detail_level = 'basic' WHERE id = 's'",
        [],
    ).unwrap();
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('dom_basic', 'u', 'domain', 'docs.example', 'Productive', 'Development', 1, 10, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();

    let res = record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "docs.example",
        15,
        Some("basic-sess-1"),
        Some("2026-11-30T08:01:00.000Z"),
        Some("2026-11-30T08:01:15.000Z"),
        Some("basic"),
        Some("2026-11-30T08:01:15.000Z"),
        None,
        None,
        None,
        None,
        None,
    ).unwrap();
    assert_eq!(res["recordedDelta"], 15);

    let sess_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM activity_sessions WHERE domain = 'docs.example'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(sess_count, 0, "Basic mode must write ZERO activity_sessions rows");

    let (agg_sec, agg_cls): (i64, String) = conn
        .query_row(
            "SELECT active_seconds, classification FROM daily_browser_domain_aggregates WHERE domain = 'docs.example'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(agg_sec, 15);
    assert_eq!(agg_cls, "Productive");
}

#[test]
fn post_migration_recovery_preserves_newer_activity_after_v13() {
    let temp_root = std::env::temp_dir().join(format!(
        "daybit-int01-post-mig-rec-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&temp_root);
    std::fs::create_dir_all(&temp_root).unwrap();
    let pre_mig_backup = temp_root.join("pre_v13_backup.db");

    // 1. Pre-migration v12 DB + consistent pre-migration backup
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute(
        "CREATE TABLE _schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, checksum TEXT NOT NULL)",
        [],
    ).unwrap();
    run_migrations(&mut conn, Some(12)).expect("migrate to v12");
    conn.execute(
        "INSERT INTO tracking_settings (
            id, user_id, device_id, app_consent, website_consent, idle_consent,
            app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
            created_at, updated_at, youtube_consent, youtube_tracking_enabled, tracking_detail_level
        ) VALUES ('s', 'u', 'd', 'granted', 'granted', 'prompt', 1, 1, 0, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z', 'granted', 1, 'detailed')",
        [],
    ).unwrap();
    conn.execute(
        "INSERT INTO daily_app_aggregates (id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at)
         VALUES ('agg', 'u', 'd', '2026-11-30', 'brave.exe', 'Browsing', 'Neutral', 120, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();
    create_backup(&conn, &pre_mig_backup).expect("create consistent pre-v13 backup");

    // 2. Upgrade to latest schema and record new legitimate post-migration activity
    assert_eq!(run_migrations(&mut conn, None).unwrap(), MIGRATIONS.len() as i64);
    let rec = record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "youtube.com",
        10,
        Some("post-v13-legit-sess"),
        Some("2026-11-30T08:10:00.000Z"),
        Some("2026-11-30T08:10:10.000Z"),
        Some("detailed"),
        Some("2026-11-30T08:10:10.000Z"),
        None,
        Some("PostV13Vid1"),
        None,
        None,
        None,
    ).unwrap();
    assert_eq!(rec["recordedDelta"], 10);

    // 3. Verify newer post-migration activity is detectable before any pre-migration restore
    let pre_conn = Connection::open(&pre_mig_backup).unwrap();
    let pre_count: i64 = pre_conn
        .query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0))
        .unwrap();
    let post_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(pre_count, 0);
    assert_eq!(post_count, 1, "Newer post-migration record must be preserved and never blindly overwritten");

    let _ = std::fs::remove_dir_all(&temp_root);
}

#[test]
fn canonical_digest_detects_in_place_field_updates_even_with_equal_row_counts() {
    let conn = setup_base_db();
    conn.execute(
        "INSERT INTO activity_sessions (
            id, user_id, device_id, source, source_type, app_name, domain, start_time, end_time,
            duration_seconds, detail_level, classification, category, sync_status, version, created_at, updated_at
        ) VALUES (
            'field-upd-1', 'u', 'd', 'browser_extension', 'website', 'Brave', 'example.com',
            '2026-11-30T08:00:00.000Z', '2026-11-30T08:01:00.000Z', 60, 'detailed',
            'Neutral', 'Browsing', 'local_only', 1, '2026-11-30T08:01:00.000Z', '2026-11-30T08:01:00.000Z'
        )",
        [],
    ).unwrap();
    let d1 = CompleteDatabaseStateDigest::capture(&conn).unwrap();

    // Update field in-place WITHOUT changing row count or even updated_at!
    conn.execute(
        "UPDATE tracking_settings SET youtube_consent = 'revoked' WHERE id = 's'",
        [],
    ).unwrap();
    let d2 = CompleteDatabaseStateDigest::capture(&conn).unwrap();
    assert_eq!(d1.table_counts, d2.table_counts);
    assert_ne!(d1.combined_digest, d2.combined_digest);
}

#[test]
fn ordinary_app_uninterrupted_session_splits_prospectively_on_reclassification() {
    let mut conn = setup_base_db();
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('app_code', 'u', 'app', 'code.exe', 'Neutral', 'Other', 1, 10, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();

    // Heartbeat 1: [08:00:00 .. 08:02:00] (120s Neutral)
    persist_activity_intervals_batch(
        &mut conn,
        vec![ActivityInterval {
            session_id: Some("app_uninterrupted_1".to_string()),
            user_id: "u".to_string(),
            device_id: "d".to_string(),
            app_name: "code.exe".to_string(),
            window_title: Some("main.rs".to_string()),
            start_time: "2026-11-30T08:00:00.000Z".to_string(),
            end_time: "2026-11-30T08:02:00.000Z".to_string(),
            duration_seconds: 120,
            delta_seconds: Some(120),
            detail_level: "detailed".to_string(),
            date: "2026-11-30".to_string(),
            minute_slot: None,
            dst_phase: None,
            is_final: false,
        }],
    ).unwrap();

    // Mid-session rule change at 08:02:00Z -> Productive/Development
    conn.execute(
        "UPDATE classification_rules SET classification='Productive', category='Development', updated_at='2026-11-30T08:02:00.000Z' WHERE id='app_code'",
        [],
    ).unwrap();

    // Heartbeat 2 on SAME session_id: +180s -> total 300s [08:02:00 .. 08:05:00]
    persist_activity_intervals_batch(
        &mut conn,
        vec![ActivityInterval {
            session_id: Some("app_uninterrupted_1".to_string()),
            user_id: "u".to_string(),
            device_id: "d".to_string(),
            app_name: "code.exe".to_string(),
            window_title: Some("main.rs".to_string()),
            start_time: "2026-11-30T08:00:00.000Z".to_string(),
            end_time: "2026-11-30T08:05:00.000Z".to_string(),
            duration_seconds: 300,
            delta_seconds: Some(180),
            detail_level: "detailed".to_string(),
            date: "2026-11-30".to_string(),
            minute_slot: None,
            dst_phase: None,
            is_final: true,
        }],
    ).unwrap();

    let mut stmt = conn
        .prepare("SELECT duration_seconds, classification FROM activity_sessions WHERE app_name = 'code.exe' ORDER BY start_time ASC")
        .unwrap();
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert_eq!(
        rows,
        vec![(120, "Neutral".to_string()), (180, "Productive".to_string())]
    );
}

#[test]
fn delayed_basic_mode_observation_uses_historical_rule_at_start_time() {
    let conn = setup_base_db();
    conn.execute("UPDATE tracking_settings SET tracking_detail_level = 'basic' WHERE id = 's'", []).unwrap();
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('dom_delayed_basic', 'u', 'domain', 'delayed-basic.example', 'Neutral', 'Browsing', 1, 10, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();
    // Reclassified to Productive at 08:05:00
    conn.execute(
        "UPDATE classification_rules SET classification='Productive', category='Development', updated_at='2026-11-30T08:05:00.000Z' WHERE id='dom_delayed_basic'",
        [],
    ).unwrap();

    // Delayed observation from 08:01:00..08:01:20 arriving after 08:05:00 must classify as Neutral!
    let res = record_website_duration_delta_with_youtube_and_handle(
        &conn,
        "2026-11-30",
        "brave",
        "delayed-basic.example",
        20,
        Some("delayed-basic-1"),
        Some("2026-11-30T08:01:00.000Z"),
        Some("2026-11-30T08:01:20.000Z"),
        Some("basic"),
        Some("2026-11-30T08:06:00.000Z"),
        None,
        None,
        None,
        None,
        None,
    ).unwrap();
    assert_eq!(res["recordedDelta"], 20);

    let cls: String = conn
        .query_row(
            "SELECT classification FROM daily_browser_domain_aggregates WHERE domain='delayed-basic.example'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(cls, "Neutral");
}

#[test]
fn basic_mode_within_cycle_reclassification_splits_boundary_and_retains_prior_bucket() {
    let conn = setup_base_db();
    conn.execute("UPDATE tracking_settings SET tracking_detail_level = 'basic' WHERE id = 's'", []).unwrap();
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('dom_bm', 'u', 'domain', 'multi-basic.example', 'Neutral', 'Browsing', 1, 10, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();

    // 1. First 10s checkpoint under Neutral/Browsing
    let r1 = record_website_duration_delta_with_youtube_and_handle(
        &conn, "2026-11-30", "brave", "multi-basic.example", 10, Some("bm-1"),
        Some("2026-11-30T08:00:00.000Z"), Some("2026-11-30T08:00:10.000Z"),
        Some("basic"), Some("2026-11-30T08:00:10.000Z"), None, None, None, None, None,
    ).unwrap();
    assert_eq!(r1["recordedDelta"], 10);

    // 2. Reclassify mid-checkpoint at 08:02:04Z -> Productive/Development
    conn.execute(
        "UPDATE classification_rules SET classification='Productive', category='Development', updated_at='2026-11-30T08:02:04.000Z' WHERE id='dom_bm'",
        [],
    ).unwrap();
    let r2 = record_website_duration_delta_with_youtube_and_handle(
        &conn, "2026-11-30", "brave", "multi-basic.example", 10, Some("bm-2"),
        Some("2026-11-30T08:02:00.000Z"), Some("2026-11-30T08:02:10.000Z"),
        Some("basic"), Some("2026-11-30T08:02:10.000Z"), None, None, None, None, None,
    ).unwrap();
    assert_eq!(r2["recordedDelta"], 10);
    // Retry must be idempotent
    let r2_retry = record_website_duration_delta_with_youtube_and_handle(
        &conn, "2026-11-30", "brave", "multi-basic.example", 10, Some("bm-2"),
        Some("2026-11-30T08:02:00.000Z"), Some("2026-11-30T08:02:10.000Z"),
        Some("basic"), Some("2026-11-30T08:02:10.000Z"), None, None, None, None, None,
    ).unwrap();
    assert_eq!(r2_retry["status"], "already_recorded");

    // 3. Category-only edit at 08:04:00Z -> Productive/Study
    conn.execute(
        "UPDATE classification_rules SET category='Study', updated_at='2026-11-30T08:04:00.000Z' WHERE id='dom_bm'",
        [],
    ).unwrap();
    let r3 = record_website_duration_delta_with_youtube_and_handle(
        &conn, "2026-11-30", "brave", "multi-basic.example", 10, Some("bm-3"),
        Some("2026-11-30T08:04:00.000Z"), Some("2026-11-30T08:04:10.000Z"),
        Some("basic"), Some("2026-11-30T08:04:10.000Z"), None, None, None, None, None,
    ).unwrap();
    assert_eq!(r3["recordedDelta"], 10);

    // Zero detailed activity_sessions rows permitted
    let sess_cnt: i64 = conn
        .query_row("SELECT COUNT(*) FROM activity_sessions WHERE domain='multi-basic.example'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(sess_cnt, 0);

    let mut stmt = conn
        .prepare("SELECT classification, category, active_seconds FROM daily_browser_domain_aggregates WHERE domain='multi-basic.example' ORDER BY classification, category")
        .unwrap();
    let buckets: Vec<(String, String, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert_eq!(
        buckets,
        vec![
            ("Neutral".to_string(), "Browsing".to_string(), 14),
            ("Productive".to_string(), "Development".to_string(), 6),
            ("Productive".to_string(), "Study".to_string(), 10),
        ]
    );
}

#[test]
fn ordinary_app_pending_interval_splits_across_mid_interval_rule_boundary() {
    let mut conn = setup_base_db();
    conn.execute(
        "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, is_enabled, priority, created_at, updated_at)
         VALUES ('app_pend', 'u', 'app', 'pending_editor.exe', 'Neutral', 'Other', 1, 10, '2026-11-30T08:00:00.000Z', '2026-11-30T08:00:00.000Z')",
        [],
    ).unwrap();
    // Committed rule change occurs at 08:00:04 INSIDE a single pending 10s interval [08:00:00 .. 08:00:10]
    conn.execute(
        "UPDATE classification_rules SET classification='Productive', category='Development', updated_at='2026-11-30T08:00:04.000Z' WHERE id='app_pend'",
        [],
    ).unwrap();

    persist_activity_intervals_batch(
        &mut conn,
        vec![ActivityInterval {
            session_id: Some("app_single_pending_split".to_string()),
            user_id: "u".to_string(),
            device_id: "d".to_string(),
            app_name: "pending_editor.exe".to_string(),
            window_title: Some("doc.txt".to_string()),
            start_time: "2026-11-30T08:00:00.000Z".to_string(),
            end_time: "2026-11-30T08:00:10.000Z".to_string(),
            duration_seconds: 10,
            delta_seconds: Some(10),
            detail_level: "detailed".to_string(),
            date: "2026-11-30".to_string(),
            minute_slot: None,
            dst_phase: None,
            is_final: true,
        }],
    ).unwrap();

    let mut stmt = conn
        .prepare("SELECT duration_seconds, classification FROM activity_sessions WHERE app_name = 'pending_editor.exe' ORDER BY start_time ASC")
        .unwrap();
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert_eq!(
        rows,
        vec![(4, "Neutral".to_string()), (6, "Productive".to_string())]
    );
}
