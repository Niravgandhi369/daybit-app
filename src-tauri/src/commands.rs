use std::sync::Arc;
use crate::db::migrations::{get_current_schema_version, initialize_database_with_app};
use crate::db::queries::{
    acknowledge_sync, apply_settings_patch, get_by_id, get_pending_sync, insert_record,
    purge_acknowledged_tombstones, query_records, restore_record, soft_delete, update_record,
    FieldTimestampWatermark, QuerySpec, TransactionOp,
};
use crate::db::DbState;
use crate::tracker::{TrackerLiveStatus, TrackerManager};
use crate::tracker::cycle::{
    detect_os_timezone, get_aligned_week_bounds, get_cycle_bounds,
    partition_interval_across_cycles, CycleBounds, CycleConfig,
    CycleIntervalSlice, WeekBounds,
};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub fn db_initialize(app: AppHandle, state: State<DbState>) -> Result<i64, String> {
    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    initialize_database_with_app(&mut conn, Some(&app))
}

#[tauri::command]
pub fn db_get_schema_version(state: State<DbState>) -> Result<i64, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    get_current_schema_version(&conn)
}

#[tauri::command]
pub fn db_query(
    state: State<DbState>,
    entity: String,
    spec: Option<QuerySpec>,
) -> Result<Vec<Value>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    query_records(&conn, &entity, spec)
}

#[tauri::command]
pub fn db_get_by_id(
    state: State<DbState>,
    entity: String,
    id: String,
) -> Result<Option<Value>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    get_by_id(&conn, &entity, &id)
}

#[tauri::command]
pub fn db_insert(
    state: State<DbState>,
    entity: String,
    record: Value,
) -> Result<Value, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    insert_record(&conn, &entity, record)
}

#[tauri::command]
pub fn db_update(
    state: State<DbState>,
    tracker: State<TrackerManager>,
    entity: String,
    id: String,
    patch: Value,
) -> Result<Value, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let res = update_record(&conn, &entity, &id, patch)?;
    if entity == "tracking_settings" {
        tracker.mark_settings_dirty();
    }
    Ok(res)
}

#[tauri::command]
pub fn db_soft_delete(
    state: State<DbState>,
    entity: String,
    id: String,
) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    soft_delete(&conn, &entity, &id)
}

#[tauri::command]
pub fn db_restore(
    state: State<DbState>,
    entity: String,
    id: String,
) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    restore_record(&conn, &entity, &id)
}

#[tauri::command]
pub fn db_get_pending_sync(
    state: State<DbState>,
    entity: String,
) -> Result<Vec<Value>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    get_pending_sync(&conn, &entity)
}

#[tauri::command]
pub fn db_acknowledge_sync(
    state: State<DbState>,
    entity: String,
    ids: Vec<String>,
    synced_at: String,
) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    acknowledge_sync(&conn, &entity, &ids, &synced_at)
}

#[tauri::command]
pub fn db_purge_acknowledged_tombstones(
    state: State<DbState>,
    entity: String,
    older_than_timestamp: String,
) -> Result<u64, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    purge_acknowledged_tombstones(&conn, &entity, &older_than_timestamp)
}

#[tauri::command]
pub fn db_apply_settings_patch(
    state: State<DbState>,
    tracker: State<TrackerManager>,
    patch: Value,
    watermarks: Option<Vec<FieldTimestampWatermark>>,
) -> Result<Value, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let res = apply_settings_patch(&conn, patch, watermarks)?;
    tracker.mark_settings_dirty();
    Ok(res)
}

#[tauri::command]
pub fn db_execute_transaction(
    state: State<DbState>,
    operations: Vec<TransactionOp>,
) -> Result<(), String> {
    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::queries::execute_transaction(&mut conn, operations)
}

// ----------------- DOMAIN OBSERVATION COMMANDS (Phase 2 DB-01) -----------------

