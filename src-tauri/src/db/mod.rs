pub mod schema;
pub mod migrations;
pub mod queries;
pub mod sync;
pub mod backup;
pub mod study_lifecycle;

#[cfg(test)]
mod tests;

use rusqlite::Connection;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};

pub struct DbState {
    pub conn: Arc<Mutex<Connection>>,
}

impl DbState {
    pub fn new(conn: Connection) -> Self {
        Self {
            conn: Arc::new(Mutex::new(conn)),
        }
    }
}

pub fn get_database_path(app: &AppHandle) -> Result<PathBuf, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;

    if !app_dir.exists() {
        fs::create_dir_all(&app_dir)
            .map_err(|e| format!("Failed to create app data directory '{:?}': {}", app_dir, e))?;
    }

    #[cfg(any(test, debug_assertions))]
    {
        if let Ok(override_path) = std::env::var("DAYBIT_DB_PATH") {
            let p = PathBuf::from(override_path.trim());
            if !p.as_os_str().is_empty() {
                if let Some(parent) = p.parent() {
                    if !parent.as_os_str().is_empty() && !parent.exists() {
                        fs::create_dir_all(parent).map_err(|e| {
                            format!("Failed to create override DB parent '{:?}': {}", parent, e)
                        })?;
                    }
                }
                return Ok(p);
            }
        }
        let dev_dir = app_dir.join("dev_data");
        if !dev_dir.exists() {
            fs::create_dir_all(&dev_dir)
                .map_err(|e| format!("Failed to create dev data directory '{:?}': {}", dev_dir, e))?;
        }
        return Ok(dev_dir.join("daybit.dev.db"));
    }

    #[cfg(not(any(test, debug_assertions)))]
    Ok(app_dir.join("daybit.db"))
}

pub fn init_database(app: &AppHandle) -> Result<Connection, String> {
    let db_path = get_database_path(app)?;
    log::info!("Opening Daybit SQLite database at: {:?}", db_path);

    let mut conn = Connection::open(&db_path)
        .map_err(|e| format!("Failed to open SQLite database at '{:?}': {}", db_path, e))?;

    migrations::initialize_database_with_app(&mut conn, Some(app))?;

    Ok(conn)
}

/// Gracefully checkpoints SQLite WAL to truncate on application shutdown or update prep.
/// Fails closed with descriptive logging; never manually deletes WAL or SHM files.
pub fn safe_shutdown_wal_checkpoint(conn: &Connection) -> Result<crate::db::queries::WalCheckpointResult, String> {
    let result = crate::db::queries::execute_wal_checkpoint_truncate(conn)
        .map_err(|e| format!("WAL checkpoint failed during shutdown: {}", e))?;

    if result.busy {
        log::warn!(
            "[Daybit Shutdown] WAL checkpoint encountered busy lock (log_frames={}, checkpointed_frames={}). Database state remains safe under WAL crash protection.",
            result.log_frames,
            result.checkpointed_frames
        );
    } else {
        log::info!(
            "[Daybit Shutdown] WAL checkpoint TRUNCATE completed successfully: log_frames={}, checkpointed_frames={}, truncated={}",
            result.log_frames,
            result.checkpointed_frames,
            result.truncated
        );
    }

    Ok(result)
}
