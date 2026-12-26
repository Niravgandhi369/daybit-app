//! A volatile, profile-specific mailbox from the extension host to the desktop tracker.
//! Only the current consented hostname crosses processes. Nothing is written to disk.
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{Read, Write};

#[derive(Serialize, Deserialize)]
pub struct SiteObservation {
    pub browser: String,
    pub domain: Option<String>,
    pub at: i64,
}

fn mailbox(db: &Connection) -> Option<String> {
    let mut hash = DefaultHasher::new();
    db.path()?.replace('/', "\\").trim_start_matches(r"\\?\").to_lowercase().hash(&mut hash);
    Some(format!(r"\\.\mailslot\daybit-site-{:016x}", hash.finish()))
}

pub fn send(db: &Connection, observation: SiteObservation) {
    if let Some(mut writer) = mailbox(db).and_then(|path| File::options().write(true).open(path).ok()) {
        if let Ok(message) = serde_json::to_vec(&observation) { let _ = writer.write_all(&message); }
    }
}

#[cfg(windows)]
pub fn listen(db: &Connection) -> Option<File> {
    use std::os::windows::io::FromRawHandle;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateMailslotW(name: *const u16, max_message_size: u32, timeout: u32, security: *const std::ffi::c_void) -> isize;
    }
    let name: Vec<u16> = mailbox(db)?.encode_utf16().chain(Some(0)).collect();
    // Default per-user security descriptor and a zero read timeout.
    let handle = unsafe { CreateMailslotW(name.as_ptr(), 1024, 0, std::ptr::null()) };
    (handle != -1).then(|| unsafe { File::from_raw_handle(handle as _) })
}

#[cfg(not(windows))]
pub fn listen(_: &Connection) -> Option<File> { None }

pub fn receive(reader: &mut Option<File>, current: &mut Option<SiteObservation>, app: Option<&str>, now: i64) {
    let family = app.and_then(|app| crate::native_host::normalize_browser_family(app).ok());
    if current.as_ref().is_some_and(|s| Some(s.browser.as_str()) != family || now - s.at > 75_000) {
        *current = None;
    }
    let Some(reader) = reader else { return };
    let mut message = [0; 1024];
    for _ in 0..32 {
        let Ok(count) = reader.read(&mut message) else { break };
        let Ok(site) = serde_json::from_slice::<SiteObservation>(&message[..count]) else { continue };
        if Some(site.browser.as_str()) == family && (0..=75_000).contains(&(now.saturating_sub(site.at)))
            && current.as_ref().is_none_or(|old| old.at <= site.at) {
            *current = Some(site);
        }
    }
}
