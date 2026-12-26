use daybit_desktop_lib::db::backup::{
    create_backup, restore_from_backup_core, validate_backup_details, RealBackupFs,
};
use daybit_desktop_lib::db::migrations::initialize_database;
use daybit_desktop_lib::db::safe_shutdown_wal_checkpoint;
use rusqlite::{params, Connection};
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

fn make_temp_dir(prefix: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("{}_{}_{}", prefix, std::process::id(), nanos));
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

fn seed_tracking_settings(conn: &Connection) {
    conn.execute(
        "INSERT OR IGNORE INTO tracking_settings (
            id, user_id, device_id, created_at, updated_at
        ) VALUES ('ts_night', 'u_night', 'd_night', '2026-11-29T00:00:00.000Z', '2026-11-29T00:00:00.000Z')",
        [],
    )
    .expect("seed tracking_settings");
}

fn insert_activity_row(conn: &Connection, id: &str, app_name: &str, start_ts: &str, end_ts: &str, dur: i64) {
    conn.execute(
        "INSERT INTO activity_sessions (
            id, user_id, device_id, source, source_type, app_name,
            start_time, end_time, duration_seconds, detail_level,
            classification, category, sync_status, version, created_at, updated_at, deleted_at
        ) VALUES (?1, 'u_night', 'd_night', 'desktop_agent', 'app', ?2, ?3, ?4, ?5, 'detailed', 'Productive', 'Development', 'local_only', 1, ?3, ?4, NULL)",
        params![id, app_name, start_ts, end_ts, dur],
    )
    .expect("insert activity_session");
}

