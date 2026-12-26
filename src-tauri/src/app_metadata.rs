use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppMetadata {
    pub executable_name: String,
    pub friendly_name: String,
    pub icon_data_url: Option<String>,
    pub exe_path: Option<String>,
    pub source: String,
}

static METADATA_CACHE: OnceLock<Mutex<HashMap<String, AppMetadata>>> = OnceLock::new();
static PATH_CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

fn get_metadata_cache() -> &'static Mutex<HashMap<String, AppMetadata>> {
    METADATA_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn get_path_cache() -> &'static Mutex<HashMap<String, String>> {
    PATH_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Register an active process executable path (e.g. from foreground window polling)
pub fn register_process_path(executable_name: &str, path: &str) {
    let key = executable_name.trim().to_lowercase();
    if let Ok(mut cache) = get_path_cache().lock() {
        cache.insert(key, path.trim().to_string());
    }
}

/// Normalizes executable name to a clean, user-friendly display name fallback
pub fn clean_executable_name_fallback(exe_name: &str) -> String {
    let lower = exe_name.trim().to_lowercase();
    let stripped = lower.strip_suffix(".exe").unwrap_or(&lower);

    // Curated friendly names for known tools and Windows system components
    match stripped {
        "explorer" => "File Explorer".to_string(),
        "shellhost" | "shellexperiencehost" => "Windows Shell Host".to_string(),
        "taskmgr" => "Task Manager".to_string(),
        "cmd" => "Command Prompt".to_string(),
        "powershell" => "Windows PowerShell".to_string(),
        "pwsh" => "PowerShell".to_string(),
        "notepad" => "Notepad".to_string(),
        "regedit" => "Registry Editor".to_string(),
        "vlc" => "VLC media player".to_string(),
        "brave" => "Brave".to_string(),
        "chrome" => "Google Chrome".to_string(),
        "msedge" => "Microsoft Edge".to_string(),
        "firefox" => "Mozilla Firefox".to_string(),
        "code" => "Visual Studio Code".to_string(),
        "devenv" => "Visual Studio".to_string(),
        "notion" => "Notion".to_string(),
        "telegram" => "Telegram".to_string(),
        "slack" => "Slack".to_string(),
        "spotify" => "Spotify".to_string(),
        "discord" => "Discord".to_string(),
        "figma" => "Figma".to_string(),
        "antigravity ide" | "antigravity" => "Antigravity".to_string(),
        "daybit-desktop" | "daybit" => "Daybit".to_string(),
        _ => {
            // General title-casing: replace underscores and hyphens with spaces
            let parts: Vec<String> = stripped
                .split(['-', '_', '.'])
                .filter(|s| !s.is_empty())
                .map(|s| {
                    let mut c = s.chars();
                    match c.next() {
                        None => String::new(),
                        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                    }
                })
                .collect();
            if parts.is_empty() {
                stripped.to_string()
            } else {
                parts.join(" ")
            }
        }
    }
}

