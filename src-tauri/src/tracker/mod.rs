pub mod windows;
pub mod website_context;
pub mod privacy;
pub mod persistence;
pub mod cycle;
pub mod hook;

#[cfg(test)]
mod tests;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use chrono::{Timelike, Utc};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::tracker::cycle::{get_cycle_date, get_dst_phase, parse_reset_time, resolve_effective_timezone};
use crate::tracker::persistence::{
    persist_activity_intervals_batch, persist_application_activity,
    ActivityInterval, IdleInterval,
};
use crate::tracker::privacy::resolve_private_window_title;
use crate::tracker::windows::{get_foreground_process, get_process_info_for_hwnd, get_system_idle_state};

pub(super) fn normalize_excluded_app_name(name: &str) -> String {
    let normalized = name.trim().to_lowercase();
    normalized.strip_suffix(".exe").unwrap_or(&normalized).to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PassiveActivityState {
    pub is_active: bool,
    pub mode: String,
    pub label: String,
    pub started_at: String,
    pub max_duration_minutes: u32,
    pub study_session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerLiveStatus {
    pub is_running: bool,
    pub is_paused: bool,
    pub current_app: Option<String>,
    pub current_window_title: Option<String>,
    pub is_idle: bool,
    pub idle_seconds: u64,
    pub detail_level: String,
    pub total_today_app_seconds: i64,
    pub is_storage_exhausted: bool,
    pub buffered_retry_intervals: usize,
    pub dropped_retry_intervals: u64,
    pub last_persistence_error: Option<String>,
    pub passive_mode: Option<PassiveActivityState>,
    pub effective_idle_resolution: AuthoritativeIdleResolution,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuthoritativeIdleResolution {
    #[serde(default)]
    pub recent_rules: Vec<RuleTransition>,
    pub effective_threshold_minutes: u32,
    pub match_type: String, // "domain", "app", "global", or "general"
    pub matched_mode_id: Option<String>,
    pub matched_mode_name: Option<String>,
    pub matched_resource_value: Option<String>,
    pub general_threshold_minutes: u32,
    pub has_conflict: bool,
    pub conflict_explanation: Option<String>,
}

impl Default for AuthoritativeIdleResolution {
    fn default() -> Self {
        Self {
            recent_rules: Vec::new(),
            effective_threshold_minutes: 5,
            match_type: "pending".to_string(),
            matched_mode_id: None,
            matched_mode_name: None,
            matched_resource_value: None,
            general_threshold_minutes: 5,
            has_conflict: false,
            conflict_explanation: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuleTransition {
    pub at: String,
    pub name: String,
    pub minutes: u32,
}

impl AuthoritativeIdleResolution {
    fn same_rule(&self, other: &Self) -> bool {
        self.match_type == other.match_type && self.matched_mode_id == other.matched_mode_id
            && self.effective_threshold_minutes == other.effective_threshold_minutes
    }

    fn publish(&mut self, mut next: Self, now: chrono::DateTime<Utc>) {
        let mut history = std::mem::take(&mut self.recent_rules);
        if !self.same_rule(&next) {
            if history.len() == 8 { history.remove(0); }
            history.push(RuleTransition {
                at: now.to_rfc3339(),
                name: next.matched_mode_name.clone().unwrap_or_else(|| "General".into()),
                minutes: next.effective_threshold_minutes,
            });
        }
        next.recent_rules = history;
        *self = next;
    }
}

fn evaluate_idle(idle_seconds: u64, threshold: u64, consent: bool, passive: bool, locked: bool) -> (bool, bool) {
    let inactive = consent && !passive && idle_seconds >= threshold;
    (inactive, consent && (locked || inactive))
}

pub fn is_browser_process(process_name: &str) -> bool {
    let lower = process_name.trim().to_lowercase();
    lower == "chrome.exe"
        || lower == "msedge.exe"
        || lower == "firefox.exe"
        || lower == "brave.exe"
        || lower == "opera.exe"
        || lower == "vivaldi.exe"
        || lower == "safari.exe"
}

/// Deterministic 4-tier specificity resolution:
/// Tier 1: Verified website/domain match (Highest priority)
/// Tier 2: Application match
/// Tier 3: Active Global Custom Mode (mode with 0 resources)
/// Tier 4: General idle slider (2-20 minutes)
pub fn resolve_authoritative_idle_threshold(
    active_app: Option<&str>,
    active_domain: Option<&str>,
    modes: &[CustomIdleModeSnapshot],
    general_threshold_sec: u64,
) -> (u64, AuthoritativeIdleResolution) {
    let general_threshold_minutes = (general_threshold_sec / 60).max(1) as u32;
    let mut result = AuthoritativeIdleResolution {
        match_type: "general".into(),
        effective_threshold_minutes: general_threshold_minutes,
        general_threshold_minutes,
        ..Default::default()
    };
    let mut seconds = general_threshold_sec;
    let domain = active_domain.map(normalize_domain).unwrap_or_default();
    let app = active_app.map(app_identity).unwrap_or_default();
    // Overlay each more specific tier. An unresolved tie leaves the lower rule running.
    for tier in ["global", "app", "domain"] {
        let mut matches = Vec::new();
        let mut key = tier.to_string();
        for mode in modes.iter().filter(|m| m.is_enabled) {
            if tier == "global" {
                if mode.resources.is_empty() { matches.push((mode, None)); }
                continue;
            }
            let resource = mode.resources.iter().filter(|r| r.resource_type.eq_ignore_ascii_case(tier))
                .filter(|r| {
                    if tier == "app" { return !app.is_empty() && app_identity(&r.value) == app; }
                    let host = normalize_domain(&r.value);
                    !host.is_empty() && (domain == host || domain.ends_with(&format!(".{host}")))
                }).max_by_key(|r| r.value.trim().len());
            if let Some(resource) = resource {
                matches.push((mode, Some(resource)));
            }
        }
        if matches.is_empty() { continue; }
        if tier == "domain" {
            let scope = matches.iter().filter_map(|(_, r)| r.map(|r| normalize_domain(&r.value)))
                .max_by_key(|host| host.len()).unwrap();
            key = format!("domain:{scope}");
        } else if tier == "app" {
            key = format!("app:{app}");
        }
        let winner = if matches.len() == 1 {
            matches.first().copied()
        } else {
            let mut choices = matches.iter().filter(|(m, _)| m.details.preferred_for.contains(&key));
            let choice = choices.next();
            if choice.is_some() && choices.next().is_none() {
                choice.copied()
            } else {
                // If no unique preferred_for choice, user-created custom modes supersede factory presets
                let non_preset_matches = matches.iter().filter(|(m, _)| !is_preset_mode(m)).copied().collect::<Vec<_>>();
                if non_preset_matches.len() == 1 {
                    non_preset_matches.first().copied()
                } else {
                    None
                }
            }
        };
        if let Some((mode, resource)) = winner {
            seconds = u64::from(mode.threshold_minutes) * 60;
            result.effective_threshold_minutes = mode.threshold_minutes;
            result.match_type = tier.into();
            result.matched_mode_id = Some(mode.id.clone());
            result.matched_mode_name = Some(mode.name.clone());
            result.matched_resource_value = resource.map(|r| r.value.clone());
            result.has_conflict = false;
            result.conflict_explanation = None;
        } else {
            result.has_conflict = true;
            let names = matches.iter().map(|(m, _)| m.name.as_str()).collect::<Vec<_>>();
            result.conflict_explanation = Some(format!("Choose a mode for {key} ({}). Using the next applicable rule.", names.join(", ")));
        }
    }
    (seconds, result)
}

fn is_preset_mode(mode: &CustomIdleModeSnapshot) -> bool {
    mode.id.starts_with("preset_")
        || mode.details.metadata.get("isPreset").and_then(|v| v.as_bool()).unwrap_or(false)
}

fn normalize_domain(value: &str) -> String {
    let mut val = value.trim().to_lowercase();
    if let Some(pos) = val.find("://") {
        val = val[pos + 3..].to_string();
    }
    if let Some(pos) = val.find('/') {
        val = val[..pos].to_string();
    }
    val.trim_start_matches("www.").to_string()
}

fn app_identity(value: &str) -> String {
    static ALIASES: std::sync::OnceLock<std::collections::HashMap<String, String>> = std::sync::OnceLock::new();
    let aliases = ALIASES.get_or_init(|| serde_json::from_str(include_str!("../../../src/core/desktop/appAliases.json")).expect("bundled app aliases"));
    let raw = value.trim().to_lowercase();
    let base = raw.strip_suffix(".exe").unwrap_or(&raw);
    aliases.get(&raw).or_else(|| aliases.get(base)).map(|s| s.to_lowercase())
        .unwrap_or_else(|| base.split(['-', '_', '.']).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" "))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomIdleResourceSnapshot {
    #[serde(alias = "resource_type")]
    pub resource_type: String,
    pub value: String,
    #[serde(flatten)]
    pub metadata: std::collections::BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdleModeDetails {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub preferred_for: Vec<String>,
    #[serde(flatten)]
    pub metadata: std::collections::BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomIdleModeSnapshot {
    pub id: String,
    pub name: String,
    #[serde(alias = "threshold_minutes")]
    pub threshold_minutes: u32,
    #[serde(alias = "is_enabled")]
    pub is_enabled: bool,
    pub resources: Vec<CustomIdleResourceSnapshot>,
    #[serde(flatten)]
    pub details: IdleModeDetails,
}

pub fn default_custom_idle_modes() -> Vec<CustomIdleModeSnapshot> {
    vec![
        CustomIdleModeSnapshot {
            details: Default::default(),
            id: "preset_lecture".to_string(),
            name: "Watching a lecture".to_string(),
            threshold_minutes: 1,
            is_enabled: true,
            resources: vec![
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "app".to_string(), value: "VLC media player".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "app".to_string(), value: "vlc.exe".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "app".to_string(), value: "vlc".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "domain".to_string(), value: "youtube.com".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "domain".to_string(), value: "coursera.org".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "domain".to_string(), value: "edx.org".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "domain".to_string(), value: "khanacademy.org".to_string() },
            ],
        },
        CustomIdleModeSnapshot {
            details: Default::default(),
            id: "preset_reading".to_string(),
            name: "Reading / studying".to_string(),
            threshold_minutes: 45,
            is_enabled: true,
            resources: vec![
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "domain".to_string(), value: "wikipedia.org".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "domain".to_string(), value: "arxiv.org".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "app".to_string(), value: "Google Chrome".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "app".to_string(), value: "chrome.exe".to_string() },
            ],
        },
        CustomIdleModeSnapshot {
            details: Default::default(),
            id: "preset_presentation".to_string(),
            name: "Presenting / meeting".to_string(),
            threshold_minutes: 30,
            is_enabled: true,
            resources: vec![
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "app".to_string(), value: "zoom.exe".to_string() },
                CustomIdleResourceSnapshot { metadata: Default::default(), resource_type: "app".to_string(), value: "teams.exe".to_string() },
            ],
        },
    ]
}

#[derive(Debug, Clone)]
pub struct TrackerSettingsSnapshot {
    pub app_allowed: bool,
    pub idle_allowed: bool,
    pub detail_lvl: String,
    pub idle_threshold_sec: i64,
    pub excluded_apps: Vec<String>,
    pub user_id: String,
    pub device_id: String,
    pub cycle_reset_time: String,
    pub cycle_timezone: String,
}

pub fn get_current_cycle_context(cycle_reset_time: &str, cycle_timezone: &str) -> (String, i32, u8) {
    let (reset_h, reset_m, _) = parse_reset_time(cycle_reset_time);
    let (tz, _) = resolve_effective_timezone(Some(cycle_timezone));
    let now_utc = Utc::now();
    let cycle_date = get_cycle_date(now_utc, &tz, reset_h, reset_m);
    let local_now = now_utc.with_timezone(&tz);
    let minute_slot = (local_now.hour() * 60 + local_now.minute()) as i32;
    let dst_phase = get_dst_phase(now_utc, &tz);
    (cycle_date, minute_slot, dst_phase)
}

/// Evaluates whether an execution gap corresponds to true system sleep, hibernation,
/// or prolonged unattended suspension, vs transient CPU stalls, disk paging, or debugging pauses.
///
/// Invariant: Brief stalls (< 30s) where monotonic time and wall clock advance in lockstep
/// (difference < 5s) MUST NOT be classified as sleep, preventing premature finalization of active work.
///
/// Returns (is_sleep, detected_gap_seconds, source_description).
pub fn evaluate_sleep_resume_gap(
    last_loop_instant: Instant,
    now_instant: Instant,
    last_loop_wall: chrono::DateTime<Utc>,
    now_wall: chrono::DateTime<Utc>,
    system_resumed_flag: bool,
) -> (bool, f64, &'static str) {
    if system_resumed_flag {
        let wall_gap = (now_wall - last_loop_wall).num_seconds() as f64;
        return (true, wall_gap.max(0.0), "windows_power_notification");
    }

    let mono_gap = now_instant.saturating_duration_since(last_loop_instant).as_secs_f64();
    let wall_gap = (now_wall - last_loop_wall).num_seconds() as f64;

    // 1. Clock divergence detection: Windows hardware RTC continues ticking across S3/Modern Standby/Hibernate
    // while thread execution and performance counters halt/pause
    if wall_gap >= mono_gap + 5.0 {
        return (true, wall_gap, "clock_divergence_sleep");
    }

    // 2. Prolonged suspension/standby gap (exceeding 30 seconds between 500ms polling ticks)
    if mono_gap >= 30.0 || wall_gap >= 30.0 {
        return (true, wall_gap.max(mono_gap), "prolonged_suspension_gap");
    }

    // Normal continuity: 500ms poll or transient CPU stall / debugger pause (< 30s with no divergence)
    (false, 0.0, "normal_continuity")
}

pub struct TrackerManager {
    is_running: Arc<AtomicBool>,
    is_paused: Arc<AtomicBool>,
    is_storage_exhausted: Arc<AtomicBool>,
    buffered_retry_intervals: Arc<AtomicU64>,
    dropped_retry_intervals: Arc<AtomicU64>,
    last_persistence_error: Arc<Mutex<Option<String>>>,
    pub discard_in_flight: Arc<AtomicBool>,
    current_app: Arc<Mutex<Option<String>>>,
    current_title: Arc<Mutex<Option<String>>>,
    current_idle_seconds: Arc<AtomicU64>,
    is_idle: Arc<AtomicBool>,
    detail_level: Arc<Mutex<String>>,
    cached_settings: Arc<Mutex<Option<TrackerSettingsSnapshot>>>,
    settings_dirty: Arc<AtomicBool>,
    pub passive_mode: Arc<Mutex<Option<PassiveActivityState>>>,
    pub custom_idle_modes: Arc<Mutex<Vec<CustomIdleModeSnapshot>>>,
    pub modes_file_path: Arc<Mutex<Option<PathBuf>>>,
    pub authoritative_idle_resolution: Arc<Mutex<AuthoritativeIdleResolution>>,
    pub event_queue: Arc<hook::ForegroundEventQueue>,
    hook_watcher: Arc<Mutex<Option<hook::ForegroundHookWatcher>>>,
    power_handle: Arc<Mutex<Option<windows::PowerNotificationHandle>>>,
    thread_handle: Mutex<Option<JoinHandle<()>>>,
}

// Use the persisted boundaries so polling frequency and prospective clamps cannot inflate time.
fn interval_seconds(start: &str, end: &str) -> i64 {
    match (chrono::DateTime::parse_from_rfc3339(start), chrono::DateTime::parse_from_rfc3339(end)) {
        (Ok(start), Ok(end)) => (end - start).num_seconds().max(0),
        _ => 0,
    }
}

impl TrackerManager {
    pub fn new() -> Self {
        Self {
            is_running: Arc::new(AtomicBool::new(false)),
            is_paused: Arc::new(AtomicBool::new(false)),
            is_storage_exhausted: Arc::new(AtomicBool::new(false)),
            buffered_retry_intervals: Arc::new(AtomicU64::new(0)),
            dropped_retry_intervals: Arc::new(AtomicU64::new(0)),
            last_persistence_error: Arc::new(Mutex::new(None)),
            discard_in_flight: Arc::new(AtomicBool::new(false)),
            current_app: Arc::new(Mutex::new(None)),
            current_title: Arc::new(Mutex::new(None)),
            current_idle_seconds: Arc::new(AtomicU64::new(0)),
            is_idle: Arc::new(AtomicBool::new(false)),
            detail_level: Arc::new(Mutex::new("basic".to_string())),
            cached_settings: Arc::new(Mutex::new(None)),
            settings_dirty: Arc::new(AtomicBool::new(true)),
            passive_mode: Arc::new(Mutex::new(None)),
            custom_idle_modes: Arc::new(Mutex::new(default_custom_idle_modes())),
            modes_file_path: Arc::new(Mutex::new(None)),
            authoritative_idle_resolution: Arc::new(Mutex::new(AuthoritativeIdleResolution::default())),
            event_queue: Arc::new(hook::ForegroundEventQueue::new()),
            hook_watcher: Arc::new(Mutex::new(None)),
            power_handle: Arc::new(Mutex::new(None)),
            thread_handle: Mutex::new(None),
        }
    }

    pub fn init_custom_idle_modes(&self, path: PathBuf) {
        let loaded = if path.exists() {
            match std::fs::read_to_string(&path) {
                Ok(content) => match serde_json::from_str::<Vec<CustomIdleModeSnapshot>>(&content) {
                    Ok(modes) => {
                        log::info!("[Daybit Tracker] Loaded {} custom idle modes from {:?}", modes.len(), path);
                        modes
                    }
                    Err(e) => {
                        log::warn!("[Daybit Tracker] Failed to parse custom idle modes from {:?}: {}. Using defaults.", path, e);
                        default_custom_idle_modes()
                    }
                },
                Err(e) => {
                    log::warn!("[Daybit Tracker] Failed to read {:?}: {}. Using defaults.", path, e);
                    default_custom_idle_modes()
                }
            }
        } else {
            let defaults = default_custom_idle_modes();
            if let Ok(serialized) = serde_json::to_string_pretty(&defaults) {
                if let Err(e) = std::fs::write(&path, serialized) {
                    log::warn!("[Daybit Tracker] Failed to seed default custom idle modes to {:?}: {}", path, e);
                } else {
                    log::info!("[Daybit Tracker] Seeded default custom idle modes to {:?}", path);
                }
            }
            defaults
        };
        *self.modes_file_path.lock().unwrap() = Some(path);
        *self.custom_idle_modes.lock().unwrap() = loaded;
    }

    pub fn set_custom_idle_modes(&self, modes: Vec<CustomIdleModeSnapshot>) -> Result<(), String> {
        log::info!("[Daybit Tracker] set_custom_idle_modes called with {} modes", modes.len());
        let mut ids = std::collections::HashSet::new();
        for m in &modes {
            if m.id.trim().is_empty() || !ids.insert(&m.id) { return Err("Mode IDs must be unique and nonempty".into()); }
            if m.name.trim().is_empty() {
                return Err("Mode name cannot be empty".to_string());
            }
            if m.threshold_minutes < 1 || m.threshold_minutes > 1440 {
                return Err(format!("Invalid threshold duration: {} minutes (must be 1..=1440)", m.threshold_minutes));
            }
            for res in &m.resources {
                let rt = res.resource_type.to_lowercase();
                if res.value.trim().is_empty() || (rt != "app" && rt != "domain") {
                    return Err(format!("Invalid resource type '{}' for mode '{}'", res.resource_type, m.name));
                }
            }
        }

        let mut current = self.custom_idle_modes.lock().unwrap();
        if let Some(ref path) = *self.modes_file_path.lock().unwrap() {
            let serialized = serde_json::to_string_pretty(&modes)
                .map_err(|e| format!("Serialization error: {}", e))?;
            let temporary = path.with_extension("json.tmp");
            std::fs::write(&temporary, serialized)
                .and_then(|()| std::fs::rename(&temporary, path))
                .map_err(|e| format!("Failed to save custom idle modes to {:?}: {}", path, e))?;
            log::info!("[Daybit Tracker] Persisted {} custom idle modes to {:?}", modes.len(), path);
        }

        *current = modes;
        Ok(())
    }

    pub fn get_effective_idle_resolution(&self) -> AuthoritativeIdleResolution {
        self.authoritative_idle_resolution.lock().unwrap().clone()
    }

    pub fn get_custom_idle_modes(&self) -> Vec<CustomIdleModeSnapshot> {
        self.custom_idle_modes.lock().unwrap().clone()
    }

    pub fn set_passive_mode(
        &self,
        mode: String,
        label: String,
        max_duration_minutes: u32,
        study_session_id: Option<String>,
    ) {
        let state = PassiveActivityState {
            is_active: true,
            mode,
            label,
            started_at: Utc::now().to_rfc3339(),
            max_duration_minutes,
            study_session_id,
        };
        *self.passive_mode.lock().unwrap() = Some(state);
    }

    pub fn clear_passive_mode(&self) {
        *self.passive_mode.lock().unwrap() = None;
    }

    pub fn get_passive_mode(&self) -> Option<PassiveActivityState> {
        let mut guard = self.passive_mode.lock().unwrap();
        if let Some(ref state) = *guard {
            if let Ok(started) = chrono::DateTime::parse_from_rfc3339(&state.started_at) {
                let elapsed_secs = (Utc::now() - started.with_timezone(&Utc)).num_seconds();
                if elapsed_secs >= (state.max_duration_minutes as i64 * 60) {
                    *guard = None;
                    return None;
                }
            }
        }
        guard.clone()
    }

    pub fn mark_settings_dirty(&self) {
        self.settings_dirty.store(true, Ordering::SeqCst);
    }

    pub fn start(&self, conn_mutex: Arc<Mutex<Connection>>) -> Result<(), String> {
        if self.is_running.load(Ordering::SeqCst) {
            return Ok(());
        }

        // Recover any in-flight un-enqueued sessions from previous abrupt termination (F-02 crash recovery)
        let initial_paused = if let Ok(mut conn) = conn_mutex.lock() {
            let _ = persistence::recover_in_flight_sessions(&mut conn);
            conn.query_row(
                "SELECT is_paused FROM tracking_settings LIMIT 1",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map(|v| v != 0)
            .unwrap_or(false)
        } else {
            false
        };

        self.discard_in_flight.store(false, Ordering::SeqCst);
        self.is_running.store(true, Ordering::SeqCst);
        self.is_paused.store(initial_paused, Ordering::SeqCst);

        // Start native Windows foreground hook watcher
        let hook_watcher_inst = hook::ForegroundHookWatcher::start(Arc::clone(&self.event_queue));
        *self.hook_watcher.lock().unwrap() = Some(hook_watcher_inst);
        *self.power_handle.lock().unwrap() = Some(windows::PowerNotificationHandle::register());

        let is_running = Arc::clone(&self.is_running);
        let is_paused = Arc::clone(&self.is_paused);
        let is_storage_exhausted = Arc::clone(&self.is_storage_exhausted);
        let buffered_retry_intervals = Arc::clone(&self.buffered_retry_intervals);
        let dropped_retry_intervals = Arc::clone(&self.dropped_retry_intervals);
        let last_persistence_error = Arc::clone(&self.last_persistence_error);
        let discard_in_flight = Arc::clone(&self.discard_in_flight);
        let current_app = Arc::clone(&self.current_app);
        let current_title = Arc::clone(&self.current_title);
        let current_idle_seconds = Arc::clone(&self.current_idle_seconds);
        let is_idle = Arc::clone(&self.is_idle);
        let detail_level = Arc::clone(&self.detail_level);
        let cached_settings = Arc::clone(&self.cached_settings);
        let settings_dirty = Arc::clone(&self.settings_dirty);
        let passive_mode = Arc::clone(&self.passive_mode);
        let custom_idle_modes = Arc::clone(&self.custom_idle_modes);
        let authoritative_idle_resolution = Arc::clone(&self.authoritative_idle_resolution);
        let event_queue = Arc::clone(&self.event_queue);
        let hook_watcher = Arc::clone(&self.hook_watcher);

        let handle = thread::spawn(move || {
            log::info!("[Daybit Tracker] Windows activity tracking agent thread started with hybrid hook+polling.");

            let mut active_app: Option<String> = None;
            let mut active_title: Option<String> = None;
            let mut active_start_time = String::new();
            let mut active_start_instant: Option<Instant> = None;
            let mut active_duration_seconds: i64 = 0;
            let mut pending_retry_intervals: Vec<ActivityInterval> = Vec::new();
            let mut active_session_id: Option<String> = None;
            let mut last_persisted_aggregate_seconds: i64 = 0;
            let mut last_checkpoint_instant = Instant::now();
            let mut last_loop_instant = Instant::now();
            let mut last_loop_wall = Utc::now();

            let mut site_reader = conn_mutex.lock().ok().and_then(|conn| website_context::listen(&conn));
            let mut site = None;
            let mut last_fg_app: Option<String> = None;
            let mut last_fg_domain: Option<String> = None;
            let mut local_fg_switch_wall = Utc::now();

            let mut in_idle_state = false;
            let mut is_locked_state = false;
            let mut current_idle_context: Option<String> = None;
            let mut idle_start_time = String::new();
            let mut idle_duration_seconds: i64 = 0;
            let mut idle_threshold_at_start = 0;
            let mut idle_checkpoint = persistence::IdleCheckpoint::default();
            let mut last_resume_instant = Instant::now();
            let mut last_resume_wall = Utc::now();
            let mut post_resume_input_detected = false;
            let mut resume_last_input_tick = get_system_idle_state().map(|s| s.last_input_tick).unwrap_or(0);

            let mut current_user_id = "user_default".to_string();
            let mut current_device_id = "device_desktop_local".to_string();
            let mut current_detail_lvl = "basic".to_string();
            let mut tick_counter: u64 = 0;

            while is_running.load(Ordering::SeqCst) && !discard_in_flight.load(Ordering::SeqCst) {
                thread::sleep(Duration::from_millis(500));

                if !is_running.load(Ordering::SeqCst) || discard_in_flight.load(Ordering::SeqCst) {
                    break;
                }

                let now_inst = Instant::now();
                let now_wall = Utc::now();
                let (is_sleep, detected_gap_secs, detection_source) = evaluate_sleep_resume_gap(
                    last_loop_instant,
                    now_inst,
                    last_loop_wall,
                    now_wall,
                    crate::tracker::windows::check_and_clear_system_resumed(),
                );

                // Detect system sleep, hibernation, suspension, or execution stalls
                if is_sleep {
                    log::warn!(
                        "[Daybit Tracker] Sleep/resume gap of {:.2}s detected via {}. Finalizing pre-sleep activity at {}.",
                        detected_gap_secs,
                        detection_source,
                        last_loop_wall.to_rfc3339()
                    );

                    // 1. Finalize any active application session at the pre-sleep boundary (last_loop_wall)
                    if let Some(app) = active_app.take() {
                        let dur_sec = active_duration_seconds;
                        if dur_sec > 0 {
                            let delta = dur_sec.saturating_sub(last_persisted_aggregate_seconds);
                            if delta > 0 {
                                let (cycle_date, minute_slot, dst_phase) = {
                                    let (res_t, tz_s) = if let Ok(conn) = conn_mutex.lock() {
                                        let s = query_current_tracking_settings(&conn);
                                        match s {
                                            Some(cfg) => (cfg.cycle_reset_time, cfg.cycle_timezone),
                                            None => ("00:00".to_string(), "auto".to_string()),
                                        }
                                    } else {
                                        ("00:00".to_string(), "auto".to_string())
                                    };
                                    get_current_cycle_context(&res_t, &tz_s)
                                };

                                if let Ok(mut conn) = conn_mutex.lock() {
                                    let _ = persist_application_activity(&mut conn, ActivityInterval {
                                        session_id: active_session_id.take(),
                                        user_id: current_user_id.clone(),
                                        device_id: current_device_id.clone(),
                                        date: cycle_date,
                                        app_name: app,
                                        start_time: active_start_time.clone(),
                                        end_time: last_loop_wall.to_rfc3339(),
                                        duration_seconds: dur_sec,
                                        delta_seconds: Some(delta),
                                        window_title: active_title.take(),
                                        detail_level: current_detail_lvl.clone(),
                                        is_final: true,
                                        minute_slot: Some(minute_slot),
                                        dst_phase: Some(dst_phase),
                                    });
                                }
                            }
                        }
                        active_duration_seconds = 0;
                        active_start_instant = None;
                        last_persisted_aggregate_seconds = 0;
                        *current_app.lock().unwrap() = None;
                        *current_title.lock().unwrap() = None;
                    }

                    // 2. Finalize or reset idle state if currently idle
                    if in_idle_state {
                        if idle_duration_seconds > 0 {
                            let (cycle_date, _, _) = {
                                let (res_t, tz_s) = if let Ok(conn) = conn_mutex.lock() {
                                    let s = query_current_tracking_settings(&conn);
                                    match s {
                                        Some(cfg) => (cfg.cycle_reset_time, cfg.cycle_timezone),
                                        None => ("00:00".to_string(), "auto".to_string()),
                                    }
                                } else {
                                    ("00:00".to_string(), "auto".to_string())
                                };
                                get_current_cycle_context(&res_t, &tz_s)
                            };
                            if let Ok(mut conn) = conn_mutex.lock() {
                                let _ = idle_checkpoint.persist(&mut conn, IdleInterval {
                                    user_id: current_user_id.clone(),
                                    device_id: current_device_id.clone(),
                                    date: cycle_date,
                                    start_time: idle_start_time.clone(),
                                    end_time: last_loop_wall.with_nanosecond(0).unwrap_or(last_loop_wall).to_rfc3339(),
                                    duration_seconds: idle_duration_seconds,
                                    threshold_minutes: idle_threshold_at_start,
                                    detail_level: current_detail_lvl.clone(),
                                    context: current_idle_context.clone(),
                                });
                            }
                        }
                        in_idle_state = false;
                        is_locked_state = false;
                        current_idle_context = None;
                        idle_duration_seconds = 0;
                        is_idle.store(false, Ordering::SeqCst);
                    }

                    // 3. Discard stale events in queue
                    let stale_events = event_queue.drain();
                    if !stale_events.is_empty() {
                        log::info!("[Daybit Tracker] Discarded {} stale hook events across sleep gap.", stale_events.len());
                    }

                    // 4. Cleanly re-register foreground hook watcher for current desktop session
                    if let Ok(mut watcher_guard) = hook_watcher.lock() {
                        if let Some(mut old_hook) = watcher_guard.take() {
                            old_hook.stop();
                        }
                        *watcher_guard = Some(hook::ForegroundHookWatcher::start(Arc::clone(&event_queue)));
                        log::info!("[Daybit Tracker] Windows foreground hook watcher cleanly re-initialized after sleep/resume.");
                    }

                    // 5. Reset loop time tracking to current post-resume moment
                    last_loop_instant = Instant::now();
                    last_loop_wall = Utc::now();
                    last_checkpoint_instant = last_loop_instant;
                    last_resume_instant = last_loop_instant;
                    last_resume_wall = last_loop_wall;
                    site = None;
                    post_resume_input_detected = false;
                    resume_last_input_tick = get_system_idle_state().map(|s| s.last_input_tick).unwrap_or(0);
                    continue;
                }

                last_loop_instant = now_inst;
                last_loop_wall = Utc::now();

                tick_counter = tick_counter.wrapping_add(1);

                // 1. Fetch current settings from in-memory cache, refreshing only when dirty or periodically (every 60s)
                let should_reload = settings_dirty.load(Ordering::SeqCst)
                    || cached_settings.lock().unwrap().is_none()
                    || (tick_counter % 60 == 0);

                if should_reload {
                    if let Ok(conn) = conn_mutex.lock() {
                        if let Some(s) = query_current_tracking_settings(&conn) {
                            *cached_settings.lock().unwrap() = Some(s);
                            settings_dirty.store(false, Ordering::SeqCst);
                        }
                    }
                }

                let snapshot = cached_settings.lock().unwrap().clone().unwrap_or_else(|| {
                    TrackerSettingsSnapshot {
                        app_allowed: false,
                        idle_allowed: false,
                        detail_lvl: "basic".to_string(),
                        idle_threshold_sec: 300,
                        excluded_apps: Vec::new(),
                        user_id: "user_default".to_string(),
                        device_id: "device_desktop_local".to_string(),
                        cycle_reset_time: "00:00".to_string(),
                        cycle_timezone: "auto".to_string(),
                    }
                });

                let user_id = snapshot.user_id;
                let device_id = snapshot.device_id;
                let detail_lvl = snapshot.detail_lvl;
                let app_allowed = snapshot.app_allowed;
                let idle_allowed = snapshot.idle_allowed;
                let idle_threshold_sec = snapshot.idle_threshold_sec;
                let excluded_apps = snapshot.excluded_apps;
                let cycle_reset_time = snapshot.cycle_reset_time;
                let cycle_timezone = snapshot.cycle_timezone;

                current_user_id = user_id.clone();
                current_device_id = device_id.clone();
                current_detail_lvl = detail_lvl.clone();
                *detail_level.lock().unwrap() = detail_lvl.clone();

                let (cycle_date, minute_slot, dst_phase) =
                    get_current_cycle_context(&cycle_reset_time, &cycle_timezone);

                // Check paused state or tracking revoked
                let paused_global = is_paused.load(Ordering::SeqCst);

                // If global pause is active, finalize any active app session, reset idle state, and wait for next tick
                if paused_global {
                    if let Some(app) = active_app.take() {
                        let end_time = Utc::now().to_rfc3339();
                        let dur = active_start_instant.map(|i| i.elapsed().as_secs() as i64).unwrap_or(active_duration_seconds);
                        let delta = dur.saturating_sub(last_persisted_aggregate_seconds);
                        if let Ok(mut conn) = conn_mutex.lock() {
                            let _ = persist_application_activity(&mut conn, ActivityInterval {
                                session_id: active_session_id.take(),
                                user_id: user_id.clone(),
                                device_id: device_id.clone(),
                                date: cycle_date.clone(),
                                app_name: app,
                                start_time: active_start_time.clone(),
                                end_time,
                                duration_seconds: dur,
                                delta_seconds: Some(delta),
                                window_title: active_title.take(),
                                detail_level: detail_lvl.clone(),
                                is_final: true,
                                minute_slot: Some(minute_slot),
                                dst_phase: Some(dst_phase),
                            });
                        }
                        active_duration_seconds = 0;
                        active_start_instant = None;
                        last_persisted_aggregate_seconds = 0;
                        *current_app.lock().unwrap() = None;
                        *current_title.lock().unwrap() = None;
                    }
                    if in_idle_state && idle_allowed {
                        if let Ok(mut conn) = conn_mutex.lock() {
                            let end_time = now_wall.with_nanosecond(0).unwrap_or(now_wall).to_rfc3339();
                            let _ = idle_checkpoint.persist(&mut conn, IdleInterval {
                                user_id: user_id.clone(), device_id: device_id.clone(), date: cycle_date.clone(),
                                start_time: idle_start_time.clone(), duration_seconds: interval_seconds(&idle_start_time, &end_time),
                                end_time, threshold_minutes: idle_threshold_at_start, detail_level: detail_lvl.clone(),
                                context: current_idle_context.clone(),
                            });
                        }
                    }
                    local_fg_switch_wall = now_wall;
                    if in_idle_state {
                        in_idle_state = false;
                        idle_duration_seconds = 0;
                    }
                    let _ = event_queue.drain();
                    continue;
                }

                // If app tracking is revoked or disabled, finalize any active app session WITHOUT blocking idle detection (F-06 decoupling)
                if !app_allowed {
                    if let Some(app) = active_app.take() {
                        let end_time = Utc::now().to_rfc3339();
                        let dur = active_start_instant.map(|i| i.elapsed().as_secs() as i64).unwrap_or(active_duration_seconds);
                        let delta = dur.saturating_sub(last_persisted_aggregate_seconds);
                        if let Ok(mut conn) = conn_mutex.lock() {
                            let _ = persist_application_activity(&mut conn, ActivityInterval {
                                session_id: active_session_id.take(),
                                user_id: user_id.clone(),
                                device_id: device_id.clone(),
                                date: cycle_date.clone(),
                                app_name: app,
                                start_time: active_start_time.clone(),
                                end_time,
                                duration_seconds: dur,
                                delta_seconds: Some(delta),
                                window_title: active_title.take(),
                                detail_level: detail_lvl.clone(),
                                is_final: true,
                                minute_slot: Some(minute_slot),
                                dst_phase: Some(dst_phase),
                            });
                        }
                        active_duration_seconds = 0;
                        active_start_instant = None;
                        last_persisted_aggregate_seconds = 0;
                        *current_app.lock().unwrap() = None;
                        *current_title.lock().unwrap() = None;
                    }
                    let _ = event_queue.drain();
                }

                // 2. Query Windows System Idle & Lock Screen
                let idle_state = get_system_idle_state();
                let raw_idle_sec = idle_state.as_ref().map(|s| s.idle_seconds).unwrap_or(0);
                let current_input_tick = idle_state.as_ref().map(|s| s.last_input_tick).unwrap_or(0);

                if !post_resume_input_detected {
                    if current_input_tick != resume_last_input_tick {
                        post_resume_input_detected = true;
                    }
                }

                let idle_sec = if !post_resume_input_detected {
                    // Before the first user input after resume/startup, Win32 GetLastInputInfo reports the tick
                    // from before the sleep gap. To prevent phantom retroactive idle sessions reaching
                    // across the sleep boundary, clamp idle time to the actual elapsed awake time since resume.
                    let awake_since_resume = now_inst.saturating_duration_since(last_resume_instant).as_secs();
                    raw_idle_sec.min(awake_since_resume)
                } else {
                    raw_idle_sec
                };
                current_idle_seconds.store(idle_sec, Ordering::SeqCst);

                // Passive Activity Mode check with automatic expiry
                let is_passive_active = {
                    let mut guard = passive_mode.lock().unwrap();
                    if let Some(ref st) = *guard {
                        if let Ok(started) = chrono::DateTime::parse_from_rfc3339(&st.started_at) {
                            let elapsed_secs = (Utc::now() - started.with_timezone(&Utc)).num_seconds();
                            if elapsed_secs >= (st.max_duration_minutes as i64 * 60) {
                                *guard = None;
                                false
                            } else {
                                true
                            }
                        } else {
                            true
                        }
                    } else {
                        false
                    }
                };

                let fg_info = get_foreground_process();
                let is_locked = fg_info.as_ref().map(|f| f.is_locked_or_system).unwrap_or(false);

                let current_fg_app_name = fg_info.as_ref().map(|f| f.process_name.clone());
                website_context::receive(&mut site_reader, &mut site, current_fg_app_name.as_deref(), now_wall.timestamp_millis());
                let active_domain_opt = site.as_ref().and_then(|s| s.domain.as_ref())
                    .filter(|host| conn_mutex.lock().is_ok_and(|conn| crate::native_host::handler::website_context_allowed(&conn, host)))
                    .cloned();
                if current_fg_app_name != last_fg_app || active_domain_opt != last_fg_domain {
                    last_fg_app = current_fg_app_name.clone();
                    last_fg_domain = active_domain_opt.clone();
                    local_fg_switch_wall = now_wall;
                }

                let fg_app_name = current_fg_app_name.as_deref();
                let (effective_threshold_sec, resolution) = {
                    let modes = custom_idle_modes.lock().unwrap();
                    resolve_authoritative_idle_threshold(
                        fg_app_name,
                        active_domain_opt.as_deref(),
                        &modes,
                        idle_threshold_sec as u64,
                    )
                };
                {
                    let mut status = authoritative_idle_resolution.lock().unwrap();
                    if !status.same_rule(&resolution) {
                        local_fg_switch_wall = now_wall;
                    }
                    status.publish(resolution, now_wall);
                }

                // When passive mode is active, keyboard/mouse inactivity does NOT mark system idle.
                // Screen lock still pauses app tracking and marks idle to protect workstation security.
                let (is_system_idle, should_track_idle) = evaluate_idle(idle_sec, effective_threshold_sec, idle_allowed, is_passive_active, is_locked);

                // App tracking pause condition: system is idle OR screen is locked
                let should_pause_app = is_system_idle || is_locked;

                // Idle tracking condition: strictly requires idle_allowed consent (F-04)
                is_idle.store(should_track_idle, Ordering::SeqCst);

                let now_utc = Utc::now();
                let now_str = now_utc.with_nanosecond(0).unwrap_or(now_utc).to_rfc3339();

                if should_pause_app {
                    let computed_idle_start_dt = if !is_locked && is_system_idle && idle_sec > 0 {
                        let mut dt = now_utc - chrono::Duration::seconds(idle_sec as i64);
                        // Rule C: Safe threshold transition - if threshold changed recently, do not backdate idle before config change boundary
                        // Rule E: Foreground app/domain change - preserve inactivity continuity without retroactively backdating before switch boundary
                        dt = dt.max(local_fg_switch_wall);
                        if !post_resume_input_detected {
                            dt.max(last_resume_wall)
                        } else {
                            dt
                        }
                    } else {
                        now_utc
                    };
                    let computed_idle_start = computed_idle_start_dt
                        .with_nanosecond(0)
                        .unwrap_or(computed_idle_start_dt)
                        .to_rfc3339();

                    // Finalize active app tracking
                    if let Some(app) = active_app.take() {
                        let current_dur = active_start_instant.map(|i| i.elapsed().as_secs() as i64).unwrap_or(active_duration_seconds);
                        let true_active_seconds = if is_system_idle {
                            interval_seconds(&active_start_time, &computed_idle_start).min(current_dur)
                        } else { current_dur };
                        let app_end_time = if is_system_idle && true_active_seconds > 0 {
                            computed_idle_start.clone()
                        } else if is_system_idle && true_active_seconds == 0 {
                            active_start_time.clone()
                        } else {
                            now_str.clone()
                        };

                        if true_active_seconds > 0 || last_persisted_aggregate_seconds > 0 {
                            let delta = true_active_seconds - last_persisted_aggregate_seconds;
                            if let Ok(mut conn) = conn_mutex.lock() {
                                let _ = persist_application_activity(&mut conn, ActivityInterval {
                                    session_id: active_session_id.take(),
                                    user_id: user_id.clone(),
                                    device_id: device_id.clone(),
                                    date: cycle_date.clone(),
                                    app_name: app,
                                    start_time: active_start_time.clone(),
                                    end_time: app_end_time,
                                    duration_seconds: true_active_seconds,
                                    delta_seconds: Some(delta),
                                    window_title: active_title.take(),
                                    detail_level: detail_lvl.clone(),
                                    is_final: true,
                                    minute_slot: Some(minute_slot),
                                    dst_phase: Some(dst_phase),
                                });
                            }
                        }
                        active_duration_seconds = 0;
                        active_start_instant = None;
                        last_persisted_aggregate_seconds = 0;
                        *current_app.lock().unwrap() = None;
                        *current_title.lock().unwrap() = None;
                    }

                    // Only accumulate idle duration if idle tracking is allowed by user consent (F-04)
                    if should_track_idle {
                        if !in_idle_state {
                            in_idle_state = true;
                            idle_threshold_at_start = (effective_threshold_sec / 60) as i64;
                            is_locked_state = is_locked;
                            current_idle_context = if is_locked {
                                Some("Windows Lock".to_string())
                            } else {
                                Some("Away from desk".to_string())
                            };
                            idle_start_time = if is_locked { now_str.clone() } else { computed_idle_start };
                            idle_duration_seconds = interval_seconds(&idle_start_time, &now_str);
                            log::info!("[Daybit Tracker] ENTERED IDLE STATE: context={:?}, start={}, duration={}s, effective_thresh={}s",
                                current_idle_context, idle_start_time, idle_duration_seconds, effective_threshold_sec);
                        } else {
                            // Check for transition from awake idle to locked screen (Win + L)
                            if is_locked_state != is_locked || idle_threshold_at_start != (effective_threshold_sec / 60) as i64 {
                                // Finalize the preceding awake idle interval cleanly
                                idle_duration_seconds = interval_seconds(&idle_start_time, &now_str);
                                if idle_allowed && idle_duration_seconds > 0 {
                                    if let Ok(mut conn) = conn_mutex.lock() {
                                        let _ = idle_checkpoint.persist(&mut conn, IdleInterval {
                                            user_id: user_id.clone(),
                                            device_id: device_id.clone(),
                                            date: cycle_date.clone(),
                                            start_time: idle_start_time.clone(),
                                            end_time: now_str.clone(),
                                            duration_seconds: idle_duration_seconds,
                                            threshold_minutes: idle_threshold_at_start,
                                            detail_level: detail_lvl.clone(),
                                            context: current_idle_context.clone(),
                                        });
                                    }
                                }
                                is_locked_state = is_locked;
                                idle_threshold_at_start = (effective_threshold_sec / 60) as i64;
                                current_idle_context = Some(if is_locked { "Windows Lock" } else { "Away from desk" }.into());
                                idle_start_time = now_str.clone();
                            }
                        }
                        idle_duration_seconds = interval_seconds(&idle_start_time, &now_str);

                        // Periodic idle checkpoint every 10 seconds to SQLite so timeline and stats update in real time
                        if last_checkpoint_instant.elapsed() >= Duration::from_secs(10) {
                            if idle_allowed && idle_duration_seconds > 0 {
                                if let Ok(mut conn) = conn_mutex.lock() {
                                    let _ = idle_checkpoint.persist(&mut conn, IdleInterval {
                                        user_id: user_id.clone(),
                                        device_id: device_id.clone(),
                                        date: cycle_date.clone(),
                                        start_time: idle_start_time.clone(),
                                        end_time: now_str.clone(),
                                        duration_seconds: idle_duration_seconds,
                                        threshold_minutes: idle_threshold_at_start,
                                        detail_level: detail_lvl.clone(),
                                        context: current_idle_context.clone(),
                                    });
                                }
                            }
                            last_checkpoint_instant = Instant::now();
                        }
                    } else {
                        if in_idle_state {
                            in_idle_state = false;
                            is_locked_state = false;
                            current_idle_context = None;
                            idle_duration_seconds = 0;
                        }
                    }
                    let _ = event_queue.drain();
                    continue;
                }

                // User returned from idle / lock
                let returning_from_idle = in_idle_state;
                if in_idle_state {
                    local_fg_switch_wall = now_wall;
                    in_idle_state = false;
                    let idle_end = now_str.clone();
                    idle_duration_seconds = interval_seconds(&idle_start_time, &idle_end);
                    log::info!("[Daybit Tracker] EXITED IDLE STATE: duration={}s, start={}, end={}", idle_duration_seconds, idle_start_time, idle_end);
                    if idle_allowed && idle_duration_seconds > 0 {
                        if let Ok(mut conn) = conn_mutex.lock() {
                            let _ = idle_checkpoint.persist(&mut conn, IdleInterval {
                                user_id: user_id.clone(),
                                device_id: device_id.clone(),
                                date: cycle_date.clone(),
                                start_time: idle_start_time.clone(),
                                end_time: idle_end,
                                duration_seconds: idle_duration_seconds,
                                threshold_minutes: idle_threshold_at_start,
                                detail_level: detail_lvl.clone(),
                                context: current_idle_context.take(),
                            });
                        }
                    }
                    is_locked_state = false;
                    idle_duration_seconds = 0;
                }

                // If application tracking is not allowed (consent revoked or toggle off), do not inspect foreground window
                if !app_allowed {
                    continue;
                }

                // 3. Process Foreground Window: Hybrid Hook + Polling
                let mut finished_intervals: Vec<ActivityInterval> = Vec::new();
                let mut raw_events = event_queue.drain();
                if returning_from_idle { raw_events.retain(|event| event.wall_clock >= now_utc); }

                if !raw_events.is_empty() {
                    for raw_ev in raw_events {
                        let ev_proc_info = get_process_info_for_hwnd(raw_ev.hwnd);
                        if let Some(info) = ev_proc_info {
                            let proc_name = info.process_name.to_lowercase();
                            if proc_name == "lockapp.exe" || proc_name == "logonui.exe" {
                                continue;
                            }

                            // 1. Transient switcher guard (Alt+Tab HUD, Task View, modern shell flyouts)
                            if info.is_transient_switcher {
                                continue;
                            }

                            // 2. Desktop icon surface or taskbar guard: finalize active app and track Windows Desktop as Other Awake Time
                            if info.is_desktop_or_taskbar {
                                if let Some(old_app) = active_app.take() {
                                    if old_app != "Windows Desktop" {
                                        let dur_sec = active_start_instant
                                            .map(|i| raw_ev.instant.saturating_duration_since(i).as_secs() as i64)
                                            .unwrap_or(active_duration_seconds);
                                        let delta = dur_sec - last_persisted_aggregate_seconds;
                                        finished_intervals.push(ActivityInterval {
                                            session_id: active_session_id.take(),
                                            user_id: user_id.clone(),
                                            device_id: device_id.clone(),
                                            date: cycle_date.clone(),
                                            app_name: old_app,
                                            start_time: active_start_time.clone(),
                                            end_time: raw_ev.wall_clock.to_rfc3339(),
                                            duration_seconds: dur_sec,
                                            delta_seconds: Some(delta),
                                            window_title: active_title.take(),
                                            detail_level: detail_lvl.clone(),
                                            is_final: true,
                                            minute_slot: Some(minute_slot),
                                            dst_phase: Some(dst_phase),
                                        });
                                        active_duration_seconds = 0;
                                        active_start_instant = None;
                                        last_persisted_aggregate_seconds = 0;
                                        *current_app.lock().unwrap() = None;
                                        *current_title.lock().unwrap() = None;
                                    } else {
                                        active_app = Some(old_app);
                                    }
                                }
                                if active_app.is_none() {
                                    active_app = Some("Windows Desktop".to_string());
                                    active_start_instant = Some(raw_ev.instant);
                                    active_start_time = raw_ev.wall_clock.to_rfc3339();
                                    active_duration_seconds = 0;
                                    last_persisted_aggregate_seconds = 0;
                                    active_session_id = Some(format!("sess_{}", raw_ev.wall_clock.format("%Y%m%d%H%M%S%3f")));
                                    active_title = Some("Desktop".to_string());
                                    *current_app.lock().unwrap() = Some("Windows Desktop".to_string());
                                    *current_title.lock().unwrap() = Some("Desktop".to_string());
                                }
                                continue;
                            }

                            // 3. Fail-closed explorer guard: explorer.exe is ONLY tracked if it is a genuine folder window (CabinetWClass/ExploreWClass)
                            if proc_name == "explorer.exe" && !info.is_genuine_explorer {
                                continue;
                            }

                            let normalized_process_name = normalize_excluded_app_name(&proc_name);
                            let is_excluded = excluded_apps
                                .iter()
                                .any(|ex| normalize_excluded_app_name(ex) == normalized_process_name);

                            if is_excluded {
                                if let Some(app) = active_app.take() {
                                    let dur_sec = active_start_instant
                                        .map(|i| raw_ev.instant.saturating_duration_since(i).as_secs() as i64)
                                        .unwrap_or(active_duration_seconds);
                                    let delta = dur_sec - last_persisted_aggregate_seconds;
                                    finished_intervals.push(ActivityInterval {
                                        session_id: active_session_id.take(),
                                        user_id: user_id.clone(),
                                        device_id: device_id.clone(),
                                        date: cycle_date.clone(),
                                        app_name: app,
                                        start_time: active_start_time.clone(),
                                        end_time: raw_ev.wall_clock.to_rfc3339(),
                                        duration_seconds: dur_sec,
                                        delta_seconds: Some(delta),
                                        window_title: active_title.take(),
                                        detail_level: detail_lvl.clone(),
                                        is_final: true,
                                        minute_slot: Some(minute_slot),
                                        dst_phase: Some(dst_phase),
                                    });
                                    active_duration_seconds = 0;
                                    active_start_instant = None;
                                    last_persisted_aggregate_seconds = 0;
                                    *current_app.lock().unwrap() = None;
                                    *current_title.lock().unwrap() = None;
                                }
                                continue;
                            }

                            let private_title = resolve_private_window_title(&proc_name, info.raw_window_title.as_deref());
                            let is_same_app = active_app.as_deref() == Some(&proc_name);

                            if is_same_app {
                                // Coalesce same-application window transitions without session fragmentation
                                if private_title.is_some() {
                                    active_title = private_title.clone();
                                    *current_title.lock().unwrap() = private_title;
                                }
                                if let Some(inst) = active_start_instant {
                                    active_duration_seconds = raw_ev.instant.saturating_duration_since(inst).as_secs() as i64;
                                }
                            } else {
                                // Application switch detected: finalize previous session
                                if let Some(old_app) = active_app.take() {
                                    let dur_sec = active_start_instant
                                        .map(|i| raw_ev.instant.saturating_duration_since(i).as_secs() as i64)
                                        .unwrap_or(active_duration_seconds);
                                    let delta = dur_sec - last_persisted_aggregate_seconds;
                                    finished_intervals.push(ActivityInterval {
                                        session_id: active_session_id.take(),
                                        user_id: user_id.clone(),
                                        device_id: device_id.clone(),
                                        date: cycle_date.clone(),
                                        app_name: old_app,
                                        start_time: active_start_time.clone(),
                                        end_time: raw_ev.wall_clock.to_rfc3339(),
                                        duration_seconds: dur_sec,
                                        delta_seconds: Some(delta),
                                        window_title: active_title.take(),
                                        detail_level: detail_lvl.clone(),
                                        is_final: true,
                                        minute_slot: Some(minute_slot),
                                        dst_phase: Some(dst_phase),
                                    });
                                }

                                // Start new application session
                                let wall_iso = raw_ev.wall_clock.to_rfc3339();
                                active_app = Some(proc_name.clone());
                                active_title = private_title.clone();
                                active_start_time = wall_iso.clone();
                                active_start_instant = Some(raw_ev.instant);
                                active_duration_seconds = 0;
                                active_session_id = Some(format!(
                                    "sess_{}_{}",
                                    wall_iso.replace(['-', ':', 'T', 'Z', '.'], ""),
                                    proc_name.replace(['.', ' '], "_")
                                ));
                                last_persisted_aggregate_seconds = 0;
                                last_checkpoint_instant = raw_ev.instant;

                                *current_app.lock().unwrap() = Some(proc_name);
                                *current_title.lock().unwrap() = private_title;
                            }
                        }
                    }
                } else if let Some(fg) = fg_info {
                    // Fallback periodic reconciliation when no hook events in queue
                    let proc_name = fg.process_name.to_lowercase();
                    if proc_name == "lockapp.exe" || proc_name == "logonui.exe" {
                        continue;
                    }

                    // 1. Transient switcher guard
                    if fg.is_transient_switcher {
                        continue;
                    }

                    // 2. Desktop icon surface or taskbar guard: track Windows Desktop as Other Awake Time
                    if fg.is_desktop_or_taskbar {
                        if let Some(app) = active_app.take() {
                            if app != "Windows Desktop" {
                                let dur_sec = active_start_instant
                                    .map(|i| i.elapsed().as_secs() as i64)
                                    .unwrap_or(active_duration_seconds);
                                let delta = dur_sec.saturating_sub(last_persisted_aggregate_seconds);
                                finished_intervals.push(ActivityInterval {
                                    session_id: active_session_id.take(),
                                    user_id: user_id.clone(),
                                    device_id: device_id.clone(),
                                    date: cycle_date.clone(),
                                    app_name: app,
                                    start_time: active_start_time.clone(),
                                    end_time: Utc::now().to_rfc3339(),
                                    duration_seconds: dur_sec,
                                    delta_seconds: Some(delta),
                                    window_title: active_title.take(),
                                    detail_level: detail_lvl.clone(),
                                    is_final: true,
                                    minute_slot: Some(minute_slot),
                                    dst_phase: Some(dst_phase),
                                });
                                active_duration_seconds = 0;
                                active_start_instant = None;
                                last_persisted_aggregate_seconds = 0;
                                *current_app.lock().unwrap() = None;
                                *current_title.lock().unwrap() = None;
                            } else {
                                active_app = Some(app);
                            }
                        }
                        if active_app.is_none() {
                            let now = Utc::now();
                            active_app = Some("Windows Desktop".to_string());
                            active_start_instant = Some(Instant::now());
                            active_start_time = now.to_rfc3339();
                            active_duration_seconds = 0;
                            last_persisted_aggregate_seconds = 0;
                            active_session_id = Some(format!("sess_{}", now.format("%Y%m%d%H%M%S%3f")));
                            active_title = Some("Desktop".to_string());
                            *current_app.lock().unwrap() = Some("Windows Desktop".to_string());
                            *current_title.lock().unwrap() = Some("Desktop".to_string());
                        } else {
                            if let Some(inst) = active_start_instant {
                                active_duration_seconds = inst.elapsed().as_secs() as i64;
                            } else {
                                active_duration_seconds += 1;
                                active_start_instant = Some(Instant::now());
                            }
                            if last_checkpoint_instant.elapsed() >= Duration::from_secs(10) {
                                let confirmed_active = if is_passive_active {
                                    active_duration_seconds
                                } else {
                                    active_duration_seconds.saturating_sub(idle_sec as i64)
                                };
                                let delta = confirmed_active.saturating_sub(last_persisted_aggregate_seconds);
                                if delta > 0 {
                                    let checkpoint_end = if is_passive_active || idle_sec == 0 {
                                        Utc::now().to_rfc3339()
                                    } else {
                                        (Utc::now() - chrono::Duration::seconds(idle_sec as i64)).to_rfc3339()
                                    };
                                    if let Ok(mut conn) = conn_mutex.lock() {
                                        let _ = persist_application_activity(&mut conn, ActivityInterval {
                                            session_id: active_session_id.clone(),
                                            user_id: user_id.clone(),
                                            device_id: device_id.clone(),
                                            date: cycle_date.clone(),
                                            app_name: "Windows Desktop".to_string(),
                                            start_time: active_start_time.clone(),
                                            end_time: checkpoint_end,
                                            duration_seconds: confirmed_active,
                                            delta_seconds: Some(delta),
                                            window_title: active_title.clone(),
                                            detail_level: detail_lvl.clone(),
                                            is_final: false,
                                            minute_slot: Some(minute_slot),
                                            dst_phase: Some(dst_phase),
                                        });
                                        last_persisted_aggregate_seconds = confirmed_active;
                                        last_checkpoint_instant = Instant::now();
                                    }
                                }
                            }
                        }
                        continue;
                    }

                    // 3. Fail-closed explorer guard
                    if proc_name == "explorer.exe" && !fg.is_genuine_explorer {
                        continue;
                    }

                    let normalized_process_name = normalize_excluded_app_name(&proc_name);
                    let is_excluded = excluded_apps
                        .iter()
                        .any(|ex| normalize_excluded_app_name(ex) == normalized_process_name);

                    if is_excluded {
                        if let Some(app) = active_app.take() {
                            let dur_sec = active_start_instant
                                .map(|i| i.elapsed().as_secs() as i64)
                                .unwrap_or(active_duration_seconds);
                            let delta = dur_sec.saturating_sub(last_persisted_aggregate_seconds);
                            finished_intervals.push(ActivityInterval {
                                session_id: active_session_id.take(),
                                user_id: user_id.clone(),
                                device_id: device_id.clone(),
                                date: cycle_date.clone(),
                                app_name: app,
                                start_time: active_start_time.clone(),
                                end_time: Utc::now().to_rfc3339(),
                                duration_seconds: dur_sec,
                                delta_seconds: Some(delta),
                                window_title: active_title.take(),
                                detail_level: detail_lvl.clone(),
                                is_final: true,
                                minute_slot: Some(minute_slot),
                                dst_phase: Some(dst_phase),
                            });
                            active_duration_seconds = 0;
                            active_start_instant = None;
                            last_persisted_aggregate_seconds = 0;
                            *current_app.lock().unwrap() = None;
                            *current_title.lock().unwrap() = None;
                        }
                    } else {
                        let private_title = resolve_private_window_title(&proc_name, fg.raw_window_title.as_deref());
                        let is_same_app = active_app.as_deref() == Some(&proc_name);

                        if is_same_app {
                            if private_title.is_some() {
                                active_title = private_title.clone();
                                *current_title.lock().unwrap() = private_title;
                            }
                            if let Some(inst) = active_start_instant {
                                active_duration_seconds = inst.elapsed().as_secs() as i64;
                            } else {
                                active_duration_seconds += 1;
                                active_start_instant = Some(Instant::now());
                            }

                            // Periodic checkpoint every 10 seconds to protect against power loss (F-02)
                            if last_checkpoint_instant.elapsed() >= Duration::from_secs(10) {
                                let confirmed_active = if is_passive_active {
                                    active_duration_seconds
                                } else {
                                    active_duration_seconds.saturating_sub(idle_sec as i64)
                                };
                                let delta = confirmed_active.saturating_sub(last_persisted_aggregate_seconds);
                                if delta > 0 {
                                    let checkpoint_end = if is_passive_active || idle_sec == 0 {
                                        Utc::now().to_rfc3339()
                                    } else {
                                        (Utc::now() - chrono::Duration::seconds(idle_sec as i64)).to_rfc3339()
                                    };
                                    if let Ok(mut conn) = conn_mutex.lock() {
                                        match persist_application_activity(&mut conn, ActivityInterval {
                                            session_id: active_session_id.clone(),
                                            user_id: user_id.clone(),
                                            device_id: device_id.clone(),
                                            date: cycle_date.clone(),
                                            app_name: proc_name.clone(),
                                            start_time: active_start_time.clone(),
                                            end_time: checkpoint_end,
                                            duration_seconds: confirmed_active,
                                            delta_seconds: Some(delta),
                                            window_title: active_title.clone(),
                                            detail_level: detail_lvl.clone(),
                                            is_final: false,
                                            minute_slot: Some(minute_slot),
                                            dst_phase: Some(dst_phase),
                                        }) {
                                            Ok(()) => {
                                                last_persisted_aggregate_seconds = confirmed_active;
                                                last_checkpoint_instant = Instant::now();
                                                is_storage_exhausted.store(false, Ordering::SeqCst);
                                            }
                                            Err(err) => {
                                                log::error!("[Daybit Tracker] Periodic checkpoint write failed: {}", err);
                                                let err_lower = err.to_lowercase();
                                                if err_lower.contains("sqlite_full") || err_lower.contains("disk is full") || err_lower.contains("enospc") {
                                                    is_storage_exhausted.store(true, Ordering::SeqCst);
                                                    is_paused.store(true, Ordering::SeqCst);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        } else {
                            // Switch detected via fallback polling
                            if let Some(old_app) = active_app.take() {
                                let dur_sec = active_start_instant
                                    .map(|i| i.elapsed().as_secs() as i64)
                                    .unwrap_or(active_duration_seconds);
                                if dur_sec > 0 || active_duration_seconds > 0 || last_persisted_aggregate_seconds > 0 {
                                    let delta = dur_sec - last_persisted_aggregate_seconds;
                                    finished_intervals.push(ActivityInterval {
                                        session_id: active_session_id.take(),
                                        user_id: user_id.clone(),
                                        device_id: device_id.clone(),
                                        date: cycle_date.clone(),
                                        app_name: old_app,
                                        start_time: active_start_time.clone(),
                                        end_time: Utc::now().to_rfc3339(),
                                        duration_seconds: dur_sec,
                                        delta_seconds: Some(delta),
                                        window_title: active_title.take(),
                                        detail_level: detail_lvl.clone(),
                                        is_final: true,
                                        minute_slot: Some(minute_slot),
                                        dst_phase: Some(dst_phase),
                                    });
                                }
                            }

                            let wall_iso = Utc::now().to_rfc3339();
                            let now_inst = Instant::now();
                            active_app = Some(proc_name.clone());
                            active_title = private_title.clone();
                            active_start_time = wall_iso.clone();
                            active_start_instant = Some(now_inst);
                            active_duration_seconds = 0;
                            active_session_id = Some(format!(
                                "sess_{}_{}",
                                wall_iso.replace(['-', ':', 'T', 'Z', '.'], ""),
                                proc_name.replace(['.', ' '], "_")
                            ));
                            last_persisted_aggregate_seconds = 0;
                            last_checkpoint_instant = now_inst;

                            *current_app.lock().unwrap() = Some(proc_name);
                            *current_title.lock().unwrap() = private_title;
                        }
                    }
                } else if active_app.is_some() {
                    // Transient 0-HWND window transition (Alt-Tab, desktop click)
                    // Accumulate duration for current active app without interruption
                    if let Some(inst) = active_start_instant {
                        active_duration_seconds = inst.elapsed().as_secs() as i64;
                    } else {
                        active_duration_seconds += 1;
                    }
                }

                // Atomically commit batch of finished micro-sessions (and any buffered retries)
                if !finished_intervals.is_empty() {
                    pending_retry_intervals.extend(finished_intervals);
                    if pending_retry_intervals.len() > 500 {
                        let excess = pending_retry_intervals.len() - 500;
                        log::warn!(
                            "[Daybit Tracker] Retry buffer exceeded 500-interval cap; dropping {} oldest buffered intervals.",
                            excess
                        );
                        pending_retry_intervals.drain(0..excess);
                        dropped_retry_intervals.fetch_add(excess as u64, Ordering::SeqCst);
                    }
                    buffered_retry_intervals.store(pending_retry_intervals.len() as u64, Ordering::SeqCst);
                }
                if !pending_retry_intervals.is_empty() {
                    if let Ok(mut conn) = conn_mutex.lock() {
                        match persist_activity_intervals_batch(&mut conn, pending_retry_intervals.clone()) {
                            Ok(()) => {
                                pending_retry_intervals.clear();
                                buffered_retry_intervals.store(0, Ordering::SeqCst);
                                is_storage_exhausted.store(false, Ordering::SeqCst);
                                if let Ok(mut e) = last_persistence_error.lock() {
                                    *e = None;
                                }
                            }
                            Err(err) => {
                                log::error!("[Daybit Tracker] Batch interval write failed (buffered {} intervals): {}", pending_retry_intervals.len(), err);
                                if let Ok(mut e) = last_persistence_error.lock() {
                                    *e = Some(err.clone());
                                }
                                let err_lower = err.to_lowercase();
                                if err_lower.contains("sqlite_full") || err_lower.contains("disk is full") || err_lower.contains("enospc") {
                                    is_storage_exhausted.store(true, Ordering::SeqCst);
                                    is_paused.store(true, Ordering::SeqCst);
                                }
                            }
                        }
                    }
                }
            }

            // Clean shutdown: Check whether pending in-flight state should be discarded (e.g. during user data purge)
            if discard_in_flight.load(Ordering::SeqCst) {
                log::info!("[Daybit Tracker] In-flight tracking state safely discarded due to purge/discard signal.");
                pending_retry_intervals.clear();
                buffered_retry_intervals.store(0, Ordering::SeqCst);
                let _ = active_app.take();
                let _ = active_title.take();
                let _ = active_session_id.take();
            } else {
                if !pending_retry_intervals.is_empty() {
                    let mut flushed = false;
                    for attempt in 0..3 {
                        if let Ok(mut conn) = conn_mutex.try_lock() {
                            match persist_activity_intervals_batch(&mut conn, pending_retry_intervals.clone()) {
                                Ok(()) => {
                                    pending_retry_intervals.clear();
                                    buffered_retry_intervals.store(0, Ordering::SeqCst);
                                    if let Ok(mut e) = last_persistence_error.lock() {
                                        *e = None;
                                    }
                                    flushed = true;
                                }
                                Err(err) => {
                                    log::error!(
                                        "[Daybit Tracker] Clean shutdown flush failed for {} buffered intervals: {}",
                                        pending_retry_intervals.len(),
                                        err
                                    );
                                    if let Ok(mut e) = last_persistence_error.lock() {
                                        *e = Some(err);
                                    }
                                }
                            }
                            break;
                        } else if attempt < 2 {
                            thread::sleep(Duration::from_millis(15));
                        }
                    }
                    if !flushed && !pending_retry_intervals.is_empty() {
                        log::warn!(
                            "[Daybit Tracker] Clean shutdown exited with {} unflushed buffered intervals.",
                            pending_retry_intervals.len()
                        );
                    }
                }
                if in_idle_state && idle_duration_seconds > 0 {
                    let end_time = last_loop_wall.with_nanosecond(0).unwrap_or(last_loop_wall).to_rfc3339();
                    idle_duration_seconds = interval_seconds(&idle_start_time, &end_time);
                    let (cycle_date, _, _) = {
                        let (res_t, tz_s) = if let Ok(conn) = conn_mutex.lock() {
                            let s = query_current_tracking_settings(&conn);
                            match s {
                                Some(cfg) => (cfg.cycle_reset_time, cfg.cycle_timezone),
                                None => ("00:00".to_string(), "auto".to_string()),
                            }
                        } else {
                            ("00:00".to_string(), "auto".to_string())
                        };
                        get_current_cycle_context(&res_t, &tz_s)
                    };
                    if let Ok(mut conn) = conn_mutex.lock() {
                        let _ = idle_checkpoint.persist(&mut conn, IdleInterval {
                            user_id: current_user_id.clone(),
                            device_id: current_device_id.clone(),
                            date: cycle_date,
                            start_time: idle_start_time,
                            end_time,
                            duration_seconds: idle_duration_seconds,
                            threshold_minutes: idle_threshold_at_start,
                            detail_level: current_detail_lvl.clone(),
                            context: current_idle_context.take(),
                        });
                    }
                    log::info!("[Daybit Tracker] In-flight idle session persisted on clean shutdown: {}s", idle_duration_seconds);
                }

                if let Some(app) = active_app.take() {
                // Normal clean shutdown: Flush in-flight activity before thread terminates (F-02)
                let dur_sec = active_start_instant
                    .map(|i| i.elapsed().as_secs() as i64)
                    .unwrap_or(active_duration_seconds);
                if dur_sec > 0 {
                    let end_time = Utc::now().to_rfc3339();
                    let (cycle_date, minute_slot, dst_phase) = {
                        let (res_t, tz_s) = if let Ok(conn) = conn_mutex.lock() {
                            let s = query_current_tracking_settings(&conn);
                            match s {
                                Some(cfg) => (cfg.cycle_reset_time, cfg.cycle_timezone),
                                None => ("00:00".to_string(), "auto".to_string()),
                            }
                        } else {
                            ("00:00".to_string(), "auto".to_string())
                        };
                        get_current_cycle_context(&res_t, &tz_s)
                    };
                    let delta = dur_sec.saturating_sub(last_persisted_aggregate_seconds);
                    if let Ok(mut conn) = conn_mutex.lock() {
                        let _ = persist_application_activity(&mut conn, ActivityInterval {
                            session_id: active_session_id.take(),
                            user_id: current_user_id,
                            device_id: current_device_id,
                            date: cycle_date,
                            app_name: app,
                            start_time: active_start_time,
                            end_time,
                            duration_seconds: dur_sec,
                            delta_seconds: Some(delta),
                            window_title: active_title,
                            detail_level: current_detail_lvl,
                            is_final: true,
                            minute_slot: Some(minute_slot),
                            dst_phase: Some(dst_phase),
                        });
                    }
                }
            }
            }
            log::info!("[Daybit Tracker] Windows activity tracking agent thread shut down cleanly.");
        });

        *self.thread_handle.lock().unwrap() = Some(handle);
        Ok(())
    }

    pub fn stop(&self) {
        self.is_running.store(false, Ordering::SeqCst);
        let _ = self.power_handle.lock().unwrap().take();
        if let Some(mut hook) = self.hook_watcher.lock().unwrap().take() {
            hook.stop();
        }
        let mut handle_opt = self.thread_handle.lock().unwrap();
        if let Some(handle) = handle_opt.take() {
            let _ = handle.join();
        }
    }

    /// Halts tracking thread and joins it, ensuring all in-flight in-memory session
    /// state is discarded without persisting to SQLite. Guarantees no concurrent writes during purge.
    pub fn stop_and_discard(&self) {
        self.discard_in_flight.store(true, Ordering::SeqCst);
        self.is_running.store(false, Ordering::SeqCst);
        let _ = self.power_handle.lock().unwrap().take();
        if let Some(mut hook) = self.hook_watcher.lock().unwrap().take() {
            hook.stop();
        }
        let mut handle_opt = self.thread_handle.lock().unwrap();
        if let Some(handle) = handle_opt.take() {
            let _ = handle.join();
        }
        self.reset_in_memory_state();
    }

    pub fn pause(&self) {
        self.is_paused.store(true, Ordering::SeqCst);
    }

    pub fn resume(&self) {
        self.is_paused.store(false, Ordering::SeqCst);
    }

    pub fn reset_in_memory_state(&self) {
        *self.current_app.lock().unwrap() = None;
        *self.current_title.lock().unwrap() = None;
        self.current_idle_seconds.store(0, Ordering::SeqCst);
        self.is_idle.store(false, Ordering::SeqCst);
        self.is_storage_exhausted.store(false, Ordering::SeqCst);
        self.buffered_retry_intervals.store(0, Ordering::SeqCst);
        self.dropped_retry_intervals.store(0, Ordering::SeqCst);
        if let Ok(mut e) = self.last_persistence_error.lock() {
            *e = None;
        }
        self.discard_in_flight.store(false, Ordering::SeqCst);
    }

    pub fn get_status(&self, conn: &Connection) -> TrackerLiveStatus {
        let is_running = self.is_running.load(Ordering::SeqCst);
        let is_paused = self.is_paused.load(Ordering::SeqCst);
        let current_app = self.current_app.lock().unwrap().clone();
        let current_window_title = self.current_title.lock().unwrap().clone();
        let is_idle = self.is_idle.load(Ordering::SeqCst);
        let idle_seconds = self.current_idle_seconds.load(Ordering::SeqCst);
        let detail_level = self.detail_level.lock().unwrap().clone();

        let settings = query_current_tracking_settings(conn);
        let (reset_time, tz_str) = match settings {
            Some(ref s) => (s.cycle_reset_time.as_str(), s.cycle_timezone.as_str()),
            None => ("00:00", "auto"),
        };
        let (cycle_date, _, _) = get_current_cycle_context(reset_time, tz_str);

        let total_today_app_seconds: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(total_seconds), 0) FROM daily_app_aggregates WHERE date = ?1",
                [&cycle_date],
                |r| r.get(0),
            )
            .unwrap_or(0);

        let passive_mode = self.get_passive_mode();
        let effective_idle_resolution = self.authoritative_idle_resolution.lock().unwrap().clone();

        TrackerLiveStatus {
            is_running,
            is_paused,
            current_app,
            current_window_title,
            is_idle,
            idle_seconds,
            detail_level,
            total_today_app_seconds,
            is_storage_exhausted: self.is_storage_exhausted.load(Ordering::SeqCst),
            buffered_retry_intervals: self.buffered_retry_intervals.load(Ordering::SeqCst) as usize,
            dropped_retry_intervals: self.dropped_retry_intervals.load(Ordering::SeqCst),
            last_persistence_error: self.last_persistence_error.lock().unwrap().clone(),
            passive_mode,
            effective_idle_resolution,
        }
    }
}

fn query_current_tracking_settings(
    conn: &Connection,
) -> Option<TrackerSettingsSnapshot> {
    let sql = r#"
    SELECT app_consent, app_tracking_enabled, idle_consent, idle_detection_enabled,
           tracking_detail_level, idle_threshold_minutes, is_paused, pause_until,
           excluded_apps, user_id, device_id, cycle_reset_time, cycle_timezone
    FROM tracking_settings
    LIMIT 1
    "#;

    conn.query_row(sql, [], |row| {
        let app_consent: String = row.get(0)?;
        let app_enabled: i64 = row.get(1)?;
        let idle_consent: String = row.get(2)?;
        let idle_enabled: i64 = row.get(3)?;
        let detail_lvl: String = row.get(4)?;
        let idle_threshold_min: i64 = row.get(5)?;
        let is_paused: i64 = row.get(6)?;
        let pause_until: Option<String> = row.get(7)?;
        let excluded_str: String = row.get(8)?;
        let user_id: String = row.get(9)?;
        let device_id: String = row.get(10)?;
        let cycle_reset_time: String = row.get(11).unwrap_or_else(|_| "00:00".to_string());
        let cycle_timezone: String = row.get(12).unwrap_or_else(|_| "auto".to_string());

        let excluded_apps: Vec<String> = serde_json::from_str(&excluded_str).unwrap_or_default();

        let paused = is_paused != 0
            || pause_until
                .as_deref()
                .map(|p| !p.trim().is_empty() && p != "NULL" && p != "null")
                .unwrap_or(false);
        let app_allowed = app_consent == "granted" && app_enabled != 0 && !paused;
        let idle_allowed = idle_consent == "granted" && idle_enabled != 0 && !paused;

        Ok(TrackerSettingsSnapshot {
            app_allowed,
            idle_allowed,
            detail_lvl,
            idle_threshold_sec: idle_threshold_min * 60,
            excluded_apps,
            user_id,
            device_id,
            cycle_reset_time,
            cycle_timezone,
        })
    }).ok()
}

#[allow(dead_code)]
fn get_utc_now_string() -> String {
    let now = std::time::SystemTime::now();
    let duration = now.duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    let secs = duration.as_secs();

    // Simple UTC ISO formatting: YYYY-MM-DDTHH:MM:SSZ
    let days = secs / 86400;
    let day_secs = secs % 86400;
    let hours = day_secs / 3600;
    let minutes = (day_secs % 3600) / 60;
    let seconds = day_secs % 60;

    let (year, month, day) = days_to_ymd(days);
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", year, month, day, hours, minutes, seconds)
}

fn days_to_ymd(days: u64) -> (u64, u64, u64) {
    let z = days + 719468;
    let era = z / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (y, m, d)
}
