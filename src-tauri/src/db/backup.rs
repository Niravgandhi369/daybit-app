use rusqlite::backup::Backup;
use rusqlite::Connection;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// Result information for a created or exported database backup
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub file_path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub created_at: String,
    pub schema_version: i64,
    pub is_valid: bool,
}

/// Comprehensive validation details for a candidate database snapshot
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupValidationDetails {
    pub is_valid: bool,
    pub file_path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub schema_version: i64,
    pub active_schema_version: i64,
    pub is_compatible: bool,
    pub required_tables_present: bool,
    pub missing_tables: Vec<String>,
    pub activity_sessions_count: i64,
    pub study_sessions_count: i64,
    pub classification_rules_count: i64,
    pub error: Option<String>,
}

/// Resolves the backup directory under Tauri's app-data directory (`%APPDATA%\app.daybit.desktop\backups\` on Windows).
pub fn get_backups_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {}", e))?;

    #[cfg(any(test, debug_assertions))]
    let backups_dir = app_dir.join("dev_data").join("backups");

    #[cfg(not(any(test, debug_assertions)))]
    let backups_dir = app_dir.join("backups");
    if !backups_dir.exists() {
        fs::create_dir_all(&backups_dir)
            .map_err(|e| format!("Failed to create backups directory '{:?}': {}", backups_dir, e))?;
    }

    Ok(backups_dir)
}

/// Queries available free disk space on the volume hosting `path` using the native OS API.
#[cfg(windows)]
pub fn get_available_disk_space_bytes(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDiskFreeSpaceExW(
            lpDirectoryName: *const u16,
            lpFreeBytesAvailableToCaller: *mut u64,
            lpTotalNumberOfBytes: *mut u64,
            lpTotalNumberOfFreeBytes: *mut u64,
        ) -> i32;
    }

    let target = if path.is_file() {
        path.parent().unwrap_or(path)
    } else {
        path
    };

    let mut wide: Vec<u16> = target.as_os_str().encode_wide().collect();
    wide.push(0);

    let mut free_bytes_available: u64 = 0;
    let mut total_bytes: u64 = 0;
    let mut total_free_bytes: u64 = 0;

    let res = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free_bytes_available,
            &mut total_bytes,
            &mut total_free_bytes,
        )
    };

    if res != 0 {
        Some(free_bytes_available)
    } else {
        if let Some(parent) = target.parent() {
            let mut parent_wide: Vec<u16> = parent.as_os_str().encode_wide().collect();
            parent_wide.push(0);
            let parent_res = unsafe {
                GetDiskFreeSpaceExW(
                    parent_wide.as_ptr(),
                    &mut free_bytes_available,
                    &mut total_bytes,
                    &mut total_free_bytes,
                )
            };
            if parent_res != 0 {
                return Some(free_bytes_available);
            }
        }
        None
    }
}

#[cfg(not(windows))]
pub fn get_available_disk_space_bytes(_path: &Path) -> Option<u64> {
    None
}

/// Trait abstracting filesystem operations for deterministic fault-injection testing
pub trait BackupFs: Send + Sync {
    fn rename(&self, from: &Path, to: &Path) -> std::io::Result<()>;
    fn copy(&self, from: &Path, to: &Path) -> std::io::Result<u64>;
    fn remove_file(&self, path: &Path) -> std::io::Result<()>;
    fn exists(&self, path: &Path) -> bool;
    fn create_dir_all(&self, path: &Path) -> std::io::Result<()>;
    /// Queries available free disk space on the volume containing `path`.
    fn get_available_disk_space(&self, path: &Path) -> Option<u64> {
        get_available_disk_space_bytes(path)
    }
    fn read_dir(&self, path: &Path) -> std::io::Result<Vec<PathBuf>> {
        let mut entries = Vec::new();
        if path.exists() {
            for entry in fs::read_dir(path)? {
                entries.push(entry?.path());
            }
        }
        Ok(entries)
    }
    fn read(&self, path: &Path) -> std::io::Result<Vec<u8>> {
        fs::read(path)
    }
    fn write(&self, path: &Path, contents: &[u8]) -> std::io::Result<()> {
        fs::write(path, contents)
    }
    fn on_staged_backup_completed(&self, _staged_path: &Path) -> std::io::Result<()> {
        Ok(())
    }
    /// Optional hook called after the pre-restore safety backup is created and verified
    fn on_safety_backup_completed(&self, _safety_path: &Path) -> std::io::Result<()> {
        Ok(())
    }
    /// Optional hook called after restore stream completes, before consent reapplication or commit
    fn on_restore_stream_completed(&self, _active_conn: &mut Connection) -> Result<(), String> {
        Ok(())
    }
    /// Optional hook called immediately before reopening the safety backup during rollback
    fn on_before_rollback_reopen(&self, _safety_path: &Path) -> Result<(), String> {
        Ok(())
    }
    /// Optional hook called after rollback stream completes, before WAL checkpoint or verification
    fn on_rollback_stream_completed(&self, _active_conn: &mut Connection) -> Result<(), String> {
        Ok(())
    }
    /// Post-rollback integrity check hook (defaults to querying PRAGMA integrity_check)
    fn check_post_rollback_integrity(&self, active_conn: &Connection) -> Result<String, String> {
        active_conn
            .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
            .map_err(|e| format!("Post-rollback integrity query failed: {}", e))
    }
}

/// Standard production filesystem implementation delegating to `std::fs`
#[derive(Debug, Clone, Copy, Default)]
pub struct RealBackupFs;

impl BackupFs for RealBackupFs {
    fn rename(&self, from: &Path, to: &Path) -> std::io::Result<()> {
        fs::rename(from, to)
    }
    fn copy(&self, from: &Path, to: &Path) -> std::io::Result<u64> {
        fs::copy(from, to)
    }
    fn remove_file(&self, path: &Path) -> std::io::Result<()> {
        fs::remove_file(path)
    }
    fn exists(&self, path: &Path) -> bool {
        path.exists()
    }
    fn create_dir_all(&self, path: &Path) -> std::io::Result<()> {
        fs::create_dir_all(path)
    }
}

/// RAII Guard ensuring temporary staging files are deleted on early returns or errors
pub struct TempFileGuard<'a, F: BackupFs> {
    pub path: PathBuf,
    pub fs: &'a F,
    pub active: bool,
}

impl<'a, F: BackupFs> TempFileGuard<'a, F> {
    pub fn new(path: PathBuf, fs: &'a F) -> Self {
        Self {
            path,
            fs,
            active: true,
        }
    }

    pub fn defuse(&mut self) {
        self.active = false;
    }

    pub fn cleanup_explicitly(mut self) -> Result<(), String> {
        self.active = false;
        let mut errs = Vec::new();
        let related_paths = [
            self.path.clone(),
            PathBuf::from(format!("{}-wal", self.path.to_string_lossy())),
            PathBuf::from(format!("{}-shm", self.path.to_string_lossy())),
        ];
        for p in &related_paths {
            if self.fs.exists(p) {
                if let Err(e) = self.fs.remove_file(p) {
                    errs.push(format!("Failed to clean up '{:?}': {}", p, e));
                }
            }
        }
        if !errs.is_empty() {
            return Err(errs.join("; "));
        }
        Ok(())
    }
}

impl<'a, F: BackupFs> Drop for TempFileGuard<'a, F> {
    fn drop(&mut self) {
        if self.active {
            let related_paths = [
                self.path.clone(),
                PathBuf::from(format!("{}-wal", self.path.to_string_lossy())),
                PathBuf::from(format!("{}-shm", self.path.to_string_lossy())),
            ];
            for p in &related_paths {
                if self.fs.exists(p) {
                    if let Err(e) = self.fs.remove_file(p) {
                        log::warn!(
                            "[Daybit Backup] Guard failed to remove temporary file '{:?}': {}",
                            p,
                            e
                        );
                    }
                }
            }
        }
    }
}

/// RAII Guard ensuring an existing destination is restored from rollback on any error
pub struct RollbackGuard<'a, F: BackupFs> {
    pub rollback_path: PathBuf,
    pub dst_path: PathBuf,
    pub fs: &'a F,
    pub active: bool,
}

impl<'a, F: BackupFs> RollbackGuard<'a, F> {
    pub fn new(rollback_path: PathBuf, dst_path: PathBuf, fs: &'a F) -> Self {
        Self {
            rollback_path,
            dst_path,
            fs,
            active: true,
        }
    }

    pub fn defuse(&mut self) {
        self.active = false;
    }

    pub fn rollback_now(&mut self) -> Result<(), String> {
        if !self.active {
            return Ok(());
        }
        self.active = false;
        // If dst_path exists in an incomplete/corrupt state, remove it before restoring
        if self.fs.exists(&self.dst_path) {
            let _ = self.fs.remove_file(&self.dst_path);
        }
        if self.fs.exists(&self.rollback_path) {
            self.fs
                .rename(&self.rollback_path, &self.dst_path)
                .map_err(|e| {
                    format!(
                        "CRITICAL: Failed to restore backup from rollback '{:?}' to '{:?}': {}",
                        self.rollback_path, self.dst_path, e
                    )
                })?;
        }
        Ok(())
    }
}

impl<'a, F: BackupFs> Drop for RollbackGuard<'a, F> {
    fn drop(&mut self) {
        if self.active {
            let _ = self.rollback_now();
        }
    }
}

