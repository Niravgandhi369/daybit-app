#[cfg(target_os = "windows")]
use std::mem::size_of;
#[cfg(target_os = "windows")]
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

static SYSTEM_RESUMED: AtomicBool = AtomicBool::new(false);

pub fn check_and_clear_system_resumed() -> bool {
    SYSTEM_RESUMED.swap(false, Ordering::SeqCst)
}

pub fn signal_system_resumed() {
    SYSTEM_RESUMED.store(true, Ordering::SeqCst);
}

#[cfg(target_os = "windows")]
pub type HPOWERNOTIFY = *mut std::ffi::c_void;
#[cfg(target_os = "windows")]
#[allow(non_camel_case_types)]
pub type PDEVICE_NOTIFY_CALLBACK_ROUTINE = unsafe extern "system" fn(
    context: *mut std::ffi::c_void,
    notification_type: u32,
    setting: *mut std::ffi::c_void,
) -> u32;

#[cfg(target_os = "windows")]
#[repr(C)]
pub struct DeviceNotifySubscribeParameters {
    pub callback: PDEVICE_NOTIFY_CALLBACK_ROUTINE,
    pub context: *mut std::ffi::c_void,
}

#[cfg(target_os = "windows")]
pub const DEVICE_NOTIFY_CALLBACK: u32 = 4;
#[cfg(target_os = "windows")]
pub const PBT_APMRESUMEAUTOMATIC: u32 = 0x0012;
#[cfg(target_os = "windows")]
pub const PBT_APMRESUMESUSPEND: u32 = 0x0007;

#[cfg(target_os = "windows")]
unsafe extern "system" fn power_suspend_resume_callback(
    _context: *mut std::ffi::c_void,
    notification_type: u32,
    _setting: *mut std::ffi::c_void,
) -> u32 {
    if notification_type == PBT_APMRESUMEAUTOMATIC || notification_type == PBT_APMRESUMESUSPEND {
        signal_system_resumed();
    }
    0
}

pub struct PowerNotificationHandle {
    #[cfg(target_os = "windows")]
    handle: HPOWERNOTIFY,
}

unsafe impl Send for PowerNotificationHandle {}
unsafe impl Sync for PowerNotificationHandle {}

impl PowerNotificationHandle {
    pub fn register() -> Self {
        #[cfg(target_os = "windows")]
        {
            let params = Box::new(DeviceNotifySubscribeParameters {
                callback: power_suspend_resume_callback,
                context: std::ptr::null_mut(),
            });
            let handle = unsafe {
                RegisterSuspendResumeNotification(
                    Box::into_raw(params) as *mut std::ffi::c_void,
                    DEVICE_NOTIFY_CALLBACK,
                )
            };
            Self { handle }
        }
        #[cfg(not(target_os = "windows"))]
        Self {}
    }
}

impl Drop for PowerNotificationHandle {
    fn drop(&mut self) {
        #[cfg(target_os = "windows")]
        if !self.handle.is_null() {
            unsafe {
                UnregisterSuspendResumeNotification(self.handle);
            }
        }
    }
}

#[cfg(target_os = "windows")]
const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
#[cfg(target_os = "windows")]
const PROCESS_QUERY_INFORMATION: u32 = 0x0400;

#[cfg(target_os = "windows")]
#[repr(C)]
pub struct LastInputInfo {
    pub cb_size: u32,
    pub dw_time: u32,
}

#[cfg(target_os = "windows")]
#[link(name = "user32")]
unsafe extern "system" {
    fn GetForegroundWindow() -> isize;
    fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
    fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
    fn GetClassNameW(hwnd: isize, lp_class_name: *mut u16, n_max_count: i32) -> i32;
    fn GetLastInputInfo(plii: *mut LastInputInfo) -> i32;
    fn OpenInputDesktop(dw_flags: u32, f_inherit: i32, dw_desired_access: u32) -> isize;
    fn SetThreadDesktop(h_desktop: isize) -> i32;
    fn CloseDesktop(h_desktop: isize) -> i32;
    fn RegisterSuspendResumeNotification(h_recipient: *mut std::ffi::c_void, flags: u32) -> HPOWERNOTIFY;
    fn UnregisterSuspendResumeNotification(h_power_notify: HPOWERNOTIFY) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
    fn QueryFullProcessImageNameW(h_process: isize, dw_flags: u32, lp_exe_name: *mut u16, lpdw_size: *mut u32) -> i32;
    fn CloseHandle(h_object: isize) -> i32;
    fn GetTickCount64() -> u64;
    fn GetLastError() -> u32;
}