#[tauri::command]
pub fn db_record_domain_observation(
    state: State<DbState>,
    cycle_date: Option<String>,
    browser_family: String,
    domain: String,
) -> Result<Value, String> {
    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    let fg_checker = crate::native_host::handler::SystemForegroundChecker;
    let result = crate::native_host::handler::record_domain_observation_authorized(
        &mut conn,
        &browser_family,
        &domain,
        cycle_date.as_deref(),
        &fg_checker,
    )?;
    if let (Some(browser), Some(host)) = (result["browserFamily"].as_str(), result["domain"].as_str()) {
        crate::tracker::website_context::send(&conn, crate::tracker::website_context::SiteObservation {
            browser: browser.into(), domain: Some(host.into()), at: chrono::Utc::now().timestamp_millis(),
        });
    }
    Ok(result)
}

#[tauri::command]
pub fn db_get_daily_domain_observations(
    state: State<DbState>,
    cycle_date: String,
    browser_family: Option<String>,
) -> Result<Vec<Value>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::queries::get_daily_domain_observations(&conn, &cycle_date, browser_family.as_deref())
}

#[tauri::command]
pub fn db_prune_daily_domain_observations(
    state: State<DbState>,
    cutoff_cycle_date: String,
) -> Result<u64, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::queries::prune_daily_domain_observations(&conn, &cutoff_cycle_date)
}

#[tauri::command]
pub fn db_delete_daily_domain_observations(
    state: State<DbState>,
    cycle_date: Option<String>,
) -> Result<u64, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::queries::delete_daily_domain_observations(&conn, cycle_date.as_deref())
}

// ----------------- WEBSITE DURATION COMMANDS (Phase 5) -----------------

#[tauri::command]
pub fn db_record_website_duration(
    state: State<DbState>,
    cycle_date: String,
    browser_family: String,
    domain: String,
    duration_delta_seconds: i64,
    session_id: Option<String>,
    start_time: Option<String>,
    end_time: Option<String>,
    detail_level: Option<String>,
    url: Option<String>,
) -> Result<Value, String> {
    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let response = crate::db::queries::record_website_duration_delta_with_url(
        &tx,
        &cycle_date,
        &browser_family,
        &domain,
        duration_delta_seconds,
        session_id.as_deref(),
        start_time.as_deref(),
        end_time.as_deref(),
        detail_level.as_deref(),
        None,
        url.as_deref(),
    )?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(response)
}

#[tauri::command]
pub fn db_get_website_usage_summary(
    state: State<DbState>,
    cycle_dates: Vec<String>,
    browser_family_filter: Option<String>,
) -> Result<Vec<Value>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::queries::get_website_usage_summary(&conn, &cycle_dates, browser_family_filter.as_deref())
}

#[tauri::command]
pub fn db_get_browser_website_breakdowns(
    state: State<DbState>,
    cycle_dates: Vec<String>,
) -> Result<Vec<Value>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::queries::get_browser_website_breakdowns(&conn, &cycle_dates)
}

#[tauri::command]
pub fn db_delete_website_duration_data(
    state: State<DbState>,
    cycle_date: Option<String>,
    domain: Option<String>,
) -> Result<u64, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::queries::delete_website_duration_data(&conn, cycle_date.as_deref(), domain.as_deref())
}