/// Performs a consistent, online SQLite backup using injectable filesystem operations.
/// Staging, rollback, verification, and promotion ensure that:
/// 1. An existing valid backup is NEVER destroyed or overwritten until the replacement is verified.
/// 2. Staging files are located in the destination directory to ensure same-filesystem operations.
/// 3. Direct copy into final destination is forbidden; fallback copy uses staging and rename.
/// 4. Both staged file and final destination are verified with PRAGMA integrity_check.
/// 5. Temporary and rollback files are cleaned up explicitly with failures reported.
pub fn create_backup_with_fs<F: BackupFs>(
    src_conn: &Connection,
    dst_path: &Path,
    fs: &F,
) -> Result<(), String> {
    let parent = dst_path.parent().ok_or_else(|| {
        format!("Destination path '{:?}' has no parent directory", dst_path)
    })?;

    if !fs.exists(parent) {
        fs.create_dir_all(parent).map_err(|e| {
            format!("Failed to create destination directory '{:?}': {}", parent, e)
        })?;
    }

    // Pre-flight Disk Space Validation
    let page_count: i64 = src_conn
        .query_row("PRAGMA page_count;", [], |r| r.get(0))
        .unwrap_or(0);
    let page_size: i64 = src_conn
        .query_row("PRAGMA page_size;", [], |r| r.get(0))
        .unwrap_or(4096);
    let estimated_db_bytes = (page_count.max(0) as u64) * (page_size.max(512) as u64);
    const SAFETY_BUFFER_BYTES: u64 = 25 * 1024 * 1024; // 25 MB safety reserve
    let required_bytes = estimated_db_bytes.saturating_add(SAFETY_BUFFER_BYTES);

    if let Some(available_bytes) = fs.get_available_disk_space(parent) {
        if available_bytes < required_bytes {
            return Err(format!(
                "Insufficient disk space on destination volume '{:?}': {} bytes available, but at least {} bytes required (estimated DB size {} bytes + 25MB safety buffer). Aborting write to prevent data loss.",
                parent, available_bytes, required_bytes, estimated_db_bytes
            ));
        }
    }

    let stem = dst_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("backup");
    let pid = std::process::id();
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    // Staging path is created directly in destination parent directory (guarantees same volume/filesystem)
    let staging_path = parent.join(format!(".{}_{}_{}.staging.tmp", stem, pid, nonce));
    if fs.exists(&staging_path) {
        fs.remove_file(&staging_path).map_err(|e| {
            format!(
                "Failed to remove pre-existing staging file '{:?}': {}",
                staging_path, e
            )
        })?;
    }

    let mut staging_guard = TempFileGuard::new(staging_path.clone(), fs);

    // 1. Online SQLite Backup to staging_path
    {
        let mut dst_conn = Connection::open(&staging_path).map_err(|e| {
            format!("Failed to open staging backup at '{:?}': {}", staging_path, e)
        })?;

        {
            let backup = Backup::new(src_conn, &mut dst_conn).map_err(|e| {
                format!(
                    "Failed to initialize SQLite backup to '{:?}': {}",
                    staging_path, e
                )
            })?;

            backup
                .run_to_completion(100, Duration::from_millis(5), None)
                .map_err(|e| {
                    format!("SQLite backup stream failed for '{:?}': {}", staging_path, e)
                })?;
        }

        // Ensure the backup database is checkpointed and in standard rollback (DELETE) mode,
        // so that it is 100% self-contained with no pending WAL sidecars and can be deserialized
        // directly into an in-memory database without requiring external WAL files.
        let _ = dst_conn.execute_batch("PRAGMA journal_mode = DELETE;");
        // Explicitly close dst_conn
    }

    fs.on_staged_backup_completed(&staging_path).map_err(|e| {
        format!(
            "Staged backup lifecycle hook failed for '{:?}': {}",
            staging_path, e
        )
    })?;

    // 2. Integrity check on staged database before any promotion or replacement
    {
        let check_conn = Connection::open(&staging_path).map_err(|e| {
            format!(
                "Failed to open staged backup database for integrity check: {}",
                e
            )
        })?;

        let integrity_result: String = check_conn
            .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
            .map_err(|e| format!("Staged backup integrity check query failed: {}", e))?;
        drop(check_conn);

        if integrity_result.to_lowercase() != "ok" {
            staging_guard.cleanup_explicitly()?;
            return Err(format!(
                "Staged backup integrity verification failed with error: '{}'",
                integrity_result
            ));
        }
    }

    // 3. If dst_path already exists, safely isolate it to a rollback file BEFORE promotion
    let mut rollback_guard: Option<RollbackGuard<'_, F>> = None;

    if fs.exists(dst_path) {
        let rollback_path = parent.join(format!(".{}_{}_{}.rollback.tmp", stem, pid, nonce));
        if fs.exists(&rollback_path) {
            fs.remove_file(&rollback_path).map_err(|e| {
                format!(
                    "Failed to remove pre-existing rollback file '{:?}': {}",
                    rollback_path, e
                )
            })?;
        }

        // Atomically rename existing dst_path -> rollback_path with retry backoff for Windows file locks
        let mut moved = false;
        let mut last_err = None;
        for _ in 0..5 {
            match fs.rename(dst_path, &rollback_path) {
                Ok(_) => {
                    moved = true;
                    break;
                }
                Err(e) => {
                    last_err = Some(e);
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
        }

        if !moved {
            staging_guard.cleanup_explicitly()?;
            return Err(format!(
                "Cannot stage existing backup for replacement at '{:?}': {}. Destination preserved intact.",
                dst_path,
                last_err.map(|e| e.to_string()).unwrap_or_else(|| "Unknown error".to_string())
            ));
        }

        rollback_guard = Some(RollbackGuard::new(
            rollback_path,
            dst_path.to_path_buf(),
            fs,
        ));
    }

    // 4. Promote staging_path to dst_path
    let mut promoted = false;
    let mut last_rename_err = None;

    for _ in 0..5 {
        match fs.rename(&staging_path, dst_path) {
            Ok(_) => {
                promoted = true;
                break;
            }
            Err(e) => {
                last_rename_err = Some(e);
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }

    if promoted {
        staging_guard.defuse();
    } else {
        log::warn!(
            "[Daybit Backup] Direct rename of staged backup to destination failed ({:?}); attempting safe staged copy fallback",
            last_rename_err
        );
        // Fallback promotion:
        // REQUIREMENT: Never copy directly to final destination!
        // Copy to a secondary staged file in the destination directory, verify it, then promote via rename.
        let copy_stage_path = parent.join(format!(".{}_{}_{}.copy_stage.tmp", stem, pid, nonce));
        let mut copy_guard = TempFileGuard::new(copy_stage_path.clone(), fs);

        match fs.copy(&staging_path, &copy_stage_path) {
            Ok(_) => {
                // Mandatory verification of copied staging file before promotion
                let copy_verify_conn = Connection::open(&copy_stage_path).map_err(|e| {
                    if let Some(ref mut rg) = rollback_guard {
                        let _ = rg.rollback_now();
                    }
                    format!("Failed to open copied staging database for verification: {}", e)
                })?;

                let copy_integrity_res: Result<String, _> = copy_verify_conn
                    .query_row("PRAGMA integrity_check;", [], |r| r.get(0));
                drop(copy_verify_conn);

                let copy_integrity = copy_integrity_res.map_err(|e| {
                    if let Some(ref mut rg) = rollback_guard {
                        let _ = rg.rollback_now();
                    }
                    format!("Copied staging integrity query failed: {}", e)
                })?;

                if copy_integrity.to_lowercase() != "ok" {
                    if let Some(ref mut rg) = rollback_guard {
                        let _ = rg.rollback_now();
                    }
                    return Err(format!(
                        "Copied staging integrity check failed: '{}'. Prior backup preserved.",
                        copy_integrity
                    ));
                }

                // Promote copy_stage_path to dst_path
                let mut copy_promoted = false;
                let mut copy_rename_err = None;
                for _ in 0..5 {
                    match fs.rename(&copy_stage_path, dst_path) {
                        Ok(_) => {
                            copy_promoted = true;
                            break;
                        }
                        Err(e) => {
                            copy_rename_err = Some(e);
                            std::thread::sleep(Duration::from_millis(20));
                        }
                    }
                }

                if copy_promoted {
                    copy_guard.defuse();
                    staging_guard.cleanup_explicitly()?;
                } else {
                    if let Some(ref mut rg) = rollback_guard {
                        let _ = rg.rollback_now();
                    }
                    return Err(format!(
                        "Failed to promote copied staging file to destination '{:?}': {}. Prior backup preserved.",
                        dst_path,
                        copy_rename_err.map(|e| e.to_string()).unwrap_or_else(|| "Unknown error".to_string())
                    ));
                }
            }
            Err(copy_err) => {
                if let Some(ref mut rg) = rollback_guard {
                    let _ = rg.rollback_now();
                }
                return Err(format!(
                    "Failed to copy staged backup to '{:?}': {}. Prior backup preserved.",
                    copy_stage_path, copy_err
                ));
            }
        }
    }

    // 5. Post-promotion verification on destination database
    {
        let post_conn = Connection::open(dst_path).map_err(|e| {
            if let Some(ref mut rg) = rollback_guard {
                let _ = rg.rollback_now();
            } else if fs.exists(dst_path) {
                let _ = fs.remove_file(dst_path);
            }
            format!("Failed to open destination backup for post-promotion check: {}", e)
        })?;

        let post_integrity_res: Result<String, _> = post_conn
            .query_row("PRAGMA integrity_check;", [], |r| r.get(0));
        drop(post_conn);

        let post_integrity = post_integrity_res.map_err(|e| {
            if let Some(ref mut rg) = rollback_guard {
                let _ = rg.rollback_now();
            } else if fs.exists(dst_path) {
                let _ = fs.remove_file(dst_path);
            }
            format!("Post-promotion integrity query failed on destination backup: {}", e)
        })?;

        if post_integrity.to_lowercase() != "ok" {
            if let Some(ref mut rg) = rollback_guard {
                let _ = rg.rollback_now();
            } else if fs.exists(dst_path) {
                let _ = fs.remove_file(dst_path);
            }
            return Err(format!(
                "Post-promotion integrity check failed on destination backup: '{}'. Prior backup preserved.",
                post_integrity
            ));
        }
    }

    // 6. Explicit cleanup of temporary rollback file
    if let Some(mut rg) = rollback_guard {
        rg.defuse();
        if fs.exists(&rg.rollback_path) {
            fs.remove_file(&rg.rollback_path).map_err(|e| {
                format!(
                    "Backup created and verified at '{:?}', but failed to clean up temporary rollback file '{:?}': {}",
                    dst_path, rg.rollback_path, e
                )
            })?;
        }
    }

    log::info!("[Daybit Backup] Successfully created and verified backup at '{:?}'", dst_path);
    Ok(())
}

/// Performs a consistent, online SQLite backup using the official SQLite Online Backup API.
/// Validates destination integrity using `PRAGMA integrity_check` before confirming completion.
pub fn create_backup(src_conn: &Connection, dst_path: &Path) -> Result<(), String> {
    create_backup_with_fs(src_conn, dst_path, &RealBackupFs)
}

/// Creates an automated pre-migration backup before applying pending schema migrations.
/// Blocks migration safely if backup creation or integrity check fails.
pub fn create_pre_migration_backup(
    src_conn: &Connection,
    app: Option<&AppHandle>,
    from_version: i64,
) -> Result<Option<PathBuf>, String> {
    let backups_dir = match app {
        Some(handle) => get_backups_dir(handle)?,
        None => {
            // For file-backed databases opened without an AppHandle (e.g. native_host),
            // resolve `<db_dir>/backups` from PRAGMA database_list so pre-migration backup is still enforced.
            let db_file: Option<String> = src_conn
                .query_row(
                    "SELECT file FROM pragma_database_list WHERE name = 'main'",
                    [],
                    |row| row.get(0),
                )
                .ok();
            match db_file.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
                Some(file_path) => {
                    let parent = Path::new(&file_path)
                        .parent()
                        .ok_or_else(|| "Failed to resolve database parent directory for pre-migration backup".to_string())?;
                    let dir = parent.join("backups");
                    std::fs::create_dir_all(&dir)
                        .map_err(|e| format!("Failed to create pre-migration backups directory {:?}: {}", dir, e))?;
                    dir
                }
                None => {
                    // Purely in-memory databases (:memory:) have no on-disk file to back up
                    return Ok(None);
                }
            }
        }
    };

    let now_str = chrono::Utc::now().format("%Y%m%d_%H%M%S").to_string();
    let filename = format!("daybit_pre_migration_v{}_{}.db", from_version, now_str);
    let backup_path = backups_dir.join(filename);

    log::info!(
        "[Daybit Migration Engine] Creating mandatory pre-migration backup before upgrading from v{} to: {:?}",
        from_version,
        backup_path
    );

    create_backup(src_conn, &backup_path)?;

    // Safe retention evaluation of automated backups (Phase B)
    if let Err(e) = evaluate_and_prune_backups(&backups_dir) {
        log::warn!("[Daybit Migration Engine] Post-backup retention pruning warning: {}", e);
    }

    Ok(Some(backup_path))
}

/// Creates an automated pre-update backup before applying in-app binary or schema updates.
/// Creates a dedicated backup in the backups directory and verifies integrity.
pub fn create_pre_update_backup(
    src_conn: &Connection,
    app: Option<&AppHandle>,
    current_version: &str,
) -> Result<BackupInfo, String> {
    let backups_dir = match app {
        Some(handle) => get_backups_dir(handle)?,
        None => std::env::temp_dir().join("daybit_test_backups"),
    };

    if !backups_dir.exists() {
        fs::create_dir_all(&backups_dir)
            .map_err(|e| format!("Failed to create backups directory '{:?}': {}", backups_dir, e))?;
    }

    let now_str = chrono::Utc::now().format("%Y%m%d_%H%M%S").to_string();
    let filename = format!("daybit_pre_update_v{}_{}.db", current_version.replace('.', "_"), now_str);
    let backup_path = backups_dir.join(&filename);

    log::info!(
        "[Daybit Safe Updater] Creating verified pre-update backup for v{} at: {:?}",
        current_version,
        backup_path
    );

    create_backup(src_conn, &backup_path)?;

    let metadata = fs::metadata(&backup_path)
        .map_err(|e| format!("Failed to inspect pre-update backup metadata: {}", e))?;

    let dst_conn = Connection::open(&backup_path)
        .map_err(|e| format!("Failed to open pre-update backup database for verification: {}", e))?;

    let schema_ver: i64 = dst_conn
        .query_row("SELECT COALESCE(MAX(version), 0) FROM _schema_migrations", [], |r| r.get(0))
        .unwrap_or(0);
    drop(dst_conn);

    // Safe retention evaluation of automated backups (Phase B)
    if let Err(e) = evaluate_and_prune_backups(&backups_dir) {
        log::warn!("[Daybit Safe Updater] Post-backup retention pruning warning: {}", e);
    }

    Ok(BackupInfo {
        file_path: backup_path.to_string_lossy().to_string(),
        file_name: filename,
        size_bytes: metadata.len(),
        created_at: chrono::Utc::now().to_rfc3339(),
        schema_version: schema_ver,
        is_valid: true,
    })
}

/// Safely exports the active SQLite database to a user-specified or default path.
pub fn export_database_snapshot(
    src_conn: &Connection,
    target_path: &Path,
) -> Result<BackupInfo, String> {
    create_backup(src_conn, target_path)?;

    let metadata = fs::metadata(target_path)
        .map_err(|e| format!("Failed to inspect exported backup metadata: {}", e))?;

    let dst_conn = Connection::open(target_path)
        .map_err(|e| format!("Failed to open exported database for inspection: {}", e))?;

    let schema_ver: i64 = dst_conn
        .query_row("SELECT COALESCE(MAX(version), 0) FROM _schema_migrations", [], |r| r.get(0))
        .unwrap_or(0);

    let info = BackupInfo {
        file_path: target_path.to_string_lossy().to_string(),
        file_name: target_path
            .file_name()
            .map(|f| f.to_string_lossy().to_string())
            .unwrap_or_else(|| "daybit_export.db".to_string()),
        size_bytes: metadata.len(),
        created_at: chrono::Utc::now().to_rfc3339(),
        schema_version: schema_ver,
        is_valid: true,
    };

    Ok(info)
}

/// Lists all verified backups in the local backups directory
pub fn list_backups(app: &AppHandle) -> Result<Vec<BackupInfo>, String> {
    let dir = get_backups_dir(app)?;
    let mut results = Vec::new();

    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.filter_map(Result::ok) {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("db") {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                let fname = path
                    .file_name()
                    .map(|f| f.to_string_lossy().to_string())
                    .unwrap_or_default();

                let (ver, is_valid) = match Connection::open(&path) {
                    Ok(c) => {
                        let ok_str: Result<String, _> = c.query_row("PRAGMA integrity_check;", [], |r| r.get(0));
                        let is_ok = ok_str.map(|s| s.to_lowercase() == "ok").unwrap_or(false);
                        let v: i64 = c.query_row("SELECT COALESCE(MAX(version), 0) FROM _schema_migrations", [], |r| r.get(0)).unwrap_or(0);
                        (v, is_ok)
                    }
                    Err(_) => (0, false),
                };

                results.push(BackupInfo {
                    file_path: path.to_string_lossy().to_string(),
                    file_name: fname,
                    size_bytes: size,
                    created_at: chrono::Utc::now().to_rfc3339(),
                    schema_version: ver,
                    is_valid,
                });
            }
        }
    }

    results.sort_by(|a, b| b.file_name.cmp(&a.file_name));
    Ok(results)
}

/// Category of a database backup for retention policy enforcement (Phase B)
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "type", content = "detail")]
pub enum BackupCategory {
    /// Automated pre-migration backup before schema migration
    PreMigration { version: i64 },
    /// Automated pre-update backup before app/schema updates
    PreUpdate,
    /// Automated safety backup taken before backup restore
    PreRestoreSafety,
    /// Automated periodic backup
    PeriodicAuto,
    /// User-initiated export or explicitly pinned backup (NEVER pruned)
    UserManaged,
    /// Unrecognized or ambiguous filename pattern (FAIL-CLOSED: never pruned, causes abort if pruning)
    Uncertain,
}