/// Resolve application metadata (friendly name and original icon) for a given executable name
pub fn resolve_app_metadata(executable_name: &str, hint_path: Option<&str>) -> AppMetadata {
    let normalized_key = executable_name.trim().to_lowercase();

    // 1. Check in-memory metadata cache
    if let Ok(cache) = get_metadata_cache().lock() {
        if let Some(existing) = cache.get(&normalized_key) {
            if existing.icon_data_url.is_some() || hint_path.is_none() {
                return existing.clone();
            }
        }
    }

    // 2. Resolve executable path
    let resolved_path = hint_path
        .map(|s| s.to_string())
        .or_else(|| {
            if let Ok(paths) = get_path_cache().lock() {
                paths.get(&normalized_key).cloned()
            } else {
                None
            }
        })
        .or_else(|| find_executable_on_windows(&normalized_key));

    // Cache the resolved path if found
    if let Some(ref p) = resolved_path {
        register_process_path(&normalized_key, p);
    }

    // 3. Resolve friendly name and original icon
    #[cfg(target_os = "windows")]
    let (friendly_name, icon_data_url, source) = {
        let mut name = None;
        let mut icon = None;
        let mut src = "fallback".to_string();

        if let Some(ref path) = resolved_path {
            // Attempt Win32 File Version Info (FileDescription / ProductName)
            if let Some(ver_name) = get_file_version_description(path) {
                name = Some(ver_name);
                src = "version_info".to_string();
            }

            // Attempt Win32 Shell File Info (szDisplayName and HICON extraction)
            let (shell_name, extracted_icon) = extract_shell_metadata(path);
            if name.is_none() && shell_name.is_some() {
                name = shell_name;
                src = "shell_display".to_string();
            }
            icon = extracted_icon;
        }

        // Apply curated overrides if available or name is still empty
        let final_name = name.unwrap_or_else(|| {
            src = "curated_or_fallback".to_string();
            clean_executable_name_fallback(&normalized_key)
        });

        // Special normalization: clean up trailing " Browser" or common system oddities
        let polished_name = polish_display_name(&normalized_key, &final_name);

        (polished_name, icon, src)
    };

    #[cfg(not(target_os = "windows"))]
    let (friendly_name, icon_data_url, source) = {
        (clean_executable_name_fallback(&normalized_key), None, "fallback".to_string())
    };

    let meta = AppMetadata {
        executable_name: normalized_key.clone(),
        friendly_name,
        icon_data_url,
        exe_path: resolved_path,
        source,
    };

    // Store in bounded in-memory cache (max 500 entries)
    if let Ok(mut cache) = get_metadata_cache().lock() {
        if cache.len() >= 500 && !cache.contains_key(&normalized_key) {
            if let Some(evict_key) = cache.keys().next().cloned() {
                cache.remove(&evict_key);
            }
        }
        cache.insert(normalized_key, meta.clone());
    }

    meta
}

/// Resolve application metadata using SQLite `app_icon_cache` for persistence across restarts
/// and preservation of legitimate historical icon associations when apps are uninstalled.
pub fn resolve_app_metadata_with_db(
    conn: Option<&rusqlite::Connection>,
    executable_name: &str,
    hint_path: Option<&str>,
) -> AppMetadata {
    let normalized_key = executable_name.trim().to_lowercase();
    let mut meta = resolve_app_metadata(executable_name, hint_path);

    if let Some(c) = conn {
        if meta.icon_data_url.is_some() {
            let now = chrono::Utc::now().to_rfc3339();
            let _ = c.execute(
                "INSERT INTO app_icon_cache (app_key, executable_path, icon_data_url, status, updated_at)
                 VALUES (?1, ?2, ?3, 'resolved', ?4)
                 ON CONFLICT(app_key) DO UPDATE SET
                   executable_path = COALESCE(excluded.executable_path, app_icon_cache.executable_path),
                   icon_data_url = excluded.icon_data_url,
                   status = 'resolved',
                   updated_at = excluded.updated_at",
                rusqlite::params![normalized_key, meta.exe_path, meta.icon_data_url, now],
            );
            // Enforce bounded SQLite icon cache (max 500 rows)
            let _ = c.execute(
                "DELETE FROM app_icon_cache WHERE app_key IN (
                   SELECT app_key FROM app_icon_cache ORDER BY updated_at DESC LIMIT -1 OFFSET 500
                 )",
                [],
            );
        } else {
            // Preserve legitimate historical icon association from persistent cache
            if let Ok((cached_path, cached_icon)) = c.query_row(
                "SELECT executable_path, icon_data_url FROM app_icon_cache WHERE app_key = ?1 AND icon_data_url IS NOT NULL",
                rusqlite::params![normalized_key],
                |row| Ok((row.get::<_, Option<String>>(0)?, row.get::<_, Option<String>>(1)?)),
            ) {
                if let Some(icon) = cached_icon {
                    meta.icon_data_url = Some(icon);
                    if meta.exe_path.is_none() {
                        meta.exe_path = cached_path;
                    }
                    meta.source = "persistent_icon_cache".to_string();
                    if let Ok(mut cache) = get_metadata_cache().lock() {
                        cache.insert(normalized_key, meta.clone());
                    }
                }
            }
        }
    }

    meta
}

pub fn get_app_metadata_batch_with_db(
    conn: Option<&rusqlite::Connection>,
    names: &[String],
) -> HashMap<String, AppMetadata> {
    let mut map = HashMap::new();
    for name in names {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            let meta = resolve_app_metadata_with_db(conn, trimmed, None);
            map.insert(trimmed.to_lowercase(), meta);
        }
    }
    map
}

