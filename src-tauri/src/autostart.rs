use crate::db::queries;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const AUTOSTART_VALUE_NAME: &str = "Daybit";
pub const AUTOSTART_ARG: &str = "--autostart";
pub const RUN_KEY_PATH: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
pub const STARTUP_APPROVED_RUN_KEY_PATH: &str =
    "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";

static AUTOSTART_MUTEX: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowsAutoStartStatus {
    pub supported: bool,
    pub eligible: bool,
    pub ineligible_reason: Option<String>,
    pub saved_preference: bool,
    pub registered: bool,
    pub registered_command: Option<String>,
    pub os_disabled: bool,
    pub effective_state: String,
    pub executable_path: Option<String>,
}

pub fn format_autostart_command(exe_path: &Path) -> String {
    format!("\"{}\" {}", exe_path.display(), AUTOSTART_ARG)
}

pub fn command_matches_executable(registered_command: &str, exe_path: &Path) -> bool {
    let expected = format_autostart_command(exe_path);
    registered_command.trim().eq_ignore_ascii_case(expected.trim())
}

pub fn is_eligible_installed_executable(exe_path: &Path, is_debug_build: bool) -> Result<(), String> {
    if is_debug_build {
        return Err(
            "Windows Auto-Start is disabled in DEV PREVIEW / debug builds.".to_string(),
        );
    }

    let raw = exe_path.to_string_lossy();
    let lower = raw.to_ascii_lowercase();
    if lower.is_empty() {
        return Err("Executable path is empty.".to_string());
    }
    if !lower.ends_with(".exe") {
        return Err("Auto-Start target must be a Windows executable.".to_string());
    }
    if lower.contains("\\target\\")
        || lower.contains("/target/")
        || lower.contains("\\node_modules\\")
        || lower.contains("\\temp\\")
        || lower.contains("\\tmp\\")
        || lower.contains("daybit.dev")
    {
        return Err(
            "Windows Auto-Start cannot be registered from a development or temporary build path."
                .to_string(),
        );
    }
    if !exe_path.exists() {
        return Err("Installed Daybit executable could not be found on disk.".to_string());
    }

    Ok(())
}

pub fn parse_startup_approved_disabled(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return false;
    }
    // Windows StartupApproved\Run: 0x02 / 0x06 = enabled; odd values (0x01, 0x03, 0x07, ...) = disabled by Windows/user.
    (bytes[0] & 1) == 1
}

pub fn read_saved_autostart_preference(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT COALESCE(launch_on_windows_startup, 0) FROM tracking_settings LIMIT 1",
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|v| v == 1)
    .unwrap_or(false)
}

pub fn is_autostart_launch_args<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().any(|a| a.as_ref() == AUTOSTART_ARG)
}