#[derive(Debug, Clone)]
pub struct ForegroundProcessInfo {
    pub hwnd: isize,
    pub pid: u32,
    pub process_name: String,
    pub exe_path: Option<String>,
    pub raw_window_title: Option<String>,
    pub window_class: Option<String>,
    pub is_locked_or_system: bool,
    pub is_genuine_explorer: bool,
    pub is_transient_switcher: bool,
    pub is_desktop_or_taskbar: bool,
}

/// Returns true if the window class corresponds to a genuine File Explorer folder window
/// (`CabinetWClass` or `ExploreWClass`), rather than Windows desktop/taskbar/shell overlays.
pub fn is_genuine_file_explorer_class(class_name: &str) -> bool {
    class_name.eq_ignore_ascii_case("CabinetWClass")
        || class_name.eq_ignore_ascii_case("ExploreWClass")
}

/// Returns true if the process and window class correspond to a transient Windows shell
/// switching surface (e.g. Alt+Tab task switcher HUD, Task View, or modern shell flyout).
pub fn is_transient_shell_switcher_class(process_name: &str, window_class: Option<&str>) -> bool {
    let lower_proc = process_name.to_ascii_lowercase();
    if lower_proc == "shellexperiencehost.exe"
        || lower_proc == "startmenuexperiencehost.exe"
        || lower_proc == "searchhost.exe"
        || lower_proc == "searchapp.exe"
    {
        return true;
    }
    if let Some(cls) = window_class {
        if cls.eq_ignore_ascii_case("XamlExplorerHostIslandWindow")
            || cls.eq_ignore_ascii_case("MultitaskingViewFrame")
            || cls.eq_ignore_ascii_case("TaskSwitcherWnd")
            || cls.eq_ignore_ascii_case("Shell_Dialog")
            || cls.eq_ignore_ascii_case("TopLevelWindowForOverflowXamlIsland")
        {
            return true;
        }
    }
    false
}

/// Returns true if the window corresponds to the Windows desktop icon surface or taskbar.
pub fn is_desktop_or_taskbar_class(process_name: &str, window_class: Option<&str>) -> bool {
    if process_name.eq_ignore_ascii_case("explorer.exe") {
        if let Some(cls) = window_class {
            if cls.eq_ignore_ascii_case("Progman")
                || cls.eq_ignore_ascii_case("WorkerW")
                || cls.eq_ignore_ascii_case("Shell_TrayWnd")
                || cls.eq_ignore_ascii_case("Shell_SecondaryTrayWnd")
            {
                return true;
            }
        }
    }
    false
}

#[derive(Debug, Clone)]
pub struct SystemIdleState {
    pub idle_seconds: u64,
    pub last_input_tick: u32,
    pub current_tick: u64,
}