/// Polish and normalize display names
fn polish_display_name(key: &str, raw_name: &str) -> String {
    let k = key.strip_suffix(".exe").unwrap_or(key);
    let trimmed = raw_name.trim();

    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case(key) {
        return clean_executable_name_fallback(key);
    }

    // Windows Explorer is officially named "File Explorer" in Windows 10/11
    if k == "explorer" && trimmed.eq_ignore_ascii_case("Windows Explorer") {
        return "File Explorer".to_string();
    }

    // Brave Browser -> Brave (matches standard Daybit visual reference)
    if k == "brave" && trimmed.eq_ignore_ascii_case("Brave Browser") {
        return "Brave".to_string();
    }

    // Antigravity IDE -> Antigravity
    if (k == "antigravity ide" || k == "antigravity") && (trimmed.contains("Antigravity") || trimmed.contains("Google Antigravity")) {
        return "Antigravity".to_string();
    }

    trimmed.to_string()
}

/// Resolve batch application metadata
pub fn get_app_metadata_batch(names: &[String]) -> HashMap<String, AppMetadata> {
    let mut results = HashMap::new();
    for name in names {
        let meta = resolve_app_metadata(name, None);
        results.insert(meta.executable_name.clone(), meta);
    }
    results
}

// ----------------- WINDOWS WIN32 IMPLEMENTATION -----------------

#[cfg(target_os = "windows")]
use std::mem::size_of;

#[cfg(target_os = "windows")]
#[repr(C)]
struct SHFILEINFOW {
    h_icon: isize,
    i_icon: i32,
    dw_attributes: u32,
    sz_display_name: [u16; 260],
    sz_type_name: [u16; 80],
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct ICONINFO {
    f_icon: i32,
    x_hotspot: u32,
    y_hotspot: u32,
    hbm_mask: isize,
    hbm_color: isize,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct BITMAP {
    bm_type: i32,
    bm_width: i32,
    bm_height: i32,
    bm_width_bytes: i32,
    bm_planes: u16,
    bm_bits_pixel: u16,
    bm_bits: *mut u8,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct BITMAPINFOHEADER {
    bi_size: u32,
    bi_width: i32,
    bi_height: i32,
    bi_planes: u16,
    bi_bit_count: u16,
    bi_compression: u32,
    bi_size_image: u32,
    bi_x_pels_per_meter: i32,
    bi_y_pels_per_meter: i32,
    bi_clr_used: u32,
    bi_clr_important: u32,
}

#[cfg(target_os = "windows")]
const SHGFI_ICON: u32 = 0x000000100;
#[cfg(target_os = "windows")]
const SHGFI_LARGEICON: u32 = 0x000000000;
#[cfg(target_os = "windows")]
const SHGFI_DISPLAYNAME: u32 = 0x000000200;

#[cfg(target_os = "windows")]
const HKEY_LOCAL_MACHINE: isize = 0x80000002u32 as i32 as isize;
#[cfg(target_os = "windows")]
const HKEY_CURRENT_USER: isize = 0x80000001u32 as i32 as isize;
#[cfg(target_os = "windows")]
const KEY_READ: u32 = 0x20019;

#[cfg(target_os = "windows")]
#[link(name = "version")]
unsafe extern "system" {
    fn GetFileVersionInfoSizeW(lptstrFilename: *const u16, lpdwHandle: *mut u32) -> u32;
    fn GetFileVersionInfoW(lptstrFilename: *const u16, dwHandle: u32, dwLen: u32, lpData: *mut u8) -> i32;
    fn VerQueryValueW(pBlock: *const u8, lpSubBlock: *const u16, lplpBuffer: *mut *mut u8, puLen: *mut u32) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "shell32")]
unsafe extern "system" {
    fn SHGetFileInfoW(
        pszPath: *const u16,
        dwFileAttributes: u32,
        psfi: *mut SHFILEINFOW,
        cbFileInfo: u32,
        uFlags: u32,
    ) -> usize;
    fn ExtractIconExW(
        lpszFile: *const u16,
        nIconIndex: i32,
        phiconLarge: *mut isize,
        phiconSmall: *mut isize,
        nIcons: u32,
    ) -> u32;
}

#[cfg(target_os = "windows")]
#[link(name = "user32")]
unsafe extern "system" {
    fn GetIconInfo(hIcon: isize, piconinfo: *mut ICONINFO) -> i32;
    fn DestroyIcon(hIcon: isize) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "gdi32")]
unsafe extern "system" {
    fn GetObjectW(h: isize, c: i32, pv: *mut u8) -> i32;
    fn CreateCompatibleDC(hdc: isize) -> isize;
    fn DeleteDC(hdc: isize) -> i32;
    fn DeleteObject(ho: isize) -> i32;
    fn GetDIBits(
        hdc: isize,
        hbm: isize,
        start: u32,
        cLines: u32,
        lpvBits: *mut u8,
        lpbmi: *mut BITMAPINFOHEADER,
        usage: u32,
    ) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "advapi32")]