#[test]
fn night02_real_rust_backup_restore_and_process_interruption() {
    // Subprocess helper mode for real OS kill boundary
    if let Ok(stage_path) = std::env::var("DAYBIT_NIGHT_SUBPROCESS_STAGE") {
        let mut child_conn = Connection::open(
            std::env::var("DAYBIT_NIGHT_SUBPROCESS_DB").expect("subprocess db"),
        )
        .expect("open subprocess db");
        initialize_database(&mut child_conn).expect("init subprocess db");
        insert_activity_row(
            &child_conn,
            "subproc_row_1",
            "SubprocApp",
            "2026-11-29T10:00:00.000Z",
            "2026-11-29T10:15:00.000Z",
            900,
        );
        // Write partial staging file simulating interrupted backup promotion
        fs::write(&stage_path, b"SQLite format 3\0PARTIAL_INTERRUPTED").expect("write stage");
        println!("READY");
        std::thread::sleep(std::time::Duration::from_secs(30));
        return;
    }

    let dir = make_temp_dir("daybit_night02_rust");
    let active_db = dir.join("active.db");
    let backups_dir = dir.join("backups");
    fs::create_dir_all(&backups_dir).unwrap();
    let known_good_backup = backups_dir.join("known_good.db");

    {
        let mut conn = Connection::open(&active_db).unwrap();
        initialize_database(&mut conn).unwrap();
        seed_tracking_settings(&conn);
        insert_activity_row(
            &conn,
            "kg_1",
            "KnownGoodRustApp",
            "2026-11-29T08:00:00.000Z",
            "2026-11-29T08:30:00.000Z",
            1800,
        );
        create_backup(&conn, &known_good_backup).expect("create real known_good backup");
        let val = validate_backup_details(&known_good_backup, &conn).expect("validate known_good");
        assert!(val.is_valid, "known_good backup must validate cleanly");
    }

    // Spawn real child process executing this test binary and kill it mid-staging
    let stage_tmp = backups_dir.join("known_good.db.tmp");
    let sub_db = dir.join("subproc.db");
    let exe = std::env::current_exe().unwrap();
    let mut child = Command::new(exe)
        .arg("night02_real_rust_backup_restore_and_process_interruption")
        .arg("--exact")
        .env("DAYBIT_NIGHT_SUBPROCESS_STAGE", &stage_tmp)
        .env("DAYBIT_NIGHT_SUBPROCESS_DB", &sub_db)
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("spawn child");

    // Wait briefly for child to write staging file then kill abruptly
    let deadline = Instant::now() + std::time::Duration::from_secs(10);
    while !stage_tmp.exists() && Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    assert!(stage_tmp.exists(), "child must create partial stage file");
    let _ = child.kill();
    let _ = child.wait();

    // Verify known_good backup is untouched & valid, then restore into active_db after mutation
    {
        let mut conn = Connection::open(&active_db).unwrap();
        conn.execute("DELETE FROM activity_sessions", []).unwrap();
        let val = validate_backup_details(&known_good_backup, &conn).expect("validate after child kill");
        assert!(val.is_valid, "known_good backup must remain valid after abrupt child termination");

        let info = restore_from_backup_core(&mut conn, &backups_dir, &known_good_backup, &RealBackupFs)
            .expect("restore_from_backup_core must succeed");
        assert!(info.size_bytes > 0);

        let restored_app: String = conn
            .query_row(
                "SELECT app_name FROM activity_sessions WHERE id = 'kg_1'",
                [],
                |r| r.get(0),
            )
            .expect("restored kg_1 must exist");
        assert_eq!(restored_app, "KnownGoodRustApp");
    }

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn night11_real_native_sqlite_three_year_durability() {
    let dir = make_temp_dir("daybit_night11_sqlite_3yr");
    let db_path = dir.join("multiyear_3yr.db");
    let backups_dir = dir.join("backups");
    fs::create_dir_all(&backups_dir).unwrap();
    let backup_path = backups_dir.join("multiyear_3yr_backup.db");

    let days: i64 = 1095; // 3 years
    let per_day: i64 = 15; // 16,425 activity rows + 1,095 idle + 365 study
    let total_activity = days * per_day;

    let mut conn = Connection::open(&db_path).unwrap();
    initialize_database(&mut conn).unwrap();
    seed_tracking_settings(&conn);

    let t_insert = Instant::now();
    {
        let tx = conn.transaction().unwrap();
        {
            let mut stmt_act = tx.prepare(
                "INSERT INTO activity_sessions (
                    id, user_id, device_id, source, source_type, app_name,
                    start_time, end_time, duration_seconds, detail_level,
                    classification, category, sync_status, version, created_at, updated_at, deleted_at
                ) VALUES (?1, 'u_scale', 'd_scale', 'desktop_agent', 'app', ?2, ?3, ?4, 600, 'detailed', 'Productive', 'Development', 'local_only', 1, ?3, ?4, NULL)",
            ).unwrap();
            let mut stmt_idle = tx.prepare(
                "INSERT INTO idle_sessions (
                    id, user_id, device_id, start_time, end_time, duration_seconds,
                    threshold_minutes, status, context, sync_status, version, created_at, updated_at, deleted_at
                ) VALUES (?1, 'u_scale', 'd_scale', ?2, ?3, 300, 5, 'Confirmed', 'Awake idle', 'local_only', 1, ?2, ?3, NULL)",
            ).unwrap();
            let mut stmt_study = tx.prepare(
                "INSERT INTO study_sessions (
                    id, user_id, device_id, source, title, start_time, end_time, duration_seconds,
                    sync_status, version, created_at, updated_at, deleted_at
                ) VALUES (?1, 'u_scale', 'd_scale', 'manual', 'Systems', ?2, ?3, 1800, 'local_only', 1, ?2, ?3, NULL)",
            ).unwrap();

            for d in 0..days {
                let day_ts = format!("2022-01-01T00:00:00.000Z"); // deterministic baseline string
                let _ = day_ts;
                for k in 0..per_day {
                    let id = format!("act_{}_{}", d, k);
                    let app = match k % 3 {
                        0 => "Code.exe",
                        1 => "Brave.exe",
                        _ => "WindowsTerminal.exe",
                    };
                    let ts = format!("2022-01-01T{:02}:{:02}:00.000Z", (k % 24), (d % 60));
                    stmt_act.execute(params![id, app, ts, ts]).unwrap();
                }
                let idle_id = format!("idle_{}", d);
                stmt_idle.execute(params![idle_id, "2022-01-01T12:00:00.000Z", "2022-01-01T12:05:00.000Z"]).unwrap();
                if d % 3 == 0 {
                    let study_id = format!("study_{}", d);
                    stmt_study.execute(params![study_id, "2022-01-01T18:00:00.000Z", "2022-01-01T18:30:00.000Z"]).unwrap();
                }
            }
        }
        tx.commit().unwrap();
    }
    let insert_ms = t_insert.elapsed().as_millis();

    let wal_res = safe_shutdown_wal_checkpoint(&conn).expect("wal checkpoint");
    assert!(!wal_res.busy);

    let t_backup = Instant::now();
    create_backup(&conn, &backup_path).expect("3yr sqlite backup");
    let backup_ms = t_backup.elapsed().as_millis();

    let val = validate_backup_details(&backup_path, &conn).expect("validate 3yr backup");
    assert!(val.is_valid);

    let db_bytes = fs::metadata(&db_path).unwrap().len();
    let backup_bytes = fs::metadata(&backup_path).unwrap().len();

    // Wipe and restore, then verify oldest, midpoint, and newest rows
    conn.execute("DELETE FROM activity_sessions", []).unwrap();
    let t_restore = Instant::now();
    restore_from_backup_core(&mut conn, &backups_dir, &backup_path, &RealBackupFs)
        .expect("restore 3yr backup");
    let restore_ms = t_restore.elapsed().as_millis();

    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, total_activity);

    for check_id in ["act_0_0", "act_547_7", "act_1094_14"] {
        let got: String = conn
            .query_row(
                "SELECT id FROM activity_sessions WHERE id = ?1",
                params![check_id],
                |r| r.get(0),
            )
            .expect("expected boundary record after 3yr restore");
        assert_eq!(got, check_id);
    }

    println!(
        "NIGHT11_SQLITE_3YR records={} dbBytes={} backupBytes={} insertMs={} backupMs={} restoreMs={}",
        total_activity, db_bytes, backup_bytes, insert_ms, backup_ms, restore_ms
    );

    drop(conn);
    let _ = fs::remove_dir_all(&dir);
}