#[tauri::command]
pub fn db_purge_all_user_data(
    db_state: State<DbState>,
    tracker: State<TrackerManager>,
) -> Result<crate::db::queries::PurgeSummary, String> {
    // 1. Quiesce background recording and discard in-flight activity session without writing to SQLite
    tracker.stop_and_discard();

    // 2. Lock connection and execute atomic purge of all user data and reset tracking settings
    let summary = {
        let mut conn = db_state.conn.lock().map_err(|e| format!("Database connection lock error: {}", e))?;
        let summary = crate::db::queries::purge_all_user_data(&mut conn)?;

        // 3. Reclaim disk space and truncate WAL journal pages with explicit result validation
        let checkpoint_res = crate::db::queries::execute_wal_checkpoint_truncate(&conn)
            .map_err(|e| format!("WAL checkpoint query failed: {}", e))?;

        if checkpoint_res.busy {
            log::warn!(
                "[Daybit Desktop] PRAGMA wal_checkpoint(TRUNCATE) returned busy (log frames: {}, checkpointed: {}). WAL was not truncated.",
                checkpoint_res.log_frames,
                checkpoint_res.checkpointed_frames
            );
        } else {
            log::info!(
                "[Daybit Desktop] PRAGMA wal_checkpoint(TRUNCATE) completed (log frames: {}, checkpointed: {}, truncated: {}).",
                checkpoint_res.log_frames,
                checkpoint_res.checkpointed_frames,
                checkpoint_res.truncated
            );
        }

        conn.execute_batch("VACUUM;")
            .map_err(|e| format!("VACUUM failed: {}", e))?;

        let mut summary = summary;
        summary.wal_checkpoint = Some(checkpoint_res);
        summary.vacuum_completed = true;

        summary
    };

    // 4. Ensure in-memory tracker state is completely reset
    tracker.reset_in_memory_state();

    log::info!(
        "[Daybit Desktop] Complete user data purge executed successfully ({} total records removed).",
        summary.total_records_deleted
    );

    Ok(summary)
}

// ----------------- BACKUP & RESTORATION COMMANDS (Phase 7.3) -----------------

#[tauri::command]
pub fn db_export_backup(
    app: AppHandle,
    state: State<DbState>,
    target_path: Option<String>,
) -> Result<crate::db::backup::BackupInfo, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    let path = match target_path {
        Some(p) => std::path::PathBuf::from(p),
        None => {
            let default_dir = app.path().download_dir().unwrap_or_else(|_| {
                crate::db::backup::get_backups_dir(&app).unwrap_or_else(|_| std::path::PathBuf::from("."))
            });
            default_dir.join(format!(
                "daybit_backup_{}.db",
                chrono::Utc::now().format("%Y%m%d_%H%M%S")
            ))
        }
    };
    crate::db::backup::export_database_snapshot(&conn, &path)
}

#[tauri::command]
pub fn db_list_backups(
    app: AppHandle,
) -> Result<Vec<crate::db::backup::BackupInfo>, String> {
    crate::db::backup::list_backups(&app)
}

#[tauri::command]
pub fn db_restore_backup(
    app: AppHandle,
    state: State<DbState>,
    tracker: State<TrackerManager>,
    backup_path: Option<String>,
    backup_file: Option<String>,
) -> Result<crate::db::backup::BackupInfo, String> {
    let raw = backup_path
        .or(backup_file)
        .ok_or_else(|| "Missing backup file path parameter".to_string())?;
    let path = std::path::PathBuf::from(raw);

    log::info!("[Daybit Restore] Coordinating native tracker and preparing database restore from: {:?}", path);
    tracker.pause();

    let restore_res = {
        if let Ok(conn) = state.conn.lock() {
            let _ = crate::db::safe_shutdown_wal_checkpoint(&conn);
        }
        crate::db::backup::restore_from_backup(&state.conn, &app, &path)
    };

    tracker.resume();
    restore_res
}

#[tauri::command]
pub fn db_validate_backup(
    state: State<DbState>,
    backup_path: Option<String>,
    backup_file: Option<String>,
) -> Result<crate::db::backup::BackupValidationDetails, String> {
    let raw = backup_path
        .or(backup_file)
        .ok_or_else(|| "Missing backup file path parameter".to_string())?;
    let path = std::path::PathBuf::from(raw);
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::backup::validate_backup_details(&path, &conn)
}

