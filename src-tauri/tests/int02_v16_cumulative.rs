use daybit_desktop_lib::db::backup::{
    create_backup, restore_from_backup_core, CompleteDatabaseStateDigest, RealBackupFs,
};
use daybit_desktop_lib::db::migrations::{initialize_database, run_migrations};
use daybit_desktop_lib::db::queries::{
    get_by_id, insert_record, purge_all_user_data, query_records, restore_record, soft_delete,
    update_record, QuerySpec,
};
use daybit_desktop_lib::notifications::{get_capabilities, send_native_notification};
use rusqlite::{params, Connection};
use serde_json::json;
use std::path::PathBuf;
use std::time::Instant;

struct TempDirGuard(PathBuf);
impl TempDirGuard {
    fn new(prefix: &str) -> Self {
        let p = std::env::temp_dir().join(format!(
            "daybit_{}_{}_{}",
            prefix,
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        std::fs::create_dir_all(&p).unwrap();
        Self(p)
    }
    fn path(&self) -> &PathBuf {
        &self.0
    }
}
impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn test_int02_v15_to_v16_migration_report_metadata_and_restore() {
    let dir = TempDirGuard::new("int02_v16");
    let db_path = dir.path().join("daybit_v15_to_v16.db");
    let mut conn = Connection::open(&db_path).unwrap();

    // 1. Initialize to V15 (simulating existing DEV V15 database)
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS _schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, checksum TEXT NOT NULL);",
    )
    .unwrap();
    run_migrations(&mut conn, Some(15)).unwrap();
    let ver15: i64 = conn
        .query_row("SELECT MAX(version) FROM _schema_migrations", [], |r| r.get(0))
        .unwrap();
    assert_eq!(ver15, 15);