/// Metadata and classification of an inspected backup file
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct BackupRecord {
    pub path: PathBuf,
    pub file_name: String,
    pub category: BackupCategory,
    pub timestamp_str: String,
    pub is_valid: bool,
    pub is_pinned: bool,
    pub size_bytes: u64,
}

/// Summary report returned after evaluating backup retention
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PruneReport {
    pub total_scanned: usize,
    pub automatic_count: usize,
    pub user_managed_count: usize,
    pub kept_count: usize,
    pub pruned_files: Vec<String>,
    pub aborted: bool,
    pub reason: Option<String>,
}

/// Helper that parses standard Daybit timestamp `%Y%m%d_%H%M%S` (e.g. 20261112_060419)
pub fn extract_timestamp_suffix(stem: &str) -> Option<String> {
    let parts: Vec<&str> = stem.split('_').collect();
    if parts.len() >= 2 {
        let p_date = parts[parts.len() - 2];
        let p_time = parts[parts.len() - 1];
        if p_date.len() == 8
            && p_date.chars().all(|c| c.is_ascii_digit())
            && p_time.len() == 6
            && p_time.chars().all(|c| c.is_ascii_digit())
        {
            return Some(format!("{}_{}", p_date, p_time));
        }
    }
    None
}

/// Authoritative classification of a backup filename conforming to Daybit storage retention rules
pub fn classify_backup_name(file_name: &str) -> (BackupCategory, Option<String>) {
    let stem = match file_name.strip_suffix(".db") {
        Some(s) => s,
        None => return (BackupCategory::Uncertain, None),
    };

    // User-pinned or user-exported patterns are NEVER deleted
    if stem.contains(".pinned")
        || stem.contains("_pinned")
        || stem.starts_with("pinned_")
        || stem.starts_with("daybit_backup_")
        || stem.starts_with("daybit_export_")
    {
        let ts = extract_timestamp_suffix(stem);
        return (BackupCategory::UserManaged, ts);
    }

    if stem.starts_with("daybit_pre_migration_v") {
        // e.g. daybit_pre_migration_v3_20261112_060419
        let after_prefix = &stem["daybit_pre_migration_v".len()..];
        let parts: Vec<&str> = after_prefix.split('_').collect();
        if parts.len() >= 3 {
            if let Ok(ver) = parts[0].parse::<i64>() {
                if let Some(ts) = extract_timestamp_suffix(stem) {
                    return (BackupCategory::PreMigration { version: ver }, Some(ts));
                }
            }
        }
        return (BackupCategory::Uncertain, None);
    }

    if stem.starts_with("daybit_pre_update_") {
        // e.g. daybit_pre_update_v1_0_0_20261112_060419
        if let Some(ts) = extract_timestamp_suffix(stem) {
            return (BackupCategory::PreUpdate, Some(ts));
        }
        return (BackupCategory::Uncertain, None);
    }

    if stem.starts_with("daybit_pre_restore_safety_") {
        // e.g. daybit_pre_restore_safety_20261112_060419
        if let Some(ts) = extract_timestamp_suffix(stem) {
            return (BackupCategory::PreRestoreSafety, Some(ts));
        }
        return (BackupCategory::Uncertain, None);
    }

    if stem.starts_with("daybit_auto_") {
        // e.g. daybit_auto_backup_20261112_060419
        if let Some(ts) = extract_timestamp_suffix(stem) {
            return (BackupCategory::PeriodicAuto, Some(ts));
        }
        return (BackupCategory::Uncertain, None);
    }

    // Unrecognized naming pattern: fail-closed as Uncertain
    (BackupCategory::Uncertain, None)
}

