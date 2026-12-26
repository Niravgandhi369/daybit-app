// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "windows")]
mod single_instance {
    use std::ptr::null_mut;

    const ERROR_ALREADY_EXISTS: u32 = 183;
    const SW_RESTORE: i32 = 9;
    const SW_SHOW: i32 = 5;
    const ASFW_ANY: u32 = 0xFFFFFFFF;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateMutexW(lp_mutex_attributes: *mut std::ffi::c_void, b_initial_owner: i32, lp_name: *const u16) -> isize;
        fn GetLastError() -> u32;
        fn CloseHandle(h_object: isize) -> i32;
        fn GetCurrentProcessId() -> u32;
        fn GetCurrentThreadId() -> u32;
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn EnumWindows(lp_enum_func: unsafe extern "system" fn(isize, isize) -> i32, l_param: isize) -> i32;
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
        fn GetClassNameW(hwnd: isize, lp_class_name: *mut u16, n_max_count: i32) -> i32;
        fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
        fn IsWindow(hwnd: isize) -> i32;
        fn IsIconic(hwnd: isize) -> i32;
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
        fn SetForegroundWindow(hwnd: isize) -> i32;
        fn BringWindowToTop(hwnd: isize) -> i32;
        fn SetFocus(hwnd: isize) -> isize;
        fn GetForegroundWindow() -> isize;
        fn AttachThreadInput(id_attach: u32, id_attach_to: u32, f_attach: i32) -> i32;
        fn AllowSetForegroundWindow(dw_process_id: u32) -> i32;
    }

    pub struct SingleInstanceGuard {
        handle: isize,
    }

    impl Drop for SingleInstanceGuard {
        fn drop(&mut self) {
            if self.handle != 0 {
                unsafe {
                    CloseHandle(self.handle);
                }
            }
        }
    }

    struct EnumContext {
        current_pid: u32,
        found_hwnd: isize,
    }

    pub fn matches_daybit_window(class_name: &str, title: &str) -> bool {
        // Exclude common browser classes to avoid false positives with website tabs
        if class_name.starts_with("Chrome_WidgetWin")
            || class_name.starts_with("Mozilla")
            || class_name == "ApplicationFrameWindow"
            || class_name == "ConsoleWindowClass"
        {
            return false;
        }

        let is_tauri_or_tao_class = class_name == "Tauri Window" || class_name == "Tao Window";
        let title_lower = title.to_lowercase();
        let contains_daybit = title_lower.contains("daybit");

        if is_tauri_or_tao_class && contains_daybit {
            return true;
        }

        // Secondary fallback: only if title exactly matches "Daybit" or begins with "Daybit " / dash / em-dash
        if title == "Daybit"
            || title.starts_with("Daybit ")
            || title.starts_with("Daybit —")
            || title.starts_with("Daybit -")
            || title.starts_with("Daybit â€”")
        {
            return true;
        }

        false
    }

    unsafe extern "system" fn enum_windows_callback(hwnd: isize, l_param: isize) -> i32 {
        unsafe {
            let ctx = &mut *(l_param as *mut EnumContext);

            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);

            // Skip windows belonging to our own process
            if pid == ctx.current_pid {
                return 1; // continue enumeration
            }

            let mut class_buf = [0u16; 256];
            let class_len = GetClassNameW(hwnd, class_buf.as_mut_ptr(), 256);
            let class_str = if class_len > 0 {
                String::from_utf16_lossy(&class_buf[..class_len as usize])
            } else {
                String::new()
            };

            let mut title_buf = [0u16; 512];
            let title_len = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), 512);
            let title_str = if title_len > 0 {
                String::from_utf16_lossy(&title_buf[..title_len as usize])
            } else {
                String::new()
            };

            if matches_daybit_window(&class_str, &title_str) {
                ctx.found_hwnd = hwnd;
                return 0; // Stop enumeration on match
            }

            1 // continue enumeration
        }
    }

    pub fn find_existing_daybit_window() -> isize {
        let mut ctx = EnumContext {
            current_pid: unsafe { GetCurrentProcessId() },
            found_hwnd: 0,
        };

        unsafe {
            EnumWindows(enum_windows_callback, &mut ctx as *mut EnumContext as isize);
        }

        ctx.found_hwnd
    }

    pub fn activate_existing_window(hwnd: isize) -> bool {
        if hwnd == 0 || unsafe { IsWindow(hwnd) } == 0 {
            return false;
        }

        unsafe {
            let mut target_pid: u32 = 0;
            let target_thread_id = GetWindowThreadProcessId(hwnd, &mut target_pid);
            let current_thread_id = GetCurrentThreadId();
            let foreground_hwnd = GetForegroundWindow();
            let foreground_thread_id = if foreground_hwnd != 0 {
                GetWindowThreadProcessId(foreground_hwnd, null_mut())
            } else {
                0
            };

            // Grant permission to target process to set foreground window
            AllowSetForegroundWindow(target_pid);
            AllowSetForegroundWindow(ASFW_ANY);

            // Temporarily attach input threads to overcome Windows foreground lock restrictions
            let attached_foreground = if foreground_thread_id != 0 && foreground_thread_id != current_thread_id {
                AttachThreadInput(current_thread_id, foreground_thread_id, 1) != 0
            } else {
                false
            };

            let attached_target = if target_thread_id != 0 && target_thread_id != current_thread_id {
                AttachThreadInput(current_thread_id, target_thread_id, 1) != 0
            } else {
                false
            };

            // Restore if minimized, otherwise ensure shown
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            } else {
                ShowWindow(hwnd, SW_SHOW);
            }

            BringWindowToTop(hwnd);
            let success = SetForegroundWindow(hwnd) != 0;
            SetFocus(hwnd);

            // Detach thread inputs
            if attached_foreground {
                AttachThreadInput(current_thread_id, foreground_thread_id, 0);
            }
            if attached_target {
                AttachThreadInput(current_thread_id, target_thread_id, 0);
            }

            success
        }
    }

    pub fn acquire_single_instance_named(name_str: &str) -> Option<SingleInstanceGuard> {
        let name: Vec<u16> = format!("{}\0", name_str).encode_utf16().collect();
        let handle = unsafe { CreateMutexW(null_mut(), 1, name.as_ptr()) };
        if handle == 0 {
            return None;
        }

        let last_error = unsafe { GetLastError() };
        if last_error == ERROR_ALREADY_EXISTS {
            #[cfg(debug_assertions)]
            let skip_focus = std::env::var("DAYBIT_INSTANCE_MUTEX")
                .map(|v| !v.trim().is_empty())
                .unwrap_or(false);
            #[cfg(not(debug_assertions))]
            let skip_focus = false;

            unsafe {
                CloseHandle(handle);

                if !skip_focus {
                    // Find existing Daybit window using resilient class and title matching
                    let hwnd = find_existing_daybit_window();
                    if hwnd != 0 {
                        activate_existing_window(hwnd);
                    }
                }
            }
            return None;
        }

        Some(SingleInstanceGuard { handle })
    }

    pub fn acquire_single_instance() -> Option<SingleInstanceGuard> {
        #[cfg(debug_assertions)]
        {
            if let Ok(custom_mutex) = std::env::var("DAYBIT_INSTANCE_MUTEX") {
                let trimmed = custom_mutex.trim();
                if !trimmed.is_empty() {
                    return acquire_single_instance_named(trimmed);
                }
            }
            return acquire_single_instance_named("Local\\app.daybit.desktop.dev.instance.lock");
        }
        #[cfg(not(debug_assertions))]
        {
            acquire_single_instance_named("Local\\app.daybit.desktop.instance.lock")
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn test_matches_daybit_window() {
            // Class match with various titles
            assert!(matches_daybit_window("Tauri Window", "Daybit"));
            assert!(matches_daybit_window("Tauri Window", "Daybit — Activity Insights"));
            assert!(matches_daybit_window("Tauri Window", "Daybit - Personal Tracker"));
            assert!(matches_daybit_window("Tao Window", "Daybit"));

            // Other apps must not match
            assert!(!matches_daybit_window("Tauri Window", "Some Other App"));
            assert!(!matches_daybit_window("Chrome_WidgetWin_1", "Daybit Website - Google Chrome"));
            assert!(!matches_daybit_window("MozillaWindowClass", "Daybit - Mozilla Firefox"));

            // Fallback match
            assert!(matches_daybit_window("CustomClass", "Daybit"));
            assert!(matches_daybit_window("CustomClass", "Daybit Application"));
        }

        #[test]
        fn test_activate_existing_window_null_handling() {
            assert!(!activate_existing_window(0));
            assert!(!activate_existing_window(-1));
        }

        #[test]
        fn test_single_instance_mutex_lifecycle() {
            // Acquiring a test-isolated mutex should succeed and drop cleanly without colliding with running dev preview
            let test_mutex_name = format!("Local\\app.daybit.desktop.unit_test_{}.instance.lock", std::process::id());
            let guard1 = acquire_single_instance_named(&test_mutex_name);
            assert!(guard1.is_some(), "First acquisition must succeed");

            // Attempting to acquire again while guard1 is held should detect existing instance
            let guard2 = acquire_single_instance_named(&test_mutex_name);
            assert!(guard2.is_none(), "Second acquisition while held must return None");

            // Dropping guard1 releases the mutex
            drop(guard1);

            // Re-acquiring should succeed again
            let guard3 = acquire_single_instance_named(&test_mutex_name);
            assert!(guard3.is_some(), "Acquisition after drop must succeed");
        }

        #[test]
        fn test_isolated_test_env_fail_closed() {
            use crate::validate_isolated_test_env_values;
            assert!(validate_isolated_test_env_values(None, None, None, None).is_ok());
            assert!(validate_isolated_test_env_values(Some("Local\\test.lock"), None, None, None).is_err());
            assert!(validate_isolated_test_env_values(
                Some("Local\\test.lock"),
                Some("C:\\tmp\\daybit.dev.db"),
                Some("C:\\tmp\\logs"),
                Some("C:\\tmp\\ebv")
            ).is_err());
            assert!(validate_isolated_test_env_values(
                Some("Local\\test.lock"),
                Some("C:\\tmp\\daybit.isolated.db"),
                Some("C:\\tmp\\logs"),
                Some("C:\\tmp\\ebv")
            ).is_ok());
        }
    }
}

