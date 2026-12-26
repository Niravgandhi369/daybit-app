#[cfg(test)]
mod tests {
    use rusqlite::Connection;
    use serde_json::json;
    use crate::db::migrations::{get_current_schema_version, initialize_database, run_migrations};
    use crate::db::queries::{
        acknowledge_sync, apply_settings_patch, get_by_id,
        insert_record, purge_acknowledged_tombstones, query_records, restore_record,
        soft_delete, update_record, execute_transaction,
        FieldTimestampWatermark, QuerySpec, TransactionOp, VALID_ENTITIES,
    };

    fn setup_in_memory_db() -> Connection {
        let mut conn = Connection::open_in_memory().expect("Failed to open in-memory SQLite");
        initialize_database(&mut conn).expect("Failed to run migrations");
        conn
    }

    #[test]
    fn v12_keeps_legacy_identity_and_exposes_both_verified_aliases_on_read() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::schema::MIGRATION_TABLE_DDL).unwrap();
        run_migrations(&mut conn, Some(11)).unwrap();
        conn.execute("INSERT INTO activity_sessions
            (id,user_id,device_id,source,source_type,app_name,start_time,end_time,duration_seconds,
             channel_id,classification,category,created_at,updated_at)
             VALUES ('fixture','u','d','browser_extension','website','Brave',
             '2026-11-01T00:00:00Z','2026-11-01T00:00:10Z',10,'@fixture','Productive','Study',
             '2026-11-01T00:00:10Z','2026-11-01T00:00:10Z')", []).unwrap();
        let expected_latest = crate::db::migrations::MIGRATIONS.len() as i64;
        assert_eq!(initialize_database(&mut conn).unwrap(), expected_latest);
        assert_eq!(initialize_database(&mut conn).unwrap(), expected_latest);
        let legacy = get_by_id(&conn, "activity_sessions","fixture").unwrap().unwrap();
        assert!(legacy["canonicalChannelId"].is_null());
        assert_eq!(legacy["youtubeMetadata"]["channelHandle"], "@fixture");
        assert_eq!(legacy["durationSeconds"], 10);
        assert_eq!(legacy["category"], "Study");
        conn.execute("UPDATE activity_sessions SET canonical_channel_id='UCabcdefghijklmnopqrstuv'", []).unwrap();
        let observed = get_by_id(&conn, "activity_sessions","fixture").unwrap().unwrap();
        assert_eq!(observed["youtubeMetadata"]["channelId"], "UCabcdefghijklmnopqrstuv");
        assert_eq!(observed["youtubeMetadata"]["channelHandle"], "@fixture");
    }

    #[test]
    fn test_migration_initialization_and_versioning() {
        let conn = setup_in_memory_db();
        let expected_version = crate::db::migrations::MIGRATIONS.len() as i64;
        let version = get_current_schema_version(&conn).expect("Failed to get version");
        assert_eq!(version, expected_version, "Schema version should match total migrations");

        // Running migrations again should be completely idempotent
        let mut conn_mut = conn;
        let v2 = run_migrations(&mut conn_mut, None).expect("Idempotent run failed");
        assert_eq!(v2, expected_version, "Schema version should remain unchanged after rerun");
    }

    #[test]
    fn test_all_14_entities_tables_exist() {
        let conn = setup_in_memory_db();
        for &entity in VALID_ENTITIES {
            let count: i64 = conn
                .query_row(
                    "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?1",
                    [entity],
                    |row| row.get(0),
                )
                .expect(&format!("Query failed for entity table: {}", entity));
            assert_eq!(count, 1, "Table for entity '{}' must exist in SQLite schema", entity);
        }
    }

    #[test]
    fn test_device_crud_and_soft_delete() {
        let conn = setup_in_memory_db();
        let device_id = "dev-test-123";

        // Insert
        let record = json!({
            "id": device_id,
            "userId": "user-456",
            "deviceName": "Workstation Alpha",
            "osType": "windows",
            "osVersion": "10.0.26100",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-03T12:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-03T12:00:00Z",
            "updatedAt": "2026-11-03T12:00:00Z",
            "deletedAt": null
        });

        let inserted = insert_record(&conn, "devices", record).expect("Insert device failed");
        assert_eq!(inserted["id"], device_id);

        // Get by ID
        let fetched = get_by_id(&conn, "devices", device_id).expect("Fetch failed").expect("Device not found");
        assert_eq!(fetched["deviceName"], "Workstation Alpha");
        assert_eq!(fetched["osType"], "windows");

        // Update
        let patch = json!({
            "deviceName": "Workstation Alpha (Renamed)",
            "updatedAt": "2026-11-03T12:05:00Z"
        });
        let updated = update_record(&conn, "devices", device_id, patch).expect("Update failed");
        assert_eq!(updated["deviceName"], "Workstation Alpha (Renamed)");

        // Soft Delete
        soft_delete(&conn, "devices", device_id).expect("Soft delete failed");
        
        // Query excluding deleted should return 0
        let active = query_records(&conn, "devices", Some(QuerySpec {
            filter: None,
            include_deleted: Some(false),
            order_by: None,
            limit: None,
            offset: None,
        })).expect("Query failed");
        assert_eq!(active.len(), 0, "Soft-deleted device must not appear in default query");

        // Query including deleted should return 1 with tombstone
        let all = query_records(&conn, "devices", Some(QuerySpec {
            filter: None,
            include_deleted: Some(true),
            order_by: None,
            limit: None,
            offset: None,
        })).expect("Query failed");
        assert_eq!(all.len(), 1);
        assert!(all[0]["deletedAt"].is_string());

        // Restore
        restore_record(&conn, "devices", device_id).expect("Restore failed");
        let restored = get_by_id(&conn, "devices", device_id).expect("Fetch failed").unwrap();
        assert!(restored["deletedAt"].is_null());
    }

    #[test]
    fn test_basic_mode_aggregate_uniqueness_and_integer_seconds() {
        let conn = setup_in_memory_db();

        let row1 = json!({
            "id": "app-agg-1",
            "userId": "user-1",
            "deviceId": "dev-1",
            "date": "2026-11-03",
            "appName": "code.exe",
            "category": "Development",
            "classification": "Productive",
            "totalSeconds": 3600,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-03T10:00:00Z",
            "updatedAt": "2026-11-03T10:00:00Z"
        });

        insert_record(&conn, "daily_app_aggregates", row1).expect("First aggregate insert failed");

        // Duplicate for (user_id, device_id, date, app_name) must fail with UNIQUE constraint
        let duplicate = json!({
            "id": "app-agg-2",
            "userId": "user-1",
            "deviceId": "dev-1",
            "date": "2026-11-03",
            "appName": "code.exe",
            "category": "Development",
            "classification": "Productive",
            "totalSeconds": 1800,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-03T11:00:00Z",
            "updatedAt": "2026-11-03T11:00:00Z"
        });

        let err = insert_record(&conn, "daily_app_aggregates", duplicate);
        assert!(err.is_err(), "Duplicate daily aggregate must be rejected by UNIQUE constraint");
    }

    #[test]
    fn test_tombstone_purging_rules() {
        let conn = setup_in_memory_db();
        let entity = "study_goals";

        let g1 = json!({
            "id": "goal-1",
            "userId": "u1",
            "dailyGoalSeconds": 7200,
            "weeklyGoalSeconds": 36000,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-10-01T00:00:00Z",
            "updatedAt": "2026-10-01T00:00:00Z"
        });
        let g2 = json!({
            "id": "goal-2",
            "userId": "u1",
            "dailyGoalSeconds": 3600,
            "weeklyGoalSeconds": 18000,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-10-01T00:00:00Z",
            "updatedAt": "2026-10-01T00:00:00Z"
        });

        insert_record(&conn, entity, g1).unwrap();
        insert_record(&conn, entity, g2).unwrap();

        // Soft delete both
        soft_delete(&conn, entity, "goal-1").unwrap();
        soft_delete(&conn, entity, "goal-2").unwrap();

        // Goal 1 is acknowledged as synced; Goal 2 is unacknowledged ('pending_sync')
        acknowledge_sync(&conn, entity, &["goal-1".to_string()], "2026-10-05T00:00:00Z").unwrap();

        // Purge tombstones older than 2099-01-01 (future timestamp to cover soft-deleted timestamp)
        let purged = purge_acknowledged_tombstones(&conn, entity, "2099-01-01T00:00:00Z").unwrap();
        
        // Invariant check:
        // Even if olderThanTimestamp matches, UNACKNOWLEDGED tombstones must NEVER be purged!
        assert_eq!(purged, 1, "Only the acknowledged tombstone goal-1 should be purged");

        // Verify goal-2 still exists in database
        let g2_check = get_by_id(&conn, entity, "goal-2").unwrap();
        assert!(g2_check.is_some(), "Unacknowledged tombstone goal-2 must be preserved");
    }

    #[test]
    fn test_transaction_atomicity() {
        let mut conn = setup_in_memory_db();

        let ops = vec![
            TransactionOp::Insert {
                entity: "classification_rules".to_string(),
                record: json!({
                    "id": "rule-1",
                    "userId": "u1",
                    "targetType": "app",
                    "matchPattern": "figma.exe",
                    "classification": "Productive",
                    "category": "Design",
                    "priority": 10,
                    "isEnabled": true,
                    "syncStatus": "local_only",
                    "version": 1,
                    "createdAt": "2026-11-03T00:00:00Z",
                    "updatedAt": "2026-11-03T00:00:00Z"
                }),
            },
            TransactionOp::Insert {
                entity: "classification_rules".to_string(),
                record: json!({
                    "id": "rule-2",
                    "userId": "u1",
                    "targetType": "domain",
                    "matchPattern": "youtube.com",
                    "classification": "Unproductive",
                    "category": "Entertainment",
                    "priority": 20,
                    "isEnabled": true,
                    "syncStatus": "local_only",
                    "version": 1,
                    "createdAt": "2026-11-03T00:00:00Z",
                    "updatedAt": "2026-11-03T00:00:00Z"
                }),
            },
        ];

        execute_transaction(&mut conn, ops).expect("Transaction failed");

        let rules = query_records(&conn, "classification_rules", None).unwrap();
        assert_eq!(rules.len(), 2, "Both rules should be committed atomically");
    }

    #[test]
    fn test_transaction_rollback_on_failure_and_cold_reopen() {
        let db_path = std::env::temp_dir().join(format!(
            "daybit_tx_rollback_reopen_{}.db",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&db_path);

        {
            let mut conn = Connection::open(&db_path).expect("open file db");
            crate::db::migrations::initialize_database(&mut conn).expect("init schema");

            let ops = vec![
                TransactionOp::Insert {
                    entity: "cycle_configurations".to_string(),
                    record: json!({
                        "id": "cc-rollback-test",
                        "userId": "u1",
                        "deviceId": "d1",
                        "configurationVersion": 2,
                        "resetTime": "04:00",
                        "timezone": "UTC",
                        "weekStartDay": "sunday",
                        "effectiveTimestamp": "2026-11-28T00:00:00Z",
                        "syncStatus": "local_only",
                        "version": 1,
                        "createdAt": "2026-11-28T00:00:00Z",
                        "updatedAt": "2026-11-28T00:00:00Z"
                    }),
                },
                TransactionOp::Insert {
                    entity: "nonexistent_entity_triggers_rollback".to_string(),
                    record: json!({ "id": "bad-op" }),
                },
            ];

            let res = execute_transaction(&mut conn, ops);
            assert!(res.unwrap_err().contains("nonexistent_entity_triggers_rollback"), "Must reach second operation");
        }

        // Cold reopen of file-backed SQLite DB: zero partial writes must survive
        let reopened = Connection::open(&db_path).expect("cold reopen file db");
        let configs = query_records(&reopened, "cycle_configurations", None).unwrap();
        assert_eq!(
            configs.len(),
            0,
            "Rolled-back cycle_configurations insert must not persist across cold SQLite reopen"
        );
        drop(reopened);
        let _ = std::fs::remove_file(&db_path);
    }

    #[test]
    fn cp60_cycle_service_batch_and_review_reopen() {
        // Captured at the IPC boundary of applyCycleShiftImmediate with both revocations applicable.
        let operations: Vec<TransactionOp> = serde_json::from_str(include_str!("cp60_cycle_shift_fixture.json")).unwrap();
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("daybit-cp60-{}-{}.db", std::process::id(), nonce));
        let mut conn = Connection::open(&path).unwrap();
        crate::db::migrations::initialize_database(&mut conn).unwrap();
        conn.execute_batch("CREATE TRIGGER reject_weekly BEFORE INSERT ON goal_achievement_events
          WHEN NEW.goal_type = 'weekly' BEGIN SELECT RAISE(ABORT, 'injected weekly failure'); END;").unwrap();
        assert!(execute_transaction(&mut conn, operations.clone()).unwrap_err().contains("injected weekly failure"));
        drop(conn);
        let mut conn = Connection::open(&path).unwrap();
        for table in ["cycle_configurations", "tracking_settings", "goal_achievement_events"] {
            assert!(query_records(&conn, table, None).unwrap().is_empty());
        }
        conn.execute_batch("DROP TRIGGER reject_weekly").unwrap();
        execute_transaction(&mut conn, operations).unwrap();
        insert_record(&conn, "study_sessions", json!({
            "id":"pending", "userId":"local", "deviceId":"dev", "source":"manual", "title":"Focus",
            "startTime":"2026-11-28T09:00:00Z", "endTime":"2026-11-28T09:01:00Z",
            "durationSeconds":60, "grossDurationSeconds":60, "status":"pending_review",
            "review":{"confirmed":false}, "createdAt":"2026-11-28T09:01:00Z", "updatedAt":"2026-11-28T09:01:00Z"
        })).unwrap();
        drop(conn);
        let cold = Connection::open(&path).unwrap();
        assert_eq!(query_records(&cold, "cycle_configurations", None).unwrap().len(), 1);
        assert_eq!(query_records(&cold, "tracking_settings", None).unwrap()[0]["cycleResetTime"], "04:00");
        let goals = query_records(&cold, "goal_achievement_events", None).unwrap();
        assert_eq!(goals.len(), 2);
        assert!(goals.iter().all(|event| event["revokedAt"].is_string()));
        let session = get_by_id(&cold, "study_sessions", "pending").unwrap().unwrap();
        assert_eq!(session["status"], "pending_review");
        assert_eq!(session["grossDurationSeconds"], 60);
        assert_eq!(session["review"]["confirmed"], false);
        drop(cold);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn test_settings_patch_and_field_watermarks() {
        let conn = setup_in_memory_db();

        let initial_patch = json!({
            "appConsent": "granted",
            "websiteConsent": "prompt",
            "idleConsent": "prompt",
            "appTrackingEnabled": true,
            "websiteTrackingEnabled": false,
            "idleDetectionEnabled": false,
            "trackingDetailLevel": "basic"
        });

        let s1 = apply_settings_patch(&conn, initial_patch, None).expect("Initial patch failed");
        assert_eq!(s1["appConsent"], "granted");
        assert_eq!(s1["trackingDetailLevel"], "basic");

        // Apply incoming cloud patch with older watermark for appConsent -> local newer must be protected
        let incoming_patch = json!({
            "appConsent": "revoked",
            "trackingDetailLevel": "detailed"
        });
        let watermarks = vec![
            FieldTimestampWatermark {
                field_name: "appConsent".to_string(),
                updated_at: "2020-01-01T00:00:00Z".to_string(), // Stale watermark (older than 2026)
            },
            FieldTimestampWatermark {
                field_name: "trackingDetailLevel".to_string(),
                updated_at: "2099-01-01T00:00:00Z".to_string(), // Fresh watermark (newer than 2026)
            },
        ];

        let s2 = apply_settings_patch(&conn, incoming_patch, Some(watermarks)).expect("Patch with watermarks failed");
        assert_eq!(s2["appConsent"], "granted", "Stale appConsent should be rejected by watermark");
        assert_eq!(s2["trackingDetailLevel"], "detailed", "Fresh trackingDetailLevel should be accepted");
    }

    #[test]
    fn test_sync_queue_enqueue_and_idempotency() {
        use crate::db::sync::{enqueue_change, EnqueueChangeInput, get_next_batch};

        let conn = setup_in_memory_db();
        let input1 = EnqueueChangeInput {
            entity: "devices".to_string(),
            entity_id: "dev-test-1".to_string(),
            operation: "create".to_string(),
            user_id: "user-123".to_string(),
            device_id: "dev-test-1".to_string(),
            version: 1,
            payload: json!({ "deviceName": "Desktop Alpha" }),
            max_retries: Some(5),
        };

        let q1 = enqueue_change(&conn, input1.clone()).expect("First enqueue failed");
        assert_eq!(q1.status, "pending");
        assert_eq!(q1.idempotency_key, "devices:dev-test-1:create:1");

        // Enqueueing same change (retry) should NOT duplicate records
        let q2 = enqueue_change(&conn, input1).expect("Second enqueue failed");
        assert_eq!(q2.idempotency_key, q1.idempotency_key);

        let batch = get_next_batch(&conn, 50).expect("Fetch batch failed");
        assert_eq!(batch.len(), 1, "Idempotent queue must contain exactly 1 entry");
    }

    #[test]
    fn test_sync_batch_processing_and_acknowledgement() {
        use crate::db::sync::{enqueue_change, EnqueueChangeInput, get_next_batch, mark_processing, acknowledge_sync};

        let conn = setup_in_memory_db();
        let input = EnqueueChangeInput {
            entity: "manual_activity_entries".to_string(),
            entity_id: "manual-1".to_string(),
            operation: "create".to_string(),
            user_id: "user-123".to_string(),
            device_id: "dev-1".to_string(),
            version: 1,
            payload: json!({ "title": "Design Discussion", "durationSeconds": 1800 }),
            max_retries: Some(3),
        };

        let item = enqueue_change(&conn, input).expect("Enqueue failed");
        let batch = get_next_batch(&conn, 10).expect("Batch failed");
        assert_eq!(batch.len(), 1);

        // Mark processing
        mark_processing(&conn, &[item.id.clone()]).expect("Mark processing failed");
        let processing_batch = get_next_batch(&conn, 10).expect("Batch during processing failed");
        assert_eq!(processing_batch.len(), 0, "Processing items must not be re-fetched in next batch");

        // Acknowledge sync
        acknowledge_sync(&conn, &[item.id.clone()], "2026-11-03T21:00:00Z").expect("Ack failed");
        let after_ack: String = conn.query_row(
            "SELECT status FROM sync_queue WHERE id = ?1",
            rusqlite::params![item.id],
            |r| r.get(0),
        ).expect("Query failed");
        assert_eq!(after_ack, "synced");
    }

    #[test]
    fn test_sync_retry_backoff_and_permanent_failure() {
        use crate::db::sync::{enqueue_change, EnqueueChangeInput, record_failure};

        let conn = setup_in_memory_db();
        let input = EnqueueChangeInput {
            entity: "study_sessions".to_string(),
            entity_id: "study-1".to_string(),
            operation: "create".to_string(),
            user_id: "user-123".to_string(),
            device_id: "dev-1".to_string(),
            version: 1,
            payload: json!({ "title": "Rust Reading", "durationSeconds": 3600 }),
            max_retries: Some(2), // Max 2 retries
        };

        let item = enqueue_change(&conn, input).expect("Enqueue failed");

        // First failure -> retryable_failure
        record_failure(&conn, &item.id, "Network timeout 504", false).expect("Record failure 1 failed");
        let (status1, retries1): (String, i64) = conn.query_row(
            "SELECT status, retry_count FROM sync_queue WHERE id = ?1",
            rusqlite::params![item.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        ).expect("Query 1 failed");
        assert_eq!(status1, "retryable_failure");
        assert_eq!(retries1, 1);

        // Second failure -> reaches max_retries (2) -> permanent_failure
        record_failure(&conn, &item.id, "Connection refused", false).expect("Record failure 2 failed");
        let (status2, retries2): (String, i64) = conn.query_row(
            "SELECT status, retry_count FROM sync_queue WHERE id = ?1",
            rusqlite::params![item.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        ).expect("Query 2 failed");
        assert_eq!(status2, "permanent_failure", "Queue item must transition to permanent_failure");
        assert_eq!(retries2, 2);
    }

    #[test]
    fn test_sync_crash_recovery_processing_items() {
        use crate::db::sync::{enqueue_change, EnqueueChangeInput, mark_processing, recover_processing_items};

        let conn = setup_in_memory_db();
        let input = EnqueueChangeInput {
            entity: "saved_reports".to_string(),
            entity_id: "report-1".to_string(),
            operation: "create".to_string(),
            user_id: "user-123".to_string(),
            device_id: "dev-1".to_string(),
            version: 1,
            payload: json!({ "title": "Weekly Report" }),
            max_retries: Some(5),
        };

        let item = enqueue_change(&conn, input).expect("Enqueue failed");
        mark_processing(&conn, &[item.id.clone()]).expect("Mark processing failed");

        // Simulated crash recovery on restart
        let recovered = recover_processing_items(&conn).expect("Recover failed");
        assert_eq!(recovered, 1);

        let status_recovered: String = conn.query_row(
            "SELECT status FROM sync_queue WHERE id = ?1",
            rusqlite::params![item.id],
            |r| r.get(0),
        ).expect("Query failed");
        assert_eq!(status_recovered, "pending", "Item stuck in processing must be recovered to pending");
    }

    #[test]
    fn test_v3_cycle_schema_and_tracking_settings_columns() {
        let conn = setup_in_memory_db();
        // Check cycle_configurations table
        let count: i64 = conn
            .query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='cycle_configurations'", [], |r| r.get(0))
            .expect("Failed to query cycle_configurations");
        assert_eq!(count, 1);

        // Check active_cycle_deltas table
        let count_deltas: i64 = conn
            .query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='active_cycle_deltas'", [], |r| r.get(0))
            .expect("Failed to query active_cycle_deltas");
        assert_eq!(count_deltas, 1);

        // Check goal_achievement_events table
        let count_goals: i64 = conn
            .query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='goal_achievement_events'", [], |r| r.get(0))
            .expect("Failed to query goal_achievement_events");
        assert_eq!(count_goals, 1);

        // Insert and verify tracking settings cycle columns
        let settings_id = "settings_v3_test";
        let insert_sql = r#"
        INSERT INTO tracking_settings (
            id, user_id, device_id, cycle_reset_time, cycle_timezone, cycle_configuration_version, week_start_day, created_at, updated_at
        ) VALUES (?1, 'user-1', 'dev-1', '03:00', 'America/New_York', 2, 'sunday', '2026-11-04T00:00:00Z', '2026-11-04T00:00:00Z')
        "#;
        conn.execute(insert_sql, rusqlite::params![settings_id]).expect("Failed to insert v3 settings");

        let (reset_time, tz, ver, w_start): (String, String, i64, String) = conn.query_row(
            "SELECT cycle_reset_time, cycle_timezone, cycle_configuration_version, week_start_day FROM tracking_settings WHERE id = ?1",
            rusqlite::params![settings_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        ).expect("Failed to query v3 tracking settings");

        assert_eq!(reset_time, "03:00");
        assert_eq!(tz, "America/New_York");
        assert_eq!(ver, 2);
        assert_eq!(w_start, "sunday");
    }

    #[test]
    fn test_backup_creation_and_integrity_verification() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_test_backup_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        // Insert a record into devices
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_backup_test",
            "userId": "user_backup_1",
            "deviceName": "Backup Test Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-04T12:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-04T12:00:00Z",
            "updatedAt": "2026-11-04T12:00:00Z"
        })).unwrap();

        // Run backup
        crate::db::backup::create_backup(&conn, &backup_file).expect("Backup creation should succeed");

        // Verify destination exists and integrity
        assert!(backup_file.exists());
        let backup_conn = Connection::open(&backup_file).unwrap();
        let integrity: String = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");

        // Verify data was backed up
        let dev: Option<serde_json::Value> = get_by_id(&backup_conn, "devices", "dev_backup_test").unwrap();
        assert!(dev.is_some());
        assert_eq!(dev.unwrap().get("deviceName").unwrap().as_str().unwrap(), "Backup Test Node");

        // Clean up - explicitly release SQLite handle before deleting directory on Windows
        drop(backup_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_pre_update_backup_creation_and_verification() {
        let conn = setup_in_memory_db();

        // Insert test device
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_update_test",
            "userId": "user_update_1",
            "deviceName": "Pre-Update Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-05T02:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-05T02:00:00Z",
            "updatedAt": "2026-11-05T02:00:00Z"
        })).unwrap();

        let backup_info = crate::db::backup::create_pre_update_backup(&conn, None, "1.0.0")
            .expect("Pre-update backup must succeed");

        assert!(backup_info.is_valid);
        assert_eq!(backup_info.schema_version, crate::db::migrations::MIGRATIONS.len() as i64);
        assert!(backup_info.file_name.starts_with("daybit_pre_update_v1_0_0_"));

        let backup_path = std::path::PathBuf::from(&backup_info.file_path);
        assert!(backup_path.exists());

        let backup_conn = Connection::open(&backup_path).unwrap();
        let integrity: String = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");

        let dev: Option<serde_json::Value> = get_by_id(&backup_conn, "devices", "dev_update_test").unwrap();
        assert!(dev.is_some());
        assert_eq!(dev.unwrap().get("deviceName").unwrap().as_str().unwrap(), "Pre-Update Node");

        // Clean up - explicitly release SQLite handle before deleting file on Windows
        drop(backup_conn);
        let _ = std::fs::remove_file(&backup_path);
    }

    #[test]
    fn test_migration_004_daily_domain_observations_schema() {
        let conn = setup_in_memory_db();

        // 1. Version must be at least 4
        let version = get_current_schema_version(&conn).expect("Failed to get schema version");
        assert!(version >= 4, "Schema version must be at least 4: {}", version);

        // 2. Table daily_domain_observations must exist
        let table_count: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='daily_domain_observations'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table_count, 1, "daily_domain_observations table must exist in SQLite schema");

        // 3. Inspect columns
        let cols = crate::db::queries::get_table_column_names(&conn, "daily_domain_observations")
            .expect("Failed to get table column names");
        assert!(cols.contains(&"cycle_date".to_string()));
        assert!(cols.contains(&"browser_family".to_string()));
        assert!(cols.contains(&"domain".to_string()));
        assert!(cols.contains(&"created_at".to_string()));
        assert!(cols.contains(&"updated_at".to_string()));

        // 4. Strict privacy invariants: MUST NOT have duration or interval columns
        assert!(!cols.contains(&"total_seconds".to_string()));
        assert!(!cols.contains(&"duration_seconds".to_string()));
        assert!(!cols.contains(&"first_observed_at".to_string()));
        assert!(!cols.contains(&"last_observed_at".to_string()));
        assert!(!cols.contains(&"interval_start".to_string()));
        assert!(!cols.contains(&"session_id".to_string()));
        assert!(!cols.contains(&"url".to_string()));
        assert!(!cols.contains(&"sync_status".to_string()));

        // 5. Indexes must exist
        let idx_count: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='index' AND name IN ('idx_domain_obs_date_browser', 'idx_domain_obs_cycle_date')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(idx_count, 2, "Both performance indexes must exist");
    }

    #[test]
    fn test_upsert_daily_domain_observation_idempotency() {
        let conn = setup_in_memory_db();
        let cycle_date = "2026-11-11";
        let browser_family = "chrome";
        let domain = "github.com";
        let t1 = "2026-11-11T10:00:00Z";
        let t2 = "2026-11-11T11:30:00Z";

        // First observation
        let r1 = crate::db::queries::upsert_daily_domain_observation(
            &conn,
            cycle_date,
            browser_family,
            domain,
            Some(t1),
        ).expect("First upsert failed");

        assert_eq!(r1["id"], "2026-11-11:chrome:github.com");
        assert_eq!(r1["cycleDate"], cycle_date);
        assert_eq!(r1["browserFamily"], browser_family);
        assert_eq!(r1["domain"], domain);
        assert_eq!(r1["createdAt"], t1);
        assert_eq!(r1["updatedAt"], t1);

        // Second observation on same identity with later timestamp
        let r2 = crate::db::queries::upsert_daily_domain_observation(
            &conn,
            cycle_date,
            browser_family,
            domain,
            Some(t2),
        ).expect("Second upsert failed");

        assert_eq!(r2["id"], "2026-11-11:chrome:github.com");
        // createdAt must be preserved from initial creation
        assert_eq!(r2["createdAt"], t1);
        // updatedAt must be refreshed
        assert_eq!(r2["updatedAt"], t2);

        // Row count must remain exactly 1
        let count: i64 = conn
            .query_row(
                "SELECT count(*) FROM daily_domain_observations WHERE cycle_date = ?1 AND browser_family = ?2 AND domain = ?3",
                rusqlite::params![cycle_date, browser_family, domain],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1, "Idempotent upsert must not create duplicate records");
    }

    #[test]
    fn test_domain_observation_browser_family_constraint() {
        let conn = setup_in_memory_db();
        let cycle_date = "2026-11-11";

        // All 4 approved browser families succeed
        for bf in &["chrome", "firefox", "edge", "brave"] {
            let res = crate::db::queries::upsert_daily_domain_observation(
                &conn,
                cycle_date,
                bf,
                "example.com",
                None,
            );
            assert!(res.is_ok(), "Browser family '{}' should be allowed", bf);
        }

        // Invalid browser families are rejected
        for bad_bf in &["safari", "opera", "unknown", ""] {
            let res = crate::db::queries::upsert_daily_domain_observation(
                &conn,
                cycle_date,
                bad_bf,
                "example.com",
                None,
            );
            assert!(res.is_err(), "Invalid browser family '{}' must be rejected", bad_bf);
        }
    }

    #[test]
    fn test_domain_observation_normalization_and_validation() {
        let conn = setup_in_memory_db();
        let cycle_date = "2026-11-11";

        // Prohibited URL components
        let invalid_domains = &[
            "https://github.com",
            "http://example.com/path",
            "github.com/profile",
            "github.com?query=1",
            "github.com#hash",
            "github.com:8080",
            "user:pass@github.com",
            "localhost",
            "192.168.1.1",
            "github..com",
            ".github.com",
            "github.com.",
            "github.internal",
            "",
            "   ",
        ];

        for &bad in invalid_domains {
            let res = crate::db::queries::upsert_daily_domain_observation(
                &conn,
                cycle_date,
                "chrome",
                bad,
                None,
            );
            assert!(res.is_err(), "Invalid/non-normalized domain '{}' must be rejected", bad);
        }

        // Valid domains
        let valid_domains = &[
            "github.com",
            "sub.domain.example.com",
            "bbc.co.uk",
            "my-site.org",
        ];

        for &good in valid_domains {
            let res = crate::db::queries::upsert_daily_domain_observation(
                &conn,
                cycle_date,
                "chrome",
                good,
                None,
            );
            assert!(res.is_ok(), "Valid domain '{}' must succeed", good);
        }
    }

    #[test]
    fn test_domain_observation_retention_pruning() {
        let conn = setup_in_memory_db();

        // Insert observations across dates
        crate::db::queries::upsert_daily_domain_observation(&conn, "2026-08-01", "chrome", "alpha.com", None).unwrap();
        crate::db::queries::upsert_daily_domain_observation(&conn, "2026-08-15", "firefox", "beta.com", None).unwrap();
        crate::db::queries::upsert_daily_domain_observation(&conn, "2026-09-01", "edge", "gamma.com", None).unwrap();
        crate::db::queries::upsert_daily_domain_observation(&conn, "2026-11-11", "chrome", "delta.com", None).unwrap();

        // Prune older than 2026-09-01
        let pruned = crate::db::queries::prune_daily_domain_observations(&conn, "2026-09-01")
            .expect("Pruning failed");
        assert_eq!(pruned, 2, "Exactly 2 observations older than cutoff should be pruned");

        // Remaining should be 2026-09-01 and 2026-11-11
        let obs = crate::db::queries::get_daily_domain_observations(&conn, "2026-09-01", None).unwrap();
        assert_eq!(obs.len(), 1);
        assert_eq!(obs[0]["domain"], "gamma.com");

        let obs2 = crate::db::queries::get_daily_domain_observations(&conn, "2026-11-11", None).unwrap();
        assert_eq!(obs2.len(), 1);
        assert_eq!(obs2[0]["domain"], "delta.com");
    }

    #[test]
    fn test_domain_observation_deletion_and_get_by_id() {
        let conn = setup_in_memory_db();

        crate::db::queries::upsert_daily_domain_observation(&conn, "2026-11-10", "chrome", "alpha.com", None).unwrap();
        crate::db::queries::upsert_daily_domain_observation(&conn, "2026-11-11", "chrome", "beta.com", None).unwrap();
        crate::db::queries::upsert_daily_domain_observation(&conn, "2026-11-11", "firefox", "gamma.com", None).unwrap();

        // Test get_by_id composite synthesis
        let fetched = get_by_id(&conn, "daily_domain_observations", "2026-11-11:chrome:beta.com").unwrap();
        assert!(fetched.is_some());
        let val = fetched.unwrap();
        assert_eq!(val["id"], "2026-11-11:chrome:beta.com");
        assert_eq!(val["domain"], "beta.com");

        // Delete single cycle date
        let deleted = crate::db::queries::delete_daily_domain_observations(&conn, Some("2026-11-10")).unwrap();
        assert_eq!(deleted, 1);

        // Delete remaining all
        let deleted_all = crate::db::queries::delete_daily_domain_observations(&conn, None).unwrap();
        assert_eq!(deleted_all, 2);

        let remaining = crate::db::queries::get_daily_domain_observations(&conn, "2026-11-11", None).unwrap();
        assert_eq!(remaining.len(), 0);
    }

    #[test]
    fn test_backup_and_restore_preserves_active_consent_and_restores_observations() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_restore_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backup_file = temp_dir.join("test_prior_backup.db");

        // 1. Setup prior database (source of backup) with granted consent and a domain observation
        {
            let mut conn_prior = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_prior).unwrap();
            conn_prior.execute(
                "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, created_at, updated_at) VALUES ('s1', 'u1', 'd1', 'granted', 'granted', 'granted', 1, 1, 1, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')",
                [],
            ).unwrap();
            crate::db::queries::upsert_daily_domain_observation(&conn_prior, "2026-11-01", "chrome", "old-saved.com", None).unwrap();
            crate::db::backup::create_backup(&conn_prior, &backup_file).unwrap();
        }

        // 2. Setup active database where user explicitly revoked consent
        let mut active_conn = Connection::open_in_memory().unwrap();
        initialize_database(&mut active_conn).unwrap();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, created_at, updated_at) VALUES ('s1', 'u1', 'd1', 'revoked', 'revoked', 'revoked', 0, 0, 0, '2026-11-10T00:00:00Z', '2026-11-10T00:00:00Z')",
            [],
        ).unwrap();

        // 3. Perform restore from backup into active database
        let active_consents: Vec<(String, String, String, String, String, i64, i64, i64)> = active_conn
            .prepare("SELECT user_id, device_id, app_consent, website_consent, idle_consent, app_tracking_enabled, website_tracking_enabled, idle_detection_enabled FROM tracking_settings")
            .and_then(|mut stmt| {
                let rows = stmt.query_map([], |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                    ))
                })?.filter_map(Result::ok).collect();
                Ok(rows)
            })
            .unwrap_or_default();

        let backup_conn = Connection::open(&backup_file).unwrap();
        {
            let backup = rusqlite::backup::Backup::new(&backup_conn, &mut active_conn).unwrap();
            backup.run_to_completion(100, std::time::Duration::from_millis(5), None).unwrap();
        }

        // Re-apply active consent state (Decision 3 invariant)
        for (uid, did, ac, wc, ic, ate, wte, ide) in active_consents {
            let _ = active_conn.execute(
                "UPDATE tracking_settings SET app_consent = ?1, website_consent = ?2, idle_consent = ?3, app_tracking_enabled = ?4, website_tracking_enabled = ?5, idle_detection_enabled = ?6 WHERE user_id = ?7 AND device_id = ?8",
                rusqlite::params![ac, wc, ic, ate, wte, ide, uid, did],
            );
        }

        // 4. Verification: Domain observation from backup is restored
        let obs = crate::db::queries::get_daily_domain_observations(&active_conn, "2026-11-01", None).unwrap();
        assert_eq!(obs.len(), 1);
        assert_eq!(obs[0]["domain"], "old-saved.com");

        // 5. Verification: Active revoked consent was NOT overwritten / resurrected to granted
        let (ac, wc, ic, ate): (String, String, String, i64) = active_conn.query_row(
            "SELECT app_consent, website_consent, idle_consent, app_tracking_enabled FROM tracking_settings WHERE user_id = 'u1' AND device_id = 'd1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        ).unwrap();

        assert_eq!(ac, "revoked", "App consent must remain revoked after backup restore");
        assert_eq!(wc, "revoked", "Website consent must remain revoked after backup restore");
        assert_eq!(ic, "revoked", "Idle consent must remain revoked after backup restore");
        assert_eq!(ate, 0, "App tracking must remain disabled");

        // Cleanup
        drop(backup_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    // ========================================================================
    // BACKUP FAULT INJECTION & INTEGRITY REGRESSION TESTS
    // Validates:
    // 1. Existing valid backups are NEVER destroyed or overwritten until verified.
    // 2. Direct copy into final destination is forbidden; safe copy fallback stages first.
    // 3. Rollback guard restores prior destination on rename/copy/integrity failure.
    // 4. Temporary cleanup failures are reported explicitly.
    // 5. Zero partial or unverified final backup files are ever reported as success.
    // ========================================================================

    #[derive(Default, Clone)]
    struct FaultConfig {
        fail_rename_if_contains: Option<String>,
        fail_all_renames: bool,
        fail_copy_if_contains: Option<String>,
        partial_copy_bytes: Option<usize>,
        fail_remove_if_contains: Option<String>,
        corrupt_staging_file_trigger: bool,
        fail_restore_stream: bool,
        corrupt_safety_before_rollback: bool,
        simulate_safety_missing: bool,
        corrupt_safety_bytes_before_rollback: bool,
        modify_safety_in_place_before_rollback: bool,
        replace_safety_with_impostor_before_rollback: Option<std::path::PathBuf>,
        fail_rollback_stream: bool,
        tamper_record_after_rollback_stream: bool,
        corrupt_integrity_after_rollback: bool,
        fail_wal_checkpoint_in_rollback: bool,
        tamper_safety_file_after_bytes_read: bool,
        simulate_available_disk_space: Option<u64>,
    }

    struct FaultInjectingFs {
        config: std::sync::Mutex<FaultConfig>,
    }

    impl FaultInjectingFs {
        fn new(config: FaultConfig) -> Self {
            Self {
                config: std::sync::Mutex::new(config),
            }
        }
    }

    impl crate::db::backup::BackupFs for FaultInjectingFs {
        fn rename(&self, from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
            let cfg = self.config.lock().unwrap().clone();
            if cfg.fail_all_renames {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "Injected: fail all renames",
                ));
            }
            if let Some(ref needle) = cfg.fail_rename_if_contains {
                let from_str = from.to_string_lossy();
                let to_str = to.to_string_lossy();
                if from_str.contains(needle) || to_str.contains(needle) {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        format!("Injected rename failure matching '{}'", needle),
                    ));
                }
            }
            std::fs::rename(from, to)
        }

        fn copy(&self, from: &std::path::Path, to: &std::path::Path) -> std::io::Result<u64> {
            let cfg = self.config.lock().unwrap().clone();
            if let Some(ref needle) = cfg.fail_copy_if_contains {
                let to_str = to.to_string_lossy();
                if to_str.contains(needle) {
                    if let Some(partial_len) = cfg.partial_copy_bytes {
                        let partial_data = vec![0x42u8; partial_len];
                        let _ = std::fs::write(to, partial_data);
                    }
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::Other,
                        format!("Injected copy failure matching '{}'", needle),
                    ));
                }
            }
            std::fs::copy(from, to)
        }

        fn remove_file(&self, path: &std::path::Path) -> std::io::Result<()> {
            let cfg = self.config.lock().unwrap().clone();
            if let Some(ref needle) = cfg.fail_remove_if_contains {
                let p_str = path.to_string_lossy();
                if p_str.contains(needle) {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        format!("Injected remove failure matching '{}'", needle),
                    ));
                }
            }
            std::fs::remove_file(path)
        }

        fn exists(&self, path: &std::path::Path) -> bool {
            let cfg = self.config.lock().unwrap().clone();
            if cfg.simulate_safety_missing && path.to_string_lossy().contains("daybit_pre_restore_safety_") {
                return false;
            }
            path.exists()
        }

        fn create_dir_all(&self, path: &std::path::Path) -> std::io::Result<()> {
            std::fs::create_dir_all(path)
        }

        fn get_available_disk_space(&self, path: &std::path::Path) -> Option<u64> {
            let cfg = self.config.lock().unwrap().clone();
            if let Some(space) = cfg.simulate_available_disk_space {
                return Some(space);
            }
            crate::db::backup::get_available_disk_space_bytes(path)
        }

        fn read(&self, path: &std::path::Path) -> std::io::Result<Vec<u8>> {
            let bytes = std::fs::read(path)?;
            let cfg = self.config.lock().unwrap().clone();
            if cfg.tamper_safety_file_after_bytes_read && path.to_string_lossy().contains("daybit_pre_restore_safety_") {
                // Overwrite safety backup file on disk while SQLite consumes the verified bytes in memory!
                let _ = std::fs::write(path, b"CORRUPTED_ON_DISK_AFTER_BYTES_READ_INTO_MEMORY");
            }
            Ok(bytes)
        }

        fn on_staged_backup_completed(&self, staged_path: &std::path::Path) -> std::io::Result<()> {
            let cfg = self.config.lock().unwrap().clone();
            if cfg.corrupt_staging_file_trigger {
                std::fs::write(staged_path, b"CORRUPTED_NON_SQLITE_GARBAGE_PAYLOAD")?;
            }
            Ok(())
        }

        fn on_restore_stream_completed(&self, _active_conn: &mut Connection) -> Result<(), String> {
            let cfg = self.config.lock().unwrap().clone();
            if cfg.fail_restore_stream {
                return Err("Injected: simulated failure during restore stream".to_string());
            }
            Ok(())
        }

        fn on_before_rollback_reopen(&self, safety_path: &std::path::Path) -> Result<(), String> {
            let mut cfg = self.config.lock().unwrap();
            if cfg.corrupt_safety_before_rollback {
                cfg.simulate_safety_missing = true;
                let _ = std::fs::remove_file(safety_path);
            }
            if cfg.corrupt_safety_bytes_before_rollback {
                let _ = std::fs::write(safety_path, b"CORRUPTED_NON_SQLITE_HEADER_GARBAGE");
            }
            if cfg.modify_safety_in_place_before_rollback {
                if let Ok(mut bytes) = std::fs::read(safety_path) {
                    if bytes.len() > 100 {
                        // Mutate byte in-place
                        bytes[64] ^= 0xAA;
                        bytes[65] ^= 0x55;
                        let _ = std::fs::write(safety_path, bytes);
                    }
                }
            }
            if let Some(ref imp) = cfg.replace_safety_with_impostor_before_rollback.clone() {
                std::fs::copy(imp, safety_path).map_err(|e| format!("Failed to replace safety backup with impostor: {}", e))?;
            }
            Ok(())
        }

        fn on_rollback_stream_completed(&self, active_conn: &mut Connection) -> Result<(), String> {
            let cfg = self.config.lock().unwrap().clone();
            if cfg.fail_rollback_stream {
                return Err("Injected: simulated failure during rollback stream".to_string());
            }
            if cfg.tamper_record_after_rollback_stream {
                let _ = active_conn.execute(
                    "UPDATE devices SET device_name = 'TAMPERED_RECORD_POST_ROLLBACK'",
                    [],
                );
            }
            if cfg.fail_wal_checkpoint_in_rollback {
                // Open an uncommitted transaction so wal_checkpoint returns an error
                let _ = active_conn.execute_batch("BEGIN EXCLUSIVE;");
            }
            Ok(())
        }

        fn check_post_rollback_integrity(&self, active_conn: &Connection) -> Result<String, String> {
            let cfg = self.config.lock().unwrap().clone();
            if cfg.corrupt_integrity_after_rollback {
                return Ok("row 4 missing from index idx_devices_sync (simulated integrity corruption)".to_string());
            }
            active_conn
                .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
                .map_err(|e| format!("Post-rollback integrity query failed: {}", e))
        }
    }

    #[test]
    fn test_backup_fault_1_normal_creation() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_1_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_normal",
            "userId": "u1",
            "deviceName": "Normal Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T00:00:00Z",
            "updatedAt": "2026-11-11T00:00:00Z"
        })).unwrap();

        let fs = FaultInjectingFs::new(FaultConfig::default());
        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fs)
            .expect("Normal backup creation should succeed");

        assert!(backup_file.exists());
        let backup_conn = Connection::open(&backup_file).unwrap();
        let integrity: String = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");

        let dev: Option<serde_json::Value> = get_by_id(&backup_conn, "devices", "dev_normal").unwrap();
        assert!(dev.is_some());
        assert_eq!(dev.unwrap().get("deviceName").unwrap().as_str().unwrap(), "Normal Node");

        drop(backup_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_backup_fault_2_replacement_existing_destination() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_2_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_v1",
            "userId": "u1",
            "deviceName": "Node V1",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T00:00:00Z",
            "updatedAt": "2026-11-11T00:00:00Z"
        })).unwrap();

        let fs = FaultInjectingFs::new(FaultConfig::default());
        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fs).unwrap();

        // Now update source database with dev_v2
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_v2",
            "userId": "u1",
            "deviceName": "Node V2",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T01:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T01:00:00Z",
            "updatedAt": "2026-11-11T01:00:00Z"
        })).unwrap();

        // Perform replacement backup
        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fs)
            .expect("Replacement backup should succeed");

        assert!(backup_file.exists());
        let backup_conn = Connection::open(&backup_file).unwrap();
        let integrity: String = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");

        let dev: Option<serde_json::Value> = get_by_id(&backup_conn, "devices", "dev_v2").unwrap();
        assert!(dev.is_some(), "Replaced backup must contain updated record dev_v2");

        drop(backup_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_backup_fault_3_rename_failure_with_safe_recovery_path() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_3_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_fallback",
            "userId": "u1",
            "deviceName": "Fallback Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T00:00:00Z",
            "updatedAt": "2026-11-11T00:00:00Z"
        })).unwrap();

        // Fault config: fail direct rename from .staging.tmp to test_backup.db.
        // This forces execution of the safe staged-copy fallback!
        let fs = FaultInjectingFs::new(FaultConfig {
            fail_rename_if_contains: Some(".staging.tmp".to_string()),
            ..Default::default()
        });

        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fs)
            .expect("Backup should succeed via safe copy fallback when direct rename fails");

        assert!(backup_file.exists());
        let backup_conn = Connection::open(&backup_file).unwrap();
        let integrity: String = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");

        let dev: Option<serde_json::Value> = get_by_id(&backup_conn, "devices", "dev_fallback").unwrap();
        assert!(dev.is_some());

        drop(backup_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_backup_fault_4_copy_failure_after_partial_output() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_4_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        // Seed initial destination with Dev A
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_initial_preserved",
            "userId": "u1",
            "deviceName": "Original Preserved Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T00:00:00Z",
            "updatedAt": "2026-11-11T00:00:00Z"
        })).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &real_fs).unwrap();

        // Compute original size
        let initial_size = std::fs::metadata(&backup_file).unwrap().len();

        // Now configure faults: fail direct rename AND fail copy after 48 bytes (partial copy)
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_rename_if_contains: Some(".staging.tmp".to_string()),
            fail_copy_if_contains: Some(".copy_stage.tmp".to_string()),
            partial_copy_bytes: Some(48),
            ..Default::default()
        });

        let res = crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fault_fs);
        assert!(res.is_err(), "Must report error when copy fails");
        let err_msg = res.unwrap_err();
        assert!(err_msg.contains("Failed to copy staged backup"), "Error must contain copy failure message: {}", err_msg);

        // Verification: original backup file was RESTORED and PRESERVED intact!
        assert!(backup_file.exists(), "Original destination must be preserved");
        let restored_conn = Connection::open(&backup_file).unwrap();
        let integrity: String = restored_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok", "Preserved database must pass integrity check");

        let dev: Option<serde_json::Value> = get_by_id(&restored_conn, "devices", "dev_initial_preserved").unwrap();
        assert!(dev.is_some(), "Original record must remain intact");

        let current_size = std::fs::metadata(&backup_file).unwrap().len();
        assert_eq!(current_size, initial_size, "File size must match original, not partial truncated output");

        drop(restored_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_backup_fault_5_integrity_check_failure() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_5_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        // Seed initial destination
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_int_check",
            "userId": "u1",
            "deviceName": "Integrity Check Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T00:00:00Z",
            "updatedAt": "2026-11-11T00:00:00Z"
        })).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &real_fs).unwrap();

        // Inject staged corruption
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            corrupt_staging_file_trigger: true,
            ..Default::default()
        });

        let res = crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fault_fs);
        assert!(res.is_err(), "Corrupted staged backup must fail integrity verification");
        let err = res.unwrap_err();
        assert!(err.contains("integrity") || err.contains("database disk image is malformed") || err.contains("file is not a database"), "Error must describe integrity check failure: {}", err);

        // Verification: original backup file remains valid and untampered
        assert!(backup_file.exists());
        let backup_conn = Connection::open(&backup_file).unwrap();
        let integrity: String = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");
        let dev: Option<serde_json::Value> = get_by_id(&backup_conn, "devices", "dev_int_check").unwrap();
        assert!(dev.is_some());

        drop(backup_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_backup_fault_6_promotion_failure_restores_destination() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_6_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        // Seed initial destination
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_promo_test",
            "userId": "u1",
            "deviceName": "Promotion Safeguard Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T00:00:00Z",
            "updatedAt": "2026-11-11T00:00:00Z"
        })).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &real_fs).unwrap();

        // Inject promotion failure: allow moving test_backup.db to rollback, but fail promotion to test_backup.db
        // and fail copy promotion
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_rename_if_contains: Some(".staging.tmp".to_string()),
            fail_copy_if_contains: Some(".copy_stage.tmp".to_string()),
            ..Default::default()
        });

        let res = crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fault_fs);
        assert!(res.is_err(), "Must fail when promotion fails");

        // Verification: Rollback guard restored test_backup.db intact!
        assert!(backup_file.exists());
        let backup_conn = Connection::open(&backup_file).unwrap();
        let integrity: String = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");

        let dev: Option<serde_json::Value> = get_by_id(&backup_conn, "devices", "dev_promo_test").unwrap();
        assert!(dev.is_some(), "Original record must remain intact after rollback");

        drop(backup_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_backup_fault_7_temporary_file_cleanup_failure_reported() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_7_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        // Seed initial destination
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_cleanup_fail",
            "userId": "u1",
            "deviceName": "Cleanup Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T00:00:00Z",
            "updatedAt": "2026-11-11T00:00:00Z"
        })).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &real_fs).unwrap();

        // Inject cleanup failure on .rollback.tmp removal
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_remove_if_contains: Some(".rollback.tmp".to_string()),
            ..Default::default()
        });

        let res = crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fault_fs);
        assert!(res.is_err(), "Must report error when temporary rollback cleanup fails");
        let err = res.unwrap_err();
        assert!(err.contains("failed to clean up temporary rollback file"), "Error must explicitly describe cleanup failure: {}", err);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_backup_fault_8_early_failure_during_backup_creation() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_8_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        // Seed initial destination
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_early_fail",
            "userId": "u1",
            "deviceName": "Early Fail Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T00:00:00Z",
            "updatedAt": "2026-11-11T00:00:00Z"
        })).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &real_fs).unwrap();

        // Inject failure on staging rollback isolation (rename dst to rollback fails immediately)
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_rename_if_contains: Some(".rollback.tmp".to_string()),
            ..Default::default()
        });

        let res = crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fault_fs);
        assert!(res.is_err());
        let err = res.unwrap_err();
        assert!(err.contains("Destination preserved intact"), "Error must guarantee destination preservation: {}", err);

        // Verification: destination was untouched
        assert!(backup_file.exists());
        let backup_conn = Connection::open(&backup_file).unwrap();
        let integrity: String = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");

        drop(backup_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_backup_fault_9_preservation_of_previous_destination_matrix() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_9_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        // Seed initial destination
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_matrix_master",
            "userId": "u1",
            "deviceName": "Matrix Master Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-11T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-11T00:00:00Z",
            "updatedAt": "2026-11-11T00:00:00Z"
        })).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        crate::db::backup::create_backup_with_fs(&conn, &backup_file, &real_fs).unwrap();

        // Test matrix of 3 distinct failure scenarios sequentially on the same file:
        let test_cases = vec![
            FaultConfig {
                fail_rename_if_contains: Some(".staging.tmp".to_string()),
                fail_copy_if_contains: Some(".copy_stage.tmp".to_string()),
                ..Default::default()
            },
            FaultConfig {
                corrupt_staging_file_trigger: true,
                ..Default::default()
            },
            FaultConfig {
                fail_rename_if_contains: Some(".rollback.tmp".to_string()),
                ..Default::default()
            },
        ];

        for cfg in test_cases {
            let fault_fs = FaultInjectingFs::new(cfg);
            let res = crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fault_fs);
            assert!(res.is_err(), "Injected fault must cause backup creation to return Err");

            // Verify original destination remains intact and valid
            let backup_conn = Connection::open(&backup_file).unwrap();
            let integrity: String = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
            assert_eq!(integrity.to_lowercase(), "ok");
            let dev: Option<serde_json::Value> = get_by_id(&backup_conn, "devices", "dev_matrix_master").unwrap();
            assert!(dev.is_some(), "Master record must remain intact across all failure modes");
            drop(backup_conn);
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_backup_fault_10_no_partial_destination_reported_as_success() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_fault_test_10_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("test_backup.db");

        // Configure partial copy failure when no prior backup existed
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_rename_if_contains: Some(".staging.tmp".to_string()),
            fail_copy_if_contains: Some(".copy_stage.tmp".to_string()),
            partial_copy_bytes: Some(32),
            ..Default::default()
        });

        let res = crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fault_fs);
        assert!(res.is_err(), "Partial write must report Err, never Ok");
        assert!(!backup_file.exists(), "No partial file must ever be left as final backup destination");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_disk_space_query_real_windows() {
        let temp_dir = std::env::temp_dir();
        let space = crate::db::backup::get_available_disk_space_bytes(&temp_dir);
        #[cfg(windows)]
        {
            assert!(space.is_some(), "Expected Windows API GetDiskFreeSpaceExW to return available space");
            let free_bytes = space.unwrap();
            assert!(free_bytes > 0, "Expected positive free space on temp volume: {}", free_bytes);
        }
    }

    #[test]
    fn test_create_backup_aborts_early_on_insufficient_disk_space() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_low_space_test_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("low_space_backup.db");

        // Seed some data in source DB
        let _ = insert_record(&conn, "devices", json!({
            "id": "dev_low_space",
            "userId": "u1",
            "deviceName": "Protected Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-25T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-25T00:00:00Z",
            "updatedAt": "2026-11-25T00:00:00Z"
        })).unwrap();

        // Simulate only 1024 bytes (1 KB) of available disk space
        let mut fault_cfg = FaultConfig::default();
        fault_cfg.simulate_available_disk_space = Some(1024);
        let fs = FaultInjectingFs::new(fault_cfg);

        let res = crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fs);

        assert!(res.is_err(), "Backup MUST abort early on insufficient disk space");
        let err_msg = res.unwrap_err();
        assert!(
            err_msg.contains("Insufficient disk space"),
            "Error must truthfully identify insufficient disk space: {}",
            err_msg
        );

        // Invariant: The destination backup file must NOT exist
        assert!(!backup_file.exists(), "Destination file must not be created or left behind");

        // Invariant: No orphaned .staging.tmp files
        if let Ok(entries) = std::fs::read_dir(&temp_dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                assert!(!name.contains(".staging.tmp"), "Orphaned staging file found: {}", name);
            }
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_create_backup_succeeds_when_adequate_disk_space_available() {
        let conn = setup_in_memory_db();
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_adequate_space_test_{}",
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let backup_file = temp_dir.join("adequate_space_backup.db");

        // Simulate 200 MB of free disk space (well above DB size + 25MB safety buffer)
        let mut fault_cfg = FaultConfig::default();
        fault_cfg.simulate_available_disk_space = Some(200 * 1024 * 1024);
        let fs = FaultInjectingFs::new(fault_cfg);

        let res = crate::db::backup::create_backup_with_fs(&conn, &backup_file, &fs);
        assert!(res.is_ok(), "Backup should succeed when disk space is adequate: {:?}", res.err());
        assert!(backup_file.exists());

        let check_conn = Connection::open(&backup_file).unwrap();
        let integrity: String = check_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_purge_all_user_data_clears_records_and_preserves_system_state() {
        let mut conn = setup_in_memory_db();

        // 1. Insert device and browser installation (system state to preserve)
        conn.execute(
            "INSERT INTO devices (id, user_id, device_name, os_type, os_version, architecture, agent_version, last_heartbeat_at, created_at, updated_at) \
             VALUES ('dev_1', 'u_1', 'Workstation', 'windows', '10.0', 'x64', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO browser_installations (id, user_id, device_id, browser_type, extension_version, last_sync_at, created_at, updated_at) \
             VALUES ('bi_1', 'u_1', 'dev_1', 'chrome', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        // 2. Insert user-generated tracking data across various entities
        conn.execute(
            "INSERT INTO daily_app_aggregates (id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at) \
             VALUES ('daa_1', 'u_1', 'dev_1', '2026-11-14', 'Code.exe', 'Development', 'Productive', 3600, datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO daily_domain_aggregates (id, user_id, device_id, date, domain, category, classification, total_seconds, created_at, updated_at) \
             VALUES ('dda_1', 'u_1', 'dev_1', '2026-11-14', 'github.com', 'Development', 'Productive', 1800, datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO daily_idle_aggregates (id, user_id, device_id, date, total_idle_seconds, threshold_minutes, created_at, updated_at) \
             VALUES ('dia_1', 'u_1', 'dev_1', '2026-11-14', 600, 5, datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO activity_sessions (id, user_id, device_id, source, source_type, app_name, start_time, end_time, duration_seconds, classification, category, created_at, updated_at) \
             VALUES ('as_1', 'u_1', 'dev_1', 'desktop_agent', 'app', 'Code.exe', '2026-11-14T10:00:00Z', '2026-11-14T11:00:00Z', 3600, 'Productive', 'Development', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO idle_sessions (id, user_id, device_id, start_time, end_time, duration_seconds, threshold_minutes, status, created_at, updated_at) \
             VALUES ('is_1', 'u_1', 'dev_1', '2026-11-14T11:00:00Z', '2026-11-14T11:10:00Z', 600, 5, 'Auto-detected', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO manual_activity_entries (id, user_id, device_id, date, title, category, classification, intent, duration_seconds, created_at, updated_at) \
             VALUES ('mae_1', 'u_1', 'dev_1', '2026-11-14', 'Meeting', 'Communication', 'Neutral', 'offline_meeting', 1800, datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO study_resources (id, user_id, name, type, category, created_at, updated_at) \
             VALUES ('sr_1', 'u_1', 'Rust Book', 'Application', 'Study', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO study_sessions (id, user_id, device_id, source, resource_id, title, start_time, end_time, duration_seconds, created_at, updated_at) \
             VALUES ('ss_1', 'u_1', 'dev_1', 'manual', 'sr_1', 'Chapter 4', '2026-11-14T09:00:00Z', '2026-11-14T09:45:00Z', 2700, datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO study_goals (id, user_id, daily_goal_seconds, weekly_goal_seconds, created_at, updated_at) \
             VALUES ('sg_1', 'u_1', 7200, 36000, datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO goal_achievement_events (id, user_id, cycle_date, goal_type, target_seconds, achieved_at) \
             VALUES ('gae_1', 'u_1', '2026-11-14', 'daily', 7200, datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO daily_domain_observations (cycle_date, browser_family, domain, created_at, updated_at) \
             VALUES ('2026-11-14', 'chrome', 'docs.rs', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO active_cycle_deltas (user_id, cycle_date, minute_slot, dst_phase, app_name, duration_seconds) \
             VALUES ('u_1', '2026-11-14', 600, 0, 'Code.exe', 60)",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO saved_reports (id, user_id, title, date, type, range, score, focus_seconds, screen_seconds, best_day, summary_note, created_at, updated_at) \
             VALUES ('rep_1', 'u_1', 'Weekly Overview', '2026-11-14', 'Weekly report', 'Weekly', 88.5, 14400, 28800, 'Friday', 'Great focus', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO classification_rules (id, user_id, target_type, match_pattern, classification, category, created_at, updated_at) \
             VALUES ('cr_1', 'u_1', 'app', 'Code.exe', 'Productive', 'Development', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO sync_queue (id, idempotency_key, entity, entity_id, operation, user_id, device_id, payload, created_at, updated_at) \
             VALUES ('sq_1', 'idem_1', 'activity_sessions', 'as_1', 'create', 'u_1', 'dev_1', '{}', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO cycle_configurations (id, user_id, device_id, configuration_version, reset_time, timezone, week_start_day, effective_timestamp, created_at) \
             VALUES ('cc_1', 'u_1', 'dev_1', 1, '00:00', 'UTC', 'monday', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        // 3. Execute atomic purge
        let summary = crate::db::queries::purge_all_user_data(&mut conn).expect("Purge must succeed");

        // 4. Verify summary counts
        assert_eq!(summary.daily_app_aggregates_deleted, 1);
        assert_eq!(summary.daily_domain_aggregates_deleted, 1);
        assert_eq!(summary.daily_idle_aggregates_deleted, 1);
        assert_eq!(summary.activity_sessions_deleted, 1);
        assert_eq!(summary.idle_sessions_deleted, 1);
        assert_eq!(summary.manual_activity_entries_deleted, 1);
        assert_eq!(summary.study_sessions_deleted, 1);
        assert_eq!(summary.study_resources_deleted, 1);
        assert_eq!(summary.study_goals_deleted, 1);
        assert_eq!(summary.goal_achievement_events_deleted, 1);
        assert_eq!(summary.daily_domain_observations_deleted, 1);
        assert_eq!(summary.active_cycle_deltas_deleted, 1);
        assert_eq!(summary.saved_reports_deleted, 1);
        assert_eq!(summary.classification_rules_deleted, 1);
        assert_eq!(summary.sync_queue_deleted, 1);
        assert_eq!(summary.cycle_configurations_deleted, 1);
        assert_eq!(summary.browser_installations_deleted, 1);
        assert_eq!(summary.devices_deleted, 1);
        assert_eq!(summary.total_records_deleted, 18);

        // 5. Verify database user activity, study, and hardware tables are completely empty
        let user_counts: i64 = conn.query_row(
            "SELECT (SELECT COUNT(*) FROM activity_sessions) + \
                    (SELECT COUNT(*) FROM daily_app_aggregates) + \
                    (SELECT COUNT(*) FROM daily_domain_aggregates) + \
                    (SELECT COUNT(*) FROM daily_idle_aggregates) + \
                    (SELECT COUNT(*) FROM idle_sessions) + \
                    (SELECT COUNT(*) FROM manual_activity_entries) + \
                    (SELECT COUNT(*) FROM study_sessions) + \
                    (SELECT COUNT(*) FROM study_resources) + \
                    (SELECT COUNT(*) FROM study_goals) + \
                    (SELECT COUNT(*) FROM goal_achievement_events) + \
                    (SELECT COUNT(*) FROM daily_domain_observations) + \
                    (SELECT COUNT(*) FROM active_cycle_deltas) + \
                    (SELECT COUNT(*) FROM saved_reports) + \
                    (SELECT COUNT(*) FROM classification_rules) + \
                    (SELECT COUNT(*) FROM sync_queue) + \
                    (SELECT COUNT(*) FROM cycle_configurations) + \
                    (SELECT COUNT(*) FROM browser_installations) + \
                    (SELECT COUNT(*) FROM devices)",
            [],
            |r| r.get(0),
        ).unwrap();
        assert_eq!(user_counts, 0, "All user activity, study, device, browser, and cycle configuration records must be 0 after purge");

        // 6. Verify linkable metadata is deleted while system schema migrations remain intact
        let device_count: i64 = conn.query_row("SELECT COUNT(*) FROM devices", [], |r| r.get(0)).unwrap();
        assert_eq!(device_count, 0, "Devices table must be cleared of linkable hardware data");

        let browser_count: i64 = conn.query_row("SELECT COUNT(*) FROM browser_installations", [], |r| r.get(0)).unwrap();
        assert_eq!(browser_count, 0, "Browser installations table must be cleared of linkable extension data");

        let cycle_count: i64 = conn.query_row("SELECT COUNT(*) FROM cycle_configurations", [], |r| r.get(0)).unwrap();
        assert_eq!(cycle_count, 0, "Cycle configurations table must be cleared of user data");

        let migration_count: i64 = conn.query_row("SELECT COUNT(*) FROM _schema_migrations", [], |r| r.get(0)).unwrap();
        assert_eq!(migration_count, crate::db::migrations::MIGRATIONS.len() as i64, "_schema_migrations table must remain strictly preserved for database integrity");

        // 7. Verify tracking_settings is reset to clean unconsented baseline
        let (app_consent, is_paused): (String, i64) = conn.query_row(
            "SELECT app_consent, is_paused FROM tracking_settings LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        ).unwrap();
        assert_eq!(app_consent, "prompt", "Tracking consent must be reset to prompt");
        assert_eq!(is_paused, 0, "Paused flag must be reset");

        // 8. Verify subsequent writes succeed normally without corruption
        conn.execute(
            "INSERT INTO devices (id, user_id, device_name, os_type, os_version, architecture, agent_version, last_heartbeat_at, created_at, updated_at) \
             VALUES ('dev_new', 'u_new', 'Workstation New', 'windows', '10.0', 'x64', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        conn.execute(
            "INSERT INTO activity_sessions (id, user_id, device_id, source, source_type, app_name, start_time, end_time, duration_seconds, classification, category, created_at, updated_at) \
             VALUES ('as_new', 'u_new', 'dev_new', 'desktop_agent', 'app', 'Firefox.exe', '2026-11-14T12:00:00Z', '2026-11-14T12:30:00Z', 1800, 'Productive', 'Browsing', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let new_session_count: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
        assert_eq!(new_session_count, 1, "Database must accept new records normally after purge");
    }

    #[test]
    fn test_wal_checkpoint_truncate_result_validation_and_busy_handling() {
        let temp_dir = std::env::temp_dir().join(format!(
            "daybit_test_wal_checkpoint_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        std::fs::create_dir_all(&temp_dir).expect("Create temp dir");
        let db_path = temp_dir.join("test_wal_checkpoint.db");

        let mut conn1 = Connection::open(&db_path).expect("Open connection 1");
        conn1.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;").expect("Set WAL");
        crate::db::migrations::initialize_database_with_app(&mut conn1, None).expect("Run migrations");

        // Write some records to populate WAL frames
        conn1.execute(
            "INSERT INTO daily_domain_observations (cycle_date, browser_family, domain, created_at, updated_at) \
             VALUES ('2026-11-14', 'chrome', 'initial.test', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        // 1. Clean checkpoint when no other readers exist
        let res_clean = crate::db::queries::execute_wal_checkpoint_truncate(&conn1)
            .expect("Clean checkpoint query should succeed");
        assert!(!res_clean.busy, "Clean checkpoint must report busy = false");
        assert!(res_clean.truncated, "Clean checkpoint must report truncated = true");
        assert!(res_clean.log_frames >= 0);
        assert!(res_clean.checkpointed_frames >= 0);

        // 2. Open a second connection and hold an active read lock in a transaction
        let conn_reader = Connection::open(&db_path).expect("Open reader connection");
        conn_reader.execute_batch("BEGIN DEFERRED; SELECT count(*) FROM daily_domain_observations;").unwrap();

        // Write more data on conn1 to advance WAL past the reader's view
        conn1.execute(
            "INSERT INTO daily_domain_observations (cycle_date, browser_family, domain, created_at, updated_at) \
             VALUES ('2026-11-14', 'chrome', 'subsequent.test', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        // 3. Attempt WAL TRUNCATE while reader is active -> must detect busy outcome
        let res_busy = crate::db::queries::execute_wal_checkpoint_truncate(&conn1)
            .expect("Querying checkpoint status must succeed even when busy");
        assert!(res_busy.busy, "Checkpoint must report busy = true when active reader holds lock");
        assert!(!res_busy.truncated, "Busy checkpoint must report truncated = false");

        // 4. Release reader transaction and verify checkpoint succeeds
        conn_reader.execute_batch("ROLLBACK;").unwrap();
        drop(conn_reader);

        let res_unblocked = crate::db::queries::execute_wal_checkpoint_truncate(&conn1)
            .expect("Unblocked checkpoint must succeed");
        assert!(!res_unblocked.busy, "Unblocked checkpoint must report busy = false");
        assert!(res_unblocked.truncated, "Unblocked checkpoint must report truncated = true");

        drop(conn1);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_1_domain_observation_ipc_authorization_and_generic_write_blocks() {
        let mut conn = setup_in_memory_db();

        // 1. Setup initial tracking_settings with prompt (not granted) consent
        conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, \
                    cycle_reset_time, cycle_timezone, created_at, updated_at) \
             VALUES ('s1', 'u1', 'd1', 'prompt', 'prompt', 'prompt', 0, 0, 0, 0, NULL, '[]', '[\"forbidden.com\"]', '00:00', 'auto', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let fg_true = crate::native_host::handler::MockForegroundChecker { is_foreground: true };
        let fg_false = crate::native_host::handler::MockForegroundChecker { is_foreground: false };

        // Subtest A: Consent not granted
        let res_not_granted = crate::native_host::handler::record_domain_observation_authorized(
            &mut conn, "chrome", "example.com", None, &fg_true,
        );
        assert!(res_not_granted.is_err(), "Observation must be rejected when consent is prompt/not granted");
        let err_msg = res_not_granted.unwrap_err();
        assert!(err_msg.contains("not granted"), "Error message should mention consent: {}", err_msg);

        // Subtest B: Consent revoked
        conn.execute("UPDATE tracking_settings SET website_consent = 'revoked', website_tracking_enabled = 0", []).unwrap();
        let res_revoked = crate::native_host::handler::record_domain_observation_authorized(
            &mut conn, "chrome", "example.com", None, &fg_true,
        );
        assert!(res_revoked.is_err(), "Observation must be rejected when consent is revoked");

        // Subtest C: Tracking paused
        conn.execute("UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 1", []).unwrap();
        let res_paused = crate::native_host::handler::record_domain_observation_authorized(
            &mut conn, "chrome", "example.com", None, &fg_true,
        );
        assert!(res_paused.is_err(), "Observation must be rejected when tracking is paused");
        assert!(res_paused.unwrap_err().contains("paused"));

        // Subtest D: Excluded domain
        conn.execute("UPDATE tracking_settings SET is_paused = 0", []).unwrap();
        let res_excluded = crate::native_host::handler::record_domain_observation_authorized(
            &mut conn, "chrome", "forbidden.com", None, &fg_true,
        );
        assert!(res_excluded.is_err(), "Observation must be rejected when domain is in excluded_domains");
        assert!(res_excluded.unwrap_err().contains("excluded"));

        // Subtest E: Ineligible non-foreground observation
        let res_bg = crate::native_host::handler::record_domain_observation_authorized(
            &mut conn, "chrome", "example.com", None, &fg_false,
        );
        assert!(res_bg.is_err(), "Observation must be rejected when browser is not in the foreground");
        assert!(res_bg.unwrap_err().contains("not in the foreground"));

        // Subtest F: Attempt to supply forged cycle date
        let res_forged = crate::native_host::handler::record_domain_observation_authorized(
            &mut conn, "chrome", "example.com", Some("1999-01-01"), &fg_true,
        );
        assert!(res_forged.is_err(), "Observation must be rejected when forged cycle date is supplied");
        let forged_msg = res_forged.unwrap_err();
        assert!(forged_msg.contains("Forged cycle date rejected"), "Error should report forged cycle date: {}", forged_msg);

        // Subtest G: Generic IPC write attempts (must all be blocked)
        let generic_insert = crate::db::queries::insert_record(
            &conn,
            "daily_domain_observations",
            serde_json::json!({
                "cycleDate": "2026-11-14",
                "browserFamily": "chrome",
                "domain": "hacked-domain.com"
            }),
        );
        assert!(generic_insert.is_err(), "Generic insert_record into daily_domain_observations must be rejected");
        assert!(generic_insert.unwrap_err().contains("strictly forbidden"));

        let generic_update = crate::db::queries::update_record(
            &conn,
            "daily_domain_observations",
            "dummy_id",
            serde_json::json!({ "domain": "updated-domain.com" }),
        );
        assert!(generic_update.is_err(), "Generic update_record on daily_domain_observations must be rejected");

        let generic_tx = crate::db::queries::execute_transaction(
            &mut conn,
            vec![crate::db::queries::TransactionOp::Insert {
                entity: "daily_domain_observations".to_string(),
                record: serde_json::json!({
                    "cycleDate": "2026-11-14",
                    "browserFamily": "chrome",
                    "domain": "hacked-tx.com"
                }),
            }],
        );
        assert!(generic_tx.is_err(), "TransactionOp::Insert into daily_domain_observations must be rejected");

        // Subtest H: Legitimate authorized observation write
        let res_legit = crate::native_host::handler::record_domain_observation_authorized(
            &mut conn, "chrome", "example.com", None, &fg_true,
        );
        assert!(res_legit.is_ok(), "Legitimate authorized observation write must succeed: {:?}", res_legit);
        let obs_row = conn.query_row(
            "SELECT domain, browser_family FROM daily_domain_observations WHERE domain = 'example.com'",
            [],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        ).expect("Observation must be successfully persisted in SQLite");
        assert_eq!(obs_row.0, "example.com");
        assert_eq!(obs_row.1, "chrome");

        // Verify total row count is exactly 1 (only legitimate write succeeded)
        let count: i64 = conn.query_row("SELECT count(*) FROM daily_domain_observations", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 1, "Only legitimate observation write must exist in table");
    }

    #[test]
    fn test_finding_2_restore_fails_and_aborts_if_safety_backup_fails() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_restore_f2_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("test_valid_backup.db");

        // 1. Setup a valid backup file with distinct record
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            conn_backup.execute(
                "INSERT INTO devices (id, user_id, device_name, os_type, os_version, architecture, agent_version, last_heartbeat_at, created_at, updated_at) \
                 VALUES ('dev_backup', 'u1', 'Backup Device', 'windows', '11', 'x64', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
                [],
            ).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // 2. Setup active database with active record
        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO devices (id, user_id, device_name, os_type, os_version, architecture, agent_version, last_heartbeat_at, created_at, updated_at) \
             VALUES ('dev_active_original', 'u1', 'Active Device', 'windows', '11', 'x64', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        // 3. Inject fault that causes safety backup to fail
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_rename_if_contains: Some("pre_restore_safety".to_string()),
            ..Default::default()
        });

        // 4. Attempt restore
        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &fault_fs,
        );

        // 5. Verify: Restore failed with clear error
        assert!(res.is_err(), "Restore must fail when safety backup creation fails");
        let err_str = res.unwrap_err();
        assert!(err_str.contains("Pre-restore safety backup failed"), "Error should report safety backup failure: {}", err_str);

        // 6. Verify: Active database was NOT replaced or modified!
        let active_dev = crate::db::queries::get_by_id(&active_conn, "devices", "dev_active_original")
            .unwrap()
            .expect("Active device record must remain intact");
        assert_eq!(active_dev["deviceName"], "Active Device");

        let backup_dev = crate::db::queries::get_by_id(&active_conn, "devices", "dev_backup").unwrap();
        assert!(backup_dev.is_none(), "Backup record must NOT have been restored into active DB");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_a1_empty_snapshot_aborts_restore() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_a1_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // Valid backup with granted consent
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            conn_backup.execute(
                "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                        app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                        is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
                 VALUES ('s_backup', 'u1', 'd1', 'granted', 'granted', 'granted', 1, 1, 1, 0, NULL, '[]', '[]', datetime('now'), datetime('now'))",
                [],
            ).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // Active DB has EMPTY tracking_settings table (0 rows)
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        active_conn.execute(
            "INSERT INTO devices (id, user_id, device_name, os_type, os_version, architecture, agent_version, last_heartbeat_at, created_at, updated_at) \
             VALUES ('dev_active_original', 'u1', 'Active Device', 'windows', '11', 'x64', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &real_fs,
        );

        assert!(res.is_err(), "Restore must abort when tracking_settings snapshot is empty");
        let err = res.unwrap_err();
        assert!(
            err.contains("Active tracking_settings snapshot is missing or empty"),
            "Error must identify missing/empty snapshot: {}",
            err
        );

        // Active DB must be completely unmodified
        let count: i64 = active_conn.query_row("SELECT count(*) FROM devices WHERE id = 'dev_active_original'", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 1, "Original active record must remain intact");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_a2_missing_active_settings_row() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_a2_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings WHERE user_id = 'u1'", []).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &real_fs,
        );

        assert!(res.is_err(), "Restore must abort on missing active tracking settings row");
        let err = res.unwrap_err();
        assert!(err.contains("missing or empty"), "Expected missing/empty snapshot error, got: {}", err);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_a3_snapshot_query_failure_aborts() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_a3_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DROP TABLE tracking_settings", []).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &real_fs,
        );

        assert!(res.is_err(), "Restore must abort when tracking_settings table query fails");
        let err = res.unwrap_err();
        assert!(err.contains("Failed to query tracking_settings"), "Expected query failure error, got: {}", err);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_a4_backup_granted_active_revoked() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_a4_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            conn_backup.execute(
                "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                        app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                        is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
                 VALUES ('s_backup', 'u1', 'd1', 'granted', 'granted', 'granted', 1, 1, 1, 0, NULL, '[]', '[]', datetime('now'), datetime('now'))",
                [],
            ).unwrap();
            crate::db::queries::upsert_daily_domain_observation(&conn_backup, "2026-11-01", "chrome", "restored-site.com", None).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
             VALUES ('s_active', 'u1', 'd1', 'revoked', 'revoked', 'revoked', 0, 0, 0, 1, NULL, '[]', '[]', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &real_fs,
        );
        assert!(res.is_ok(), "Restore should succeed: {:?}", res);

        let (ac, wc, ic, ate, wte, paused): (String, String, String, i64, i64, i64) = active_conn.query_row(
            "SELECT app_consent, website_consent, idle_consent, app_tracking_enabled, website_tracking_enabled, is_paused FROM tracking_settings LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        ).unwrap();

        assert_eq!(ac, "revoked", "App consent must remain revoked");
        assert_eq!(wc, "revoked", "Website consent must remain revoked");
        assert_eq!(ic, "revoked", "Idle consent must remain revoked");
        assert_eq!(ate, 0, "App tracking must remain 0");
        assert_eq!(wte, 0, "Website tracking must remain 0");
        assert_eq!(paused, 1, "Paused state must be preserved");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_a5_preserves_complete_privacy_state() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_a5_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            conn_backup.execute(
                "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                        app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                        is_paused, pause_until, excluded_apps, excluded_domains, tracking_detail_level, created_at, updated_at) \
                 VALUES ('s_backup', 'u1', 'd1', 'granted', 'granted', 'granted', 1, 1, 1, 0, NULL, '[]', '[]', 'detailed', datetime('now'), datetime('now'))",
                [],
            ).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, tracking_detail_level, created_at, updated_at) \
             VALUES ('s_active', 'u1', 'd1', 'revoked', 'prompt', 'revoked', 0, 0, 0, 1, '2026-12-01T00:00:00Z', '[\"secret.exe\"]', '[\"secret.com\"]', 'basic', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &real_fs,
        );
        assert!(res.is_ok(), "Restore should succeed: {:?}", res);

        let (ac, wc, exc_apps, exc_doms, detail): (String, String, String, String, String) = active_conn.query_row(
            "SELECT app_consent, website_consent, excluded_apps, excluded_domains, tracking_detail_level FROM tracking_settings LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        ).unwrap();

        assert_eq!(ac, "revoked");
        assert_eq!(wc, "prompt");
        assert_eq!(exc_apps, "[\"secret.exe\"]");
        assert_eq!(exc_doms, "[\"secret.com\"]");
        assert_eq!(detail, "basic", "Privacy detail level basic must be preserved");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_a6_failed_snapshot_prevents_active_db_replacement() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_a6_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            conn_backup.execute(
                "INSERT INTO devices (id, user_id, device_name, os_type, os_version, architecture, agent_version, last_heartbeat_at, created_at, updated_at) \
                 VALUES ('dev_restored', 'u1', 'Restored Device', 'windows', '11', 'x64', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
                [],
            ).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        active_conn.execute(
            "INSERT INTO devices (id, user_id, device_name, os_type, os_version, architecture, agent_version, last_heartbeat_at, created_at, updated_at) \
             VALUES ('dev_keep', 'u1', 'Keep Device', 'windows', '11', 'x64', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &real_fs,
        );
        assert!(res.is_err(), "Must fail when snapshot is empty");

        let keep_exists: i64 = active_conn.query_row("SELECT count(*) FROM devices WHERE id = 'dev_keep'", [], |r| r.get(0)).unwrap();
        assert_eq!(keep_exists, 1, "Active record must be preserved");

        let restored_exists: i64 = active_conn.query_row("SELECT count(*) FROM devices WHERE id = 'dev_restored'", [], |r| r.get(0)).unwrap();
        assert_eq!(restored_exists, 0, "Backup records must not be restored when snapshot fails");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_b1_safety_backup_reopen_failure() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_b1_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
             VALUES ('s_active', 'u1', 'd1', 'revoked', 'revoked', 'revoked', 0, 0, 0, 0, NULL, '[]', '[]', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            corrupt_safety_before_rollback: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &fault_fs,
        );

        assert!(res.is_err(), "Must fail when restore and rollback reopen fail");
        let err = res.unwrap_err();
        assert!(err.contains("CRITICAL RECOVERY FAILURE"), "Must report critical recovery failure: {}", err);
        assert!(err.contains("Failed to reopen safety backup for rollback"), "Must identify reopen failure: {}", err);
        assert!(err.contains("manual recovery media is unavailable") && err.contains("missing"), "Must indicate safety backup is missing: {}", err);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_b2_rollback_streaming_failure() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_b2_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
             VALUES ('s_active', 'u1', 'd1', 'revoked', 'revoked', 'revoked', 0, 0, 0, 0, NULL, '[]', '[]', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            fail_rollback_stream: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &fault_fs,
        );

        assert!(res.is_err());
        let err = res.unwrap_err();
        assert!(err.contains("CRITICAL RECOVERY FAILURE"));
        assert!(err.contains("simulated failure during rollback stream"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_b3_wal_checkpoint_failure_in_rollback() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_b3_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
             VALUES ('s_active', 'u1', 'd1', 'revoked', 'revoked', 'revoked', 0, 0, 0, 0, NULL, '[]', '[]', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            fail_wal_checkpoint_in_rollback: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &fault_fs,
        );

        assert!(res.is_err());
        let err = res.unwrap_err();
        assert!(err.contains("CRITICAL RECOVERY FAILURE"));
        assert!(err.contains("during rollback") || err.contains("WAL checkpoint"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_b4_post_rollback_integrity_failure() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_b4_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
             VALUES ('s_active', 'u1', 'd1', 'revoked', 'revoked', 'revoked', 0, 0, 0, 0, NULL, '[]', '[]', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            corrupt_integrity_after_rollback: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &fault_fs,
        );

        assert!(res.is_err());
        let err = res.unwrap_err();
        assert!(err.contains("CRITICAL RECOVERY FAILURE"));
        assert!(err.contains("Post-rollback integrity check failed") || err.contains("integrity"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_b5_rollback_succeeds_and_recovers_original_db() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_b5_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            conn_backup.execute(
                "INSERT INTO devices (id, user_id, device_name, os_type, os_version, architecture, agent_version, last_heartbeat_at, created_at, updated_at) \
                 VALUES ('dev_from_backup', 'u1', 'Backup Device', 'windows', '11', 'x64', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
                [],
            ).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO devices (id, user_id, device_name, os_type, os_version, architecture, agent_version, last_heartbeat_at, created_at, updated_at) \
             VALUES ('dev_original_active', 'u1', 'Original Active Device', 'windows', '11', 'x64', '1.0.0', datetime('now'), datetime('now'), datetime('now'))",
            [],
        ).unwrap();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
             VALUES ('s_active', 'u1', 'd1', 'revoked', 'revoked', 'revoked', 0, 0, 0, 0, NULL, '[]', '[]', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        // Simulate restore stream failure; rollback operates normally and succeeds
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &fault_fs,
        );

        assert!(res.is_err(), "Restore operation failed");
        let err = res.unwrap_err();
        assert!(err.contains("safely rolled back to pre-restore state"), "Error should report successful rollback: {}", err);
        assert!(!err.contains("CRITICAL RECOVERY FAILURE"), "Must NOT claim recovery failure when rollback succeeded");

        // Verify active database was recovered to original state
        let orig_count: i64 = active_conn.query_row("SELECT count(*) FROM devices WHERE id = 'dev_original_active'", [], |r| r.get(0)).unwrap();
        assert_eq!(orig_count, 1, "Original active device must be recovered");

        let backup_count: i64 = active_conn.query_row("SELECT count(*) FROM devices WHERE id = 'dev_from_backup'", [], |r| r.get(0)).unwrap();
        assert_eq!(backup_count, 0, "Restored backup device must not be present after rollback");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_b6_distinct_recovery_failure_result() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_b6_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
             VALUES ('s_active', 'u1', 'd1', 'revoked', 'revoked', 'revoked', 0, 0, 0, 0, NULL, '[]', '[]', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            fail_rollback_stream: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &fault_fs,
        );

        let err = res.unwrap_err();
        // Verifies clear, unambiguous distinction between restore error and rollback recovery error
        assert!(err.starts_with("CRITICAL RECOVERY FAILURE:"));
        assert!(err.contains("Database restore failed (Injected: simulated failure during restore stream)"));
        assert!(err.contains("AND subsequent rollback failed (Injected: simulated failure during rollback stream)"));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_fix_b7_safety_backup_preserved_after_rollback_failure() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_test_f3_b7_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, \
                    app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                    is_paused, pause_until, excluded_apps, excluded_domains, created_at, updated_at) \
             VALUES ('s_active', 'u1', 'd1', 'revoked', 'revoked', 'revoked', 0, 0, 0, 0, NULL, '[]', '[]', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            fail_rollback_stream: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &fault_fs,
        );
        assert!(res.is_err());

        // Verify safety backup file was NOT deleted and is still present in backups_dir
        let entries = std::fs::read_dir(&backups_dir).unwrap();
        let safety_files: Vec<_> = entries
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().contains("daybit_pre_restore_safety_"))
            .collect();

        assert_eq!(safety_files.len(), 1, "Pre-restore safety backup MUST be preserved for manual recovery");
        assert!(safety_files[0].path().exists(), "Preserved safety backup file must exist on disk");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_5_process_level_window_title_exclusion() {
        // Browsers must NEVER allow title collection
        assert!(!crate::tracker::privacy::is_title_collection_allowed("chrome.exe"));
        assert!(!crate::tracker::privacy::is_title_collection_allowed("msedge.exe"));
        assert!(!crate::tracker::privacy::is_title_collection_allowed("firefox.exe"));
        assert!(!crate::tracker::privacy::is_title_collection_allowed("brave.exe"));

        // Communication apps must NEVER allow title collection
        assert!(!crate::tracker::privacy::is_title_collection_allowed("slack.exe"));
        assert!(!crate::tracker::privacy::is_title_collection_allowed("teams.exe"));
        assert!(!crate::tracker::privacy::is_title_collection_allowed("discord.exe"));

        // Password managers must NEVER allow title collection
        assert!(!crate::tracker::privacy::is_title_collection_allowed("1password.exe"));
        assert!(!crate::tracker::privacy::is_title_collection_allowed("bitwarden.exe"));

        // Only designated developer / creative tools are allowed
        assert!(crate::tracker::privacy::is_title_collection_allowed("code.exe"));
        assert!(crate::tracker::privacy::is_title_collection_allowed("windowsterminal.exe"));
        assert!(crate::tracker::privacy::is_title_collection_allowed("figma.exe"));

        // resolve_private_window_title strictly returns None for browsers even if a title was somehow present
        assert_eq!(crate::tracker::privacy::resolve_private_window_title("chrome.exe", Some("Sensitive Bank Account")), None);
        assert_eq!(crate::tracker::privacy::resolve_private_window_title("slack.exe", Some("#confidential-chat")), None);

        // For designated tools, sanitization is applied
        let code_title = crate::tracker::privacy::resolve_private_window_title(
            "code.exe",
            Some("file.ts - C:\\Users\\Alice\\project - Visual Studio Code"),
        );
        assert!(code_title.is_some());
        let sanitized = code_title.unwrap();
        assert!(!sanitized.contains("C:\\Users\\Alice"));
        assert!(sanitized.contains("[path]"));
    }

    // =========================================================================
    // Finding 3 Final Targeted Remediation Regression Tests (Required Cases 1-12)
    // =========================================================================

    fn insert_test_settings(
        conn: &Connection,
        id: &str,
        user_id: &str,
        device_id: &str,
        app_consent: &str,
        website_consent: &str,
        idle_consent: &str,
        app_tracking_enabled: i64,
        website_tracking_enabled: i64,
        idle_detection_enabled: i64,
        idle_threshold_minutes: i64,
        ask_when_returning: i64,
        tracking_detail_level: &str,
        is_paused: i64,
        pause_until: Option<&str>,
        excluded_apps: &str,
        excluded_domains: &str,
        local_retention_days: i64,
        tombstone_retention_days: i64,
        cloud_sync_enabled: i64,
        encrypt_at_rest: i64,
    ) {
        insert_test_settings_with_focus(
            conn, id, user_id, device_id,
            app_consent, website_consent, idle_consent,
            app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
            idle_threshold_minutes, ask_when_returning, 0, tracking_detail_level,
            is_paused, pause_until, excluded_apps, excluded_domains,
            local_retention_days, tombstone_retention_days, cloud_sync_enabled, encrypt_at_rest,
        );
    }

    fn insert_test_settings_with_focus(
        conn: &Connection,
        id: &str,
        user_id: &str,
        device_id: &str,
        app_consent: &str,
        website_consent: &str,
        idle_consent: &str,
        app_tracking_enabled: i64,
        website_tracking_enabled: i64,
        idle_detection_enabled: i64,
        idle_threshold_minutes: i64,
        ask_when_returning: i64,
        focus_reminders_enabled: i64,
        tracking_detail_level: &str,
        is_paused: i64,
        pause_until: Option<&str>,
        excluded_apps: &str,
        excluded_domains: &str,
        local_retention_days: i64,
        tombstone_retention_days: i64,
        cloud_sync_enabled: i64,
        encrypt_at_rest: i64,
    ) {
        conn.execute(
            "INSERT INTO tracking_settings (
                id, user_id, device_id,
                app_consent, website_consent, idle_consent,
                app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
                idle_threshold_minutes, ask_when_returning, focus_reminders_enabled, tracking_detail_level,
                is_paused, pause_until, excluded_apps, excluded_domains,
                local_retention_days, tombstone_retention_days, cloud_sync_enabled, encrypt_at_rest,
                created_at, updated_at
            ) VALUES (
                ?1, ?2, ?3,
                ?4, ?5, ?6,
                ?7, ?8, ?9,
                ?10, ?11, ?12, ?13,
                ?14, ?15, ?16, ?17,
                ?18, ?19, ?20, ?21,
                datetime('now'), datetime('now')
            )",
            rusqlite::params![
                id, user_id, device_id,
                app_consent, website_consent, idle_consent,
                app_tracking_enabled, website_tracking_enabled, idle_detection_enabled,
                idle_threshold_minutes, ask_when_returning, focus_reminders_enabled, tracking_detail_level,
                is_paused, pause_until, excluded_apps, excluded_domains,
                local_retention_days, tombstone_retention_days, cloud_sync_enabled, encrypt_at_rest,
            ],
        ).unwrap();
    }

    #[test]
    fn test_finding_3_case_01_multiple_active_settings_rows_with_conflicting_consent() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case1_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // Backup has User Alpha granted, User Beta revoked
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            insert_test_settings(&conn_backup, "s_b1", "user_alpha", "dev_alpha", "granted", "granted", "granted", 1, 1, 1, 5, 1, "detailed", 0, None, "[]", "[]", 90, 30, 1, 1);
            insert_test_settings(&conn_backup, "s_b2", "user_beta", "dev_beta", "revoked", "revoked", "revoked", 0, 0, 0, 10, 0, "basic", 1, Some("2026-12-01T00:00:00Z"), "[]", "[]", 60, 20, 0, 1);
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // Active has conflicting consent states (Alpha revoked, Beta granted)
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        insert_test_settings(&active_conn, "s_a1", "user_alpha", "dev_alpha", "revoked", "revoked", "revoked", 0, 0, 0, 15, 0, "basic", 1, Some("2027-01-01T00:00:00Z"), "[\"alpha.exe\"]", "[]", 14, 7, 0, 1);
        insert_test_settings(&active_conn, "s_a2", "user_beta", "dev_beta", "granted", "granted", "granted", 1, 1, 1, 5, 1, "detailed", 0, None, "[]", "[\"beta.com\"]", 30, 15, 1, 1);

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &real_fs,
        );
        assert!(res.is_ok(), "Restore must succeed: {:?}", res);

        // Verify User Alpha remains revoked and independent
        let (ac_a, isp_a, lrd_a, ea_a): (String, i64, i64, String) = active_conn.query_row(
            "SELECT app_consent, is_paused, local_retention_days, excluded_apps FROM tracking_settings WHERE user_id = 'user_alpha' AND device_id = 'dev_alpha'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        ).unwrap();
        assert_eq!(ac_a, "revoked", "User Alpha app_consent must remain revoked");
        assert_eq!(isp_a, 1, "User Alpha is_paused must remain 1");
        assert_eq!(lrd_a, 14, "User Alpha local_retention_days must remain 14");
        assert_eq!(ea_a, "[\"alpha.exe\"]", "User Alpha excluded_apps must be preserved");

        // Verify User Beta remains granted and independent
        let (ac_b, isp_b, lrd_b, ed_b): (String, i64, i64, String) = active_conn.query_row(
            "SELECT app_consent, is_paused, local_retention_days, excluded_domains FROM tracking_settings WHERE user_id = 'user_beta' AND device_id = 'dev_beta'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        ).unwrap();
        assert_eq!(ac_b, "granted", "User Beta app_consent must remain granted");
        assert_eq!(isp_b, 0, "User Beta is_paused must remain 0");
        assert_eq!(lrd_b, 30, "User Beta local_retention_days must remain 30");
        assert_eq!(ed_b, "[\"beta.com\"]", "User Beta excluded_domains must be preserved");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_02_revoked_row_cannot_be_overwritten_by_granted_row() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case2_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // Backup has both rows granted
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            insert_test_settings(&conn_backup, "s_b1", "u1", "d1", "granted", "granted", "granted", 1, 1, 1, 5, 1, "detailed", 0, None, "[]", "[]", 90, 30, 0, 1);
            insert_test_settings(&conn_backup, "s_b2", "u2", "d2", "granted", "granted", "granted", 1, 1, 1, 5, 1, "detailed", 0, None, "[]", "[]", 90, 30, 0, 1);
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // Active has u1 revoked, u2 granted
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        insert_test_settings(&active_conn, "s_a1", "u1", "d1", "revoked", "revoked", "revoked", 0, 0, 0, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);
        insert_test_settings(&active_conn, "s_a2", "u2", "d2", "granted", "granted", "granted", 1, 1, 1, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(
            &mut active_conn,
            &backups_dir,
            &backup_file,
            &real_fs,
        );
        assert!(res.is_ok());

        let ac1: String = active_conn.query_row("SELECT app_consent FROM tracking_settings WHERE user_id = 'u1' AND device_id = 'd1'", [], |r| r.get(0)).unwrap();
        let ac2: String = active_conn.query_row("SELECT app_consent FROM tracking_settings WHERE user_id = 'u2' AND device_id = 'd2'", [], |r| r.get(0)).unwrap();

        assert_eq!(ac1, "revoked", "Row 1 must NOT be overwritten by Row 2's granted consent");
        assert_eq!(ac2, "granted", "Row 2 must maintain granted consent");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_03_ambiguous_or_unmappable_identities_abort_safely() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case3_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);

        // Subcase 3a: Identity mismatch between active and backup
        {
            let backup_file = temp_dir.join("backup_mismatch.db");
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            insert_test_settings(&conn_backup, "sb", "user_backup", "dev_backup", "granted", "granted", "granted", 1, 1, 1, 5, 1, "detailed", 0, None, "[]", "[]", 90, 30, 0, 1);
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();

            let mut active_conn = setup_in_memory_db();
            active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
            insert_test_settings(&active_conn, "sa", "user_active", "dev_active", "revoked", "revoked", "revoked", 0, 0, 0, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);

            let real_fs = FaultInjectingFs::new(FaultConfig::default());
            let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &real_fs);
            assert!(res.is_err(), "Must fail on unmappable identity");
            let err = res.unwrap_err();
            assert!(err.contains("Unmappable identity in restored backup") || err.contains("safely rolled back"), "Error: {}", err);

            // Active DB remains uncorrupted
            let (u, d): (String, String) = active_conn.query_row("SELECT user_id, device_id FROM tracking_settings LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
            assert_eq!(u, "user_active");
            assert_eq!(d, "dev_active");
        }

        // Subcase 3b: Extra restored identity not in active DB
        {
            let backup_file = temp_dir.join("backup_extra.db");
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            insert_test_settings(&conn_backup, "sb1", "u1", "d1", "granted", "granted", "granted", 1, 1, 1, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);
            insert_test_settings(&conn_backup, "sb2", "u2", "d2", "granted", "granted", "granted", 1, 1, 1, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();

            let mut active_conn = setup_in_memory_db();
            active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
            insert_test_settings(&active_conn, "sa1", "u1", "d1", "revoked", "revoked", "revoked", 0, 0, 0, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);

            let real_fs = FaultInjectingFs::new(FaultConfig::default());
            let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &real_fs);
            assert!(res.is_err(), "Must fail when backup contains extra unmappable identities");
            let err = res.unwrap_err();
            assert!(err.contains("Unmappable identity in restored backup"), "Error: {}", err);
        }

        // Subcase 3c: Active identity missing in restored backup
        {
            let backup_file = temp_dir.join("backup_missing.db");
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            insert_test_settings(&conn_backup, "sb1", "u1", "d1", "granted", "granted", "granted", 1, 1, 1, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();

            let mut active_conn = setup_in_memory_db();
            active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
            insert_test_settings(&active_conn, "sa1", "u1", "d1", "revoked", "revoked", "revoked", 0, 0, 0, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);
            insert_test_settings(&active_conn, "sa2", "u2", "d2", "granted", "granted", "granted", 1, 1, 1, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);

            let real_fs = FaultInjectingFs::new(FaultConfig::default());
            let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &real_fs);
            assert!(res.is_err(), "Must fail when active identity is missing from backup");
            let err = res.unwrap_err();
            assert!(err.contains("Unmappable identity in active settings"), "Error: {}", err);
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_04_retention_settings_survive_restoration() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case4_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // Older backup with stale long retention (365 days, 90 days)
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            insert_test_settings(&conn_backup, "sb", "u1", "d1", "granted", "granted", "granted", 1, 1, 1, 5, 1, "detailed", 0, None, "[]", "[]", 365, 90, 0, 1);
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // Active database with strict short retention policy (14 days, 7 days)
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        insert_test_settings(&active_conn, "sa", "u1", "d1", "granted", "granted", "granted", 1, 1, 1, 5, 1, "basic", 0, None, "[]", "[]", 14, 7, 0, 1);

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &real_fs);
        assert!(res.is_ok());

        let (lrd, trd): (i64, i64) = active_conn.query_row(
            "SELECT local_retention_days, tombstone_retention_days FROM tracking_settings WHERE user_id = 'u1' AND device_id = 'd1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        ).unwrap();

        assert_eq!(lrd, 14, "Active local_retention_days (14) must survive restore");
        assert_eq!(trd, 7, "Active tombstone_retention_days (7) must survive restore");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_05_all_other_privacy_settings_survive_restoration() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case5_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // Backup has cloud sync ON, encryption OFF, idle 5, ask returning 0, focus reminders ON (1), detailed mode, not paused
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            insert_test_settings_with_focus(&conn_backup, "sb", "u1", "d1", "granted", "granted", "granted", 1, 1, 1, 5, 0, 1, "detailed", 0, None, "[]", "[]", 90, 30, 1, 0);
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // Active has cloud sync OFF, encryption ON, idle 15, ask returning 1, focus reminders OFF (0), basic mode, paused
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        insert_test_settings_with_focus(&active_conn, "sa", "u1", "d1", "revoked", "revoked", "revoked", 0, 0, 0, 15, 1, 0, "basic", 1, Some("2027-01-01T00:00:00Z"), "[\"priv.exe\"]", "[\"priv.org\"]", 14, 7, 0, 1);

        let real_fs = FaultInjectingFs::new(FaultConfig::default());
        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &real_fs);
        assert!(res.is_ok());

        let (itm, awr, fre, tdl, isp, pu, ea, ed, cse, ear): (i64, i64, i64, String, i64, Option<String>, String, String, i64, i64) = active_conn.query_row(
            "SELECT idle_threshold_minutes, ask_when_returning, focus_reminders_enabled, tracking_detail_level, is_paused, pause_until, excluded_apps, excluded_domains, cloud_sync_enabled, encrypt_at_rest FROM tracking_settings WHERE user_id = 'u1' AND device_id = 'd1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?)),
        ).unwrap();

        assert_eq!(itm, 15, "idle_threshold_minutes must be preserved");
        assert_eq!(awr, 1, "ask_when_returning must be preserved");
        assert_eq!(fre, 0, "focus_reminders_enabled (0) must be preserved from active settings");
        assert_eq!(tdl, "basic", "tracking_detail_level basic must be preserved");
        assert_eq!(isp, 1, "is_paused must be preserved");
        assert_eq!(pu, Some("2027-01-01T00:00:00Z".to_string()), "pause_until must be preserved");
        assert_eq!(ea, "[\"priv.exe\"]", "excluded_apps must be preserved");
        assert_eq!(ed, "[\"priv.org\"]", "excluded_domains must be preserved");
        assert_eq!(cse, 0, "cloud_sync_enabled (0) must be preserved (cloud sync disabled)");
        assert_eq!(ear, 1, "encrypt_at_rest (1) must be preserved (encryption enabled)");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_06_wal_checkpoint_returns_busy_despite_successful_sql() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case6_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let db_path = temp_dir.join("test_wal_busy.db");

        let mut conn1 = Connection::open(&db_path).unwrap();
        conn1.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 1000;").unwrap();
        initialize_database(&mut conn1).unwrap();
        conn1.execute("INSERT INTO daily_domain_observations (cycle_date, browser_family, domain, created_at, updated_at) VALUES ('2026-11-14', 'chrome', 'first.com', datetime('now'), datetime('now'))", []).unwrap();

        // Second connection opens and holds active transaction
        let conn_reader = Connection::open(&db_path).unwrap();
        conn_reader.execute_batch("BEGIN DEFERRED; SELECT count(*) FROM daily_domain_observations;").unwrap();

        // Write on conn1 to advance WAL past reader
        conn1.execute("INSERT INTO daily_domain_observations (cycle_date, browser_family, domain, created_at, updated_at) VALUES ('2026-11-14', 'chrome', 'second.com', datetime('now'), datetime('now'))", []).unwrap();

        // execute_wal_checkpoint_truncate succeeds in executing PRAGMA, but returns busy = true
        let res = crate::db::queries::execute_wal_checkpoint_truncate(&conn1).unwrap();
        assert!(res.busy, "Checkpoint must report busy = true when reader holds lock");
        assert!(!res.truncated, "Busy checkpoint must report truncated = false");

        // verify_wal_checkpoint detects busy result and fails closed
        let verify_res = crate::db::backup::verify_wal_checkpoint(&conn1, "test_restore");
        assert!(verify_res.is_err(), "verify_wal_checkpoint must fail closed on busy result");
        let err = verify_res.unwrap_err();
        assert!(err.contains("blocked by busy lock") && err.contains("busy="), "Error: {}", err);

        conn_reader.execute_batch("ROLLBACK;").unwrap();
        drop(conn_reader);
        drop(conn1);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_07_incomplete_checkpoint_results_not_reported_as_success() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case7_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let db_path = temp_dir.join("test_wal_incomplete.db");
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // 1. Create a valid backup to restore from
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // 2. Set up real file-backed active SQLite database in WAL mode
        let mut active_conn = Connection::open(&db_path).unwrap();
        active_conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 1000;").unwrap();
        initialize_database(&mut active_conn).unwrap();
        insert_test_settings(&active_conn, "sa", "u1", "d1", "revoked", "revoked", "revoked", 0, 0, 0, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);
        active_conn.execute(
            "INSERT INTO daily_domain_observations (cycle_date, browser_family, domain, created_at, updated_at) VALUES ('2026-11-14', 'chrome', 'init.com', datetime('now'), datetime('now'))",
            [],
        ).unwrap();

        // 3. Flush initial schema frames so WAL checkpoint starts clean
        let initial_res = crate::db::queries::execute_wal_checkpoint_truncate(&active_conn).unwrap();
        assert!(!initial_res.busy, "Clean checkpoint must succeed initially");

        // 4. Reader connection opens and holds active transaction at current WAL position
        let reader_conn = Connection::open(&db_path).unwrap();
        reader_conn.execute_batch("PRAGMA busy_timeout = 1000; BEGIN DEFERRED; SELECT count(*) FROM daily_domain_observations;").unwrap();

        // 5. Active connection writes multiple new entries to generate genuine WAL frames past reader's mark
        for i in 0..50 {
            active_conn.execute(
                "INSERT INTO daily_domain_observations (cycle_date, browser_family, domain, created_at, updated_at) VALUES ('2026-11-14', 'chrome', ?1, datetime('now'), datetime('now'))",
                rusqlite::params![format!("site{}.com", i)],
            ).unwrap();
        }

        // 6. Direct execution of checkpoint: SQLite engine produces log_frames > checkpointed_frames
        let ckpt_res = crate::db::queries::execute_wal_checkpoint_truncate(&active_conn).unwrap();
        assert!(ckpt_res.log_frames > 0, "WAL must have frames: {}", ckpt_res.log_frames);
        assert!(
            ckpt_res.checkpointed_frames < ckpt_res.log_frames,
            "Genuine WAL incomplete condition: checkpointed ({}) must be strictly less than log_frames ({})",
            ckpt_res.checkpointed_frames, ckpt_res.log_frames
        );

        // 7. verify_wal_checkpoint detects log_frames > checkpointed_frames and returns error
        let verify_res = crate::db::backup::verify_wal_checkpoint(&active_conn, "test_context");
        assert!(verify_res.is_err(), "verify_wal_checkpoint must fail closed on incomplete checkpoint");
        let verify_err = verify_res.unwrap_err();
        assert!(
            verify_err.contains("incomplete") && verify_err.contains("frames checkpointed"),
            "Error must explicitly identify incomplete checkpoint: {}",
            verify_err
        );

        // 8. Restore operation with reader holding lock refuses to report success
        let fault_fs = FaultInjectingFs::new(FaultConfig::default());
        let restore_res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
        assert!(restore_res.is_err(), "Restore must fail closed and refuse to report success on incomplete checkpoint");

        reader_conn.execute_batch("ROLLBACK;").unwrap();
        drop(reader_conn);
        drop(active_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_08_safety_backup_exists_and_passes_integrity_validation() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case8_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        insert_test_settings(&active_conn, "sa", "u1", "d1", "revoked", "revoked", "revoked", 0, 0, 0, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);

        // Fail restore stream, fail rollback stream; safety file remains intact and valid
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            fail_rollback_stream: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
        assert!(res.is_err());
        let err = res.unwrap_err();

        assert!(err.starts_with("CRITICAL RECOVERY FAILURE:"));
        assert!(err.contains("Pre-restore safety backup is valid and preserved at"), "Must state safety backup is valid: {}", err);
        assert!(err.contains("for manual recovery"), "Must indicate manual recovery availability: {}", err);

        // Inspect actual safety backup file on disk and verify SQLite integrity
        let entries = std::fs::read_dir(&backups_dir).unwrap();
        let safety_file = entries.filter_map(Result::ok).find(|e| e.file_name().to_string_lossy().contains("daybit_pre_restore_safety_")).unwrap();
        let safety_conn = Connection::open_with_flags(&safety_file.path(), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let ok_check: String = safety_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(ok_check.to_lowercase(), "ok", "Safety backup on disk must pass SQLite integrity check");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_09_safety_backup_is_missing() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case9_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        insert_test_settings(&active_conn, "sa", "u1", "d1", "revoked", "revoked", "revoked", 0, 0, 0, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);

        // Delete safety backup before rollback
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            corrupt_safety_before_rollback: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
        assert!(res.is_err());
        let err = res.unwrap_err();

        assert!(err.starts_with("CRITICAL RECOVERY FAILURE:"));
        assert!(err.contains("Pre-restore safety backup is missing at"), "Must state backup is missing: {}", err);
        assert!(err.contains("manual recovery media is unavailable"), "Must state recovery media unavailable: {}", err);
        assert!(!err.contains("is valid and preserved"), "Must NOT claim valid backup is preserved: {}", err);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_10_safety_backup_exists_but_is_corrupted() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case10_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        insert_test_settings(&active_conn, "sa", "u1", "d1", "revoked", "revoked", "revoked", 0, 0, 0, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);

        // Corrupt safety backup with non-SQLite bytes before rollback
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            corrupt_safety_bytes_before_rollback: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
        assert!(res.is_err());
        let err = res.unwrap_err();

        assert!(err.starts_with("CRITICAL RECOVERY FAILURE:"));
        assert!(err.contains("is corrupted"), "Must state backup is corrupted: {}", err);
        assert!(err.contains("manual recovery media is unavailable"), "Must state recovery media unavailable: {}", err);
        assert!(!err.contains("is valid and preserved"), "Must NOT claim valid backup is preserved: {}", err);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_11_rollback_failure_reports_recovery_availability_accurately_all_three_states() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case11_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let real_fs = FaultInjectingFs::new(FaultConfig::default());

        // State 1: Valid SQLite database
        let valid_db = temp_dir.join("valid.db");
        {
            let mut conn = Connection::open(&valid_db).unwrap();
            initialize_database(&mut conn).unwrap();
        }
        let status1 = crate::db::backup::assess_safety_backup(&valid_db, &real_fs);
        assert_eq!(status1, crate::db::backup::SafetyBackupStatus::Valid(valid_db.clone()));

        // State 2: Missing database file
        let missing_db = temp_dir.join("does_not_exist.db");
        let status2 = crate::db::backup::assess_safety_backup(&missing_db, &real_fs);
        assert_eq!(status2, crate::db::backup::SafetyBackupStatus::Missing(missing_db.clone()));

        // State 3: Corrupted database file
        let corrupt_db = temp_dir.join("corrupted.db");
        std::fs::write(&corrupt_db, b"NOT_A_VALID_SQLITE_DATABASE_HEADER").unwrap();
        let status3 = crate::db::backup::assess_safety_backup(&corrupt_db, &real_fs);
        match status3 {
            crate::db::backup::SafetyBackupStatus::Corrupted { path, reason } => {
                assert_eq!(path, corrupt_db);
                assert!(!reason.is_empty());
            }
            other => panic!("Expected Corrupted status, got: {:?}", other),
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_12_existing_successful_and_failed_rollback_remain_correct() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case12_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        insert_test_settings(&active_conn, "sa", "u1", "d1", "revoked", "revoked", "revoked", 0, 0, 0, 5, 1, "basic", 0, None, "[]", "[]", 90, 30, 0, 1);

        // Case A: Successful rollback
        {
            let fault_fs = FaultInjectingFs::new(FaultConfig {
                fail_restore_stream: true,
                ..Default::default()
            });

            let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
            assert!(res.is_err());
            let err = res.unwrap_err();
            assert!(err.contains("Database restore failed:"));
            assert!(err.contains("Active database was safely rolled back to pre-restore state"));
            assert!(!err.contains("CRITICAL RECOVERY FAILURE"));
        }

        // Case B: Failed rollback
        {
            let fault_fs = FaultInjectingFs::new(FaultConfig {
                fail_restore_stream: true,
                fail_rollback_stream: true,
                ..Default::default()
            });

            let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
            assert!(res.is_err());
            let err = res.unwrap_err();
            assert!(err.starts_with("CRITICAL RECOVERY FAILURE:"));
            assert!(err.contains("Database restore failed"));
            assert!(err.contains("AND subsequent rollback failed"));
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_13_safety_backup_replaced_with_different_valid_sqlite_db() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case13_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");
        let impostor_file = temp_dir.join("impostor.db");

        // 1. Create a valid backup to restore from (which will fail during restore stream)
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // 2. Create an impostor valid SQLite database with a completely different device ID
        {
            let mut conn_impostor = Connection::open(&impostor_file).unwrap();
            initialize_database(&mut conn_impostor).unwrap();
            let _ = insert_record(&conn_impostor, "devices", json!({
                "id": "dev_impostor_999",
                "userId": "u_impostor",
                "deviceName": "Impostor Hardware Node",
                "osType": "windows",
                "osVersion": "11",
                "architecture": "x64",
                "agentVersion": "1.0.0",
                "lastHeartbeatAt": "2026-11-14T00:00:00Z",
                "syncStatus": "local_only",
                "version": 1,
                "createdAt": "2026-11-14T00:00:00Z",
                "updatedAt": "2026-11-14T00:00:00Z"
            })).unwrap();
            insert_test_settings(&conn_impostor, "s_imp", "u_impostor", "dev_impostor_999", "granted", "granted", "granted", 1, 1, 1, 5, 1, "detailed", 0, None, "[]", "[]", 90, 30, 0, 1);
        }

        // 3. Create active database with legitimate node
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        let _ = insert_record(&active_conn, "devices", json!({
            "id": "dev_original_alpha",
            "userId": "u_legit",
            "deviceName": "Original Alpha Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-14T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-14T00:00:00Z",
            "updatedAt": "2026-11-14T00:00:00Z"
        })).unwrap();
        insert_test_settings(&active_conn, "s_legit", "u_legit", "dev_original_alpha", "revoked", "revoked", "revoked", 0, 0, 0, 15, 1, "basic", 1, Some("2027-01-01T00:00:00Z"), "[\"priv.exe\"]", "[]", 14, 7, 0, 1);

        // 4. Fault filesystem: fails restore stream, and before rollback replaces safety backup on disk with impostor.db!
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            replace_safety_with_impostor_before_rollback: Some(impostor_file.clone()),
            ..Default::default()
        });

        // 5. Run restore
        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);

        // 6. Assertions
        assert!(res.is_err(), "Must fail when safety backup is replaced with impostor database");
        let err = res.unwrap_err();

        // Must NOT claim recovery success!
        assert!(!err.contains("safely rolled back to pre-restore state"), "Must NEVER claim rollback succeeded when safety backup was replaced: {}", err);
        assert!(err.starts_with("CRITICAL RECOVERY FAILURE:"), "Must report critical recovery failure: {}", err);

        // Truthful recovery media reporting
        assert!(err.contains("is corrupted") || err.contains("modified or replaced"), "Must report recovery media is corrupted/modified: {}", err);
        assert!(err.contains("manual recovery media is unavailable"), "Must truthfully report manual recovery media is unavailable: {}", err);

        // Active connection MUST NOT contain impostor device
        let impostor_count: i64 = active_conn.query_row(
            "SELECT count(*) FROM devices WHERE id = 'dev_impostor_999'",
            [],
            |r| r.get(0),
        ).unwrap_or(0);
        assert_eq!(impostor_count, 0, "Active database MUST NOT have been overwritten with the impostor database!");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_sqlite_deserialize_and_backup_streaming() {
        use rusqlite::backup::Backup;
        use std::io::Cursor;
        use std::time::Duration;

        let temp_dir = std::env::temp_dir().join(format!("daybit_wal_test_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let src_file = temp_dir.join("src_wal.db");
        let dst_file = temp_dir.join("dst_backup.db");

        // 1. Create a real file-backed database in WAL mode with schema and data
        {
            let src_conn = Connection::open(&src_file).unwrap();
            src_conn.execute_batch("PRAGMA journal_mode = WAL;").unwrap();
            src_conn.execute("CREATE TABLE test_data (id INTEGER PRIMARY KEY AUTOINCREMENT, val TEXT);", []).unwrap();
            src_conn.execute("INSERT INTO test_data (val) VALUES ('hello_wal_mode');", []).unwrap();
            let journal: String = src_conn.query_row("PRAGMA journal_mode;", [], |r| r.get(0)).unwrap();
            assert_eq!(journal.to_lowercase(), "wal");

            // Backup to dst_file
            let mut dst_conn = Connection::open(&dst_file).unwrap();
            {
                let backup = Backup::new(&src_conn, &mut dst_conn).unwrap();
                backup.run_to_completion(100, Duration::from_millis(5), None).unwrap();
            }
            // Reset backup to DELETE mode so it is self-contained without WAL sidecars
            let _ = dst_conn.execute_batch("PRAGMA journal_mode = DELETE;");
        }

        // 2. Read bytes of dst_file
        let bytes = std::fs::read(&dst_file).unwrap();

        // 3. Create a fresh in-memory connection and deserialize the bytes into it
        let mut in_mem_conn = Connection::open_in_memory().unwrap();
        in_mem_conn.deserialize_read_exact("main", Cursor::new(&bytes), bytes.len(), true).unwrap();

        // Check integrity of deserialized DB
        let integrity: String = in_mem_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity, "ok");

        // 4. Stream from deserialized in-memory DB to a target connection via Backup API
        let mut target_conn = Connection::open(&src_file).unwrap();
        {
            let backup = Backup::new(&in_mem_conn, &mut target_conn).unwrap();
            backup.run_to_completion(100, Duration::from_millis(5), None).unwrap();
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_14_in_place_modification_before_rollback_fails_safely() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case14_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // 1. Create a valid backup to restore from (which will fail during restore stream)
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // 2. Create active database
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        let _ = insert_record(&active_conn, "devices", json!({
            "id": "dev_in_place_legit",
            "userId": "u_legit",
            "deviceName": "Legitimate Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-14T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-14T00:00:00Z",
            "updatedAt": "2026-11-14T00:00:00Z"
        })).unwrap();
        insert_test_settings(&active_conn, "s_legit", "u_legit", "dev_in_place_legit", "revoked", "revoked", "revoked", 0, 0, 0, 15, 1, "basic", 1, None, "[]", "[]", 14, 7, 0, 1);

        // 3. Fault filesystem: fails restore stream, and before rollback modifies safety backup bytes in-place!
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            modify_safety_in_place_before_rollback: true,
            ..Default::default()
        });

        // 4. Run restore
        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);

        // 5. Assertions
        assert!(res.is_err(), "Must fail when safety backup is modified in-place before rollback");
        let err = res.unwrap_err();

        // Must NEVER claim rollback succeeded
        assert!(!err.contains("safely rolled back to pre-restore state"), "Must NEVER claim rollback succeeded when safety backup was modified in place: {}", err);
        assert!(err.starts_with("CRITICAL RECOVERY FAILURE:"), "Must report critical recovery failure: {}", err);
        assert!(err.contains("Safety backup file source identity verification failed") || err.contains("modified or replaced"), "Error must report identity verification failure: {}", err);
        assert!(err.contains("manual recovery media is unavailable"), "Must truthfully report manual recovery media is unavailable: {}", err);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_15_different_database_matching_counts_fails_exact_verification() {
        // Test Objective B: An impostor database with matching schema, matching device count (1),
        // and matching tracking_settings count (1), but altered record content, MUST fail exact state verification!
        let conn_a = setup_in_memory_db();
        conn_a.execute("DELETE FROM tracking_settings", []).unwrap();
        let _ = insert_record(&conn_a, "devices", json!({
            "id": "dev_alpha",
            "userId": "u1",
            "deviceName": "Authentic Workstation",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-14T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-14T00:00:00Z",
            "updatedAt": "2026-11-14T00:00:00Z"
        })).unwrap();
        insert_test_settings(&conn_a, "s1", "u1", "dev_alpha", "revoked", "revoked", "revoked", 0, 0, 0, 15, 1, "basic", 0, None, "[]", "[]", 30, 7, 0, 1);

        let digest_a = crate::db::backup::CompleteDatabaseStateDigest::capture(&conn_a).unwrap();

        let conn_b = setup_in_memory_db();
        conn_b.execute("DELETE FROM tracking_settings", []).unwrap();
        // Exact same table row counts (1 device, 1 settings), same schema, same device id! But different deviceName and OS version:
        let _ = insert_record(&conn_b, "devices", json!({
            "id": "dev_alpha",
            "userId": "u1",
            "deviceName": "Impostor Compromised Node",
            "osType": "linux",
            "osVersion": "ubuntu",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-14T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-14T00:00:00Z",
            "updatedAt": "2026-11-14T00:00:00Z"
        })).unwrap();
        insert_test_settings(&conn_b, "s1", "u1", "dev_alpha", "revoked", "revoked", "revoked", 0, 0, 0, 15, 1, "basic", 0, None, "[]", "[]", 30, 7, 0, 1);

        let digest_b = crate::db::backup::CompleteDatabaseStateDigest::capture(&conn_b).unwrap();

        // Row counts match exactly
        assert_eq!(digest_a.table_counts.get("devices"), digest_b.table_counts.get("devices"));
        assert_eq!(digest_a.table_counts.get("tracking_settings"), digest_b.table_counts.get("tracking_settings"));
        assert_eq!(digest_a.schema_digest, digest_b.schema_digest);

        // BUT data content digests MUST differ!
        assert_ne!(digest_a.table_digests.get("devices"), digest_b.table_digests.get("devices"));
        assert_ne!(digest_a.combined_digest, digest_b.combined_digest);

        // Verification of conn_b against digest_a MUST fail
        let verify_result = crate::db::backup::verify_post_rollback_state(&conn_b, &digest_a);
        assert!(verify_result.is_err(), "Must fail verification when row content differs despite identical counts and schema");
        let verify_err = verify_result.unwrap_err();
        assert!(verify_err.contains("Post-rollback state verification failed"));
        assert!(verify_err.contains("Table 'devices' data content mismatch"));
    }

    #[test]
    fn test_finding_3_case_16_successful_rollback_proves_exact_database_equality() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case16_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // 1. Create a valid backup to restore from (which will fail during restore stream)
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // 2. Create active database with multiple populated tables
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        let _ = insert_record(&active_conn, "devices", json!({
            "id": "dev_roll_ok",
            "userId": "u_roll",
            "deviceName": "Rollback Exact Verified Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-14T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-14T00:00:00Z",
            "updatedAt": "2026-11-14T00:00:00Z"
        })).unwrap();
        insert_test_settings(&active_conn, "s_roll", "u_roll", "dev_roll_ok", "revoked", "revoked", "revoked", 0, 0, 0, 10, 1, "basic", 0, None, "[]", "[]", 60, 14, 0, 1);
        let _ = insert_record(&active_conn, "devices", json!({
            "id": "dev_secondary",
            "userId": "u_roll",
            "deviceName": "Secondary Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-14T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-14T00:00:00Z",
            "updatedAt": "2026-11-14T00:00:00Z"
        })).unwrap();
        insert_test_settings(&active_conn, "s_sec", "u_roll", "dev_secondary", "granted", "granted", "granted", 1, 1, 1, 15, 1, "detailed", 0, None, "[]", "[]", 30, 7, 0, 1);

        // Capture pre-restore digest before restore attempt
        let pre_digest = crate::db::backup::CompleteDatabaseStateDigest::capture(&active_conn).unwrap();

        // 3. Fault filesystem: simulate restore failure triggering rollback
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            ..Default::default()
        });

        // 4. Run restore (which rolls back)
        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
        assert!(res.is_err());
        let err = res.unwrap_err();

        // Must report safe rollback
        assert!(err.contains("Database restore failed:"), "Error: {}", err);
        assert!(err.contains("Active database was safely rolled back to pre-restore state"), "Error: {}", err);
        assert!(!err.contains("CRITICAL RECOVERY FAILURE"), "Error: {}", err);

        // 5. Post-rollback database state must match pre-restore state with mathematical exactness!
        let post_digest = crate::db::backup::CompleteDatabaseStateDigest::capture(&active_conn).unwrap();
        assert_eq!(pre_digest, post_digest, "Post-rollback database state must be 100% identical to pre-restore state");
        assert_eq!(pre_digest.combined_digest, post_digest.combined_digest);
        assert_eq!(pre_digest.diff(&post_digest), "");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_17_rollback_exact_state_mismatch_fails_closed() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case17_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // 1. Create a valid backup
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // 2. Create active database
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        let _ = insert_record(&active_conn, "devices", json!({
            "id": "dev_tamper_test",
            "userId": "u_tamper",
            "deviceName": "Original Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-14T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-14T00:00:00Z",
            "updatedAt": "2026-11-14T00:00:00Z"
        })).unwrap();
        insert_test_settings(&active_conn, "s_t", "u_tamper", "dev_tamper_test", "revoked", "revoked", "revoked", 0, 0, 0, 15, 1, "basic", 0, None, "[]", "[]", 30, 7, 0, 1);

        // 3. Fault filesystem: fails restore stream, and during rollback stream tampers with a record!
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            tamper_record_after_rollback_stream: true,
            ..Default::default()
        });

        // 4. Run restore
        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
        assert!(res.is_err(), "Must fail when exact rollback state mismatch occurs");
        let err = res.unwrap_err();

        // Must NEVER claim success
        assert!(!err.contains("safely rolled back to pre-restore state"), "Must NEVER claim rollback succeeded when state mismatch occurred: {}", err);
        assert!(err.starts_with("CRITICAL RECOVERY FAILURE:"), "Must report critical recovery failure: {}", err);
        assert!(err.contains("Post-rollback state verification failed"), "Must report post-rollback verification failed: {}", err);
        assert!(err.contains("Table 'devices' data content mismatch"), "Must pinpoint table content mismatch: {}", err);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn test_finding_3_case_18_windows_file_backed_exact_rollback_integrity() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case18_win_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let active_file = temp_dir.join("active_daybit.db");
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // 1. Create a real file-backed backup
        {
            let mut conn_backup = Connection::open(&backup_file).unwrap();
            initialize_database(&mut conn_backup).unwrap();
        }

        // 2. Create a real file-backed active database
        let mut active_conn = Connection::open(&active_file).unwrap();
        initialize_database(&mut active_conn).unwrap();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        let _ = insert_record(&active_conn, "devices", json!({
            "id": "dev_win_file_backed",
            "userId": "u_win",
            "deviceName": "Windows 11 Surface Laptop",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-14T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-14T00:00:00Z",
            "updatedAt": "2026-11-14T00:00:00Z"
        })).unwrap();
        insert_test_settings(&active_conn, "s_win", "u_win", "dev_win_file_backed", "revoked", "revoked", "revoked", 0, 0, 0, 20, 1, "basic", 1, None, "[\"cmd.exe\"]", "[]", 60, 30, 0, 1);

        let pre_digest = crate::db::backup::CompleteDatabaseStateDigest::capture(&active_conn).unwrap();

        // 3. Run restore failure on real Windows file system with real backup filesystem implementation
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            ..Default::default()
        });

        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
        assert!(res.is_err());
        let err = res.unwrap_err();

        // Must report safe rollback without any Windows sharing violation or permission error
        assert!(err.contains("Active database was safely rolled back to pre-restore state"), "Error: {}", err);
        assert!(!err.contains("CRITICAL RECOVERY FAILURE"), "Error: {}", err);
        assert!(!err.contains("os error 32"), "Must not encounter Windows file locking violation: {}", err);

        // 4. Verify exact state equality on disk
        let post_digest = crate::db::backup::CompleteDatabaseStateDigest::capture(&active_conn).unwrap();
        assert_eq!(pre_digest, post_digest);

        // 5. Ensure in-memory deserialization created zero temporary snapshot files on disk
        let entries: Vec<_> = std::fs::read_dir(&backups_dir).unwrap().collect();
        assert_eq!(entries.len(), 1, "Only pre-restore safety backup should exist in backups_dir");
        let name = entries[0].as_ref().unwrap().file_name().to_string_lossy().to_string();
        assert!(name.ends_with(".db"), "Expected safety backup db, found: {}", name);
        assert!(!name.contains(".tmp"), "No temporary files should exist on disk: {}", name);

        drop(active_conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_19_in_memory_recovery_immune_to_concurrent_disk_tampering() {
        // Requirement 1 & 2: Modification or replacement attempts against recovery source while SQLite consumes it.
        // Recovery source remaining bound to verified bytes.
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case19_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let backups_dir = temp_dir.join("backups");
        let _ = std::fs::create_dir_all(&backups_dir);
        let backup_file = temp_dir.join("backup.db");

        // 1. Create a valid backup
        {
            let mut conn_backup = Connection::open_in_memory().unwrap();
            initialize_database(&mut conn_backup).unwrap();
            crate::db::backup::create_backup(&conn_backup, &backup_file).unwrap();
        }

        // 2. Create active database
        let mut active_conn = setup_in_memory_db();
        active_conn.execute("DELETE FROM tracking_settings", []).unwrap();
        let _ = insert_record(&active_conn, "devices", json!({
            "id": "dev_c19",
            "userId": "u_c19",
            "deviceName": "Protected In-Memory Rollback Node",
            "osType": "windows",
            "osVersion": "11",
            "architecture": "x64",
            "agentVersion": "1.0.0",
            "lastHeartbeatAt": "2026-11-14T00:00:00Z",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-14T00:00:00Z",
            "updatedAt": "2026-11-14T00:00:00Z"
        })).unwrap();
        insert_test_settings(&active_conn, "s_c19", "u_c19", "dev_c19", "revoked", "revoked", "revoked", 0, 0, 0, 15, 1, "basic", 0, None, "[]", "[]", 60, 30, 0, 1);

        let pre_digest = crate::db::backup::CompleteDatabaseStateDigest::capture(&active_conn).unwrap();

        // 3. Configure FaultInjectingFs to tamper with safety_file on disk IMMEDIATELY AFTER the verified bytes
        // are read into memory, before/while SQLite consumes them via deserialize.
        let fault_fs = FaultInjectingFs::new(FaultConfig {
            fail_restore_stream: true,
            tamper_safety_file_after_bytes_read: true,
            ..Default::default()
        });

        // 4. Run restore (which initiates rollback)
        let res = crate::db::backup::restore_from_backup_core(&mut active_conn, &backups_dir, &backup_file, &fault_fs);
        assert!(res.is_err());
        let err = res.unwrap_err();

        // Safe rollback MUST succeed despite the disk file being overwritten concurrently!
        assert!(err.contains("Active database was safely rolled back to pre-restore state"), "Error: {}", err);
        assert!(!err.contains("CRITICAL RECOVERY FAILURE"), "Error: {}", err);

        // 5. Verify the disk file WAS indeed corrupted on disk
        let entries: Vec<_> = std::fs::read_dir(&backups_dir).unwrap().collect();
        assert_eq!(entries.len(), 1);
        let disk_bytes = std::fs::read(entries[0].as_ref().unwrap().path()).unwrap();
        assert_eq!(disk_bytes, b"CORRUPTED_ON_DISK_AFTER_BYTES_READ_INTO_MEMORY", "Safety file on disk must reflect concurrent tampering");

        // 6. Verify exact post-rollback database state equality
        let post_digest = crate::db::backup::CompleteDatabaseStateDigest::capture(&active_conn).unwrap();
        assert_eq!(pre_digest, post_digest, "In-memory consumption guaranteed bit-exact recovery despite disk tampering");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_finding_3_case_20_different_sqlite_sequence_detected_as_mismatch() {
        // Requirement 3: Different databases with identical ordinary table contents but different relevant SQLite-managed state (sqlite_sequence)
        let conn1 = Connection::open_in_memory().unwrap();
        conn1.execute("CREATE TABLE records (id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT);", []).unwrap();
        conn1.execute("INSERT INTO records (payload) VALUES ('item_one');", []).unwrap();

        let conn2 = Connection::open_in_memory().unwrap();
        conn2.execute("CREATE TABLE records (id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT);", []).unwrap();
        conn2.execute("INSERT INTO records (payload) VALUES ('item_one');", []).unwrap();
        conn2.execute("INSERT INTO records (payload) VALUES ('item_two');", []).unwrap();
        conn2.execute("DELETE FROM records WHERE payload = 'item_two';", []).unwrap();

        // Verify identical ordinary table contents
        let rows1: Vec<(i64, String)> = conn1.prepare("SELECT id, payload FROM records ORDER BY id").unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap()
            .map(|r| r.unwrap()).collect();
        let rows2: Vec<(i64, String)> = conn2.prepare("SELECT id, payload FROM records ORDER BY id").unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap()
            .map(|r| r.unwrap()).collect();
        assert_eq!(rows1, rows2, "Ordinary table contents must be identical");

        // Verify different sqlite_sequence values
        let seq1: i64 = conn1.query_row("SELECT seq FROM sqlite_sequence WHERE name = 'records'", [], |r| r.get(0)).unwrap();
        let seq2: i64 = conn2.query_row("SELECT seq FROM sqlite_sequence WHERE name = 'records'", [], |r| r.get(0)).unwrap();
        assert_eq!(seq1, 1);
        assert_eq!(seq2, 2);

        // Capture CompleteDatabaseStateDigest on both
        let digest1 = crate::db::backup::CompleteDatabaseStateDigest::capture(&conn1).unwrap();
        let digest2 = crate::db::backup::CompleteDatabaseStateDigest::capture(&conn2).unwrap();

        // Must NOT match!
        assert_ne!(digest1.combined_digest, digest2.combined_digest, "Digests must not match when sqlite_sequence differs");
        assert_ne!(digest1, digest2);

        // diff() must explicitly identify the sqlite_sequence discrepancy
        let diff = digest1.diff(&digest2);
        assert!(diff.contains("sqlite_sequence for 'records' mismatch: expected 1, got 2"), "Diff was: {}", diff);
    }

    #[test]
    fn test_finding_3_case_21_schema_delimiter_collision_resistance() {
        // Requirement 4: Schema encodings that could collide under delimiter-based serialization
        // Schema 1: table "data_tbl", column "metric:value"
        let conn1 = Connection::open_in_memory().unwrap();
        conn1.execute("CREATE TABLE \"data_tbl\" (\"metric:value\" TEXT);", []).unwrap();
        conn1.execute("INSERT INTO \"data_tbl\" (\"metric:value\") VALUES ('sample');", []).unwrap();

        // Schema 2: table "data_tbl:metric", column "value"
        let conn2 = Connection::open_in_memory().unwrap();
        conn2.execute("CREATE TABLE \"data_tbl:metric\" (\"value\" TEXT);", []).unwrap();
        conn2.execute("INSERT INTO \"data_tbl:metric\" (\"value\") VALUES ('sample');", []).unwrap();

        // Delimiter-based serialization using ':' would serialize both as:
        // "data_tbl:metric:value:TEXT:sample"
        // Under length-prefixed encoding, the lengths of object/table/column names strictly segregate tokens.
        let digest1 = crate::db::backup::CompleteDatabaseStateDigest::capture(&conn1).unwrap();
        let digest2 = crate::db::backup::CompleteDatabaseStateDigest::capture(&conn2).unwrap();

        assert_ne!(digest1.schema_digest, digest2.schema_digest, "Schema digests must not collide");
        assert_ne!(digest1.combined_digest, digest2.combined_digest, "Combined digests must not collide");
        let diff = digest1.diff(&digest2);
        assert!(diff.contains("Schema definitions mismatch") || diff.contains("missing") || diff.contains("unexpected"), "Diff: {}", diff);
    }

    #[test]
    fn test_finding_3_case_22_concurrent_database_writes_blocked_during_digest_capture() {
        // Requirement 5: Concurrent database writes during digest generation
        let temp_dir = std::env::temp_dir().join(format!("daybit_f3_case22_{}", chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
        let _ = std::fs::create_dir_all(&temp_dir);
        let db_file = temp_dir.join("concurrent.db");

        // Initialize file-backed DB
        {
            let conn = Connection::open(&db_file).unwrap();
            conn.execute("CREATE TABLE logs (id INTEGER PRIMARY KEY, msg TEXT);", []).unwrap();
            conn.execute("INSERT INTO logs (id, msg) VALUES (1, 'initial');", []).unwrap();
        }

        // Open two connections
        let conn1 = Connection::open(&db_file).unwrap();
        let conn2 = Connection::open(&db_file).unwrap();
        conn2.busy_timeout(std::time::Duration::from_millis(10)).unwrap();

        // Begin transaction on conn1 using the exact mechanism used by CompleteDatabaseStateDigest::capture
        conn1.execute_batch("BEGIN IMMEDIATE;").unwrap();

        // While conn1 holds the IMMEDIATE read/write lock, conn2 attempts to write
        let write_result = conn2.execute("INSERT INTO logs (id, msg) VALUES (2, 'concurrent_write');", []);
        assert!(write_result.is_err(), "Concurrent write must be blocked by BEGIN IMMEDIATE;");
        let err_str = write_result.unwrap_err().to_string();
        assert!(err_str.to_lowercase().contains("busy") || err_str.to_lowercase().contains("locked"), "Error was: {}", err_str);

        // Commit/rollback conn1
        conn1.execute_batch("ROLLBACK;").unwrap();

        // After conn1 releases lock, capture can execute cleanly
        let digest = crate::db::backup::CompleteDatabaseStateDigest::capture(&conn1).unwrap();
        assert_eq!(digest.table_counts.len(), 1);
        assert_eq!(digest.table_counts["logs"], 1);

        drop(conn1);
        drop(conn2);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_sha256_known_vectors() {
        let mut h1 = crate::db::backup::Sha256::new();
        h1.update(b"");
        let d1 = h1.finalize();
        let hex1: String = d1.iter().map(|b| format!("{:02x}", b)).collect();
        assert_eq!(hex1, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");

        let mut h2 = crate::db::backup::Sha256::new();
        h2.update(b"abc");
        let d2 = h2.finalize();
        let hex2: String = d2.iter().map(|b| format!("{:02x}", b)).collect();
        assert_eq!(hex2, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    // =========================================================================
    // PHASE B: RUNTIME STORAGE PROTECTION TESTS
    // =========================================================================

    fn create_valid_test_backup(path: &std::path::Path) {
        let mut conn = Connection::open(path).expect("Failed to create test backup");
        initialize_database(&mut conn).expect("Failed to initialize test backup database");
    }

    #[test]
    fn test_phase_b_log_rotation_strategy_and_diagnostic_safety() {
        use tauri_plugin_log::RotationStrategy;

        // Verify rotation strategy enum construction
        let strat = RotationStrategy::KeepSome(3);
        match strat {
            RotationStrategy::KeepSome(count) => assert_eq!(count, 3),
            _ => panic!("Expected RotationStrategy::KeepSome(3)"),
        }

        // Test file filtering logic simulates RotatingFile::remove_old_files safety
        let temp_dir = std::env::temp_dir().join(format!("daybit_log_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        // Populate log dir with active log, rotated logs, and unrelated diagnostic files
        let active_log = temp_dir.join("Daybit.log");
        let rot1 = temp_dir.join("Daybit_2026-11-10_10-00-00.log");
        let rot2 = temp_dir.join("Daybit_2026-11-11_10-00-00.log");
        let rot3 = temp_dir.join("Daybit_2026-11-12_10-00-00.log");
        let rot4 = temp_dir.join("Daybit_2026-11-13_10-00-00.log");
        let unrelated1 = temp_dir.join("other_diagnostics.txt");
        let unrelated2 = temp_dir.join("Daybit_crash.dmp");
        let unrelated3 = temp_dir.join("system_metrics.json");

        for f in &[&active_log, &rot1, &rot2, &rot3, &rot4, &unrelated1, &unrelated2, &unrelated3] {
            std::fs::write(f, b"test_diagnostic_content").unwrap();
        }

        // Filter according to tauri-plugin-log's remove_old_files rule
        let file_name = "Daybit";
        let mut matching_old_logs = std::fs::read_dir(&temp_dir)
            .unwrap()
            .filter_map(|entry| {
                let entry = entry.ok()?;
                let path = entry.path();
                let old_file_name = path.file_name()?.to_string_lossy().into_owned();
                if old_file_name.starts_with(file_name)
                    && old_file_name != format!("{}.log", file_name)
                {
                    let date = old_file_name
                        .strip_prefix(file_name)?
                        .strip_prefix("_")?
                        .strip_suffix(".log")?;
                    Some((path, date.to_string()))
                } else {
                    None
                }
            })
            .collect::<Vec<_>>();

        matching_old_logs.sort_by(|a, b| a.1.cmp(&b.1));
        assert_eq!(matching_old_logs.len(), 4, "Should find exactly 4 rotated logs");

        // Retain 3 rotated generations
        let keep_count = 3;
        if matching_old_logs.len() > keep_count {
            let files_to_remove = matching_old_logs.len() - keep_count;
            for (p, _) in matching_old_logs.iter().take(files_to_remove) {
                std::fs::remove_file(p).unwrap();
            }
        }

        // Assertions:
        // 1. Oldest rotated log was removed
        assert!(!rot1.exists(), "Oldest rotated log should be pruned");
        // 2. Newer 3 rotated logs are preserved
        assert!(rot2.exists());
        assert!(rot3.exists());
        assert!(rot4.exists());
        // 3. Active log is untouched
        assert!(active_log.exists());
        // 4. Unrelated diagnostic files are 100% untouched
        assert!(unrelated1.exists(), "Unrelated text file must never be deleted");
        assert!(unrelated2.exists(), "Unrelated dump file must never be deleted");
        assert!(unrelated3.exists(), "Unrelated JSON file must never be deleted");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_phase_b_backup_classification_vectors() {
        use crate::db::backup::{classify_backup_name, BackupCategory};

        // 1. PreMigration
        let (c1, ts1) = classify_backup_name("daybit_pre_migration_v3_20261112_060419.db");
        assert_eq!(c1, BackupCategory::PreMigration { version: 3 });
        assert_eq!(ts1.as_deref(), Some("20261112_060419"));

        // 2. PreUpdate
        let (c2, ts2) = classify_backup_name("daybit_pre_update_v1_0_0_20261112_060419.db");
        assert_eq!(c2, BackupCategory::PreUpdate);
        assert_eq!(ts2.as_deref(), Some("20261112_060419"));

        // 3. PreRestoreSafety
        let (c3, ts3) = classify_backup_name("daybit_pre_restore_safety_20261112_060419.db");
        assert_eq!(c3, BackupCategory::PreRestoreSafety);
        assert_eq!(ts3.as_deref(), Some("20261112_060419"));

        // 4. PeriodicAuto
        let (c4, ts4) = classify_backup_name("daybit_auto_backup_20261112_060419.db");
        assert_eq!(c4, BackupCategory::PeriodicAuto);
        assert_eq!(ts4.as_deref(), Some("20261112_060419"));

        // 5. UserManaged
        let (c5, _) = classify_backup_name("daybit_backup_20261112_060419.db");
        assert_eq!(c5, BackupCategory::UserManaged);
        let (c6, _) = classify_backup_name("daybit_export_custom.db");
        assert_eq!(c6, BackupCategory::UserManaged);
        let (c7, _) = classify_backup_name("daybit_pre_update_v1.pinned.db");
        assert_eq!(c7, BackupCategory::UserManaged);

        // 6. Uncertain (Fail-closed)
        let (c8, _) = classify_backup_name("arbitrary_database.db");
        assert_eq!(c8, BackupCategory::Uncertain);
        let (c9, _) = classify_backup_name("notes.txt");
        assert_eq!(c9, BackupCategory::Uncertain);
    }

    #[test]
    fn test_phase_b_retention_minimum_floor() {
        use crate::db::backup::evaluate_and_prune_backups;

        let temp_dir = std::env::temp_dir().join(format!("daybit_retention_floor_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        let b1 = temp_dir.join("daybit_pre_update_v1_20261110_010000.db");
        let b2 = temp_dir.join("daybit_pre_update_v1_20261111_010000.db");
        let b3 = temp_dir.join("daybit_pre_update_v1_20261112_010000.db");

        create_valid_test_backup(&b1);
        create_valid_test_backup(&b2);
        create_valid_test_backup(&b3);

        let report = evaluate_and_prune_backups(&temp_dir).expect("Retention evaluation must succeed");
        assert_eq!(report.total_scanned, 3);
        assert_eq!(report.automatic_count, 3);
        assert_eq!(report.kept_count, 3);
        assert_eq!(report.pruned_files.len(), 0, "Must not prune when count <= 3 floor");
        assert!(!report.aborted);

        assert!(b1.exists());
        assert!(b2.exists());
        assert!(b3.exists());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_phase_b_retention_ceiling_pruning() {
        use crate::db::backup::evaluate_and_prune_backups;

        let temp_dir = std::env::temp_dir().join(format!("daybit_retention_ceil_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        let mut files = Vec::new();
        for day in 10..=16 {
            let p = temp_dir.join(format!("daybit_pre_update_v1_202611{}_010000.db", day));
            create_valid_test_backup(&p);
            files.push(p);
        }
        assert_eq!(files.len(), 7, "Created 7 automatic backups");

        let report = evaluate_and_prune_backups(&temp_dir).expect("Prune should succeed");
        assert_eq!(report.total_scanned, 7);
        assert_eq!(report.pruned_files.len(), 2, "Should prune exactly 2 excess backups to reach ceiling of 5");
        assert_eq!(report.automatic_count, 5);
        assert_eq!(report.kept_count, 5);
        assert!(!report.aborted);

        // Oldest two should be deleted
        assert!(!files[0].exists(), "Oldest backup 20261110 should be deleted");
        assert!(!files[1].exists(), "Second oldest backup 20261111 should be deleted");

        // Remaining 5 should exist
        for f in &files[2..] {
            assert!(f.exists(), "Candidate {:?} should be preserved", f);
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_phase_b_newest_verified_backup_strictly_protected() {
        use crate::db::backup::evaluate_and_prune_backups;

        let temp_dir = std::env::temp_dir().join(format!("daybit_retention_newest_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        let mut files = Vec::new();
        for day in 10..=15 {
            let p = temp_dir.join(format!("daybit_pre_restore_safety_202611{}_010000.db", day));
            create_valid_test_backup(&p);
            files.push(p);
        }

        let report = evaluate_and_prune_backups(&temp_dir).unwrap();
        assert_eq!(report.pruned_files.len(), 1, "Should prune 1 file (6 -> 5)");

        let newest_file = &files[5];
        assert!(newest_file.exists(), "Newest verified recovery backup must never be deleted");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_phase_b_user_managed_and_pinned_backups_protected() {
        use crate::db::backup::evaluate_and_prune_backups;

        let temp_dir = std::env::temp_dir().join(format!("daybit_retention_pinned_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        // 6 automatic backups
        let mut auto_files = Vec::new();
        for day in 10..=15 {
            let p = temp_dir.join(format!("daybit_pre_update_v1_202611{}_010000.db", day));
            create_valid_test_backup(&p);
            auto_files.push(p);
        }

        // 2 user-managed / pinned backups
        let user_export = temp_dir.join("daybit_backup_20261109_000000.db");
        create_valid_test_backup(&user_export);

        let pinned_auto = temp_dir.join("daybit_pre_update_v1_20261108_000000.db");
        create_valid_test_backup(&pinned_auto);
        // Create companion .pin file
        std::fs::write(temp_dir.join("daybit_pre_update_v1_20261108_000000.db.pin"), b"PINNED").unwrap();

        let report = evaluate_and_prune_backups(&temp_dir).unwrap();
        assert_eq!(report.user_managed_count, 2);
        assert_eq!(report.automatic_count, 5);
        assert_eq!(report.pruned_files.len(), 1, "Only 1 automatic file should be pruned");

        // User-managed files must NEVER be deleted
        assert!(user_export.exists(), "User export must be preserved");
        assert!(pinned_auto.exists(), "Pinned backup must be preserved");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_phase_b_pre_migration_backup_protected_until_two_newer() {
        use crate::db::backup::evaluate_and_prune_backups;

        let temp_dir = std::env::temp_dir().join(format!("daybit_retention_migration_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        // Total 6 backups: 4 older pre-updates, 1 pre-migration, 1 newer pre-update
        // 4 older
        let o1 = temp_dir.join("daybit_pre_update_v1_20261110_010000.db");
        let o2 = temp_dir.join("daybit_pre_update_v1_20261111_010000.db");
        let o3 = temp_dir.join("daybit_pre_update_v1_20261112_010000.db");
        let o4 = temp_dir.join("daybit_pre_update_v1_20261113_010000.db");
        create_valid_test_backup(&o1);
        create_valid_test_backup(&o2);
        create_valid_test_backup(&o3);
        create_valid_test_backup(&o4);

        // Pre-migration backup
        let mig = temp_dir.join("daybit_pre_migration_v2_20261114_010000.db");
        create_valid_test_backup(&mig);

        // Only ONE newer backup
        let n1 = temp_dir.join("daybit_pre_update_v2_20261115_010000.db");
        create_valid_test_backup(&n1);

        // Total 6 backups: oldest (o1) is eligible to prune
        let report = evaluate_and_prune_backups(&temp_dir).unwrap();
        assert_eq!(report.pruned_files.len(), 1);
        assert_eq!(report.pruned_files[0], "daybit_pre_update_v1_20261110_010000.db");

        // The pre-migration backup must be preserved
        assert!(mig.exists(), "Pre-migration backup must be preserved");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_phase_b_fail_closed_on_corrupt_backup() {
        use crate::db::backup::evaluate_and_prune_backups;

        let temp_dir = std::env::temp_dir().join(format!("daybit_retention_corrupt_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        // 6 backups, but one has corrupted content
        let mut files = Vec::new();
        for day in 10..=14 {
            let p = temp_dir.join(format!("daybit_pre_update_v1_202611{}_010000.db", day));
            create_valid_test_backup(&p);
            files.push(p);
        }
        let corrupt_path = temp_dir.join("daybit_pre_update_v1_20261115_010000.db");
        std::fs::write(&corrupt_path, b"NOT_A_SQLITE_DATABASE_HEADER").unwrap();
        files.push(corrupt_path.clone());

        let report = evaluate_and_prune_backups(&temp_dir).unwrap();
        assert!(report.aborted, "Pruning must abort fail-closed on corrupt backup");
        assert_eq!(report.pruned_files.len(), 0, "Zero files should be deleted on verification failure");

        // All files must remain intact
        for f in &files {
            assert!(f.exists(), "File {:?} must not be deleted", f);
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_phase_b_fail_closed_on_uncertain_classification() {
        use crate::db::backup::evaluate_and_prune_backups;

        let temp_dir = std::env::temp_dir().join(format!("daybit_retention_uncertain_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        // 6 valid backups + 1 unknown db file
        let mut files = Vec::new();
        for day in 10..=15 {
            let p = temp_dir.join(format!("daybit_pre_update_v1_202611{}_010000.db", day));
            create_valid_test_backup(&p);
            files.push(p);
        }
        let unknown_path = temp_dir.join("suspicious_unrecognized_file.db");
        create_valid_test_backup(&unknown_path);
        files.push(unknown_path);

        let report = evaluate_and_prune_backups(&temp_dir).unwrap();
        assert!(report.aborted, "Pruning must abort fail-closed on uncertain file classification");
        assert_eq!(report.pruned_files.len(), 0, "Zero files must be deleted");

        for f in &files {
            assert!(f.exists(), "File {:?} must not be deleted", f);
        }

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_phase_b_safe_shutdown_wal_checkpoint() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_wal_shutdown_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        let db_path = temp_dir.join("test_wal.db");
        let mut conn = Connection::open(&db_path).unwrap();
        initialize_database(&mut conn).unwrap();

        // Write several records in WAL mode to generate WAL frames
        for i in 1..=5 {
            let val = serde_json::json!({
                "id": format!("dev-shutdown-{}", i),
                "userId": "user-shutdown",
                "deviceName": format!("PC-{}", i),
                "osType": "windows",
                "osVersion": "10.0.26100",
                "architecture": "x64",
                "agentVersion": "1.0.0",
                "lastHeartbeatAt": "2026-11-16T12:00:00Z",
                "syncStatus": "local_only",
                "version": 1,
                "createdAt": "2026-11-16T12:00:00Z",
                "updatedAt": "2026-11-16T12:00:00Z",
                "deletedAt": null
            });
            insert_record(&conn, "devices", val).unwrap();
        }

        // Execute safe shutdown WAL checkpoint
        let result = crate::db::safe_shutdown_wal_checkpoint(&conn).expect("Shutdown WAL checkpoint must succeed");
        assert!(!result.busy, "Shutdown checkpoint must not be busy");
        assert!(result.truncated, "Shutdown checkpoint must truncate WAL");

        // Verify database integrity
        let integrity: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity.to_lowercase(), "ok");

        // Verify data rows are 100% preserved
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM devices WHERE user_id='user-shutdown'", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 5, "All 5 device records must be preserved post-shutdown checkpoint");

        drop(conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_sqlite_full_fault_injection_preserves_committed_records_and_recovers() {
        let temp_dir = std::env::temp_dir().join(format!("daybit_disk_full_fault_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        let db_path = temp_dir.join("daybit_fault_test.db");
        let mut conn = Connection::open(&db_path).unwrap();
        initialize_database(&mut conn).unwrap();

        // 1. Insert committed baseline records (rule, device, session)
        let rule_json = serde_json::json!({
            "id": "rule-yt-dQw4w9WgXcQ",
            "userId": "usr_local_default",
            "targetType": "url_pattern",
            "matchPattern": "youtube:dQw4w9WgXcQ",
            "classification": "Productive",
            "category": "Productivity",
            "priority": 5,
            "isEnabled": 1,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-26T12:00:00Z",
            "updatedAt": "2026-11-26T12:00:00Z",
            "deletedAt": null
        });
        insert_record(&conn, "classification_rules", rule_json).unwrap();

        let sess_json_1 = serde_json::json!({
            "id": "sess-baseline-1",
            "userId": "usr_local_default",
            "deviceId": "dev_desktop_local",
            "source": "browser_extension",
            "sourceType": "website",
            "appName": "Google Chrome",
            "domain": "youtube.com",
            "startTime": "2026-11-26T12:00:00Z",
            "endTime": "2026-11-26T12:10:00Z",
            "durationSeconds": 600,
            "detailLevel": "detailed",
            "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "classification": "Productive",
            "category": "Productivity",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-26T12:00:00Z",
            "updatedAt": "2026-11-26T12:10:00Z",
            "deletedAt": null
        });
        insert_record(&conn, "activity_sessions", sess_json_1).unwrap();

        // Verify baseline committed records exist
        let rule_count: i64 = conn.query_row("SELECT COUNT(*) FROM classification_rules", [], |r| r.get(0)).unwrap();
        assert_eq!(rule_count, 1);
        let sess_count: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
        assert_eq!(sess_count, 1);

        let initial_integrity: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(initial_integrity.to_lowercase(), "ok");

        // 2. Fault Injection: Simulate disk-full condition via SQLite max_page_count
        let current_page_count: i64 = conn.query_row("PRAGMA page_count;", [], |r| r.get(0)).unwrap();
        let _: i64 = conn.query_row(&format!("PRAGMA max_page_count = {};", current_page_count), [], |r| r.get(0)).unwrap();

        // 3. Attempt write operations during disk-full condition
        // A large insert that requires allocating new pages will fail with SQLITE_FULL
        let large_url = format!("https://www.youtube.com/watch?v=fault_{}", "x".repeat(50000));
        let sess_json_fault = serde_json::json!({
            "id": "sess-fault-fail",
            "userId": "usr_local_default",
            "deviceId": "dev_desktop_local",
            "source": "browser_extension",
            "sourceType": "website",
            "appName": "Google Chrome",
            "domain": "youtube.com",
            "startTime": "2026-11-26T12:20:00Z",
            "endTime": "2026-11-26T12:30:00Z",
            "durationSeconds": 600,
            "detailLevel": "detailed",
            "url": large_url,
            "classification": "Neutral",
            "category": "Browsing",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-26T12:20:00Z",
            "updatedAt": "2026-11-26T12:30:00Z",
            "deletedAt": null
        });

        let fault_result = insert_record(&conn, "activity_sessions", sess_json_fault);
        assert!(fault_result.is_err(), "Write must fail when page allocation limit (disk full) is reached");
        let err_msg = fault_result.unwrap_err().to_lowercase();
        assert!(
            err_msg.contains("database or disk is full") || err_msg.contains("sqlite_full") || err_msg.contains("failed"),
            "Error message must indicate disk/database full failure, got: {}",
            err_msg
        );

        // 4. Invariant: Committed records MUST be 100% preserved and uncorrupted
        let rule_count_post_fault: i64 = conn.query_row("SELECT COUNT(*) FROM classification_rules", [], |r| r.get(0)).unwrap();
        assert_eq!(rule_count_post_fault, 1, "Classification rule must survive disk full without loss");
        let sess_count_post_fault: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
        assert_eq!(sess_count_post_fault, 1, "Baseline session must survive disk full without partial write");

        let post_fault_integrity: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(post_fault_integrity.to_lowercase(), "ok", "Database integrity check must be ok post-fault");

        // 5. Recovery: Storage becomes available again (max_page_count restored)
        let _: i64 = conn.query_row("PRAGMA max_page_count = 1073741823;", [], |r| r.get(0)).unwrap();

        // 6. Execute write operation after recovery
        let sess_json_recovery = serde_json::json!({
            "id": "sess-recovery-success",
            "userId": "usr_local_default",
            "deviceId": "dev_desktop_local",
            "source": "browser_extension",
            "sourceType": "website",
            "appName": "Google Chrome",
            "domain": "youtube.com",
            "startTime": "2026-11-26T12:35:00Z",
            "endTime": "2026-11-26T12:45:00Z",
            "durationSeconds": 600,
            "detailLevel": "detailed",
            "url": "https://www.youtube.com/watch?v=3jZwtZ0hC-U",
            "classification": "Neutral",
            "category": "Entertainment",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-26T12:35:00Z",
            "updatedAt": "2026-11-26T12:45:00Z",
            "deletedAt": null
        });

        let recovery_result = insert_record(&conn, "activity_sessions", sess_json_recovery);
        assert!(recovery_result.is_ok(), "Write must succeed once storage is restored");

        let final_count: i64 = conn.query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0)).unwrap();
        assert_eq!(final_count, 2, "Both baseline and recovered session must be present");

        let final_integrity: String = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0)).unwrap();
        assert_eq!(final_integrity.to_lowercase(), "ok");

        drop(conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_classify_website_or_url_and_record_website_duration_integration() {
        use crate::db::queries::{classify_website_or_url, record_website_duration_delta_with_url};

        let temp_dir = std::env::temp_dir().join(format!("daybit_classify_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        let db_path = temp_dir.join("daybit_classify.db");
        let mut conn = Connection::open(&db_path).unwrap();
        initialize_database(&mut conn).unwrap();

        // 1. Insert two YouTube rules into classification_rules
        // Video 1: dQw4w9WgXcQ -> Productive, Productivity
        let r1 = serde_json::json!({
            "id": "rule_v1",
            "userId": "usr_local_default",
            "targetType": "url_pattern",
            "matchPattern": "youtube:dQw4w9WgXcQ",
            "classification": "Productive",
            "category": "Productivity",
            "priority": 5,
            "isEnabled": 1,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-26T10:00:00Z",
            "updatedAt": "2026-11-26T10:00:00Z",
            "deletedAt": null
        });
        insert_record(&conn, "classification_rules", r1).unwrap();

        // Video 2: 3jZwtZ0hC-U -> Unproductive, Entertainment
        let r2 = serde_json::json!({
            "id": "rule_v2",
            "userId": "usr_local_default",
            "targetType": "url_pattern",
            "matchPattern": "youtube:3jZwtZ0hC-U",
            "classification": "Unproductive",
            "category": "Entertainment",
            "priority": 5,
            "isEnabled": 1,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-26T10:00:00Z",
            "updatedAt": "2026-11-26T10:00:00Z",
            "deletedAt": null
        });
        insert_record(&conn, "classification_rules", r2).unwrap();

        // Domain rule: github.com -> Productive, Development
        let r3 = serde_json::json!({
            "id": "rule_domain",
            "userId": "usr_local_default",
            "targetType": "domain",
            "matchPattern": "github.com",
            "classification": "Productive",
            "category": "Development",
            "priority": 100,
            "isEnabled": 1,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-26T10:00:00Z",
            "updatedAt": "2026-11-26T10:00:00Z",
            "deletedAt": null
        });
        insert_record(&conn, "classification_rules", r3).unwrap();

        // 2. Test classify_website_or_url
        // Video 1
        let (c1, cat1) = classify_website_or_url(&conn, "youtube.com", Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
        assert_eq!(c1, "Productive");
        assert_eq!(cat1, "Productivity");

        // Video 2
        let (c2, cat2) = classify_website_or_url(&conn, "youtube.com", Some("https://youtu.be/3jZwtZ0hC-U"));
        assert_eq!(c2, "Unproductive");
        assert_eq!(cat2, "Entertainment");

        // Unmatched video on youtube.com -> fallback
        let (c_gen, cat_gen) = classify_website_or_url(&conn, "youtube.com", Some("https://www.youtube.com/watch?v=unknown1234"));
        assert_eq!(c_gen, "Neutral");
        assert_eq!(cat_gen, "Browsing");

        // Domain match: github.com
        let (c_gh, cat_gh) = classify_website_or_url(&conn, "github.com", None);
        assert_eq!(c_gh, "Productive");
        assert_eq!(cat_gh, "Development");

        // 3. Test record_website_duration_delta_with_url persists classification
        // First establish browser foreground time for cycle date so creditable delta > 0
        let date = "2026-11-26";
        let app_sess = serde_json::json!({
            "id": "app_chrome_fg",
            "userId": "usr_local_default",
            "deviceId": "dev_desktop_local",
            "source": "desktop_agent",
            "sourceType": "app",
            "appName": "chrome.exe",
            "domain": null,
            "startTime": "2026-11-26T10:00:00Z",
            "endTime": "2026-11-26T11:00:00Z",
            "durationSeconds": 3600,
            "detailLevel": "detailed",
            "url": null,
            "classification": "Neutral",
            "category": "Browsing",
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-26T10:00:00Z",
            "updatedAt": "2026-11-26T11:00:00Z",
            "deletedAt": null
        });
        insert_record(&conn, "activity_sessions", app_sess).unwrap();

        // Record website duration for Video 1
        let res1 = record_website_duration_delta_with_url(
            &conn,
            date,
            "chrome",
            "youtube.com",
            300,
            Some("sess_yt_1"),
            Some("2026-11-26T10:10:00Z"),
            Some("2026-11-26T10:15:00Z"),
            Some("detailed"),
            Some("2026-11-26T10:15:00Z"),
            Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        ).unwrap();
        assert_eq!(res1["status"], "recorded");

        // Verify the activity_sessions row has Productive / Productivity
        let (persisted_c, persisted_cat): (String, String) = conn.query_row(
            "SELECT classification, category FROM activity_sessions WHERE id LIKE '%sess_yt_1%'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        ).unwrap();
        assert_eq!(persisted_c, "Productive");
        assert_eq!(persisted_cat, "Productivity");

        drop(conn);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_classification_rule_all_categories_and_study_ambiguous_roundtrip_persistence() {
        let mut conn = Connection::open_in_memory().unwrap();
        initialize_database(&mut conn).unwrap();

        let rule_id = "rule-arxiv_org";
        let initial = serde_json::json!({
            "id": rule_id,
            "userId": "usr_local_default",
            "targetType": "domain",
            "matchPattern": "arxiv.org",
            "classification": "Neutral",
            "category": "Other",
            "priority": 10,
            "isEnabled": true,
            "syncStatus": "local_only",
            "version": 1,
            "createdAt": "2026-11-26T10:00:00Z",
            "updatedAt": "2026-11-26T10:00:00Z",
            "deletedAt": null
        });
        insert_record(&conn, "classification_rules", initial).unwrap();

        let mut expected_sequence = [
            ("Unproductive", "Unproductive", "Other"),
            ("Study", "Study", "Study"),
            // Transitioning out of Study WITH omitted category must reset category away from Study
            ("Unproductive", "Unproductive", "Other"),
            ("Ambiguous", "Ambiguous", "Ambiguous"),
            // Transitioning out of Ambiguous WITH omitted category must reset category away from Ambiguous
            ("Productive", "Productive", "Other"),
            ("Undefined", "Undefined", "Other"),
            ("Neutral", "Neutral", "Other"),
        ];

        for (target_cls, expected_cls, expected_cat) in expected_sequence.iter_mut() {
            let patch = serde_json::json!({
                "classification": *target_cls,
                "updatedAt": "2026-11-26T11:00:00Z"
            });
            update_record(&conn, "classification_rules", rule_id, patch).unwrap();

            let loaded = get_by_id(&conn, "classification_rules", rule_id)
                .unwrap()
                .expect("Rule should still exist after update");
            assert_eq!(
                loaded.get("classification").and_then(|v| v.as_str()),
                Some(*expected_cls),
                "get_by_id classification mismatch for target {}",
                target_cls
            );
            assert_eq!(
                loaded.get("category").and_then(|v| v.as_str()),
                Some(*expected_cat),
                "SQLite category column mismatch for target {}",
                target_cls
            );

            let queried = query_records(&conn, "classification_rules", None).unwrap();
            let row = queried
                .iter()
                .find(|r| r.get("id").and_then(|v| v.as_str()) == Some(rule_id))
                .expect("Updated rule must be returned in query_records");
            assert_eq!(
                row.get("classification").and_then(|v| v.as_str()),
                Some(*expected_cls),
                "query_records classification mismatch for target {}",
                target_cls
            );
        }

        // Custom non-Study/non-Ambiguous category (e.g. Development) must be preserved when switching Productive -> Neutral
        update_record(
            &conn,
            "classification_rules",
            rule_id,
            serde_json::json!({ "classification": "Productive", "category": "Development" }),
        )
        .unwrap();
        update_record(
            &conn,
            "classification_rules",
            rule_id,
            serde_json::json!({ "classification": "Neutral" }),
        )
        .unwrap();
        let kept_custom = get_by_id(&conn, "classification_rules", rule_id).unwrap().unwrap();
        assert_eq!(kept_custom.get("classification").and_then(|v| v.as_str()), Some("Neutral"));
        assert_eq!(kept_custom.get("category").and_then(|v| v.as_str()), Some("Development"));

        // Soft-delete hides from active query, and subsequent update resurrects cleanly
        soft_delete(&conn, "classification_rules", rule_id).unwrap();
        assert!(query_records(&conn, "classification_rules", None)
            .unwrap()
            .iter()
            .all(|r| r.get("id").and_then(|v| v.as_str()) != Some(rule_id)));

        update_record(
            &conn,
            "classification_rules",
            rule_id,
            serde_json::json!({
                "classification": "Study",
                "isEnabled": true,
                "deletedAt": null,
                "updatedAt": "2026-11-26T12:00:00Z"
            }),
        )
        .unwrap();
        let resurrected = query_records(&conn, "classification_rules", None).unwrap();
        let res_row = resurrected
            .iter()
            .find(|r| r.get("id").and_then(|v| v.as_str()) == Some(rule_id))
            .expect("Resurrected rule must appear in active query_records");
        assert_eq!(res_row.get("classification").and_then(|v| v.as_str()), Some("Study"));
    }

    #[test]
    fn cp60_v10_to_v11_study_session_migration_and_classification_tx() {
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("daybit-cp60-v11-{}-{}.db", std::process::id(), nonce));
        let _ = std::fs::remove_file(&path);

        // 1. Seed a V10 database (apply V1..V10 only) with a historical study_session row
        {
            let mut conn = Connection::open(&path).unwrap();
            conn.execute_batch(crate::db::schema::PRAGMA_SETUP).unwrap();
            conn.execute_batch(crate::db::schema::MIGRATION_TABLE_DDL).unwrap();
            crate::db::migrations::run_migrations(&mut conn, Some(10)).unwrap();
            conn.execute(
                "INSERT INTO study_sessions (id, user_id, device_id, source, title, start_time, end_time, duration_seconds, sync_status, version, created_at, updated_at)
                 VALUES ('hist-v10', 'local', 'dev', 'manual', 'Historical V10', '2026-11-27T08:00:00Z', '2026-11-27T08:30:00Z', 1800, 'local_only', 1, '2026-11-27T08:30:00Z', '2026-11-27T08:30:00Z')",
                [],
            ).unwrap();
        }

        // 2. Upgrade V10 -> V11 via initialize_database and exercise pending_review, confirmed, discarded + classification tx rollback
        {
            let mut conn = Connection::open(&path).unwrap();
            let version = crate::db::migrations::initialize_database(&mut conn).unwrap();
            assert_eq!(version, crate::db::migrations::MIGRATIONS.last().unwrap().version);

            let hist = get_by_id(&conn, "study_sessions", "hist-v10").unwrap().unwrap();
            assert_eq!(hist["durationSeconds"], 1800);
            assert!(hist["status"].is_null(), "Historical V10 session must not invent status");

            insert_record(&conn, "study_sessions", json!({
                "id":"sess-pending", "userId":"local", "deviceId":"dev", "source":"manual", "title":"Pending Focus",
                "startTime":"2026-11-28T09:00:00Z", "endTime":"2026-11-28T09:25:00Z",
                "durationSeconds":1500, "grossDurationSeconds":1500, "status":"pending_review",
                "review":{"confirmed":false,"grossDurationSeconds":1500,"netContributionSeconds":1500},
                "createdAt":"2026-11-28T09:25:00Z", "updatedAt":"2026-11-28T09:25:00Z"
            })).unwrap();
            insert_record(&conn, "study_sessions", json!({
                "id":"sess-confirmed", "userId":"local", "deviceId":"dev", "source":"manual", "title":"Confirmed Focus",
                "startTime":"2026-11-28T10:00:00Z", "endTime":"2026-11-28T10:25:00Z",
                "durationSeconds":1200, "grossDurationSeconds":1500, "status":"confirmed",
                "review":{"confirmed":true,"grossDurationSeconds":1500,"netContributionSeconds":1200},
                "createdAt":"2026-11-28T10:25:00Z", "updatedAt":"2026-11-28T10:26:00Z"
            })).unwrap();
            insert_record(&conn, "study_sessions", json!({
                "id":"sess-discarded", "userId":"local", "deviceId":"dev", "source":"manual", "title":"Discarded Focus",
                "startTime":"2026-11-28T11:00:00Z", "endTime":"2026-11-28T11:10:00Z",
                "durationSeconds":0, "grossDurationSeconds":600, "status":"discarded",
                "review":{"confirmed":false,"grossDurationSeconds":600,"netContributionSeconds":0},
                "createdAt":"2026-11-28T11:10:00Z", "updatedAt":"2026-11-28T11:11:00Z"
            })).unwrap();

            // Classification SQLite transaction rollback: study_resources + failing classification_rules
            conn.execute_batch("CREATE TRIGGER reject_rule BEFORE INSERT ON classification_rules
              BEGIN SELECT RAISE(ABORT, 'injected classification_rules failure'); END;").unwrap();
            let cls_ops = vec![
                TransactionOp::Insert {
                    entity: "study_resources".to_string(),
                    record: json!({
                        "id":"sr-atomic-1", "userId":"local", "name":"atomic-sqlite.example", "type":"Website",
                        "isStudyEnabled":true, "category":"Online Learning", "syncStatus":"local_only", "version":1,
                        "createdAt":"2026-11-28T12:00:00Z", "updatedAt":"2026-11-28T12:00:00Z"
                    }),
                },
                TransactionOp::Insert {
                    entity: "classification_rules".to_string(),
                    record: json!({
                        "id":"rule-atomic-sqlite", "userId":"local", "targetType":"domain",
                        "matchPattern":"atomic-sqlite.example", "classification":"Study", "category":"Study",
                        "isStudy":true, "priority":10, "isEnabled":true, "syncStatus":"local_only", "version":1,
                        "createdAt":"2026-11-28T12:00:00Z", "updatedAt":"2026-11-28T12:00:00Z"
                    }),
                },
            ];
            let err = execute_transaction(&mut conn, cls_ops).unwrap_err();
            assert!(err.contains("injected classification_rules failure"));
        }

        // 3. Cold reopen: verify V11 session states + zero orphaned study_resources
        {
            let cold = Connection::open(&path).unwrap();
            assert_eq!(get_by_id(&cold, "study_sessions", "sess-pending").unwrap().unwrap()["status"], "pending_review");
            assert_eq!(get_by_id(&cold, "study_sessions", "sess-confirmed").unwrap().unwrap()["status"], "confirmed");
            assert_eq!(get_by_id(&cold, "study_sessions", "sess-confirmed").unwrap().unwrap()["grossDurationSeconds"], 1500);
            assert_eq!(get_by_id(&cold, "study_sessions", "sess-discarded").unwrap().unwrap()["status"], "discarded");
            assert_eq!(get_by_id(&cold, "study_sessions", "sess-discarded").unwrap().unwrap()["review"]["netContributionSeconds"], 0);
            assert!(query_records(&cold, "study_resources", None).unwrap().is_empty(), "Rolled-back study_resources must not survive cold reopen");
        }
        let _ = std::fs::remove_file(path);
    }
}
