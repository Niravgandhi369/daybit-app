pub mod handler;
pub mod protocol;

#[cfg(test)]
mod tests;

use rusqlite::Connection;
use serde_json::json;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub use handler::{
    handle_host_message, normalize_browser_family, ForegroundChecker, MockForegroundChecker,
    SystemForegroundChecker,
};
pub use protocol::{read_framed_message, write_framed_message, HostError, MAX_MESSAGE_SIZE};

pub const ALLOWED_CHROME_ORIGIN: &str = "chrome-extension://mkiklibmjakkbpdlalfdabocieimhjcj/";
pub const ALLOWED_CHROME_ORIGIN_NO_SLASH: &str =
    "chrome-extension://mkiklibmjakkbpdlalfdabocieimhjcj";
pub const ALLOWED_FIREFOX_EXTENSION_ID: &str = "daybit-tracker@daybit.app";
pub const ALLOWED_FIREFOX_MANIFEST_FILENAME: &str = "daybit-host-firefox.json";

/// Normalizes an absolute directory path into comparable component strings without
/// touching the filesystem. Rejects `.` / `..` / `Prefix::Verbatim*` anomalies cleanly.
fn normalize_dir_components(dir: &Path) -> Option<Vec<String>> {
    use std::path::Component;

    let mut out = Vec::new();
    for comp in dir.components() {
        match comp {
            Component::Prefix(prefix) => {
                let s = prefix.as_os_str().to_str()?;
                #[cfg(target_os = "windows")]
                let s_clean = s.strip_prefix(r"\\?\").unwrap_or(s).to_ascii_lowercase();
                #[cfg(not(target_os = "windows"))]
                let s_clean = s.to_string();
                out.push(s_clean);
            }
            Component::RootDir => out.push("/".to_string()),
            Component::Normal(part) => {
                let s = part.to_str()?;
                if s.is_empty() || s == "." || s == ".." {
                    return None;
                }
                #[cfg(target_os = "windows")]
                out.push(s.to_ascii_lowercase());
                #[cfg(not(target_os = "windows"))]
                out.push(s.to_string());
            }
            Component::CurDir | Component::ParentDir => return None,
        }
    }

    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Validates that `raw_manifest_path` matches Firefox's documented Windows/desktop
/// native messaging invocation contract for Daybit:
/// - Strict absolute filesystem path (no relative paths, URL schemes, UNC/device prefixes,
///   control characters, empty segments, or `.`/`..` traversal).
/// - Exact filename `daybit-host-firefox.json`.
/// - Resides directly inside `expected_host_dir` (matching `daybit-host-firefox.json`'s
///   relative `"path": "daybit-host.exe"` contract).
fn is_valid_firefox_manifest_path(raw_manifest_path: &str, expected_host_dir: &Path) -> bool {
    if raw_manifest_path.is_empty()
        || raw_manifest_path != raw_manifest_path.trim()
        || raw_manifest_path.chars().any(|c| c.is_control())
        || raw_manifest_path.contains("://")
    {
        return false;
    }

    // Require canonical drive-letter root on Windows (`C:\...`) or `/` root on Unix,
    // and inspect raw segments cleanly so no `.` / `..` / double slashes slip past OS parsing.
    #[cfg(target_os = "windows")]
    let remainder = {
        let bytes = raw_manifest_path.as_bytes();
        if bytes.len() < 4
            || !bytes[0].is_ascii_alphabetic()
            || bytes[1] != b':'
            || (bytes[2] != b'\\' && bytes[2] != b'/')
        {
            return false;
        }
        &raw_manifest_path[3..]
    };

    #[cfg(not(target_os = "windows"))]
    let remainder = {
        if !raw_manifest_path.starts_with('/') {
            return false;
        }
        &raw_manifest_path[1..]
    };

    if remainder.is_empty() {
        return false;
    }

    for seg in remainder.split(['/', '\\']) {
        if seg.is_empty() || seg == "." || seg == ".." {
            return false;
        }
    }

    let manifest_path = Path::new(raw_manifest_path);
    if !manifest_path.is_absolute() {
        return false;
    }

    let Some(file_name) = manifest_path.file_name().and_then(|f| f.to_str()) else {
        return false;
    };

    #[cfg(target_os = "windows")]
    let filename_matches = file_name.eq_ignore_ascii_case(ALLOWED_FIREFOX_MANIFEST_FILENAME);
    #[cfg(not(target_os = "windows"))]
    let filename_matches = file_name == ALLOWED_FIREFOX_MANIFEST_FILENAME;

    if !filename_matches {
        return false;
    }

    let Some(manifest_parent) = manifest_path.parent() else {
        return false;
    };

    let (Some(actual_parent_parts), Some(expected_parts)) = (
        normalize_dir_components(manifest_parent),
        normalize_dir_components(expected_host_dir),
    ) else {
        return false;
    };

    actual_parent_parts == expected_parts
}

/// Strictly validates that the native messaging host was spawned by an authorized
/// Daybit browser extension using its documented native-messaging argument contract.
/// Never checks environment bypasses.
/// - Chromium (Chrome, Edge, Brave):
///   - `args.len() == 2`: `args[1]` strictly equals `ALLOWED_CHROME_ORIGIN` or `ALLOWED_CHROME_ORIGIN_NO_SLASH`.
///   - `args.len() == 3`: `args[1]` strictly matches Chromium origin AND `args[2]` is `--parent-window=<digits>`.
/// - Mozilla Firefox (Firefox 55+):
///   - `args.len() == 3`: `args[1]` is a clean absolute path to `daybit-host-firefox.json`
///     inside `expected_host_dir`, and `args[2]` strictly equals `ALLOWED_FIREFOX_EXTENSION_ID`.
/// - All missing, malformed, extra, traversal, arbitrary JSON, or spoofed args are rejected.
pub fn verify_caller_origin_strict_with_host_dir(
    args: &[String],
    expected_host_dir: Option<&Path>,
) -> Result<(), HostError> {
    if args.len() < 2 || args.len() > 3 {
        return Err(HostError::UnauthorizedOrigin(format!(
            "Invalid native host argument count ({}); expected 1 or 2 browser arguments",
            args.len().saturating_sub(1)
        )));
    }

    let arg1 = args[1].as_str();

    // 1. Chromium contract: <origin> [--parent-window=<decimal_hwnd>]
    if arg1 == ALLOWED_CHROME_ORIGIN || arg1 == ALLOWED_CHROME_ORIGIN_NO_SLASH {
        if args.len() == 2 {
            return Ok(());
        }
        let arg2 = args[2].as_str();
        if let Some(hwnd_digits) = arg2.strip_prefix("--parent-window=") {
            if !hwnd_digits.is_empty() && hwnd_digits.bytes().all(|b| b.is_ascii_digit()) {
                return Ok(());
            }
        }
        return Err(HostError::UnauthorizedOrigin(format!(
            "Invalid Chromium secondary argument '{:?}'",
            &args[2..]
        )));
    }

    // 2. Mozilla Firefox contract: <expected_host_dir>/daybit-host-firefox.json daybit-tracker@daybit.app
    if args.len() == 3 && args[2] == ALLOWED_FIREFOX_EXTENSION_ID {
        if let Some(host_dir) = expected_host_dir {
            if is_valid_firefox_manifest_path(arg1, host_dir) {
                return Ok(());
            }
        }
    }

    Err(HostError::UnauthorizedOrigin(format!(
        "Caller argument '{:?}' not recognized in extension allowlist",
        &args[1..]
    )))
}

/// Production caller origin check binding Firefox manifest validation to `current_exe().parent()`.
pub fn verify_caller_origin_strict(args: &[String]) -> Result<(), HostError> {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()));
    verify_caller_origin_strict_with_host_dir(args, exe_dir.as_deref())
}