unsafe extern "system" {
    fn RegOpenKeyExW(hKey: isize, lpSubKey: *const u16, ulOptions: u32, samDesired: u32, phkResult: *mut isize) -> i32;
    fn RegQueryValueExW(hKey: isize, lpValueName: *const u16, lpReserved: *mut u32, lpType: *mut u32, lpData: *mut u8, lpcbData: *mut u32) -> i32;
    fn RegCloseKey(hKey: isize) -> i32;
}

#[cfg(target_os = "windows")]
fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Find installed executable on Windows via App Paths registry and common system folders
fn find_executable_on_windows(exe_name: &str) -> Option<String> {
    let clean = exe_name.trim().to_lowercase();
    let with_exe = if clean.ends_with(".exe") {
        clean.clone()
    } else {
        format!("{}.exe", clean)
    };

    // 1. Common system paths
    let candidates = [
        format!(r"C:\Windows\{}", with_exe),
        format!(r"C:\Windows\System32\{}", with_exe),
        format!(r"C:\Program Files\{}\{}.exe", clean.strip_suffix(".exe").unwrap_or(&clean), clean.strip_suffix(".exe").unwrap_or(&clean)),
    ];
    for c in &candidates {
        if std::path::Path::new(c).exists() {
            return Some(c.clone());
        }
    }

    // 2. Query Windows Registry App Paths
    #[cfg(target_os = "windows")]
    unsafe {
        for &root in &[HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            let subkey = format!(r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{}", with_exe);
            let subkey_w = to_wide_null(&subkey);
            let mut hkey = 0isize;
            if RegOpenKeyExW(root, subkey_w.as_ptr(), 0, KEY_READ, &mut hkey) == 0 && hkey != 0 {
                let mut data_buf = [0u16; 1024];
                let mut data_len = (data_buf.len() * 2) as u32;
                let mut val_type = 0u32;
                let query_res = RegQueryValueExW(
                    hkey,
                    std::ptr::null(), // default value
                    std::ptr::null_mut(),
                    &mut val_type,
                    data_buf.as_mut_ptr() as *mut u8,
                    &mut data_len,
                );
                RegCloseKey(hkey);

                if query_res == 0 && data_len > 2 {
                    let chars_count = (data_len as usize / 2).saturating_sub(1);
                    let raw_str = String::from_utf16_lossy(&data_buf[..chars_count]);
                    let trimmed = raw_str.trim().trim_matches('"').to_string();
                    if std::path::Path::new(&trimmed).exists() {
                        return Some(trimmed);
                    }
                }
            }
        }
    }

    None
}

#[cfg(target_os = "windows")]
fn get_file_version_description(path: &str) -> Option<String> {
    unsafe {
        let path_w = to_wide_null(path);
        let mut dummy = 0u32;
        let size = GetFileVersionInfoSizeW(path_w.as_ptr(), &mut dummy);
        if size == 0 {
            return None;
        }

        let mut data = vec![0u8; size as usize];
        if GetFileVersionInfoW(path_w.as_ptr(), 0, size, data.as_mut_ptr()) == 0 {
            return None;
        }

        // Try standard translations: 040904b0 (US English Unicode), 040904E4 (Windows Multilingual), 000004b0 (Neutral)
        let translations = [
            "\\StringFileInfo\\040904b0\\FileDescription",
            "\\StringFileInfo\\040904e4\\FileDescription",
            "\\StringFileInfo\\000004b0\\FileDescription",
            "\\StringFileInfo\\040904b0\\ProductName",
            "\\StringFileInfo\\040904e4\\ProductName",
        ];

        for sub_block in &translations {
            let sub_w = to_wide_null(sub_block);
            let mut buf_ptr: *mut u8 = std::ptr::null_mut();
            let mut buf_len: u32 = 0;
            if VerQueryValueW(data.as_ptr(), sub_w.as_ptr(), &mut buf_ptr, &mut buf_len) != 0 && buf_len > 1 {
                let u16_slice = std::slice::from_raw_parts(buf_ptr as *const u16, (buf_len as usize).saturating_sub(1));
                let s = String::from_utf16_lossy(u16_slice);
                let trimmed = s.trim().to_string();
                if !trimmed.is_empty() && !trimmed.ends_with(".exe") {
                    return Some(trimmed);
                }
            }
        }

        None
    }
}

#[cfg(target_os = "windows")]
fn extract_shell_metadata(path: &str) -> (Option<String>, Option<String>) {
    unsafe {
        let path_w = to_wide_null(path);
        let mut sfi: SHFILEINFOW = std::mem::zeroed();

        let res = SHGetFileInfoW(
            path_w.as_ptr(),
            0,
            &mut sfi,
            size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON | SHGFI_DISPLAYNAME,
        );

        if res == 0 {
            return (None, None);
        }

        // Extract display name from sfi.sz_display_name
        let mut name_len = 0;
        while name_len < sfi.sz_display_name.len() && sfi.sz_display_name[name_len] != 0 {
            name_len += 1;
        }
        let shell_name = if name_len > 0 {
            let s = String::from_utf16_lossy(&sfi.sz_display_name[..name_len]);
            let t = s.trim().to_string();
            if t.is_empty() { None } else { Some(t) }
        } else {
            None
        };

        let mut h_icon = sfi.h_icon;
        if h_icon == 0 {
            let mut large_icon: isize = 0;
            let extracted = ExtractIconExW(path_w.as_ptr(), 0, &mut large_icon, std::ptr::null_mut(), 1);
            if extracted > 0 && large_icon != 0 {
                h_icon = large_icon;
            }
        }

        // Extract HICON to Base64 PNG data URL
        let icon_data_url = if h_icon != 0 {
            let icon = hicon_to_png_data_url(h_icon);
            DestroyIcon(h_icon);
            icon
        } else {
            None
        };

        (shell_name, icon_data_url)
    }
}

#[cfg(target_os = "windows")]
unsafe fn hicon_to_png_data_url(h_icon: isize) -> Option<String> {
    unsafe {
        let mut icon_info: ICONINFO = std::mem::zeroed();
        if GetIconInfo(h_icon, &mut icon_info) == 0 {
            return None;
        }

        let hbm_color = icon_info.hbm_color;
        let hbm_mask = icon_info.hbm_mask;

        if hbm_color == 0 {
            if hbm_mask != 0 {
                DeleteObject(hbm_mask);
            }
            return None;
        }

        let mut bmp: BITMAP = std::mem::zeroed();
        if GetObjectW(hbm_color, size_of::<BITMAP>() as i32, &mut bmp as *mut _ as *mut u8) == 0 {
            DeleteObject(hbm_color);
            if hbm_mask != 0 {
                DeleteObject(hbm_mask);
            }
            return None;
        }

        let width = bmp.bm_width;
        let height = bmp.bm_height;

        if width <= 0 || height <= 0 || width > 256 || height > 256 {
            DeleteObject(hbm_color);
            if hbm_mask != 0 {
                DeleteObject(hbm_mask);
            }
            return None;
        }

        let hdc = CreateCompatibleDC(0);
        if hdc == 0 {
            DeleteObject(hbm_color);
            if hbm_mask != 0 {
                DeleteObject(hbm_mask);
            }
            return None;
        }

        let mut bih: BITMAPINFOHEADER = std::mem::zeroed();
        bih.bi_size = size_of::<BITMAPINFOHEADER>() as u32;
        bih.bi_width = width;
        bih.bi_height = -height; // Top-down
        bih.bi_planes = 1;
        bih.bi_bit_count = 32;
        bih.bi_compression = 0; // BI_RGB

        let pixel_count = (width * height) as usize;
        let mut bgra_buf = vec![0u8; pixel_count * 4];

        let lines = GetDIBits(
            hdc,
            hbm_color,
            0,
            height as u32,
            bgra_buf.as_mut_ptr(),
            &mut bih,
            0,
        );

        DeleteDC(hdc);
        DeleteObject(hbm_color);
        if hbm_mask != 0 {
            DeleteObject(hbm_mask);
        }

        if lines == 0 {
            return None;
        }

        // Inspect alpha channel: check if 32-bit ARGB has non-zero alpha values
        let mut has_real_alpha = false;
        for i in 0..pixel_count {
            if bgra_buf[i * 4 + 3] > 0 {
                has_real_alpha = true;
                break;
            }
        }

        // Convert BGRA to RGBA
        let mut rgba_buf = vec![0u8; pixel_count * 4];
        for i in 0..pixel_count {
            let b = bgra_buf[i * 4];
            let g = bgra_buf[i * 4 + 1];
            let r = bgra_buf[i * 4 + 2];
            let a = if has_real_alpha { bgra_buf[i * 4 + 3] } else { 255 };

            rgba_buf[i * 4] = r;
            rgba_buf[i * 4 + 1] = g;
            rgba_buf[i * 4 + 2] = b;
            rgba_buf[i * 4 + 3] = a;
        }

        // Encode into uncompressed PNG
        let png_bytes = create_png(width as u32, height as u32, &rgba_buf);
        let b64 = base64_encode(&png_bytes);

        Some(format!("data:image/png;base64,{}", b64))
    }
}

// ----------------- PURE RUST PNG & BASE64 ENCODERS -----------------

fn create_png(width: u32, height: u32, rgba_pixels: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity((width * height * 4 + 1024) as usize);

    // 1. Signature
    out.extend_from_slice(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

    // 2. IHDR Chunk
    let mut ihdr_data = [0u8; 13];
    ihdr_data[0..4].copy_from_slice(&width.to_be_bytes());
    ihdr_data[4..8].copy_from_slice(&height.to_be_bytes());
    ihdr_data[8] = 8; // Bit depth: 8
    ihdr_data[9] = 6; // Color type: 6 (RGBA)
    ihdr_data[10] = 0; // Compression: 0 (deflate)
    ihdr_data[11] = 0; // Filter: 0 (standard)
    ihdr_data[12] = 0; // Interlace: 0 (none)
    write_png_chunk(&mut out, b"IHDR", &ihdr_data);

    // 3. Raw filtered scanlines (Filter 0: None)
    let row_len = (width * 4) as usize;
    let mut raw_data = Vec::with_capacity((height as usize) * (row_len + 1));
    for y in 0..height as usize {
        raw_data.push(0); // Filter type 0: None
        let start = y * row_len;
        let end = start + row_len;
        if end <= rgba_pixels.len() {
            raw_data.extend_from_slice(&rgba_pixels[start..end]);
        } else {
            raw_data.resize(raw_data.len() + row_len, 0);
        }
    }

    // 4. Deflate zlib stream (RFC 1950 header + RFC 1951 store blocks)
    let mut zlib_data = Vec::with_capacity(raw_data.len() + 64);
    zlib_data.push(0x78); // CMF: Deflate, 32K window
    zlib_data.push(0x01); // FLG: No preset dictionary, check bits

    // Split raw_data into chunks of max 65535 bytes
    let chunks: Vec<&[u8]> = raw_data.chunks(65535).collect();
    let num_chunks = chunks.len();
    for (i, chunk) in chunks.iter().enumerate() {
        let is_last = i == num_chunks.saturating_sub(1);
        let bfinal_btype = if is_last { 0x01 } else { 0x00 };
        zlib_data.push(bfinal_btype);
        let len = chunk.len() as u16;
        let nlen = !len;
        zlib_data.extend_from_slice(&len.to_le_bytes());
        zlib_data.extend_from_slice(&nlen.to_le_bytes());
        zlib_data.extend_from_slice(chunk);
    }

    // Adler-32 Checksum
    let adler = adler32(&raw_data);
    zlib_data.extend_from_slice(&adler.to_be_bytes());

    write_png_chunk(&mut out, b"IDAT", &zlib_data);

    // 5. IEND Chunk
    write_png_chunk(&mut out, b"IEND", &[]);

    out
}

fn write_png_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    let mut crc = crc32_update(0xFFFFFFFF, chunk_type);
    crc = crc32_update(crc, data);
    out.extend_from_slice(&(crc ^ 0xFFFFFFFF).to_be_bytes());
}

fn crc32_update(mut crc: u32, data: &[u8]) -> u32 {
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xEDB88320;
            } else {
                crc >>= 1;
            }
        }
    }
    crc
}