#[cfg(any(test, debug_assertions))]
fn validate_isolated_test_env_values(
    mutex: Option<&str>,
    db_path: Option<&str>,
    log_dir: Option<&str>,
    webview_dir: Option<&str>,
) -> Result<(), String> {
    let norm = |opt: Option<&str>| -> Option<String> {
        opt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
    };
    let m = norm(mutex);
    let d = norm(db_path);
    let l = norm(log_dir);
    let w = norm(webview_dir);

    if m.is_none() && d.is_none() && l.is_none() {
        return Ok(());
    }
    if m.is_none() || d.is_none() || l.is_none() || w.is_none() {
        return Err(
            "Incomplete isolated test environment: when any of DAYBIT_INSTANCE_MUTEX, DAYBIT_DB_PATH, or DAYBIT_LOG_DIR is set, all four (including WEBVIEW2_USER_DATA_FOLDER) must be non-empty.".to_string(),
        );
    }
    let db_lower = d.unwrap().to_ascii_lowercase();
    if db_lower.ends_with("\\daybit.db")
        || db_lower.ends_with("/daybit.db")
        || db_lower.ends_with("\\daybit.dev.db")
        || db_lower.ends_with("/daybit.dev.db")
        || db_lower == "daybit.db"
        || db_lower == "daybit.dev.db"
    {
        return Err(
            "Refusing isolated test startup: DAYBIT_DB_PATH must not target daybit.db or daybit.dev.db.".to_string(),
        );
    }
    Ok(())
}