/// Evaluates caller origin, permitting `DAYBIT_DEV_MODE=1` ONLY in test/debug builds.
/// Release builds (`not(any(test, debug_assertions))`) never permit environment bypasses.
pub fn verify_caller_origin(args: &[String]) -> Result<(), HostError> {
    #[cfg(any(test, debug_assertions))]
    {
        if std::env::var("DAYBIT_DEV_MODE")
            .map(|v| v == "1")
            .unwrap_or(false)
        {
            return Ok(());
        }
    }

    verify_caller_origin_strict(args)
}

/// Pure helper resolving the SQLite database path with explicit inputs so both
/// release lockdown (`allow_dev_override = false`) and test/debug overrides are testable.
/// On Windows, Tauri `app.path().app_data_dir()` resolves to `%APPDATA%\app.daybit.desktop\`,
/// so `%APPDATA%` takes priority over `%LOCALAPPDATA%`.
pub fn resolve_database_path_with(
    allow_dev_override: bool,
    dev_db_path: Option<&str>,
    app_data: Option<&str>,
    local_app_data: Option<&str>,
    home: Option<&str>,
) -> Result<PathBuf, String> {
    if allow_dev_override {
        if let Some(path_str) = dev_db_path {
            let trimmed = path_str.trim();
            if !trimmed.is_empty() {
                return Ok(PathBuf::from(trimmed));
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        let _ = home;
        if let Some(app_data_dir) = app_data {
            let trimmed = app_data_dir.trim();
            if !trimmed.is_empty() {
                return Ok(PathBuf::from(trimmed)
                    .join("app.daybit.desktop")
                    .join("daybit.db"));
            }
        }
        if let Some(local_dir) = local_app_data {
            let trimmed = local_dir.trim();
            if !trimmed.is_empty() {
                return Ok(PathBuf::from(trimmed)
                    .join("app.daybit.desktop")
                    .join("daybit.db"));
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app_data, local_app_data);
        if let Some(home_dir) = home {
            let trimmed = home_dir.trim();
            if !trimmed.is_empty() {
                return Ok(PathBuf::from(trimmed)
                    .join(".local")
                    .join("share")
                    .join("app.daybit.desktop")
                    .join("daybit.db"));
            }
        }
    }

    Err("Could not resolve Daybit SQLite database path from environment".to_string())
}

/// Resolves the canonical SQLite database path for Daybit desktop.
/// Priority:
/// 1. `DAYBIT_DB_PATH` environment variable (ONLY in `cfg(any(test, debug_assertions))` builds).
/// 2. `%APPDATA%\app.daybit.desktop\daybit.db` on Windows (matches Tauri `app.path().app_data_dir()`).
/// 3. `%LOCALAPPDATA%\app.daybit.desktop\daybit.db` fallback if `%APPDATA%` is unavailable.
/// 4. Platform-standard data directory on non-Windows.
pub fn resolve_database_path() -> Result<PathBuf, String> {
    #[cfg(any(test, debug_assertions))]
    let dev_override = std::env::var("DAYBIT_DB_PATH")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    #[cfg(not(any(test, debug_assertions)))]
    let dev_override: Option<String> = None;

    let app_data = std::env::var("APPDATA").ok();
    let local_app_data = std::env::var("LOCALAPPDATA").ok();
    let home = std::env::var("HOME").ok();

    #[cfg(any(test, debug_assertions))]
    {
        // In debug/dev builds, if DAYBIT_DB_PATH is not explicitly set, default to dev_data/daybit.dev.db
        // to strictly isolate development from production daybit.db (as mandated by DEV PREVIEW architecture)
        if dev_override.is_none() {
            if let Some(app_data_dir) = app_data.as_deref() {
                let trimmed = app_data_dir.trim();
                if !trimmed.is_empty() {
                    return Ok(PathBuf::from(trimmed)
                        .join("app.daybit.desktop")
                        .join("dev_data")
                        .join("daybit.dev.db"));
                }
            }
        }
    }

    resolve_database_path_with(
        cfg!(any(test, debug_assertions)),
        dev_override.as_deref(),
        app_data.as_deref(),
        local_app_data.as_deref(),
        home.as_deref(),
    )
}

/// Opens the SQLite database with mandatory concurrency and robustness PRAGMAs (CONC-01).
pub fn open_host_database(path: &Path) -> Result<Connection, HostError> {
    if !path.exists() {
        return Err(HostError::DatabaseNotFound(path.display().to_string()));
    }

    let mut conn = Connection::open(path).map_err(|e| {
        HostError::DatabaseError(format!("Failed to open SQLite database at {:?}: {}", path, e))
    })?;

    conn.execute_batch(
        r#"
        PRAGMA foreign_keys = ON;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
        "#,
    )
    .map_err(|e| {
        HostError::DatabaseError(format!("Failed to apply SQLite concurrency PRAGMAs: {}", e))
    })?;

    // Ensure pending SQLite schema migrations are applied with mandatory pre-migration backup
    // and strict error propagation (fail-closed if backup or migration fails).
    crate::db::migrations::run_migrations(&mut conn, None).map_err(|e| {
        HostError::DatabaseError(format!("Failed to apply pending database migrations: {}", e))
    })?;

    Ok(conn)
}

/// Runs the native messaging host loop over provided reader and writer streams.
/// Designed for high testability and clean stdin/stdout integration.
pub fn run_native_host_with_streams<R: Read, W: Write>(
    reader: R,
    writer: W,
    args: &[String],
    db_conn: Option<Connection>,
    fg_checker: &dyn ForegroundChecker,
) -> i32 {
    run_native_host_with_streams_and_resolver(
        reader,
        writer,
        args,
        db_conn,
        fg_checker,
        resolve_database_path,
    )
}

/// Core testable runner allowing deterministic injection of database path resolution.
/// Protocol behavior:
/// 1. Origin validation runs immediately; unauthorized callers fail closed with exit code `1`
///    and stderr diagnostic (never emitting unsolicited stdout messages or parsing untrusted stdin).
/// 2. After origin authorization, reads length-prefixed stdin messages cleanly until EOF (`exit 0`).
/// 3. Handles missing/uninitialized databases lazily per request inside the message loop, emitting
///    valid framed JSON responses on stdout without exiting early or causing stdin broken pipes.
pub fn run_native_host_with_streams_and_resolver<R, W, F>(
    mut reader: R,
    mut writer: W,
    args: &[String],
    mut db_conn: Option<Connection>,
    fg_checker: &dyn ForegroundChecker,
    resolve_db: F,
) -> i32
where
    R: Read,
    W: Write,
    F: Fn() -> Result<PathBuf, String>,
{
    // 1. Validate caller origin fail-closed before processing any input stream
    if let Err(e) = verify_caller_origin(args) {
        eprintln!("[daybit-host] Rejected unauthorized invocation: {}", e);
        return 1;
    }

    // 2. Process loop for framed stdio messages until clean EOF
    loop {
        match read_framed_message(&mut reader) {
            Ok(Some(msg)) => {
                let is_ping = msg
                    .get("type")
                    .or_else(|| msg.get("action"))
                    .and_then(|v| v.as_str())
                    == Some("ping");

                // Lazily open SQLite connection if not yet open
                if db_conn.is_none() {
                    match resolve_db().and_then(|p| open_host_database(&p).map_err(|e| e.to_string()))
                    {
                        Ok(c) => {
                            db_conn = Some(c);
                        }
                        Err(db_err) => {
                            let response = if is_ping {
                                json!({
                                    "status": "pong",
                                    "version": env!("CARGO_PKG_VERSION"),
                                    "host": "app.daybit.desktop",
                                    "databaseReady": false
                                })
                            } else {
                                json!({
                                    "status": "error",
                                    "message": format!("Database connection error: {}", db_err)
                                })
                            };

                            if let Err(e) = write_framed_message(&mut writer, &response) {
                                eprintln!("[daybit-host] Failed to write framed response: {}", e);
                                return 1;
                            }
                            continue;
                        }
                    }
                }

                let response = handle_host_message(&msg, db_conn.as_mut().unwrap(), fg_checker);

                if let Err(e) = write_framed_message(&mut writer, &response) {
                    eprintln!("[daybit-host] Failed to write framed response: {}", e);
                    return 1;
                }
            }
            Ok(None) => {
                // Clean EOF on stdin; browser closed the communication channel
                break;
            }
            Err(e) => {
                let err_resp = json!({
                    "status": "error",
                    "message": format!("Protocol framing error: {}", e)
                });
                let _ = write_framed_message(&mut writer, &err_resp);
                return 1;
            }
        }
    }

    0
}

/// Standalone entry point for `daybit-host.exe`.
pub fn run_native_host() {
    let args: Vec<String> = std::env::args().collect();

    // Standard CLI flags
    if args.iter().any(|a| a == "--version" || a == "-v") {
        println!("daybit-host {}", env!("CARGO_PKG_VERSION"));
        std::process::exit(0);
    }
    if args.iter().any(|a| a == "--help" || a == "-h") {
        println!("Daybit Desktop Native Messaging Host");
        println!("Usage: daybit-host <origin> [parent-window]");
        std::process::exit(0);
    }

    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let fg_checker = SystemForegroundChecker;

    let exit_code = run_native_host_with_streams(
        stdin.lock(),
        stdout.lock(),
        &args,
        None,
        &fg_checker,
    );

    std::process::exit(exit_code);
}