#[tauri::command]
pub fn db_pick_backup_file() -> Result<Option<String>, String> {
    let output = std::process::Command::new("powershell")
        .args(&[
            "-NoProfile",
            "-WindowStyle", "Hidden",
            "-Command",
            r#"Add-Type -AssemblyName System.Windows.Forms; $dlg = New-Object System.Windows.Forms.OpenFileDialog; $dlg.Filter = 'Daybit Database (*.db)|*.db|All Files (*.*)|*.*'; $dlg.Title = 'Select Daybit Database Snapshot'; $res = $dlg.ShowDialog(); if ($res -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.FileName) }"#,
        ])
        .output()
        .map_err(|e| format!("Failed to open file picker: {}", e))?;

    if !output.status.success() {
        return Ok(None);
    }
    let selected = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if selected.is_empty() {
        Ok(None)
    } else {
        Ok(Some(selected))
    }
}

#[tauri::command]
pub fn db_prune_backups(
    app: AppHandle,
) -> Result<crate::db::backup::PruneReport, String> {
    let dir = crate::db::backup::get_backups_dir(&app)?;
    crate::db::backup::evaluate_and_prune_backups(&dir)
}

// ----------------- OFFLINE SYNC COMMANDS (Phase 3C) -----------------

#[tauri::command]
pub fn sync_enqueue(
    state: State<DbState>,
    input: crate::db::sync::EnqueueChangeInput,
) -> Result<crate::db::sync::SyncQueueItemRecord, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::enqueue_change(&conn, input)
}

#[tauri::command]
pub fn sync_get_next_batch(
    state: State<DbState>,
    batch_size: Option<i64>,
) -> Result<Vec<crate::db::sync::SyncQueueItemRecord>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::get_next_batch(&conn, batch_size.unwrap_or(50))
}

#[tauri::command]
pub fn sync_mark_processing(
    state: State<DbState>,
    ids: Vec<String>,
) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::mark_processing(&conn, &ids)
}

#[tauri::command]
pub fn sync_acknowledge(
    state: State<DbState>,
    ids: Vec<String>,
    synced_at: String,
) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::acknowledge_sync(&conn, &ids, &synced_at)
}

#[tauri::command]
pub fn sync_record_failure(
    state: State<DbState>,
    id: String,
    error: String,
    is_permanent: Option<bool>,
) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::record_failure(&conn, &id, &error, is_permanent.unwrap_or(false))
}

#[tauri::command]
pub fn sync_get_watermarks(
    state: State<DbState>,
) -> Result<Vec<crate::db::sync::WatermarkRecord>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::get_watermarks(&conn)
}

#[tauri::command]
pub fn sync_update_watermark(
    state: State<DbState>,
    entity: String,
    position: String,
    synced_at: Option<String>,
) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::update_watermark(&conn, &entity, &position, synced_at)
}

#[tauri::command]
pub fn sync_record_conflict(
    state: State<DbState>,
    input: crate::db::sync::ConflictInput,
) -> Result<String, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::record_conflict(&conn, input)
}

#[tauri::command]
pub fn sync_recover_processing(
    state: State<DbState>,
) -> Result<i64, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::recover_processing_items(&conn)
}

#[tauri::command]
pub fn sync_get_summary(
    state: State<DbState>,
) -> Result<crate::db::sync::SyncQueueSummary, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    crate::db::sync::get_queue_summary(&conn)
}

#[tauri::command]
pub fn tracker_get_status(
    db_state: State<DbState>,
    tracker: State<TrackerManager>,
) -> Result<TrackerLiveStatus, String> {
    let conn = db_state.conn.lock().map_err(|e| e.to_string())?;
    Ok(tracker.get_status(&conn))
}

#[tauri::command]
pub fn tracker_start(
    db_state: State<DbState>,
    tracker: State<TrackerManager>,
) -> Result<(), String> {
    tracker.start(Arc::clone(&db_state.conn))
}

#[tauri::command]
pub fn tracker_stop(
    tracker: State<TrackerManager>,
) -> Result<(), String> {
    tracker.stop();
    Ok(())
}