fn main() {
    #[cfg(debug_assertions)]
    {
        if let Err(reason) = validate_isolated_test_env_values(
            std::env::var("DAYBIT_INSTANCE_MUTEX").ok().as_deref(),
            std::env::var("DAYBIT_DB_PATH").ok().as_deref(),
            std::env::var("DAYBIT_LOG_DIR").ok().as_deref(),
            std::env::var("WEBVIEW2_USER_DATA_FOLDER").ok().as_deref(),
        ) {
            eprintln!("[Daybit Isolation Fail-Closed] {}", reason);
            std::process::exit(2);
        }

        // Automatically isolate WebView2 user data folder for dev preview to prevent
        // collision (HRESULT 0x800700AA) with any running installed production Daybit application.
        if std::env::var("WEBVIEW2_USER_DATA_FOLDER").is_err() {
            if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
                let dev_udf = std::path::PathBuf::from(local_app_data)
                    .join("app.daybit.desktop.dev")
                    .join("EBWebView");
                let _ = std::fs::create_dir_all(&dev_udf);
                unsafe {
                    std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dev_udf);
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    let _instance_guard = match single_instance::acquire_single_instance() {
        Some(guard) => guard,
        None => {
            eprintln!("[Daybit Desktop] Another instance of Daybit is already running. Focusing primary window and exiting.");
            std::process::exit(0);
        }
    };

    daybit_desktop_lib::run();
}