    // Seed pre-V16 tracking_settings and a legacy auto-weekly report spanning Jan->Feb
    conn.execute(
        "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, app_tracking_enabled, website_tracking_enabled, created_at, updated_at)
         VALUES ('set-1', 'usr-1', 'dev-1', 'granted', 'granted', 1, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO saved_reports (id, user_id, title, date, type, range, score, focus_seconds, screen_seconds, best_day, summary_note, trend, top_apps, is_archived, is_sample, sync_status, version, created_at, updated_at)
         VALUES ('auto-weekly-2026-01-26', 'usr-1', 'Weekly Summary (2026-01-26 – 2026-02-01)', '2026-01-26 – 2026-02-01', 'Weekly report', 'Weekly', 82.0, 7200, 10800, 'Jan 28 (88%)', 'Legacy V15 auto weekly', '[]', '[]', 0, 0, 'local_only', 1, '2026-01-31T23:00:00Z', '2026-01-31T23:00:00Z')",
        [],
    )
    .unwrap();

    // Create a V15 backup before upgrading to V16
    let backups_dir = dir.path().join("backups");
    std::fs::create_dir_all(&backups_dir).unwrap();
    let v15_backup_path = backups_dir.join("daybit_v15_pre_upgrade.db");
    create_backup(&conn, &v15_backup_path).unwrap();

    // 2. Upgrade V15 -> V16 and verify repeated initialization idempotency
    let ver16 = initialize_database(&mut conn).unwrap();
    assert_eq!(ver16, 16);
    let ver16_repeat = initialize_database(&mut conn).unwrap();
    assert_eq!(ver16_repeat, 16);

    // Verify V16 backfilled legacy auto-weekly report metadata
    let legacy = get_by_id(&conn, "saved_reports", "auto-weekly-2026-01-26")
        .unwrap()
        .expect("legacy auto-weekly row must exist after V16 migration");
    assert_eq!(legacy["reportOrigin"], json!("auto_weekly"));
    assert_eq!(legacy["source"], json!("system"));
    assert_eq!(legacy["periodStart"], json!("2026-01-26"));
    assert_eq!(legacy["periodEnd"], json!("2026-02-01"));
    assert_eq!(legacy["periodEndMonth"], json!("2026-02"));

    // 3. Round-trip insert, update, month query, soft delete, restore on V16 saved_reports
    let manual = insert_record(
        &conn,
        "saved_reports",
        json!({
            "id": "rep-manual-2026-02",
            "userId": "usr-1",
            "title": "Manual Snapshot Feb",
            "date": "Feb 10–16, 2026",
            "type": "Weekly report",
            "range": "Weekly",
            "score": 90.0,
            "focusSeconds": 14400,
            "screenSeconds": 18000,
            "studySeconds": 3600,
            "bestDay": "Tue (95%)",
            "summaryNote": "Manual snapshot",
            "trend": [{"period": "Tue", "score": 95, "focus": 4.0}],
            "topApps": [{"name": "Code.exe", "durationSeconds": 14400, "percent": 100}],
            "source": "manual",
            "reportOrigin": "manual_snapshot",
            "isArchived": true,
            "isSample": false,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-02-16T12:00:00Z",
            "updatedAt": "2026-02-16T12:00:00Z"
        }),
    )
    .unwrap();
    assert_eq!(manual["reportOrigin"], json!("manual_snapshot"));
    assert_eq!(manual["studySeconds"], json!(3600));

    update_record(
        &conn,
        "saved_reports",
        "auto-weekly-2026-01-26",
        json!({
            "studySeconds": 5400,
            "updatedAt": "2026-02-01T10:00:00Z"
        }),
    )
    .unwrap();

    let feb_spec: QuerySpec = serde_json::from_value(json!({
        "filter": { "periodEndMonth": { "eq": "2026-02" } }
    }))
    .unwrap();
    let feb_auto = query_records(&conn, "saved_reports", Some(feb_spec)).unwrap();
    assert_eq!(feb_auto.len(), 1);
    assert_eq!(feb_auto[0]["id"], json!("auto-weekly-2026-01-26"));
    assert_eq!(feb_auto[0]["studySeconds"], json!(5400));

    // Soft delete and restore
    soft_delete(&conn, "saved_reports", "rep-manual-2026-02").unwrap();
    let after_del = query_records(&conn, "saved_reports", None).unwrap();
    assert!(!after_del.iter().any(|r| r["id"] == "rep-manual-2026-02"));
    restore_record(&conn, "saved_reports", "rep-manual-2026-02").unwrap();
    let after_restore = query_records(&conn, "saved_reports", None).unwrap();
    assert!(after_restore.iter().any(|r| r["id"] == "rep-manual-2026-02"));

    // Notification event insert & query
    insert_record(
        &conn,
        "notification_events",
        json!({
            "id": "notif-1",
            "eventKey": "study_goal:2026-02-16",
            "eventType": "study_goal",
            "cycleDate": "2026-02-16",
            "title": "Daily Study Goal Reached",
            "body": "Completed 1h target.",
            "deliveryStatus": "delivered",
            "createdAt": "2026-02-16T12:00:00Z",
            "deliveredAt": "2026-02-16T12:00:01Z"
        }),
    )
    .unwrap();

    // Verify CompleteDatabaseStateDigest captures V16 tables
    let digest = CompleteDatabaseStateDigest::capture(&conn).unwrap();
    assert!(digest.table_digests.contains_key("saved_reports"));
    assert!(digest.table_digests.contains_key("notification_events"));
    assert!(digest.table_digests.contains_key("app_icon_cache"));

    // 4. Restore V15 backup into active V16 connection -> auto-migrates to V16 & preserves consent
    let restore_info =
        restore_from_backup_core(&mut conn, &backups_dir, &v15_backup_path, &RealBackupFs).unwrap();
    assert_eq!(restore_info.schema_version, 15);
    let post_restore_ver: i64 = conn
        .query_row("SELECT MAX(version) FROM _schema_migrations", [], |r| r.get(0))
        .unwrap();
    assert_eq!(post_restore_ver, 16);

    let consent: String = conn
        .query_row(
            "SELECT website_consent FROM tracking_settings WHERE id = 'set-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(consent, "granted");
    let restored_legacy = get_by_id(&conn, "saved_reports", "auto-weekly-2026-01-26")
        .unwrap()
        .unwrap();
    assert_eq!(restored_legacy["periodEndMonth"], json!("2026-02"));

    // Purge cleans notification_events + saved_reports
    let purge_summary = purge_all_user_data(&mut conn).unwrap();
    assert!(purge_summary.saved_reports_deleted >= 1);
}

#[test]
fn test_int02_five_year_sqlite_scale_benchmark() {
    let dir = TempDirGuard::new("int02_5yr");
    let db_path = dir.path().join("daybit_5yr_bench.db");
    let mut conn = Connection::open(&db_path).unwrap();
    initialize_database(&mut conn).unwrap();

    // Seed 5 years (1,825 days * 20 sessions/day = 36,500 activity_sessions) + 260 saved_reports
    let tx = conn.transaction().unwrap();
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO activity_sessions (id, user_id, device_id, source, source_type, app_name, start_time, end_time, duration_seconds, detail_level, classification, category, sync_status, version, created_at, updated_at)
                 VALUES (?1, 'usr-1', 'dev-1', 'desktop_agent', 'app', 'Code.exe', ?2, ?3, 1800, 'detailed', 'Productive', 'Development', 'local_only', 1, ?2, ?3)",
            )
            .unwrap();
        let base_ts = 1_640_995_200_i64; // 2022-01-01T00:00:00Z
        for day in 0..1825_i64 {
            let day_secs = base_ts + day * 86_400;
            for slot in 0..20_i64 {
                let s = day_secs + slot * 1800;
                let e = s + 1800;
                let s_dt = chrono::DateTime::from_timestamp(s, 0).unwrap().to_rfc3339();
                let e_dt = chrono::DateTime::from_timestamp(e, 0).unwrap().to_rfc3339();
                let id = format!("sess-{}-{}", day, slot);
                stmt.execute(params![id, s_dt, e_dt]).unwrap();
            }
        }
        let mut r_stmt = tx
            .prepare(
                "INSERT INTO saved_reports (id, user_id, title, date, type, range, score, focus_seconds, screen_seconds, best_day, summary_note, source, report_origin, period_start, period_end, period_end_month, study_seconds, sync_status, version, created_at, updated_at)
                 VALUES (?1, 'usr-1', ?1, '2026-01-01 – 2026-01-07', 'Weekly report', 'Weekly', 80.0, 3600, 7200, 'Mon', 'Auto', 'system', 'auto_weekly', '2026-01-01', '2026-01-07', ?2, 1800, 'local_only', 1, ?3, ?3)",
            )
            .unwrap();
        for w in 0..260_i64 {
            let yr = 2022 + (w / 52);
            let mo = 1 + ((w % 52) * 12 / 52);
            let month_key = format!("{:04}-{:02}", yr, mo);
            let ts = format!("{:04}-{:02}-15T12:00:00Z", yr, mo);
            r_stmt
                .execute(params![format!("auto-weekly-w{}", w), month_key, ts])
                .unwrap();
        }
    }
    tx.commit().unwrap();