/// Evaluates backup retention policy using injectable filesystem operations.
/// Invariants:
/// 1. Only automatically generated backups are eligible for pruning.
/// 2. Keep at least 3 eligible automatic backups, where available.
/// 3. Retain no more than 5 eligible automatic backups when safe.
/// 4. Never delete the newest verified recovery backup.
/// 5. Never delete user-exported or user-pinned backups.
/// 6. Protect pre-migration backups until safely superseded by two verified newer recovery points.
/// 7. Verify backup integrity before treating a backup as valid.
/// 8. If verification fails or backup classification is uncertain, abort pruning without deleting anything.
pub fn evaluate_and_prune_backups_with_fs<F: BackupFs>(
    backups_dir: &Path,
    fs: &F,
) -> Result<PruneReport, String> {
    if !fs.exists(backups_dir) {
        return Ok(PruneReport {
            total_scanned: 0,
            automatic_count: 0,
            user_managed_count: 0,
            kept_count: 0,
            pruned_files: Vec::new(),
            aborted: false,
            reason: Some("Backups directory does not exist".to_string()),
        });
    }

    let entries = fs.read_dir(backups_dir).map_err(|e| {
        format!("Failed to read backups directory '{:?}': {}", backups_dir, e)
    })?;

    let mut scanned_records = Vec::new();

    for path in entries {
        let fname = match path.file_name().and_then(|f| f.to_str()) {
            Some(f) => f.to_string(),
            None => continue,
        };

        // Only evaluate .db files (skip sidecars, pins, staging, and temp files)
        if !fname.ends_with(".db") {
            continue;
        }

        // Check if explicit companion .pin file exists
        let pin_path_1 = PathBuf::from(format!("{}.pin", path.to_string_lossy()));
        let pin_path_2 = path.with_extension("db.pin");
        let is_explicitly_pinned = fs.exists(&pin_path_1) || fs.exists(&pin_path_2);

        let (mut category, ts_opt) = classify_backup_name(&fname);
        if is_explicitly_pinned {
            category = BackupCategory::UserManaged;
        }

        // Rule 8: If classification is uncertain, fail-closed immediately!
        if category == BackupCategory::Uncertain {
            log::warn!(
                "[Daybit Retention] Ambiguous or unrecognized backup file found: '{}'. Aborting pruning without deletions (fail-closed).",
                fname
            );
            return Ok(PruneReport {
                total_scanned: scanned_records.len() + 1,
                automatic_count: 0,
                user_managed_count: 0,
                kept_count: scanned_records.len() + 1,
                pruned_files: Vec::new(),
                aborted: true,
                reason: Some(format!(
                    "Unrecognized backup classification: '{}'. Retention aborted fail-closed.",
                    fname
                )),
            });
        }

        // Rule 7: Verify backup integrity before treating a backup as valid
        let conn_res = Connection::open_with_flags(
            &path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        );

        let is_valid = match conn_res {
            Ok(c) => {
                let integrity_res: Result<String, _> =
                    c.query_row("PRAGMA integrity_check;", [], |r| r.get(0));
                integrity_res.map(|s| s.to_lowercase() == "ok").unwrap_or(false)
            }
            Err(_) => false,
        };

        // Rule 8: If integrity check fails on ANY candidate, fail-closed immediately!
        if !is_valid {
            log::warn!(
                "[Daybit Retention] Integrity verification failed for backup '{}'. Aborting pruning without deletions (fail-closed).",
                fname
            );
            return Ok(PruneReport {
                total_scanned: scanned_records.len() + 1,
                automatic_count: 0,
                user_managed_count: 0,
                kept_count: scanned_records.len() + 1,
                pruned_files: Vec::new(),
                aborted: true,
                reason: Some(format!(
                    "Integrity check failed for '{}'. Retention aborted fail-closed.",
                    fname
                )),
            });
        }

        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let timestamp_str = ts_opt.unwrap_or_else(|| fname.clone());

        scanned_records.push(BackupRecord {
            path,
            file_name: fname,
            category,
            timestamp_str,
            is_valid,
            is_pinned: is_explicitly_pinned,
            size_bytes: size,
        });
    }

    let user_managed_count = scanned_records
        .iter()
        .filter(|r| r.category == BackupCategory::UserManaged)
        .count();

    let mut automatic_records: Vec<BackupRecord> = scanned_records
        .into_iter()
        .filter(|r| r.category != BackupCategory::UserManaged)
        .collect();

    let total_scanned = user_managed_count + automatic_records.len();
    let initial_auto_count = automatic_records.len();

    // Rule 2: Keep at least 3 eligible automatic backups, where available
    if initial_auto_count <= 3 {
        return Ok(PruneReport {
            total_scanned,
            automatic_count: initial_auto_count,
            user_managed_count,
            kept_count: total_scanned,
            pruned_files: Vec::new(),
            aborted: false,
            reason: Some(format!(
                "Automatic backup count ({}) <= minimum retention floor (3). No files pruned.",
                initial_auto_count
            )),
        });
    }

    // Rule 3: Retain no more than 5 eligible automatic backups when safe
    if initial_auto_count <= 5 {
        return Ok(PruneReport {
            total_scanned,
            automatic_count: initial_auto_count,
            user_managed_count,
            kept_count: total_scanned,
            pruned_files: Vec::new(),
            aborted: false,
            reason: Some(format!(
                "Automatic backup count ({}) within standard retention ceiling (<= 5). No files pruned.",
                initial_auto_count
            )),
        });
    }

    // Sort chronologically ascending (oldest first, newest last)
    automatic_records.sort_by(|a, b| {
        a.timestamp_str
            .cmp(&b.timestamp_str)
            .then_with(|| a.file_name.cmp(&b.file_name))
    });

    let excess_count = initial_auto_count - 5;
    let newest_idx = automatic_records.len() - 1;
    let mut pruned_files = Vec::new();
    let mut remaining_auto_count = initial_auto_count;

    for i in 0..newest_idx {
        if pruned_files.len() >= excess_count {
            break;
        }
        if remaining_auto_count <= 3 {
            break; // Rule 2: Never prune below floor of 3
        }

        let candidate = &automatic_records[i];

        // Rule 6: Protect pre-migration backups until safely superseded by two verified newer recovery points
        if let BackupCategory::PreMigration { version: _ } = candidate.category {
            let verified_newer_count = automatic_records[i + 1..]
                .iter()
                .filter(|b| b.is_valid)
                .count();

            if verified_newer_count < 2 {
                log::info!(
                    "[Daybit Retention] Preserving pre-migration backup '{}': only {} verified newer recovery points exist (minimum 2 required)",
                    candidate.file_name,
                    verified_newer_count
                );
                continue;
            }
        }

        // Safe to prune candidate
        log::info!(
            "[Daybit Retention] Pruning excess verified automated backup '{}' (current count: {}, target ceiling: 5)",
            candidate.file_name,
            remaining_auto_count
        );

        if let Err(e) = fs.remove_file(&candidate.path) {
            log::warn!(
                "[Daybit Retention] Failed to delete backup file '{:?}': {}. Stopping pruning pass.",
                candidate.path,
                e
            );
            break;
        }

        // Clean up companion sidecars (-wal and -shm) if present
        let wal_sidecar = PathBuf::from(format!("{}-wal", candidate.path.to_string_lossy()));
        if fs.exists(&wal_sidecar) {
            let _ = fs.remove_file(&wal_sidecar);
        }
        let shm_sidecar = PathBuf::from(format!("{}-shm", candidate.path.to_string_lossy()));
        if fs.exists(&shm_sidecar) {
            let _ = fs.remove_file(&shm_sidecar);
        }

        pruned_files.push(candidate.file_name.clone());
        remaining_auto_count -= 1;
    }

    Ok(PruneReport {
        total_scanned,
        automatic_count: remaining_auto_count,
        user_managed_count,
        kept_count: total_scanned - pruned_files.len(),
        pruned_files,
        aborted: false,
        reason: None,
    })
}

/// Convenience function that evaluates and prunes backups in the given directory using the production filesystem.
pub fn evaluate_and_prune_backups(backups_dir: &Path) -> Result<PruneReport, String> {
    evaluate_and_prune_backups_with_fs(backups_dir, &RealBackupFs)
}

#[derive(Debug, PartialEq, Eq)]
pub enum SafetyBackupStatus {
    Valid(PathBuf),
    Missing(PathBuf),
    Corrupted { path: PathBuf, reason: String },
}

/// Minimal, zero-dependency streaming SHA-256 implementation conforming to FIPS 180-4.
#[derive(Clone)]
pub struct Sha256 {
    state: [u32; 8],
    count: u64,
    buffer: [u8; 64],
}

impl Default for Sha256 {
    fn default() -> Self {
        Self::new()
    }
}

impl Sha256 {
    pub fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            count: 0,
            buffer: [0u8; 64],
        }
    }

    pub fn update(&mut self, mut input: &[u8]) {
        let mut buffer_idx = (self.count % 64) as usize;
        self.count += input.len() as u64;

        if buffer_idx > 0 && buffer_idx + input.len() >= 64 {
            let needed = 64 - buffer_idx;
            self.buffer[buffer_idx..64].copy_from_slice(&input[..needed]);
            Self::transform(&mut self.state, &self.buffer);
            input = &input[needed..];
            buffer_idx = 0;
        }

        while input.len() >= 64 {
            let mut block = [0u8; 64];
            block.copy_from_slice(&input[..64]);
            Self::transform(&mut self.state, &block);
            input = &input[64..];
        }

        if !input.is_empty() {
            self.buffer[buffer_idx..buffer_idx + input.len()].copy_from_slice(input);
        }
    }

    pub fn finalize(mut self) -> [u8; 32] {
        let bit_count = self.count * 8;
        let buffer_idx = (self.count % 64) as usize;

        let mut pad = [0u8; 128];
        pad[0] = 0x80;
        let pad_len = if buffer_idx < 56 {
            56 - buffer_idx
        } else {
            120 - buffer_idx
        };

        self.update(&pad[..pad_len]);
        self.update(&bit_count.to_be_bytes());

        let mut output = [0u8; 32];
        for (i, word) in self.state.iter().enumerate() {
            output[i * 4..(i + 1) * 4].copy_from_slice(&word.to_be_bytes());
        }
        output
    }

    fn transform(state: &mut [u32; 8], block: &[u8; 64]) {
        const K: [u32; 64] = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
        ];

        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }

        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }

        let mut a = state[0];
        let mut b = state[1];
        let mut c = state[2];
        let mut d = state[3];
        let mut e = state[4];
        let mut f = state[5];
        let mut g = state[6];
        let mut h = state[7];

        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }
}

pub fn compute_sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{:02x}", b)).collect()
}

pub fn compute_file_sha256(path: &Path) -> std::io::Result<String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{:02x}", b)).collect())
}

/// Assesses the actual existence and SQLite integrity of a pre-restore safety backup file.
/// Never assumes recovery media is preserved without active verification.
pub fn assess_safety_backup<F: BackupFs>(path: &Path, fs: &F) -> SafetyBackupStatus {
    assess_safety_backup_with_hash(path, fs, None)
}

/// Assesses the actual existence, source identity hash, and SQLite integrity of a safety backup.
pub fn assess_safety_backup_with_hash<F: BackupFs>(
    path: &Path,
    fs: &F,
    expected_hash: Option<&str>,
) -> SafetyBackupStatus {
    if !fs.exists(path) {
        return SafetyBackupStatus::Missing(path.to_path_buf());
    }

    if let Some(expected) = expected_hash {
        match compute_file_sha256(path) {
            Ok(ref actual) if actual != expected => {
                return SafetyBackupStatus::Corrupted {
                    path: path.to_path_buf(),
                    reason: format!(
                        "Safety backup file identity mismatch: expected hash '{}', found '{}' (file modified or replaced)",
                        expected, actual
                    ),
                };
            }
            Err(e) => {
                return SafetyBackupStatus::Corrupted {
                    path: path.to_path_buf(),
                    reason: format!("Failed to read safety backup file for hash verification: {}", e),
                };
            }
            _ => {}
        }
    }

    let conn = match Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) {
        Ok(c) => c,
        Err(e) => {
            return SafetyBackupStatus::Corrupted {
                path: path.to_path_buf(),
                reason: format!("Failed to open SQLite database: {}", e),
            };
        }
    };

    let check_res: Result<String, _> = conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0));
    match check_res {
        Ok(s) if s.to_lowercase() == "ok" => SafetyBackupStatus::Valid(path.to_path_buf()),
        Ok(s) => SafetyBackupStatus::Corrupted {
            path: path.to_path_buf(),
            reason: format!("PRAGMA integrity_check returned: '{}'", s),
        },
        Err(e) => SafetyBackupStatus::Corrupted {
            path: path.to_path_buf(),
            reason: format!("Integrity check query failed: {}", e),
        },
    }
}