#[cfg(windows)]
mod win_reg {
    use super::{RUN_KEY_PATH, STARTUP_APPROVED_RUN_KEY_PATH};
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    type HKEY = isize;
    const HKEY_CURRENT_USER: HKEY = -2147483647isize; // 0x80000001
    const KEY_READ: u32 = 0x20019;
    const KEY_WRITE: u32 = 0x20006;
    const REG_SZ: u32 = 1;
    const ERROR_SUCCESS: i32 = 0;
    const ERROR_FILE_NOT_FOUND: i32 = 2;

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegOpenKeyExW(
            hkey: HKEY,
            lp_sub_key: *const u16,
            ul_options: u32,
            sam_desired: u32,
            phk_result: *mut HKEY,
        ) -> i32;
        fn RegCreateKeyExW(
            hkey: HKEY,
            lp_sub_key: *const u16,
            reserved: u32,
            lp_class: *const u16,
            dw_options: u32,
            sam_desired: u32,
            lp_security_attributes: *const std::ffi::c_void,
            phk_result: *mut HKEY,
            lpdw_disposition: *mut u32,
        ) -> i32;
        fn RegQueryValueExW(
            hkey: HKEY,
            lp_value_name: *const u16,
            lp_reserved: *mut u32,
            lp_type: *mut u32,
            lp_data: *mut u8,
            lpcb_data: *mut u32,
        ) -> i32;
        fn RegSetValueExW(
            hkey: HKEY,
            lp_value_name: *const u16,
            reserved: u32,
            dw_type: u32,
            lp_data: *const u8,
            cb_data: u32,
        ) -> i32;
        fn RegDeleteValueW(hkey: HKEY, lp_value_name: *const u16) -> i32;
        fn RegCloseKey(hkey: HKEY) -> i32;
    }

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn read_run_value(name: &str) -> Result<Option<String>, String> {
        let subkey = to_wide(RUN_KEY_PATH);
        let val_name = to_wide(name);
        let mut hkey: HKEY = 0;
        let rc = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey) };
        if rc == ERROR_FILE_NOT_FOUND {
            return Ok(None);
        }
        if rc != ERROR_SUCCESS {
            return Err(format!("Failed to open HKCU Run key (code {})", rc));
        }

        let mut reg_type: u32 = 0;
        let mut size: u32 = 0;
        let rc_size = unsafe {
            RegQueryValueExW(
                hkey,
                val_name.as_ptr(),
                ptr::null_mut(),
                &mut reg_type,
                ptr::null_mut(),
                &mut size,
            )
        };
        if rc_size == ERROR_FILE_NOT_FOUND {
            unsafe { RegCloseKey(hkey) };
            return Ok(None);
        }
        if rc_size != ERROR_SUCCESS || size == 0 {
            unsafe { RegCloseKey(hkey) };
            return Err(format!("Failed to query Run value (code {})", rc_size));
        }

        let mut buf = vec![0u8; size as usize];
        let rc_read = unsafe {
            RegQueryValueExW(
                hkey,
                val_name.as_ptr(),
                ptr::null_mut(),
                &mut reg_type,
                buf.as_mut_ptr(),
                &mut size,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if rc_read != ERROR_SUCCESS {
            return Err(format!("Failed to read Run value (code {})", rc_read));
        }

        let u16_slice: Vec<u16> = buf[..(size as usize)]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        let trimmed = match u16_slice.iter().position(|&c| c == 0) {
            Some(pos) => &u16_slice[..pos],
            None => &u16_slice[..],
        };
        Ok(Some(String::from_utf16_lossy(trimmed)))
    }

    pub fn write_run_value(name: &str, command: &str) -> Result<(), String> {
        let subkey = to_wide(RUN_KEY_PATH);
        let val_name = to_wide(name);
        let data_w = to_wide(command);
        let bytes: Vec<u8> = data_w.iter().flat_map(|u| u.to_le_bytes()).collect();

        let mut hkey: HKEY = 0;
        let mut disp: u32 = 0;
        let rc = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                ptr::null(),
                0,
                KEY_WRITE,
                ptr::null(),
                &mut hkey,
                &mut disp,
            )
        };
        if rc != ERROR_SUCCESS {
            return Err(format!("Failed to open/create HKCU Run key (code {})", rc));
        }

        let rc_set = unsafe {
            RegSetValueExW(
                hkey,
                val_name.as_ptr(),
                0,
                REG_SZ,
                bytes.as_ptr(),
                bytes.len() as u32,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if rc_set != ERROR_SUCCESS {
            return Err(format!("Failed to write HKCU Run value (code {})", rc_set));
        }
        Ok(())
    }

    pub fn delete_run_value(name: &str) -> Result<(), String> {
        let subkey = to_wide(RUN_KEY_PATH);
        let val_name = to_wide(name);
        let mut hkey: HKEY = 0;
        let rc = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_WRITE, &mut hkey) };
        if rc == ERROR_FILE_NOT_FOUND {
            return Ok(());
        }
        if rc != ERROR_SUCCESS {
            return Err(format!("Failed to open HKCU Run key for delete (code {})", rc));
        }
        let rc_del = unsafe { RegDeleteValueW(hkey, val_name.as_ptr()) };
        unsafe { RegCloseKey(hkey) };
        if rc_del != ERROR_SUCCESS && rc_del != ERROR_FILE_NOT_FOUND {
            return Err(format!("Failed to delete HKCU Run value (code {})", rc_del));
        }
        Ok(())
    }

    pub fn read_startup_approved_bytes(name: &str) -> Option<Vec<u8>> {
        let subkey = to_wide(STARTUP_APPROVED_RUN_KEY_PATH);
        let val_name = to_wide(name);
        let mut hkey: HKEY = 0;
        let rc = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey) };
        if rc != ERROR_SUCCESS {
            return None;
        }
        let mut reg_type: u32 = 0;
        let mut size: u32 = 0;
        let rc_size = unsafe {
            RegQueryValueExW(
                hkey,
                val_name.as_ptr(),
                ptr::null_mut(),
                &mut reg_type,
                ptr::null_mut(),
                &mut size,
            )
        };
        if rc_size != ERROR_SUCCESS || size == 0 {
            unsafe { RegCloseKey(hkey) };
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        let rc_read = unsafe {
            RegQueryValueExW(
                hkey,
                val_name.as_ptr(),
                ptr::null_mut(),
                &mut reg_type,
                buf.as_mut_ptr(),
                &mut size,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if rc_read != ERROR_SUCCESS {
            return None;
        }
        buf.truncate(size as usize);
        Some(buf)
    }
}

#[cfg(not(windows))]
mod win_reg {
    pub fn read_run_value(_name: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    pub fn write_run_value(_name: &str, _command: &str) -> Result<(), String> {
        Err("Windows Auto-Start is only supported on Windows.".to_string())
    }
    pub fn delete_run_value(_name: &str) -> Result<(), String> {
        Err("Windows Auto-Start is only supported on Windows.".to_string())
    }
    pub fn read_startup_approved_bytes(_name: &str) -> Option<Vec<u8>> {
        None
    }
}

fn current_exe_path() -> Option<PathBuf> {
    std::env::current_exe().ok()
}

pub fn get_autostart_status(conn: &Connection) -> WindowsAutoStartStatus {
    let saved_preference = read_saved_autostart_preference(conn);
    let exe_opt = current_exe_path();
    let exe_str = exe_opt.as_ref().map(|p| p.display().to_string());

    if !cfg!(windows) {
        return WindowsAutoStartStatus {
            supported: false,
            eligible: false,
            ineligible_reason: Some("Windows Auto-Start is only supported on Windows.".to_string()),
            saved_preference,
            registered: false,
            registered_command: None,
            os_disabled: false,
            effective_state: "unsupported".to_string(),
            executable_path: exe_str,
        };
    }

    let exe_path = match exe_opt {
        Some(ref p) => p,
        None => {
            return WindowsAutoStartStatus {
                supported: true,
                eligible: false,
                ineligible_reason: Some("Could not determine current executable path.".to_string()),
                saved_preference,
                registered: false,
                registered_command: None,
                os_disabled: false,
                effective_state: "ineligible".to_string(),
                executable_path: None,
            };
        }
    };

    if let Err(reason) = is_eligible_installed_executable(exe_path, cfg!(debug_assertions)) {
        // Strict dev isolation: do not read/modify release startup registration from DEV PREVIEW.
        return WindowsAutoStartStatus {
            supported: true,
            eligible: false,
            ineligible_reason: Some(reason),
            saved_preference,
            registered: false,
            registered_command: None,
            os_disabled: false,
            effective_state: "ineligible".to_string(),
            executable_path: exe_str,
        };
    }

    let registered_command = win_reg::read_run_value(AUTOSTART_VALUE_NAME).ok().flatten();
    let registered = registered_command.is_some();
    let os_disabled = win_reg::read_startup_approved_bytes(AUTOSTART_VALUE_NAME)
        .map(|b| parse_startup_approved_disabled(&b))
        .unwrap_or(false);

    let matches_exe = registered_command
        .as_deref()
        .map(|cmd| command_matches_executable(cmd, exe_path))
        .unwrap_or(false);

    let effective_state = if !registered {
        "disabled".to_string()
    } else if os_disabled {
        "disabled_by_windows".to_string()
    } else if !matches_exe {
        "stale_path".to_string()
    } else {
        "enabled".to_string()
    };

    WindowsAutoStartStatus {
        supported: true,
        eligible: true,
        ineligible_reason: None,
        saved_preference,
        registered,
        registered_command,
        os_disabled,
        effective_state,
        executable_path: exe_str,
    }
}

pub fn set_windows_autostart(conn: &Connection, enabled: bool) -> Result<WindowsAutoStartStatus, String> {
    let _guard = AUTOSTART_MUTEX
        .lock()
        .map_err(|_| "Failed to acquire Auto-Start synchronization lock.".to_string())?;

    let exe_path = current_exe_path().ok_or_else(|| "Could not determine executable path.".to_string())?;
    is_eligible_installed_executable(&exe_path, cfg!(debug_assertions))?;

    if enabled {
        let expected_cmd = format_autostart_command(&exe_path);
        win_reg::write_run_value(AUTOSTART_VALUE_NAME, &expected_cmd)?;

        let verified = win_reg::read_run_value(AUTOSTART_VALUE_NAME)?;
        if verified
            .as_deref()
            .map(|c| command_matches_executable(c, &exe_path))
            != Some(true)
        {
            return Err("Windows startup registration could not be verified after writing.".to_string());
        }
    } else {
        win_reg::delete_run_value(AUTOSTART_VALUE_NAME)?;
        let verified = win_reg::read_run_value(AUTOSTART_VALUE_NAME)?;
        if verified.is_some() {
            return Err("Windows startup entry is still present after removal.".to_string());
        }
    }

    queries::apply_settings_patch(
        conn,
        json!({ "launchOnWindowsStartup": if enabled { 1 } else { 0 } }),
        None,
    )?;

    Ok(get_autostart_status(conn))
}

pub fn reconcile_autostart_on_launch(conn: &Connection) {
    let _guard = match AUTOSTART_MUTEX.lock() {
        Ok(g) => g,
        Err(_) => return,
    };

    let exe_path = match current_exe_path() {
        Some(p) => p,
        None => return,
    };

    if is_eligible_installed_executable(&exe_path, cfg!(debug_assertions)).is_err() {
        return;
    }

    let saved_preference = read_saved_autostart_preference(conn);
    if !saved_preference {
        return;
    }

    let os_disabled = win_reg::read_startup_approved_bytes(AUTOSTART_VALUE_NAME)
        .map(|b| parse_startup_approved_disabled(&b))
        .unwrap_or(false);
    if os_disabled {
        // Respect Windows Settings / Task Manager disablement; never re-enable silently.
        return;
    }

    let current_cmd = win_reg::read_run_value(AUTOSTART_VALUE_NAME).ok().flatten();
    let needs_repair = match current_cmd {
        Some(ref cmd) => !command_matches_executable(cmd, &exe_path),
        None => true,
    };

    if needs_repair {
        let expected = format_autostart_command(&exe_path);
        let _ = win_reg::write_run_value(AUTOSTART_VALUE_NAME, &expected);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn test_autostart_command_quoting_handles_spaces() {
        let exe = PathBuf::from(r"C:\Program Files\Daybit App\daybit-desktop.exe");
        let cmd = format_autostart_command(&exe);
        assert_eq!(cmd, r#""C:\Program Files\Daybit App\daybit-desktop.exe" --autostart"#);
        assert!(command_matches_executable(&cmd, &exe));
    }

    #[test]
    fn test_dev_preview_and_debug_paths_are_rejected() {
        let existing_exe = std::env::current_exe().unwrap();
        // Debug build is always ineligible
        assert!(is_eligible_installed_executable(&existing_exe, true).is_err());

        // Target / temp / dev paths are ineligible even if debug_assertions is false
        assert!(is_eligible_installed_executable(&PathBuf::from(r"P:\repo\src-tauri\target\debug\daybit-desktop.exe"), false).is_err());
        assert!(is_eligible_installed_executable(&PathBuf::from(r"C:\Users\u\AppData\Local\Temp\daybit-desktop.exe"), false).is_err());
        assert!(is_eligible_installed_executable(&PathBuf::from(r"C:\Users\u\AppData\Local\daybit.dev\daybit-desktop.exe"), false).is_err());
    }

    #[test]
    fn test_startup_approved_binary_flags() {
        assert_eq!(parse_startup_approved_disabled(&[0x02, 0, 0, 0]), false);
        assert_eq!(parse_startup_approved_disabled(&[0x06, 0, 0, 0]), false);
        assert_eq!(parse_startup_approved_disabled(&[0x03, 0, 0, 0]), true);
        assert_eq!(parse_startup_approved_disabled(&[0x01, 0, 0, 0]), true);
        assert_eq!(parse_startup_approved_disabled(&[]), false);
    }

    #[test]
    fn test_autostart_arg_detection() {
        assert!(is_autostart_launch_args(["daybit-desktop.exe", "--autostart"]));
        assert!(!is_autostart_launch_args(["daybit-desktop.exe"]));
        assert!(!is_autostart_launch_args(["daybit-desktop.exe", "--minimized"]));
    }

    #[test]
    fn test_default_preference_in_fresh_db_is_false() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrations::initialize_database(&mut conn).unwrap();
        assert_eq!(read_saved_autostart_preference(&conn), false);
    }
}
