pub mod db;
pub mod commands;
pub mod tracker;
pub mod native_host;
pub mod app_metadata;
pub mod autostart;
pub mod notifications;

use serde::{Deserialize, Serialize};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;

/// Strongly typed runtime information returned by native desktop backend
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInfo {
    pub app_version: String,
    pub platform: String,
    pub is_desktop: bool,
    pub build_mode: String,
}

#[tauri::command]
fn get_desktop_info() -> DesktopInfo {
    DesktopInfo {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        platform: "windows".to_string(),
        is_desktop: true,
        build_mode: if cfg!(debug_assertions) {
            "debug".to_string()
        } else {
            "release".to_string()
        },
    }
}

#[tauri::command]
fn ping() -> bool {
    true
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let is_autostart_launch = autostart::is_autostart_launch_args(std::env::args());

    let mut builder = tauri::Builder::default();

    #[cfg(debug_assertions)]
    let use_isolated_test_env = std::env::var("DAYBIT_INSTANCE_MUTEX")
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false);
    #[cfg(not(debug_assertions))]
    let use_isolated_test_env = false;

    if !use_isolated_test_env {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if autostart::is_autostart_launch_args(argv.iter().map(|s| s.as_str())) {
                log::info!("[Daybit SingleInstance] Duplicate --autostart invocation suppressed.");
                return;
            }
            log::info!("[Daybit SingleInstance] Focusing existing Daybit window for manual launch.");
            show_main_window(app);
        }));
    }

    #[cfg_attr(not(debug_assertions), allow(unused_mut))]
    let mut log_builder = tauri_plugin_log::Builder::default()
        .level(if cfg!(debug_assertions) {
            log::LevelFilter::Debug
        } else {
            log::LevelFilter::Info
        })
        // Phase B: Safe log rotation (max 5 MB per file, retain up to 3 generations)
        .max_file_size(5 * 1024 * 1024)
        .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(3));

    #[cfg(debug_assertions)]
    if let Ok(log_dir) = std::env::var("DAYBIT_LOG_DIR") {
        let trimmed = log_dir.trim();
        if !trimmed.is_empty() {
            let log_path = std::path::PathBuf::from(trimmed);
            let _ = std::fs::create_dir_all(&log_path);
            log_builder = log_builder
                .clear_targets()
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::Folder {
                        path: log_path,
                        file_name: Some("daybit-isolated".into()),
                    },
                ));
        }
    }

    builder
        .plugin(log_builder.build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let conn = db::init_database(app.handle())
                .map_err(|e| Box::<dyn std::error::Error>::from(e))?;

            autostart::reconcile_autostart_on_launch(&conn);

            let db_state = db::DbState::new(conn);
            let tracker = tracker::TrackerManager::new();

            if let Ok(db_path) = db::get_database_path(app.handle()) {
                if let Some(parent) = db_path.parent() {
                    let modes_path = parent.join("custom_idle_modes.json");
                    tracker.init_custom_idle_modes(modes_path);
                }
            }

            // Auto-start tracking agent worker thread (Phase 7.2.B)
            // Sits safely in idle polling state until explicit tracking consent is granted.
            // Connects strictly to isolated dev database (dev_data/daybit.dev.db) in debug mode.
            tracker.start(std::sync::Arc::clone(&db_state.conn))
                .map_err(|e| Box::<dyn std::error::Error>::from(e))?;

            // Build system tray icon for quiet auto-start & background access
            let open_item = MenuItemBuilder::with_id("open", "Open Daybit").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
            let tray_menu = MenuBuilder::new(app)
                .items(&[&open_item, &quit_item])
                .build()?;

            let mut tray_builder = TrayIconBuilder::with_id("daybit-tray")
                .menu(&tray_menu)
                .tooltip(if cfg!(debug_assertions) {
                    "Daybit [DEV PREVIEW]"
                } else {
                    "Daybit — Activity Insights"
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_main_window(app),
                    "quit" => {
                        log::info!("[Daybit Tray] Quit requested: stopping tracker and checkpointing WAL...");
                        if let Some(tracker) = app.try_state::<tracker::TrackerManager>() {
                            tracker.stop();
                        }
                        if let Some(db_state) = app.try_state::<db::DbState>() {
                            if let Ok(conn) = db_state.conn.lock() {
                                let _ = db::safe_shutdown_wal_checkpoint(&conn);
                            }
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder.build(app)?;

            if let Some(main_window) = app.get_webview_window("main") {
                #[cfg(debug_assertions)]
                if use_isolated_test_env {
                    if let Ok(isolated_url) = std::env::var("DAYBIT_ISOLATED_FRONTEND_URL") {
                        let trimmed = isolated_url.trim();
                        if let Ok(parsed) = tauri::Url::parse(trimmed) {
                            let _ = main_window.navigate(parsed);
                        }
                    } else if let Ok(blank) = tauri::Url::parse("about:blank") {
                        let _ = main_window.navigate(blank);
                    }
                    let _ = main_window.hide();
                    log::info!("[Daybit Isolation] Detached isolated test window from devUrl localhost:5173.");
                } else {
                    let _ = main_window.set_title("Daybit [DEV PREVIEW] — Activity Insights");
                }

                if is_autostart_launch {
                    log::info!("[Daybit AutoStart] Starting quietly in system tray (--autostart).");
                    let _ = main_window.hide();
                }
            }

            app.manage(db_state);
            app.manage(tracker);
            log::info!("Daybit SQLite database and Windows tracking manager successfully initialized.");
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                tauri::WindowEvent::CloseRequested { .. } => {
                    log::info!("[Daybit Desktop] Window close requested: initiating clean tracker shutdown...");
                    if let Some(tracker) = window.try_state::<tracker::TrackerManager>() {
                        tracker.stop();
                    }
                    if let Some(db_state) = window.try_state::<db::DbState>() {
                        if let Ok(conn) = db_state.conn.lock() {
                            let _ = db::safe_shutdown_wal_checkpoint(&conn);
                        }
                    }
                    log::info!("[Daybit Desktop] Graceful shutdown completed cleanly.");
                }
                tauri::WindowEvent::Destroyed => {
                    log::info!("[Daybit Desktop] Window Destroyed event received.");
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_desktop_info,
            ping,
            commands::db_initialize,
            commands::db_get_schema_version,
            commands::db_query,
            commands::db_get_by_id,
            commands::db_insert,
            commands::db_update,
            commands::db_soft_delete,
            commands::db_restore,
            commands::db_get_pending_sync,
            commands::db_acknowledge_sync,
            commands::db_purge_acknowledged_tombstones,
            commands::db_apply_settings_patch,
            commands::db_execute_transaction,
            commands::db_record_domain_observation,
            commands::db_get_daily_domain_observations,
            commands::db_prune_daily_domain_observations,
            commands::db_delete_daily_domain_observations,
            commands::db_record_website_duration,
            commands::db_get_website_usage_summary,
            commands::db_get_browser_website_breakdowns,
            commands::db_delete_website_duration_data,
            commands::db_purge_all_user_data,
            commands::db_export_backup,
            commands::db_list_backups,
            commands::db_validate_backup,
            commands::db_pick_backup_file,
            commands::db_restore_backup,
            commands::db_prune_backups,
            commands::sync_enqueue,
            commands::sync_get_next_batch,
            commands::sync_mark_processing,
            commands::sync_acknowledge,
            commands::sync_record_failure,
            commands::sync_get_watermarks,
            commands::sync_update_watermark,
            commands::sync_record_conflict,
            commands::sync_recover_processing,
            commands::sync_get_summary,
            commands::tracker_get_status,
            commands::tracker_start,
            commands::tracker_stop,
            commands::tracker_pause,
            commands::tracker_resume,
            commands::tracker_set_passive_mode,
            commands::tracker_clear_passive_mode,
            commands::tracker_get_passive_mode,
            commands::tracker_set_custom_idle_modes,
            commands::tracker_get_custom_idle_modes,
            commands::tracker_get_effective_idle_resolution,
            commands::cycle_detect_os_timezone,
            commands::cycle_get_bounds,
            commands::cycle_get_aligned_week_bounds,
            commands::cycle_partition_interval,
            commands::updater_prepare_update,
            commands::updater_verify_database,
            commands::updater_rollback_backup,
            commands::updater_relaunch,
            commands::app_get_metadata,
            commands::app_get_metadata_batch,
            commands::autostart_get_status,
            commands::autostart_set_enabled,
            commands::notify_get_capabilities,
            commands::notify_send_native
        ])
        .run(tauri::generate_context!())
        .expect("error while running Daybit desktop application");
}