/// Queries and validates that PRAGMA wal_checkpoint(TRUNCATE) succeeded completely.
/// Reuses `crate::db::queries::execute_wal_checkpoint_truncate`.
/// Fails closed if the checkpoint returned busy, was incomplete, or failed to truncate.
pub fn verify_wal_checkpoint(conn: &Connection, context: &str) -> Result<crate::db::queries::WalCheckpointResult, String> {
    let journal_mode: String = conn
        .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
        .unwrap_or_else(|_| "wal".to_string());

    let result = crate::db::queries::execute_wal_checkpoint_truncate(conn)
        .map_err(|e| format!("WAL checkpoint query failed during {}: {}", context, e))?;

    if journal_mode.to_lowercase() == "wal" {
        if result.log_frames > 0 && result.checkpointed_frames < result.log_frames {
            return Err(format!(
                "WAL checkpoint was blocked by busy lock and remained incomplete during {}: only {} of {} frames checkpointed (busy={})",
                context, result.checkpointed_frames, result.log_frames, result.busy
            ));
        }

        if result.busy {
            return Err(format!(
                "WAL checkpoint was blocked by busy lock during {} (busy=1, log_frames={}, checkpointed_frames={})",
                context, result.log_frames, result.checkpointed_frames
            ));
        }

        if !result.truncated {
            return Err(format!(
                "WAL checkpoint failed to truncate log during {} (log_frames={}, checkpointed_frames={})",
                context, result.log_frames, result.checkpointed_frames
            ));
        }
    } else if result.busy {
        return Err(format!(
            "WAL checkpoint was blocked by busy lock during {} (busy=1)",
            context
        ));
    }

    Ok(result)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConsentSnapshot {
    pub user_id: String,
    pub device_id: String,
    pub app_consent: String,
    pub website_consent: String,
    pub idle_consent: String,
    pub app_tracking_enabled: i64,
    pub website_tracking_enabled: i64,
    pub idle_detection_enabled: i64,
    pub idle_threshold_minutes: i64,
    pub ask_when_returning: i64,
    pub focus_reminders_enabled: i64,
    pub tracking_detail_level: String,
    pub is_paused: i64,
    pub pause_until: Option<String>,
    pub excluded_apps: String,
    pub excluded_domains: String,
    pub local_retention_days: i64,
    pub tombstone_retention_days: i64,
    pub cloud_sync_enabled: i64,
    pub encrypt_at_rest: i64,
}

pub fn capture_consent_snapshot(conn: &Connection) -> Result<Vec<ConsentSnapshot>, String> {
    let mut stmt = conn.prepare(
        "SELECT user_id, device_id, app_consent, website_consent, idle_consent, \
                app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                idle_threshold_minutes, ask_when_returning, focus_reminders_enabled, tracking_detail_level, \
                is_paused, pause_until, excluded_apps, excluded_domains, \
                local_retention_days, tombstone_retention_days, cloud_sync_enabled, encrypt_at_rest \
         FROM tracking_settings"
    ).map_err(|e| format!("Failed to query tracking_settings for consent snapshot: {}. Aborting restore to protect privacy.", e))?;

    let mapped = stmt.query_map([], |row| {
        Ok(ConsentSnapshot {
            user_id: row.get(0)?,
            device_id: row.get(1)?,
            app_consent: row.get(2)?,
            website_consent: row.get(3)?,
            idle_consent: row.get(4)?,
            app_tracking_enabled: row.get(5)?,
            website_tracking_enabled: row.get(6)?,
            idle_detection_enabled: row.get(7)?,
            idle_threshold_minutes: row.get(8)?,
            ask_when_returning: row.get(9)?,
            focus_reminders_enabled: row.get(10)?,
            tracking_detail_level: row.get(11)?,
            is_paused: row.get(12)?,
            pause_until: row.get(13)?,
            excluded_apps: row.get(14)?,
            excluded_domains: row.get(15)?,
            local_retention_days: row.get(16)?,
            tombstone_retention_days: row.get(17)?,
            cloud_sync_enabled: row.get(18)?,
            encrypt_at_rest: row.get(19)?,
        })
    }).map_err(|e| format!("Failed to read tracking_settings rows for consent snapshot: {}. Aborting restore to protect privacy.", e))?;

    let mut list = Vec::new();
    for item in mapped {
        list.push(item.map_err(|e| format!("Failed to extract consent snapshot row: {}. Aborting restore to protect privacy.", e))?);
    }
    Ok(list)
}

/// Comprehensive, deterministic cryptographic state digest of an entire SQLite database.
/// Captures PRAGMAs (user_version, schema_version), all schema DDL (tables, indexes, triggers, views),
/// SQLite-managed persistent state (e.g. sqlite_sequence autoincrement counters, statistics),
/// and all data rows across all user tables inside one consistent SQLite read transaction.
/// Provides exact equality comparison and detailed diff reporting for post-rollback verification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompleteDatabaseStateDigest {
    pub user_version: i64,
    pub schema_version: i64,
    pub schema_digest: String,
    pub sequence_counters: BTreeMap<String, i64>,
    pub table_counts: BTreeMap<String, i64>,
    pub table_digests: BTreeMap<String, String>,
    pub combined_digest: String,
}

pub type PreRestoreStateSignature = CompleteDatabaseStateDigest;

impl CompleteDatabaseStateDigest {
    pub fn capture(conn: &Connection) -> Result<Self, String> {
        // Begin an explicit read transaction to guarantee a consistent database snapshot.
        // Attempts BEGIN IMMEDIATE on read-write connections to block concurrent writes,
        // or falls back to BEGIN on read-only connections.
        let was_autocommit = conn.is_autocommit();
        if was_autocommit {
            if conn.execute_batch("BEGIN IMMEDIATE;").is_err() {
                conn.execute_batch("BEGIN;")
                    .map_err(|e| format!("Failed to begin consistent read transaction for database digest: {}", e))?;
            }
        }

        // RAII guard ensures the transaction is cleanly rolled back on any early return or error
        struct TxGuard<'a> {
            conn: &'a Connection,
            active: bool,
        }
        impl<'a> Drop for TxGuard<'a> {
            fn drop(&mut self) {
                if self.active {
                    let _ = self.conn.execute_batch("ROLLBACK;");
                }
            }
        }
        let mut tx_guard = TxGuard { conn, active: was_autocommit };

        // 1. Capture PRAGMA user_version and schema_version
        let user_version: i64 = conn
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap_or(0);
        let schema_version: i64 = conn
            .query_row("PRAGMA schema_version;", [], |r| r.get(0))
            .unwrap_or(0);

        // 2. Capture and hash all schema DDL from sqlite_master with unambiguous length-prefixed encoding
        let mut schema_stmt = conn
            .prepare(
                "SELECT type, name, tbl_name, COALESCE(sql, '') \
                 FROM sqlite_master \
                 WHERE name NOT LIKE 'sqlite_stat%' AND name != 'sqlite_sequence' \
                 ORDER BY type ASC, name ASC, tbl_name ASC",
            )
            .map_err(|e| format!("Failed to prepare schema query: {}", e))?;

        let mut schema_hasher = Sha256::new();
        schema_hasher.update(b"SCHEMA_START");

        let schema_rows = schema_stmt
            .query_map([], |r| {
                let s_type: String = r.get(0)?;
                let s_name: String = r.get(1)?;
                let tbl_name: String = r.get(2)?;
                let sql: String = r.get(3)?;
                Ok((s_type, s_name, tbl_name, sql))
            })
            .map_err(|e| format!("Failed to query schema rows: {}", e))?;

        for row in schema_rows {
            let (s_type, s_name, tbl_name, sql) =
                row.map_err(|e| format!("Failed to read schema row: {}", e))?;
            schema_hasher.update(b"OBJ");
            schema_hasher.update(&(s_type.len() as u64).to_be_bytes());
            schema_hasher.update(s_type.as_bytes());
            schema_hasher.update(&(s_name.len() as u64).to_be_bytes());
            schema_hasher.update(s_name.as_bytes());
            schema_hasher.update(&(tbl_name.len() as u64).to_be_bytes());
            schema_hasher.update(tbl_name.as_bytes());
            schema_hasher.update(&(sql.len() as u64).to_be_bytes());
            schema_hasher.update(sql.as_bytes());
        }
        let schema_digest: String = schema_hasher
            .finalize()
            .iter()
            .map(|b| format!("{:02x}", b))
            .collect();

        // 3. Discover all user tables AND SQLite-managed persistent tables (sqlite_sequence, sqlite_stat*)
        let mut tables_stmt = conn
            .prepare(
                "SELECT name FROM sqlite_master \
                 WHERE type = 'table' AND (name NOT LIKE 'sqlite_%' OR name = 'sqlite_sequence' OR name LIKE 'sqlite_stat%') \
                 ORDER BY name ASC",
            )
            .map_err(|e| format!("Failed to prepare tables discovery query: {}", e))?;