    // Benchmark 1: Full-history unbounded load vs 2-cycle bounded startup query
    let t0 = Instant::now();
    let full_rows = query_records(&conn, "activity_sessions", None).unwrap();
    let full_ms = t0.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(full_rows.len(), 36_500);

    let bounded_spec: QuerySpec = serde_json::from_value(json!({
        "filter": { "endTime": { "gte": "2026-12-28T00:00:00Z" } },
        "orderBy": { "field": "startTime", "direction": "desc" }
    }))
    .unwrap();
    let t1 = Instant::now();
    let bounded_rows = query_records(&conn, "activity_sessions", Some(bounded_spec)).unwrap();
    let bounded_ms = t1.elapsed().as_secs_f64() * 1000.0;
    assert!(bounded_rows.len() <= 200);

    // Benchmark 2: Selected-month saved_reports query vs full saved_reports
    let month_spec: QuerySpec = serde_json::from_value(json!({
        "filter": { "periodEndMonth": { "eq": "2025-06" } }
    }))
    .unwrap();
    let t2 = Instant::now();
    let month_rows = query_records(&conn, "saved_reports", Some(month_spec)).unwrap();
    let month_ms = t2.elapsed().as_secs_f64() * 1000.0;
    assert!(month_rows.len() <= 10);

    let db_bytes = std::fs::metadata(&db_path).unwrap().len();
    println!(
        "INT02_BENCHMARK: full_36500_ms={:.2} bounded_2cycle_rows={} bounded_ms={:.2} month_report_rows={} month_ms={:.2} db_bytes={}",
        full_ms,
        bounded_rows.len(),
        bounded_ms,
        month_rows.len(),
        month_ms,
        db_bytes
    );
    assert!(bounded_ms < full_ms);
}

#[test]
fn test_int02_isolated_windows_toast_attempt() {
    let caps = get_capabilities();
    assert!(caps.supported);
    let res = send_native_notification(
        "Daybit INT-02 Disposable Toast Test",
        "Isolated WinRT Toast delivery verification (no personal data).",
        true,
        None,
    );
    println!(
        "INT02_TOAST_RESULT: supported={} attempted={} delivered={} platform={} detail={:?}",
        res.supported, res.attempted, res.delivered, res.platform, res.detail
    );
    assert!(res.supported);
    assert!(res.attempted);
}