#[tauri::command]
pub fn tracker_pause(
    db_state: State<DbState>,
    tracker: State<TrackerManager>,
) -> Result<(), String> {
    let conn = db_state.conn.lock().map_err(|e| format!("Database lock error: {}", e))?;
    conn.execute(
        "UPDATE tracking_settings SET is_paused = 1, updated_at = datetime('now')",
        [],
    ).map_err(|e| format!("Failed to persist pause state to database: {}", e))?;
    tracker.pause();
    Ok(())
}

#[tauri::command]
pub fn tracker_resume(
    db_state: State<DbState>,
    tracker: State<TrackerManager>,
) -> Result<(), String> {
    let conn = db_state.conn.lock().map_err(|e| format!("Database lock error: {}", e))?;
    conn.execute(
        "UPDATE tracking_settings SET is_paused = 0, updated_at = datetime('now')",
        [],
    ).map_err(|e| format!("Failed to persist resume state to database: {}", e))?;
    tracker.resume();
    Ok(())
}

#[tauri::command]
pub fn tracker_set_passive_mode(
    tracker: State<TrackerManager>,
    mode: String,
    label: String,
    max_duration_minutes: u32,
    study_session_id: Option<String>,
) -> Result<(), String> {
    tracker.set_passive_mode(mode, label, max_duration_minutes, study_session_id);
    Ok(())
}

#[tauri::command]
pub fn tracker_clear_passive_mode(
    tracker: State<TrackerManager>,
) -> Result<(), String> {
    tracker.clear_passive_mode();
    Ok(())
}

#[tauri::command]
pub fn tracker_get_passive_mode(
    tracker: State<TrackerManager>,
) -> Result<Option<crate::tracker::PassiveActivityState>, String> {
    Ok(tracker.get_passive_mode())
}

#[tauri::command]
pub fn tracker_set_custom_idle_modes(
    tracker: State<TrackerManager>,
    modes: Vec<crate::tracker::CustomIdleModeSnapshot>,
) -> Result<(), String> {
    log::info!("[Daybit Command] tracker_set_custom_idle_modes invoked with {} modes", modes.len());
    tracker.set_custom_idle_modes(modes)
}

#[tauri::command]
pub fn tracker_get_custom_idle_modes(
    tracker: State<TrackerManager>,
) -> Result<Vec<crate::tracker::CustomIdleModeSnapshot>, String> {
    let modes = tracker.get_custom_idle_modes();
    log::info!("[Daybit Command] tracker_get_custom_idle_modes returning {} modes", modes.len());
    Ok(modes)
}

#[tauri::command]
pub fn tracker_get_effective_idle_resolution(
    tracker: State<TrackerManager>,
) -> Result<crate::tracker::AuthoritativeIdleResolution, String> {
    Ok(tracker.get_effective_idle_resolution())
}

#[tauri::command]
pub fn cycle_detect_os_timezone() -> Result<String, String> {
    detect_os_timezone()
}

#[tauri::command]
pub fn cycle_get_bounds(
    cycle_date: String,
    config: CycleConfig,
) -> Result<CycleBounds, String> {
    get_cycle_bounds(&cycle_date, &config)
}

#[tauri::command]
pub fn cycle_get_aligned_week_bounds(
    cycle_date: String,
    config: CycleConfig,
) -> Result<WeekBounds, String> {
    get_aligned_week_bounds(&cycle_date, &config)
}

#[tauri::command]
pub fn cycle_partition_interval(
    start_utc: String,
    end_utc: String,
    config: CycleConfig,
) -> Result<Vec<CycleIntervalSlice>, String> {
    partition_interval_across_cycles(&start_utc, &end_utc, &config)
}

// ----------------- SAFE UPDATER COMMANDS (Finding HIGH-01) -----------------