        let table_names: Vec<String> = {
            let rows = tables_stmt
                .query_map([], |r| r.get(0))
                .map_err(|e| format!("Failed to discover tables: {}", e))?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r.map_err(|e| format!("Failed to read table name: {}", e))?);
            }
            list
        };

        // 4. Capture SQLite-managed persistent sequence counters from sqlite_sequence if present
        let mut sequence_counters = BTreeMap::new();
        if table_names.iter().any(|t| t == "sqlite_sequence") {
            let mut seq_stmt = conn
                .prepare("SELECT name, seq FROM sqlite_sequence ORDER BY name ASC")
                .map_err(|e| format!("Failed to query sqlite_sequence: {}", e))?;
            let seq_rows = seq_stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .map_err(|e| format!("Failed to map sqlite_sequence: {}", e))?;
            for row in seq_rows {
                let (name, seq) = row.map_err(|e| format!("Error reading sqlite_sequence: {}", e))?;
                sequence_counters.insert(name, seq);
            }
        }

        // 5. For each table, inspect column names and hash all row values deterministically with explicit type tagging
        let mut table_counts = BTreeMap::new();
        let mut table_digests = BTreeMap::new();

        for table_name in &table_names {
            let pragma_query = format!("PRAGMA table_info(\"{}\")", table_name.replace('"', "\"\""));
            let mut col_stmt = conn
                .prepare(&pragma_query)
                .map_err(|e| format!("Failed to inspect columns for table '{}': {}", table_name, e))?;

            let col_meta: Vec<(i64, String, String, i64, Option<String>, i64)> = col_stmt
                .query_map([], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
                })
                .map_err(|e| format!("Failed to read columns for table '{}': {}", table_name, e))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("Column metadata error in table '{}': {}", table_name, e))?;

            let cols: Vec<String> = col_meta.iter().map(|c| c.1.clone()).collect();

            let mut table_hasher = Sha256::new();
            table_hasher.update(b"COL_META");
            table_hasher.update(&(col_meta.len() as u64).to_be_bytes());
            for (cid, cname, ctype, notnull, cdflt, pk) in &col_meta {
                table_hasher.update(&cid.to_be_bytes());
                table_hasher.update(&(cname.len() as u64).to_be_bytes());
                table_hasher.update(cname.as_bytes());
                table_hasher.update(&(ctype.len() as u64).to_be_bytes());
                table_hasher.update(ctype.as_bytes());
                table_hasher.update(&notnull.to_be_bytes());
                match cdflt {
                    Some(d) => {
                        table_hasher.update(b"D1");
                        table_hasher.update(&(d.len() as u64).to_be_bytes());
                        table_hasher.update(d.as_bytes());
                    }
                    None => {
                        table_hasher.update(b"D0");
                    }
                }
                table_hasher.update(&pk.to_be_bytes());
            }

            let mut row_count = 0i64;

            if !cols.is_empty() {
                let col_expr = cols
                    .iter()
                    .map(|c| format!("\"{}\"", c.replace('"', "\"\"")))
                    .collect::<Vec<_>>()
                    .join(", ");
                let order_expr = (1..=cols.len())
                    .map(|i| i.to_string())
                    .collect::<Vec<_>>()
                    .join(", ");
                let select_sql = format!(
                    "SELECT {} FROM \"{}\" ORDER BY {}",
                    col_expr,
                    table_name.replace('"', "\"\""),
                    order_expr
                );

                let mut rows_stmt = conn
                    .prepare(&select_sql)
                    .map_err(|e| format!("Failed to prepare row scan for table '{}': {}", table_name, e))?;

                let mut rows = rows_stmt
                    .query([])
                    .map_err(|e| format!("Failed to query rows for table '{}': {}", table_name, e))?;

                while let Some(row) = rows
                    .next()
                    .map_err(|e| format!("Failed to read row in table '{}': {}", table_name, e))?
                {
                    row_count += 1;
                    table_hasher.update(b"R");
                    table_hasher.update(&row_count.to_be_bytes());
                    for i in 0..cols.len() {
                        let val = row
                            .get_ref(i)
                            .map_err(|e| format!("Failed to get column {} in table '{}': {}", i, table_name, e))?;
                        match val {
                            rusqlite::types::ValueRef::Null => {
                                table_hasher.update(b"N");
                            }
                            rusqlite::types::ValueRef::Integer(v) => {
                                table_hasher.update(b"I");
                                table_hasher.update(&v.to_be_bytes());
                            }
                            rusqlite::types::ValueRef::Real(v) => {
                                table_hasher.update(b"R");
                                table_hasher.update(&v.to_bits().to_be_bytes());
                            }
                            rusqlite::types::ValueRef::Text(v) => {
                                table_hasher.update(b"T");
                                table_hasher.update(&(v.len() as u64).to_be_bytes());
                                table_hasher.update(v);
                            }
                            rusqlite::types::ValueRef::Blob(v) => {
                                table_hasher.update(b"B");
                                table_hasher.update(&(v.len() as u64).to_be_bytes());
                                table_hasher.update(v);
                            }
                        }
                    }
                }
            }

            let t_digest: String = table_hasher
                .finalize()
                .iter()
                .map(|b| format!("{:02x}", b))
                .collect();

            table_counts.insert(table_name.clone(), row_count);
            table_digests.insert(table_name.clone(), t_digest);
        }

        // 6. Compute master combined digest across version, schema, sequences, and all tables
        let mut master_hasher = Sha256::new();
        master_hasher.update(b"VRSN");
        master_hasher.update(&user_version.to_be_bytes());
        master_hasher.update(&schema_version.to_be_bytes());

        master_hasher.update(b"SCHM");
        master_hasher.update(&(schema_digest.len() as u64).to_be_bytes());
        master_hasher.update(schema_digest.as_bytes());

        master_hasher.update(b"SEQS");
        master_hasher.update(&(sequence_counters.len() as u64).to_be_bytes());
        for (name, seq) in &sequence_counters {
            master_hasher.update(&(name.len() as u64).to_be_bytes());
            master_hasher.update(name.as_bytes());
            master_hasher.update(&seq.to_be_bytes());
        }

        master_hasher.update(b"TBLS");
        master_hasher.update(&(table_digests.len() as u64).to_be_bytes());
        for (t_name, digest) in &table_digests {
            let count = table_counts.get(t_name).copied().unwrap_or(0);
            master_hasher.update(&(t_name.len() as u64).to_be_bytes());
            master_hasher.update(t_name.as_bytes());
            master_hasher.update(&count.to_be_bytes());
            master_hasher.update(&(digest.len() as u64).to_be_bytes());
            master_hasher.update(digest.as_bytes());
        }
        let combined_digest: String = master_hasher
            .finalize()
            .iter()
            .map(|b| format!("{:02x}", b))
            .collect();

        // Cleanly end the transaction
        tx_guard.active = false;
        if was_autocommit {
            let _ = conn.execute_batch("ROLLBACK;");
        }

        Ok(Self {
            user_version,
            schema_version,
            schema_digest,
            sequence_counters,
            table_counts,
            table_digests,
            combined_digest,
        })
    }

    pub fn diff(&self, other: &Self) -> String {
        let mut diffs = Vec::new();
        if self.user_version != other.user_version {
            diffs.push(format!(
                "PRAGMA user_version mismatch: expected {}, got {}",
                self.user_version, other.user_version
            ));
        }
        if self.schema_version != other.schema_version {
            diffs.push(format!(
                "PRAGMA schema_version mismatch: expected {}, got {}",
                self.schema_version, other.schema_version
            ));
        }
        if self.schema_digest != other.schema_digest {
            diffs.push(format!(
                "Schema DDL mismatch (expected digest {}, got {})",
                self.schema_digest, other.schema_digest
            ));
        }
        for (name, exp_seq) in &self.sequence_counters {
            match other.sequence_counters.get(name) {
                None => diffs.push(format!("sqlite_sequence for '{}' missing in restored database", name)),
                Some(act_seq) if act_seq != exp_seq => {
                    diffs.push(format!("sqlite_sequence for '{}' mismatch: expected {}, got {}", name, exp_seq, act_seq));
                }
                _ => {}
            }
        }
        for (name, act_seq) in &other.sequence_counters {
            if !self.sequence_counters.contains_key(name) {
                diffs.push(format!("Unexpected additional sqlite_sequence entry for '{}' (seq {})", name, act_seq));
            }
        }
        for (tbl, exp_count) in &self.table_counts {
            match other.table_counts.get(tbl) {
                None => diffs.push(format!("Table '{}' missing in restored database", tbl)),
                Some(act_count) if act_count != exp_count => {
                    diffs.push(format!(
                        "Table '{}' row count mismatch: expected {}, got {}",
                        tbl, exp_count, act_count
                    ));
                }
                _ => {}
            }
        }
        for (tbl, act_count) in &other.table_counts {
            if !self.table_counts.contains_key(tbl) {
                diffs.push(format!(
                    "Unexpected additional table '{}' found in restored database (row count {})",
                    tbl, act_count
                ));
            }
        }
        for (tbl, exp_digest) in &self.table_digests {
            if let Some(act_digest) = other.table_digests.get(tbl) {
                if exp_digest != act_digest {
                    diffs.push(format!(
                        "Table '{}' data content mismatch: expected digest {}, got {}",
                        tbl, exp_digest, act_digest
                    ));
                }
            }
        }
        if diffs.is_empty() && self.combined_digest != other.combined_digest {
            diffs.push(format!(
                "Master database digest mismatch: expected {}, got {}",
                self.combined_digest, other.combined_digest
            ));
        }
        diffs.join("; ")
    }
}

pub fn verify_post_rollback_state(
    active_conn: &Connection,
    expected_digest: &CompleteDatabaseStateDigest,
) -> Result<(), String> {
    let actual_digest = CompleteDatabaseStateDigest::capture(active_conn)
        .map_err(|e| format!("Failed to capture post-rollback database state: {}", e))?;

    if actual_digest != *expected_digest {
        let diff_desc = expected_digest.diff(&actual_digest);
        return Err(format!(
            "Post-rollback state verification failed: restored database state does not match original pre-restore state. Details: {}",
            diff_desc
        ));
    }

    Ok(())
}

/// Comprehensive validation routine that checks SQLite integrity, Daybit schema identity,
/// required tables, schema compatibility, and returns snapshot statistics.
pub fn validate_backup_details(
    backup_file: &Path,
    active_conn: &Connection,
) -> Result<BackupValidationDetails, String> {
    let file_path = backup_file.to_string_lossy().to_string();
    let file_name = backup_file
        .file_name()
        .map(|f| f.to_string_lossy().to_string())
        .unwrap_or_default();
    let size_bytes = std::fs::metadata(backup_file).map(|m| m.len()).unwrap_or(0);
    let active_version = crate::db::migrations::get_current_schema_version(active_conn).unwrap_or(0);

    if !backup_file.exists() {
        return Ok(BackupValidationDetails {
            is_valid: false,
            file_path,
            file_name,
            size_bytes: 0,
            schema_version: 0,
            active_schema_version: active_version,
            is_compatible: false,
            required_tables_present: false,
            missing_tables: vec![],
            activity_sessions_count: 0,
            study_sessions_count: 0,
            classification_rules_count: 0,
            error: Some(format!("Backup file does not exist: {}", backup_file.display())),
        });
    }

    let backup_conn = match Connection::open_with_flags(
        backup_file,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) {
        Ok(c) => c,
        Err(e) => {
            return Ok(BackupValidationDetails {
                is_valid: false,
                file_path,
                file_name,
                size_bytes,
                schema_version: 0,
                active_schema_version: active_version,
                is_compatible: false,
                required_tables_present: false,
                missing_tables: vec![],
                activity_sessions_count: 0,
                study_sessions_count: 0,
                classification_rules_count: 0,
                error: Some(format!("Failed to open SQLite database: {}", e)),
            });
        }
    };

    // 1. PRAGMA integrity_check
    let integrity_check: Result<String, _> = backup_conn.query_row("PRAGMA integrity_check;", [], |r| r.get(0));
    let integrity_ok = integrity_check.as_ref().map(|s| s.to_lowercase() == "ok").unwrap_or(false);
    if !integrity_ok {
        let err_msg = integrity_check.unwrap_or_else(|e| e.to_string());
        return Ok(BackupValidationDetails {
            is_valid: false,
            file_path,
            file_name,
            size_bytes,
            schema_version: 0,
            active_schema_version: active_version,
            is_compatible: false,
            required_tables_present: false,
            missing_tables: vec![],
            activity_sessions_count: 0,
            study_sessions_count: 0,
            classification_rules_count: 0,
            error: Some(format!("Database integrity check failed: {}", err_msg)),
        });
    }

    // 2. Validate required Daybit tables
    let required_tables = ["_schema_migrations", "tracking_settings", "activity_sessions"];
    let mut missing_tables = Vec::new();
    for tbl in &required_tables {
        let exists: bool = backup_conn
            .query_row(
                "SELECT COUNT(*) > 0 FROM sqlite_master WHERE type='table' AND name = ?1",
                rusqlite::params![tbl],
                |r| r.get(0),
            )
            .unwrap_or(false);
        if !exists {
            missing_tables.push(tbl.to_string());
        }
    }

    if !missing_tables.is_empty() {
        return Ok(BackupValidationDetails {
            is_valid: false,
            file_path,
            file_name,
            size_bytes,
            schema_version: 0,
            active_schema_version: active_version,
            is_compatible: false,
            required_tables_present: false,
            missing_tables: missing_tables.clone(),
            activity_sessions_count: 0,
            study_sessions_count: 0,
            classification_rules_count: 0,
            error: Some(format!(
                "Not a valid Daybit database: missing required table(s): {}",
                missing_tables.join(", ")
            )),
        });
    }

    // 3. Schema version
    let schema_version: i64 = backup_conn
        .query_row("SELECT COALESCE(MAX(version), 0) FROM _schema_migrations", [], |r| r.get(0))
        .unwrap_or(0);

    if schema_version < 1 {
        return Ok(BackupValidationDetails {
            is_valid: false,
            file_path,
            file_name,
            size_bytes,
            schema_version,
            active_schema_version: active_version,
            is_compatible: false,
            required_tables_present: false,
            missing_tables: vec![],
            activity_sessions_count: 0,
            study_sessions_count: 0,
            classification_rules_count: 0,
            error: Some("Selected database has no migrations recorded (schema version 0)".to_string()),
        });
    }

    if active_version > 0 && schema_version > active_version {
        return Ok(BackupValidationDetails {
            is_valid: false,
            file_path,
            file_name,
            size_bytes,
            schema_version,
            active_schema_version: active_version,
            is_compatible: false,
            required_tables_present: true,
            missing_tables: vec![],
            activity_sessions_count: 0,
            study_sessions_count: 0,
            classification_rules_count: 0,
            error: Some(format!(
                "Backup schema version (v{}) is newer than current application schema (v{}). Please update Daybit before restoring.",
                schema_version, active_version
            )),
        });
    }

    // 4. Counts
    let activity_sessions_count: i64 = backup_conn
        .query_row("SELECT COUNT(*) FROM activity_sessions", [], |r| r.get(0))
        .unwrap_or(0);

    let study_sessions_count: i64 = backup_conn
        .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='study_sessions'", [], |r| r.get(0))
        .map(|has: i64| {
            if has > 0 {
                backup_conn.query_row("SELECT COUNT(*) FROM study_sessions", [], |r| r.get(0)).unwrap_or(0)
            } else {
                0
            }
        })
        .unwrap_or(0);

    let classification_rules_count: i64 = backup_conn
        .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='classification_rules'", [], |r| r.get(0))
        .map(|has: i64| {
            if has > 0 {
                backup_conn.query_row("SELECT COUNT(*) FROM classification_rules", [], |r| r.get(0)).unwrap_or(0)
            } else {
                0
            }
        })
        .unwrap_or(0);

    Ok(BackupValidationDetails {
        is_valid: true,
        file_path,
        file_name,
        size_bytes,
        schema_version,
        active_schema_version: active_version,
        is_compatible: true,
        required_tables_present: true,
        missing_tables: vec![],
        activity_sessions_count,
        study_sessions_count,
        classification_rules_count,
        error: None,
    })
}