#[cfg(target_os = "windows")]
pub fn get_process_info_for_hwnd(hwnd: isize) -> Option<ForegroundProcessInfo> {
    if hwnd == 0 {
        return None;
    }
    unsafe {
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 {
            return None;
        }

        // Open process with least privilege (PROCESS_QUERY_LIMITED_INFORMATION)
        let mut handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle == 0 {
            // Fallback for older Windows sub-systems
            handle = OpenProcess(PROCESS_QUERY_INFORMATION, 0, pid);
        }

        let mut exe_path: Option<String> = None;
        let mut process_name = "unknown.exe".to_string();

        if handle != 0 {
            let mut buf = [0u16; 1024];
            let mut size: u32 = 1024;
            if QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size) != 0 && size > 0 {
                let path_str = String::from_utf16_lossy(&buf[..size as usize]);
                let p = Path::new(&path_str);
                if let Some(file_name) = p.file_name().and_then(|f| f.to_str()) {
                    process_name = file_name.to_lowercase();
                    crate::app_metadata::register_process_path(&process_name, &path_str);
                }
                exe_path = Some(path_str);
            }
            CloseHandle(handle);
        }

        // Check if workstation lock screen is active
        let is_locked = process_name == "lockapp.exe"
            || process_name == "logonui.exe";

        // Query raw window title into transient memory ONLY if title collection is permitted for this process.
        let raw_title = if crate::tracker::privacy::is_title_collection_allowed(&process_name) {
            let mut title_buf = [0u16; 512];
            let title_len = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), 512);
            if title_len > 0 {
                let s = String::from_utf16_lossy(&title_buf[..title_len as usize]);
                let trimmed = s.trim().to_string();
                if trimmed.is_empty() { None } else { Some(trimmed) }
            } else {
                None
            }
        } else {
            None
        };

        // Inspect Win32 window class to distinguish genuine File Explorer folder windows
        // from Windows shell surfaces (Alt+Tab switcher HUD, Task View, Desktop, Taskbar).
        let mut class_buf = [0u16; 256];
        let class_len = GetClassNameW(hwnd, class_buf.as_mut_ptr(), 256);
        let window_class = if class_len > 0 {
            let s = String::from_utf16_lossy(&class_buf[..class_len as usize]);
            let trimmed = s.trim().to_string();
            if trimmed.is_empty() { None } else { Some(trimmed) }
        } else {
            None
        };

        let is_genuine_explorer = if process_name == "explorer.exe" {
            window_class.as_deref().map(is_genuine_file_explorer_class).unwrap_or(false)
        } else {
            false
        };

        let is_transient_switcher = is_transient_shell_switcher_class(&process_name, window_class.as_deref());
        let is_desktop_or_taskbar = is_desktop_or_taskbar_class(&process_name, window_class.as_deref());

        Some(ForegroundProcessInfo {
            hwnd,
            pid,
            process_name,
            exe_path,
            raw_window_title: raw_title,
            window_class,
            is_locked_or_system: is_locked,
            is_genuine_explorer,
            is_transient_switcher,
            is_desktop_or_taskbar,
        })
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_process_info_for_hwnd(_hwnd: isize) -> Option<ForegroundProcessInfo> {
    None
}

#[cfg(target_os = "windows")]
pub fn get_foreground_process() -> Option<ForegroundProcessInfo> {
    unsafe {
        let mut hwnd = GetForegroundWindow();
        if hwnd == 0 {
            // Background worker threads in Windows are not automatically attached to the
            // active input desktop. Open and attach thread to the current input desktop.
            let hdesk = OpenInputDesktop(0, 0, 0x01FF);
            if hdesk != 0 {
                let _ = SetThreadDesktop(hdesk);
                let _ = CloseDesktop(hdesk);
                hwnd = GetForegroundWindow();
            } else {
                let err = GetLastError();
                // ERROR_ACCESS_DENIED (5) indicates the input desktop is switched to Winlogon / Lock Screen
                if err == 5 {
                    return Some(ForegroundProcessInfo {
                        hwnd: 0,
                        pid: 0,
                        process_name: "lockapp.exe".to_string(),
                        exe_path: None,
                        raw_window_title: None,
                        window_class: None,
                        is_locked_or_system: true,
                        is_genuine_explorer: false,
                        is_transient_switcher: false,
                        is_desktop_or_taskbar: false,
                    });
                }
            }
        }

        if hwnd == 0 {
            // Null HWND indicates transient window transition or unattached desktop.
            // Do NOT mark as locked to prevent spuriously terminating active application tracking.
            return None;
        }

        get_process_info_for_hwnd(hwnd)
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_foreground_process() -> Option<ForegroundProcessInfo> {
    None
}

#[cfg(target_os = "windows")]
pub fn get_system_idle_state() -> Option<SystemIdleState> {
    unsafe {
        let mut lii = LastInputInfo {
            cb_size: size_of::<LastInputInfo>() as u32,
            dw_time: 0,
        };

        if GetLastInputInfo(&mut lii) == 0 {
            return None;
        }

        let current_tick = GetTickCount64();
        // dw_time is u32 millisecond counter, wrap-around handled
        let last_input_tick = lii.dw_time;
        let tick_32 = (current_tick & 0xFFFFFFFF) as u32;

        let elapsed_ms = tick_32.wrapping_sub(last_input_tick) as u64;

        Some(SystemIdleState {
            idle_seconds: elapsed_ms / 1000,
            last_input_tick,
            current_tick,
        })
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_system_idle_state() -> Option<SystemIdleState> {
    None
}
