use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Instant;
use chrono::{DateTime, Utc};

pub const MAX_EVENT_QUEUE_SIZE: usize = 128;

#[derive(Debug, Clone)]
pub struct RawForegroundEvent {
    pub instant: Instant,
    pub wall_clock: DateTime<Utc>,
    pub hwnd: isize,
    pub pid: u32,
}

#[derive(Default)]
pub struct ForegroundEventQueue {
    events: Mutex<VecDeque<RawForegroundEvent>>,
}

impl ForegroundEventQueue {
    pub fn new() -> Self {
        Self {
            events: Mutex::new(VecDeque::with_capacity(MAX_EVENT_QUEUE_SIZE)),
        }
    }

    pub fn push(&self, event: RawForegroundEvent) {
        if let Ok(mut q) = self.events.lock() {
            if q.len() >= MAX_EVENT_QUEUE_SIZE {
                q.pop_front(); // Evict oldest on overload (explicit bounded degradation)
            }
            q.push_back(event);
        }
    }

    pub fn drain(&self) -> Vec<RawForegroundEvent> {
        if let Ok(mut q) = self.events.lock() {
            q.drain(..).collect()
        } else {
            Vec::new()
        }
    }

    pub fn len(&self) -> usize {
        self.events.lock().map(|q| q.len()).unwrap_or(0)
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::*;

    type HWINEVENTHOOK = isize;
    type WINEVENTPROC = unsafe extern "system" fn(
        h_win_event_hook: HWINEVENTHOOK,
        event: u32,
        hwnd: isize,
        id_object: i32,
        id_child: i32,
        id_event_thread: u32,
        dwms_event_time: u32,
    );

    const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
    const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
    const WM_QUIT: u32 = 0x0012;

    #[repr(C)]
    struct MSG {
        hwnd: isize,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt_x: i32,
        pt_y: i32,
        l_private: u32,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn SetWinEventHook(
            event_min: u32,
            event_max: u32,
            hmod_win_event_proc: isize,
            pfn_win_event_proc: WINEVENTPROC,
            id_process: u32,
            id_thread: u32,
            dw_flags: u32,
        ) -> HWINEVENTHOOK;
        fn UnhookWinEvent(h_win_event_hook: HWINEVENTHOOK) -> i32;
        fn GetMessageW(lp_msg: *mut MSG, hwnd: isize, w_msg_filter_min: u32, w_msg_filter_max: u32) -> i32;
        fn PeekMessageW(lp_msg: *mut MSG, hwnd: isize, w_msg_filter_min: u32, w_msg_filter_max: u32, w_remove_msg: u32) -> i32;
        fn PostThreadMessageW(id_thread: u32, msg: u32, w_param: usize, l_param: isize) -> i32;
        fn TranslateMessage(lp_msg: *const MSG) -> i32;
        fn DispatchMessageW(lp_msg: *const MSG) -> isize;
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentThreadId() -> u32;
    }

    static ACTIVE_HOOK_QUEUE: Mutex<Option<Arc<ForegroundEventQueue>>> = Mutex::new(None);

    unsafe extern "system" fn foreground_win_event_proc(
        _h_win_event_hook: HWINEVENTHOOK,
        event: u32,
        hwnd: isize,
        _id_object: i32,
        _id_child: i32,
        _id_event_thread: u32,
        _dwms_event_time: u32,
    ) {
        if event == EVENT_SYSTEM_FOREGROUND && hwnd != 0 {
            let mut pid = 0u32;
            unsafe {
                GetWindowThreadProcessId(hwnd, &mut pid);
            }
            if pid != 0 {
                if let Ok(guard) = ACTIVE_HOOK_QUEUE.lock() {
                    if let Some(ref q) = *guard {
                        q.push(RawForegroundEvent {
                            instant: Instant::now(),
                            wall_clock: Utc::now(),
                            hwnd,
                            pid,
                        });
                    }
                }
            }
        }
    }

    pub struct WinForegroundHookWatcher {
        thread_handle: Option<JoinHandle<()>>,
        thread_id: Arc<AtomicU32>,
        is_hooked: Arc<AtomicBool>,
    }

    impl WinForegroundHookWatcher {
        pub fn start(queue: Arc<ForegroundEventQueue>) -> Self {
            let thread_id = Arc::new(AtomicU32::new(0));
            let is_hooked = Arc::new(AtomicBool::new(false));

            let tid_clone = Arc::clone(&thread_id);
            let hooked_clone = Arc::clone(&is_hooked);

            {
                let mut guard = ACTIVE_HOOK_QUEUE.lock().unwrap();
                *guard = Some(Arc::clone(&queue));
            }

            let (tx, rx) = std::sync::mpsc::channel();

            let handle = thread::spawn(move || {
                let tid = unsafe { GetCurrentThreadId() };
                tid_clone.store(tid, Ordering::SeqCst);

                // Force creation of Win32 message queue for this thread before registering hook
                let mut init_msg: MSG = unsafe { std::mem::zeroed() };
                unsafe {
                    PeekMessageW(&mut init_msg, 0, 0, 0, 0); // PM_NOREMOVE = 0
                }

                let hook = unsafe {
                    SetWinEventHook(
                        EVENT_SYSTEM_FOREGROUND,
                        EVENT_SYSTEM_FOREGROUND,
                        0,
                        foreground_win_event_proc,
                        0,
                        0,
                        WINEVENT_OUTOFCONTEXT,
                    )
                };

                let success = hook != 0;
                if success {
                    hooked_clone.store(true, Ordering::SeqCst);
                    log::info!("[Daybit Hook] SetWinEventHook successfully registered on thread {}.", tid);
                } else {
                    log::warn!("[Daybit Hook] SetWinEventHook failed to register. Using periodic reconciliation fallback.");
                    hooked_clone.store(false, Ordering::SeqCst);
                }

                // Notify caller that thread message queue and hook registration are ready
                let _ = tx.send((tid, success));

                if !success {
                    return;
                }

                let mut msg: MSG = unsafe { std::mem::zeroed() };
                while unsafe { GetMessageW(&mut msg, 0, 0, 0) } > 0 {
                    unsafe {
                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }

                unsafe {
                    UnhookWinEvent(hook);
                }
                hooked_clone.store(false, Ordering::SeqCst);
                log::info!("[Daybit Hook] UnhookWinEvent completed and hook thread exiting.");
            });

            // Block caller until thread initialization is complete (prevents startup race)
            let _ = rx.recv();

            Self {
                thread_handle: Some(handle),
                thread_id,
                is_hooked,
            }
        }

        pub fn is_active(&self) -> bool {
            self.is_hooked.load(Ordering::SeqCst)
        }

        pub fn stop(&mut self) {
            let tid = self.thread_id.load(Ordering::SeqCst);
            if tid != 0 {
                // Retry PostThreadMessageW briefly in case thread is processing a message
                for _ in 0..10 {
                    let res = unsafe { PostThreadMessageW(tid, WM_QUIT, 0, 0) };
                    if res != 0 {
                        break;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
            }
            if let Some(handle) = self.thread_handle.take() {
                let _ = handle.join();
            }
            if let Ok(mut guard) = ACTIVE_HOOK_QUEUE.lock() {
                *guard = None;
            }
        }
    }

    impl Drop for WinForegroundHookWatcher {
        fn drop(&mut self) {
            self.stop();
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod noop_impl {
    use super::*;

    pub struct NoopForegroundHookWatcher;

    impl NoopForegroundHookWatcher {
        pub fn start(_queue: Arc<ForegroundEventQueue>) -> Self {
            Self
        }

        pub fn is_active(&self) -> bool {
            false
        }

        pub fn stop(&mut self) {}
    }
}

#[cfg(target_os = "windows")]
pub type ForegroundHookWatcher = win_impl::WinForegroundHookWatcher;

#[cfg(not(target_os = "windows"))]
pub type ForegroundHookWatcher = noop_impl::NoopForegroundHookWatcher;