/// Core restore routine with full safety backup, consent preservation, and rollback guards.
/// Parameterized over `BackupFs` for deterministic fault-injection testing.
pub fn restore_from_backup_core<F: BackupFs>(
    active_conn: &mut Connection,
    backups_dir: &Path,
    backup_file: &Path,
    fs: &F,
) -> Result<BackupInfo, String> {
    if !fs.exists(backup_file) {
        return Err(format!("Backup file not found at: '{:?}'", backup_file));
    }

    // 1. Validate candidate backup file integrity, schema compatibility, and required tables
    let val_details = validate_backup_details(backup_file, active_conn)?;
    if !val_details.is_valid {
        return Err(val_details.error.unwrap_or_else(|| "Candidate backup file failed validation".to_string()));
    }
    let backup_version = val_details.schema_version;

    let backup_conn = Connection::open(backup_file)
        .map_err(|e| format!("Failed to open backup database: {}", e))?;

    // 2. Safety step: Create and validate pre-restore safety backup of active database
    // Finding 2 requirement: Must create safety backup before modifying active DB;
    // validate it is usable; abort if creation or validation fails; do not report success.
    if !fs.exists(backups_dir) {
        fs.create_dir_all(backups_dir).map_err(|e| {
            format!("Failed to create backups directory '{:?}': {}", backups_dir, e)
        })?;
    }

    let safety_file = backups_dir.join(format!(
        "daybit_pre_restore_safety_{}.db",
        chrono::Utc::now().format("%Y%m%d_%H%M%S")
    ));

    create_backup_with_fs(active_conn, &safety_file, fs)
        .map_err(|e| format!("Pre-restore safety backup failed: {}. Aborting restore to protect active database.", e))?;

    if !fs.exists(&safety_file) {
        return Err(format!(
            "Pre-restore safety backup file was not found at '{:?}' after creation. Aborting restore.",
            safety_file
        ));
    }

    // Validate pre-restore safety backup file integrity and close verification connection
    {
        let safety_check_conn = Connection::open_with_flags(
            &safety_file,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|e| format!("Failed to open pre-restore safety backup for verification: {}. Aborting restore.", e))?;

        let safety_integrity: String = safety_check_conn
            .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
            .map_err(|e| format!("Pre-restore safety backup integrity check failed: {}. Aborting restore.", e))?;

        if safety_integrity.to_lowercase() != "ok" {
            return Err(format!(
                "Pre-restore safety backup corrupted: '{}'. Aborting restore.",
                safety_integrity
            ));
        }
    }

    // Capture cryptographic digest of safety backup on disk to bind source identity
    let initial_safety_hash = compute_file_sha256(&safety_file)
        .map_err(|e| format!("Failed to compute pre-restore safety backup digest: {}. Aborting restore.", e))?;

    fs.on_safety_backup_completed(&safety_file)
        .map_err(|e| format!("Post-safety-backup lifecycle hook failed: {}. Aborting restore.", e))?;

    // Capture pre-restore complete database state digest and configuration to verify exact post-rollback recovery
    let original_journal_mode: String = active_conn
        .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
        .unwrap_or_else(|_| "wal".to_string());

    let pre_restore_state = CompleteDatabaseStateDigest::capture(active_conn)
        .map_err(|e| format!("Failed to capture pre-restore database state digest: {}. Aborting restore.", e))?;

    // 3. Snapshot active consent and complete privacy state before restore
    // Finding 3 Fix A: If snapshot query cannot be read, fails, or is missing/empty,
    // abort BEFORE modifying active DB. Never treat an empty snapshot as valid.
    // Preserves all privacy, retention, security, and consent configurations per identity.
    let active_consents = capture_consent_snapshot(active_conn)?;

    if active_consents.is_empty() {
        return Err(
            "Active tracking_settings snapshot is missing or empty (0 rows found). \
             Aborting restore to protect privacy and prevent unauthorized consent reinstatement."
                .to_string(),
        );
    }

    let mut active_map = HashMap::new();
    for snap in &active_consents {
        let key = (snap.user_id.clone(), snap.device_id.clone());
        if active_map.insert(key.clone(), snap.clone()).is_some() {
            return Err(format!(
                "Active tracking_settings contains duplicate identity for user_id='{}', device_id='{}'. Aborting restore to protect privacy.",
                key.0, key.1
            ));
        }
    }

    // 4. Perform the restore and reapply consent inside a protected block.
    // If the restore stream, consent reapplication, WAL checkpoint, or post-restore check fails,
    // roll back active_conn from safety_file!
    let restore_result = (|| -> Result<(), String> {
        // Online restore from backup_conn into active_conn
        {
            let backup = Backup::new(&backup_conn, active_conn)
                .map_err(|e| format!("Failed to initialize restore backup stream: {}", e))?;

            backup
                .run_to_completion(100, Duration::from_millis(5), None)
                .map_err(|e| format!("Database restore stream failed: {}", e))?;
        }

        // Lifecycle hook to allow fault injection during testing
        fs.on_restore_stream_completed(active_conn)?;

        // Re-apply authoritative active consent and privacy settings independently per (user_id, device_id).
        let restored_identities: Vec<(String, String)> = {
            let mut stmt = active_conn.prepare("SELECT user_id, device_id FROM tracking_settings")
                .map_err(|e| format!("Failed to inspect restored tracking_settings: {}", e))?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(|e| format!("Failed to map restored tracking_settings identities: {}", e))?;
            let mut list = Vec::new();
            for row in rows {
                list.push(row.map_err(|e| format!("Failed to read restored identity: {}", e))?);
            }
            list
        };

        if restored_identities.is_empty() {
            return Err("Restored database contains 0 tracking_settings rows. Aborting restore to protect privacy.".to_string());
        }

        let mut restored_set = HashSet::new();
        for (u, d) in &restored_identities {
            if !restored_set.insert((u.clone(), d.clone())) {
                return Err(format!(
                    "Restored database contains duplicate tracking_settings identity for user_id='{}', device_id='{}'. Aborting restore.",
                    u, d
                ));
            }
        }

        // Validate unambiguous mapping in both directions
        for (u, d) in &restored_identities {
            if !active_map.contains_key(&(u.clone(), d.clone())) {
                return Err(format!(
                    "Unmappable identity in restored backup: user_id='{}', device_id='{}' does not exist in active settings snapshot. \
                     Aborting restore to protect privacy and prevent unauthorized consent reinstatement.",
                    u, d
                ));
            }
        }

        for key in active_map.keys() {
            if !restored_set.contains(key) {
                return Err(format!(
                    "Unmappable identity in active settings: user_id='{}', device_id='{}' is missing from restored backup. \
                     Aborting restore to protect privacy.",
                    key.0, key.1
                ));
            }
        }

        // Reapply active snapshot row-by-row strictly scoped to each identity
        for snap in &active_consents {
            let affected = active_conn.execute(
                "UPDATE tracking_settings SET \
                    app_consent = ?1, website_consent = ?2, idle_consent = ?3, \
                    app_tracking_enabled = ?4, website_tracking_enabled = ?5, idle_detection_enabled = ?6, \
                    idle_threshold_minutes = ?7, ask_when_returning = ?8, focus_reminders_enabled = ?9, tracking_detail_level = ?10, \
                    is_paused = ?11, pause_until = ?12, excluded_apps = ?13, excluded_domains = ?14, \
                    local_retention_days = ?15, tombstone_retention_days = ?16, cloud_sync_enabled = ?17, encrypt_at_rest = ?18, \
                    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') \
                 WHERE user_id = ?19 AND device_id = ?20",
                rusqlite::params![
                    snap.app_consent,
                    snap.website_consent,
                    snap.idle_consent,
                    snap.app_tracking_enabled,
                    snap.website_tracking_enabled,
                    snap.idle_detection_enabled,
                    snap.idle_threshold_minutes,
                    snap.ask_when_returning,
                    snap.focus_reminders_enabled,
                    snap.tracking_detail_level,
                    snap.is_paused,
                    snap.pause_until,
                    snap.excluded_apps,
                    snap.excluded_domains,
                    snap.local_retention_days,
                    snap.tombstone_retention_days,
                    snap.cloud_sync_enabled,
                    snap.encrypt_at_rest,
                    snap.user_id,
                    snap.device_id,
                ],
            ).map_err(|e| format!("Failed to re-apply authoritative consent snapshot for user_id='{}', device_id='{}': {}", snap.user_id, snap.device_id, e))?;

            if affected != 1 {
                return Err(format!(
                    "Expected exactly 1 tracking_settings row updated for user_id='{}', device_id='{}', but affected {} rows. Aborting restore.",
                    snap.user_id, snap.device_id, affected
                ));
            }
        }

        // Post-update verification: Ensure no revoked row was overwritten by granted consent,
        // and all privacy/retention/security settings match authoritative active snapshot
        for snap in &active_consents {
            let (ac, wc, ic, ate, wte, ide, itm, awr, fre, tdl, isp, pu, ea, ed, lrd, trd, cse, ear): (
                String, String, String, i64, i64, i64, i64, i64, i64, String, i64, Option<String>, String, String, i64, i64, i64, i64
            ) = active_conn.query_row(
                "SELECT app_consent, website_consent, idle_consent, \
                        app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, \
                        idle_threshold_minutes, ask_when_returning, focus_reminders_enabled, tracking_detail_level, \
                        is_paused, pause_until, excluded_apps, excluded_domains, \
                        local_retention_days, tombstone_retention_days, cloud_sync_enabled, encrypt_at_rest \
                 FROM tracking_settings WHERE user_id = ?1 AND device_id = ?2",
                rusqlite::params![snap.user_id, snap.device_id],
                |r| Ok((
                    r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?,
                    r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?, r.get(11)?,
                    r.get(12)?, r.get(13)?, r.get(14)?, r.get(15)?, r.get(16)?, r.get(17)?,
                )),
            ).map_err(|e| format!("Failed to verify restored tracking_settings for user_id='{}', device_id='{}': {}", snap.user_id, snap.device_id, e))?;

            if ac != snap.app_consent || wc != snap.website_consent || ic != snap.idle_consent
                || ate != snap.app_tracking_enabled || wte != snap.website_tracking_enabled || ide != snap.idle_detection_enabled
                || itm != snap.idle_threshold_minutes || awr != snap.ask_when_returning || fre != snap.focus_reminders_enabled
                || tdl != snap.tracking_detail_level || isp != snap.is_paused || pu != snap.pause_until
                || ea != snap.excluded_apps || ed != snap.excluded_domains
                || lrd != snap.local_retention_days || trd != snap.tombstone_retention_days
                || cse != snap.cloud_sync_enabled || ear != snap.encrypt_at_rest
            {
                return Err(format!(
                    "Restored privacy settings verification failed for user_id='{}', device_id='{}'. Overwrite detected! Aborting restore.",
                    snap.user_id, snap.device_id
                ));
            }
        }

        // If restored snapshot schema is older than active version, run pending migrations
        if val_details.active_schema_version > 0 && backup_version < val_details.active_schema_version {
            log::info!(
                "[Daybit Backup] Restored snapshot schema version (v{}) is older than active version (v{}). Applying migrations...",
                backup_version,
                val_details.active_schema_version
            );
            crate::db::migrations::run_migrations(active_conn, None)
                .map_err(|e| format!("Failed to apply migrations after restore: {}", e))?;
        }

        // Flush WAL and verify restored database using existing helper
        verify_wal_checkpoint(active_conn, "restore")?;

        let active_check: String = active_conn
            .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
            .map_err(|e| format!("Post-restore integrity query failed: {}", e))?;

        if active_check.to_lowercase() != "ok" {
            return Err(format!("Restored database integrity check failed: '{}'", active_check));
        }

        Ok(())
    })();

    // 5. Finding 3 Fix B: Comprehensive, verified rollback handling
    // Check and propagate every critical rollback operation's result.
    // Never claim that the database was rolled back unless rollback completed and validation succeeded.
    // If rollback fails, assess safety backup status and return truthful recovery status.
    if let Err(restore_err) = restore_result {
        log::error!(
            "[Daybit Backup] Restore operation failed: {}. Initiating rollback from pre-restore safety backup '{:?}'...",
            restore_err,
            safety_file
        );

        let rollback_result: Result<(), String> = (|| -> Result<(), String> {
            fs.on_before_rollback_reopen(&safety_file)?;

            if !fs.exists(&safety_file) {
                return Err(format!(
                    "Failed to reopen safety backup for rollback: safety backup file '{:?}' is missing",
                    safety_file
                ));
            }

            // 1. Read safety backup file bytes directly in one operation
            let safety_bytes = fs.read(&safety_file)
                .map_err(|e| format!("Failed to read safety backup file for identity verification: {}", e))?;

            // 2. Cryptographically verify that the read bytes match the initial verified safety digest
            let read_bytes_hash = compute_sha256_hex(&safety_bytes);
            if read_bytes_hash != initial_safety_hash {
                return Err(format!(
                    "Safety backup file source identity verification failed: expected hash '{}', found '{}'. Pre-restore safety backup was modified or replaced.",
                    initial_safety_hash, read_bytes_hash
                ));
            }

            // 3. Directly deserialize the verified backup bytes into an isolated in-memory SQLite connection.
            // No temporary file is written to disk, completely eliminating any filesystem pathname race or tampering.
            // Memory is owned by SQLite with SQLITE_DESERIALIZE_FREEONCLOSE and protected by SQLITE_DESERIALIZE_READONLY.
            let mut recovery_conn = Connection::open_in_memory()
                .map_err(|e| format!("Failed to open in-memory recovery connection: {}", e))?;

            recovery_conn.deserialize_read_exact(
                "main",
                std::io::Cursor::new(&safety_bytes),
                safety_bytes.len(),
                true, // read_only
            )
            .map_err(|e| format!("Failed to deserialize verified recovery source into in-memory database: {}", e))?;

            // 4. Validate PRAGMA integrity_check on the deserialized recovery database
            let recovery_integrity: String = recovery_conn
                .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
                .map_err(|e| format!("Deserialized recovery source PRAGMA integrity check query failed: {}", e))?;

            if recovery_integrity.to_lowercase() != "ok" {
                return Err(format!(
                    "Deserialized recovery source integrity check failed: '{}'",
                    recovery_integrity
                ));
            }

            // 5. Stream rollback directly from verified in-memory recovery connection into active_conn
            {
                let rollback_stream = Backup::new(&recovery_conn, active_conn)
                    .map_err(|e| format!("Failed to initialize rollback backup stream: {}", e))?;

                rollback_stream
                    .run_to_completion(100, Duration::from_millis(5), None)
                    .map_err(|e| format!("Rollback backup stream failed: {}", e))?;
            }

            // Close in-memory recovery connection cleanly (SQLite frees deserialized buffer)
            drop(recovery_conn);

            fs.on_rollback_stream_completed(active_conn)?;

            // Restore original journal mode if active database used WAL
            if original_journal_mode.to_lowercase() == "wal" {
                let _ = active_conn.execute_batch("PRAGMA journal_mode = WAL;");
            }

            // Restore original PRAGMA schema_version cookie to ensure bit-exact state
            let _ = active_conn.execute(&format!("PRAGMA schema_version = {};", pre_restore_state.schema_version), []);

            verify_wal_checkpoint(active_conn, "rollback")?;

            let rollback_check = fs.check_post_rollback_integrity(active_conn)?;

            if rollback_check.to_lowercase() != "ok" {
                return Err(format!(
                    "Post-rollback integrity check failed: '{}'",
                    rollback_check
                ));
            }

            // 6. Comprehensive exact post-rollback state verification against original pre-restore state digest
            verify_post_rollback_state(active_conn, &pre_restore_state)?;

            Ok(())
        })();

        match rollback_result {
            Ok(()) => {
                log::info!(
                    "[Daybit Backup] Active database successfully rolled back to pre-restore safety backup at '{:?}'",
                    safety_file
                );
                return Err(format!(
                    "Database restore failed: {}. Active database was safely rolled back to pre-restore state from '{:?}'.",
                    restore_err, safety_file
                ));
            }
            Err(rollback_err) => {
                let backup_status = assess_safety_backup_with_hash(&safety_file, fs, Some(&initial_safety_hash));
                match backup_status {
                    SafetyBackupStatus::Valid(ref p) => {
                        log::error!(
                            "[Daybit Backup] CRITICAL RECOVERY FAILURE: Rollback failed: {}. Original restore error: {}. Pre-restore safety backup is valid and preserved at '{:?}' for manual recovery.",
                            rollback_err, restore_err, p
                        );
                        return Err(format!(
                            "CRITICAL RECOVERY FAILURE: Database restore failed ({}) AND subsequent rollback failed ({}). \
                             The active database may be in an inconsistent state. \
                             Pre-restore safety backup is valid and preserved at '{:?}' for manual recovery.",
                            restore_err, rollback_err, p
                        ));
                    }
                    SafetyBackupStatus::Missing(ref p) => {
                        log::error!(
                            "[Daybit Backup] CRITICAL RECOVERY FAILURE: Rollback failed: {}. Original restore error: {}. Pre-restore safety backup is missing at '{:?}'; manual recovery media is unavailable.",
                            rollback_err, restore_err, p
                        );
                        return Err(format!(
                            "CRITICAL RECOVERY FAILURE: Database restore failed ({}) AND subsequent rollback failed ({}). \
                             The active database may be in an inconsistent state. \
                             Pre-restore safety backup is missing at '{:?}'; manual recovery media is unavailable.",
                            restore_err, rollback_err, p
                        ));
                    }
                    SafetyBackupStatus::Corrupted { ref path, ref reason } => {
                        log::error!(
                            "[Daybit Backup] CRITICAL RECOVERY FAILURE: Rollback failed: {}. Original restore error: {}. Pre-restore safety backup at '{:?}' is corrupted ({}); manual recovery media is unavailable.",
                            rollback_err, restore_err, path, reason
                        );
                        return Err(format!(
                            "CRITICAL RECOVERY FAILURE: Database restore failed ({}) AND subsequent rollback failed ({}). \
                             The active database may be in an inconsistent state. \
                             Pre-restore safety backup at '{:?}' is corrupted ({}); manual recovery media is unavailable.",
                            restore_err, rollback_err, path, reason
                        ));
                    }
                }
            }
        }
    }

    log::info!(
        "[Daybit Backup] Database restored successfully from '{:?}' (schema version v{})",
        backup_file,
        backup_version
    );

    let metadata = std::fs::metadata(backup_file).ok();

    Ok(BackupInfo {
        file_path: backup_file.to_string_lossy().to_string(),
        file_name: backup_file
            .file_name()
            .map(|f| f.to_string_lossy().to_string())
            .unwrap_or_default(),
        size_bytes: metadata.map(|m| m.len()).unwrap_or(0),
        created_at: chrono::Utc::now().to_rfc3339(),
        schema_version: backup_version,
        is_valid: true,
    })
}

/// Restores the database from a backup file with full integrity safeguards.
/// 1. Validates the backup file integrity.
/// 2. Creates and validates a safety snapshot of the active database before restoration.
/// 3. Preserves authoritative consent state across restoration.
/// 4. Restores records into the active connection with automatic rollback on error.
pub fn restore_from_backup(
    conn_mutex: &Arc<Mutex<Connection>>,
    app: &AppHandle,
    backup_file: &Path,
) -> Result<BackupInfo, String> {
    let backups_dir = get_backups_dir(app)?;
    let mut active_conn = conn_mutex
        .lock()
        .map_err(|e| format!("Failed to acquire database lock for restoration: {}", e))?;
    restore_from_backup_core(&mut active_conn, &backups_dir, backup_file, &RealBackupFs)
}