/// Step 1 & 2: Prepares application for safe update by halting background tracking,
/// flushing pending writes, running WAL checkpoint, and generating a verified pre-update backup.
#[tauri::command]
pub fn updater_prepare_update(
    app: AppHandle,
    db_state: State<DbState>,
    tracker: State<TrackerManager>,
    current_version: String,
) -> Result<crate::db::backup::BackupInfo, String> {
    log::info!("[Safe Updater] Preparing update: halting tracking agent and checkpointing WAL...");
    tracker.pause();
    tracker.stop();

    let conn = db_state.conn.lock().map_err(|e| e.to_string())?;
    let _ = crate::db::safe_shutdown_wal_checkpoint(&conn);

    log::info!("[Safe Updater] Creating verified pre-update database backup...");
    crate::db::backup::create_pre_update_backup(&conn, Some(&app), &current_version)
}

/// Verifies database integrity after update or migration.
#[tauri::command]
pub fn updater_verify_database(db_state: State<DbState>) -> Result<bool, String> {
    let conn = db_state.conn.lock().map_err(|e| e.to_string())?;
    let check: String = conn
        .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
        .map_err(|e| format!("Database integrity verification query failed: {}", e))?;
    Ok(check.to_lowercase() == "ok")
}

/// Rolls back database to a verified pre-update backup if installation or migration fails.
#[tauri::command]
pub fn updater_rollback_backup(
    app: AppHandle,
    db_state: State<DbState>,
    backup_path: String,
) -> Result<crate::db::backup::BackupInfo, String> {
    log::warn!("[Safe Updater] Initiating database rollback to backup: {}", backup_path);
    let path = std::path::PathBuf::from(backup_path);
    crate::db::backup::restore_from_backup(&db_state.conn, &app, &path)
}

/// Relaunches the Daybit application after update installation.
#[tauri::command]
pub fn updater_relaunch(app: AppHandle, db_state: State<DbState>) -> Result<(), String> {
    log::info!("[Safe Updater] Relaunching application post-update...");
    if let Ok(conn) = db_state.conn.lock() {
        let _ = crate::db::safe_shutdown_wal_checkpoint(&conn);
    }
    app.restart();
}

// ----------------- APPLICATION METADATA & ICON COMMANDS -----------------

#[tauri::command]
pub fn app_get_metadata(
    state: State<DbState>,
    executable_name: String,
) -> Result<crate::app_metadata::AppMetadata, String> {
    let conn = state.conn.lock().ok();
    Ok(crate::app_metadata::resolve_app_metadata_with_db(
        conn.as_deref(),
        &executable_name,
        None,
    ))
}

#[tauri::command]
pub fn app_get_metadata_batch(
    state: State<DbState>,
    executable_names: Vec<String>,
) -> Result<std::collections::HashMap<String, crate::app_metadata::AppMetadata>, String> {
    let conn = state.conn.lock().ok();
    Ok(crate::app_metadata::get_app_metadata_batch_with_db(
        conn.as_deref(),
        &executable_names,
    ))
}

// ----------------- WINDOWS AUTO-START COMMANDS -----------------

#[tauri::command]
pub fn autostart_get_status(
    db_state: State<DbState>,
) -> Result<crate::autostart::WindowsAutoStartStatus, String> {
    let conn = db_state.conn.lock().map_err(|e| e.to_string())?;
    Ok(crate::autostart::get_autostart_status(&conn))
}

#[tauri::command]
pub fn autostart_set_enabled(
    db_state: State<DbState>,
    enabled: bool,
) -> Result<crate::autostart::WindowsAutoStartStatus, String> {
    let conn = db_state.conn.lock().map_err(|e| e.to_string())?;
    crate::autostart::set_windows_autostart(&conn, enabled)
}

// ----------------- NATIVE NOTIFICATIONS COMMANDS -----------------

#[tauri::command]
pub fn notify_get_capabilities() -> crate::notifications::NativeNotificationCapabilities {
    crate::notifications::get_capabilities()
}

#[tauri::command]
pub fn notify_send_native(
    title: String,
    body: String,
    silent: bool,
    app_id: Option<String>,
) -> Result<crate::notifications::NativeNotificationResult, String> {
    Ok(crate::notifications::send_native_notification(
        &title,
        &body,
        silent,
        app_id.as_deref(),
    ))
}