fn adler32(data: &[u8]) -> u32 {
    let mut a: u32 = 1;
    let mut b: u32 = 0;
    for &byte in data {
        a = (a + byte as u32) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() * 4 / 3) + 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0];
        let b1 = if chunk.len() > 1 { chunk[1] } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] } else { 0 };

        let idx0 = (b0 >> 2) as usize;
        let idx1 = (((b0 & 0x03) << 4) | (b1 >> 4)) as usize;
        let idx2 = (((b1 & 0x0F) << 2) | (b2 >> 6)) as usize;
        let idx3 = (b2 & 0x3F) as usize;

        out.push(TABLE[idx0] as char);
        out.push(TABLE[idx1] as char);
        if chunk.len() > 1 {
            out.push(TABLE[idx2] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[idx3] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_clean_executable_name_fallback() {
        assert_eq!(clean_executable_name_fallback("brave.exe"), "Brave");
        assert_eq!(clean_executable_name_fallback("vlc.exe"), "VLC media player");
        assert_eq!(clean_executable_name_fallback("daybit-desktop.exe"), "Daybit");
        assert_eq!(clean_executable_name_fallback("antigravity ide.exe"), "Antigravity");
        assert_eq!(clean_executable_name_fallback("explorer.exe"), "File Explorer");
        assert_eq!(clean_executable_name_fallback("telegram.exe"), "Telegram");
        assert_eq!(clean_executable_name_fallback("shellhost.exe"), "Windows Shell Host");
        assert_eq!(clean_executable_name_fallback("notion.exe"), "Notion");
        assert_eq!(clean_executable_name_fallback("my_cool_app.exe"), "My Cool App");
    }

    #[test]
    fn test_polish_display_name() {
        assert_eq!(polish_display_name("explorer.exe", "Windows Explorer"), "File Explorer");
        assert_eq!(polish_display_name("brave.exe", "Brave Browser"), "Brave");
        assert_eq!(polish_display_name("antigravity ide.exe", "Google Antigravity IDE"), "Antigravity");
        assert_eq!(polish_display_name("vlc.exe", "VLC media player"), "VLC media player");
    }

    #[test]
    fn test_png_encoder_and_base64() {
        let pixels = vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255];
        let png = create_png(2, 2, &pixels);
        assert!(png.starts_with(&[0x89, 0x50, 0x4E, 0x47]));
        assert!(png.ends_with(b"IEND\xAE\x42\x60\x82"));

        let b64 = base64_encode(&png);
        assert!(!b64.is_empty());
    }

    #[test]
    fn test_resolve_app_metadata_caching() {
        let meta1 = resolve_app_metadata("notepad.exe", None);
        assert_eq!(meta1.friendly_name, "Notepad");

        let meta2 = resolve_app_metadata("notepad.exe", None);
        assert_eq!(meta2.friendly_name, meta1.friendly_name);
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn test_real_windows_icon_and_name_extraction() {
        let meta = resolve_app_metadata("explorer.exe", None);
        assert_eq!(meta.friendly_name, "File Explorer");
        assert!(meta.exe_path.is_some(), "Explorer executable path must be resolved");
        assert!(meta.icon_data_url.is_some(), "Original Windows icon must be extracted for File Explorer");
        let icon_url = meta.icon_data_url.unwrap();
        assert!(icon_url.starts_with("data:image/png;base64,"), "Icon must be a valid PNG data URL");
        assert!(icon_url.len() > 100, "Icon payload must be non-empty");
    }
}
