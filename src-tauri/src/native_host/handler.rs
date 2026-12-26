    use rusqlite::{params, Connection, TransactionBehavior};
use serde_json::{json, Value};

use super::protocol::HostError;

pub trait ForegroundChecker {
    fn is_browser_foreground(&self, browser_family: &str) -> bool;
}

pub struct SystemForegroundChecker;

impl ForegroundChecker for SystemForegroundChecker {
    fn is_browser_foreground(&self, browser_family: &str) -> bool {
        #[cfg(target_os = "windows")]
        {
            #[cfg(any(test, debug_assertions))]
            {
                if std::env::var("DAYBIT_DISABLE_FOREGROUND_CHECK")
                    .map(|v| v == "1")
                    .unwrap_or(false)
                {
                    return true;
                }
            }

            let expected_exe = match browser_family {
                "chrome" => "chrome.exe",
                "firefox" => "firefox.exe",
                "edge" => "msedge.exe",
                "brave" => "brave.exe",
                "opera" => "opera.exe",
                "vivaldi" => "vivaldi.exe",
                _ => return false,
            };

            if let Some(fg) = crate::tracker::windows::get_foreground_process() {
                fg.process_name.eq_ignore_ascii_case(expected_exe)
            } else {
                false
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            // Allow testing on non-Windows platforms
            let _ = browser_family;
            true
        }
    }
}

/// Reconciles website duration deltas when the reporting browser is not currently the instantaneous foreground window.
/// Authorizes legitimate blur and application-switch finalization events while ensuring background tabs or
/// time spent in unrelated applications (e.g. code.exe, spotify.exe) cannot be credited.
pub fn reconcile_foreground_interval(
    conn: &Connection,
    browser_family: &str,
    duration_delta_seconds: i64,
    start_time: Option<&str>,
    end_time: Option<&str>,
) -> bool {
    // 1. Delta duration bounds check: finalization or checkpoint deltas must be between 1 and 65 seconds
    if duration_delta_seconds <= 0 || duration_delta_seconds > 65 {
        return false;
    }

    // 2. Recency guard: interval must conclude within the last 35 seconds, and not in the distant future (> 5s)
    let now = chrono::Utc::now();
    let end_dt = match end_time.and_then(|et| chrono::DateTime::parse_from_rfc3339(et).ok()) {
        Some(dt) => dt.to_utc(),
        None => return false, // When browser is not foreground, unparseable/missing end_time cannot be authenticated
    };
    let age_seconds = (now - end_dt).num_seconds();
    if age_seconds < -5 || age_seconds > 35 {
        return false;
    }

    let expected_exes: &[&str] = match browser_family {
        "chrome" => &["chrome.exe", "chrome"],
        "firefox" => &["firefox.exe", "firefox"],
        "edge" => &["msedge.exe", "edge", "msedge"],
        "brave" => &["brave.exe", "brave"],
        "opera" => &["opera.exe", "opera"],
        "vivaldi" => &["vivaldi.exe", "vivaldi"],
        _ => return false,
    };

    // 3. Reconcile against authoritative tracker records in activity_sessions (Detailed mode).
    // Ensure no unrelated foreground application was actively tracking during the credited interval.
    let start_iso = match start_time.and_then(|st| chrono::DateTime::parse_from_rfc3339(st).ok()) {
        Some(dt) => dt.to_utc().to_rfc3339(),
        None => (end_dt - chrono::Duration::seconds(duration_delta_seconds)).to_rfc3339(),
    };
    let end_iso = end_dt.to_rfc3339();

    let placeholders = expected_exes.iter().map(|_| "?").collect::<Vec<_>>().join(",");
    let conflict_query = format!(
        "SELECT 1 FROM activity_sessions \
         WHERE LOWER(app_name) NOT IN ({}) \
           AND datetime(start_time) < datetime(?) \
           AND datetime(end_time) > datetime(?) \
           AND duration_seconds > 0 \
         LIMIT 1",
        placeholders
    );

    if let Ok(mut stmt) = conn.prepare(&conflict_query) {
        let mut query_params: Vec<&dyn rusqlite::ToSql> = Vec::new();
        for exe in expected_exes {
            query_params.push(exe as &dyn rusqlite::ToSql);
        }
        query_params.push(&end_iso as &dyn rusqlite::ToSql);
        query_params.push(&start_iso as &dyn rusqlite::ToSql);

        let has_conflicting_app: bool = stmt.query_row(query_params.as_slice(), |_| Ok(true)).unwrap_or(false);
        if has_conflicting_app {
            return false;
        }
    }

    true
}

pub struct MockForegroundChecker {
    pub is_foreground: bool,
}

impl ForegroundChecker for MockForegroundChecker {
    fn is_browser_foreground(&self, _browser_family: &str) -> bool {
        self.is_foreground
    }
}

pub fn normalize_browser_family(input: &str) -> Result<&'static str, String> {
    let lower = input.trim().to_lowercase();
    match lower.as_str() {
        "chrome" | "chrome.exe" => Ok("chrome"),
        "firefox" | "firefox.exe" => Ok("firefox"),
        "edge" | "msedge" | "msedge.exe" => Ok("edge"),
        "brave" | "brave.exe" => Ok("brave"),
        "opera" | "opera.exe" => Ok("opera"),
        "vivaldi" | "vivaldi.exe" => Ok("vivaldi"),
        _ => Err(format!(
            "Unsupported browser family '{}'. Must be chrome, firefox, edge, brave, opera, or vivaldi.",
            input
        )),
    }
}

#[derive(Debug)]
struct TrackingConsentSnapshot {
    website_consent: String,
    website_tracking_enabled: bool,
    youtube_consent: String,
    youtube_tracking_enabled: bool,
    is_paused: bool,
    excluded_domains: Vec<String>,
    cycle_reset_time: String,
    cycle_timezone: String,
}

fn query_consent_snapshot(conn: &Connection) -> Result<Option<TrackingConsentSnapshot>, HostError> {
    let sql = r#"
        SELECT website_consent, website_tracking_enabled, is_paused, pause_until,
               excluded_domains, cycle_reset_time, cycle_timezone
        FROM tracking_settings
        LIMIT 1
    "#;

    let res = conn.query_row(sql, [], |row| {
        let website_consent: String = row.get(0)?;
        let enabled_int: i64 = row.get(1)?;
        let paused_int: i64 = row.get(2)?;
        let pause_until: Option<String> = row.get(3)?;
        let excluded_str: String = row.get(4)?;
        let cycle_reset_time: String = row.get(5).unwrap_or_else(|_| "00:00".to_string());
        let cycle_timezone: String = row.get(6).unwrap_or_else(|_| "auto".to_string());

        let is_paused = paused_int != 0
            || pause_until
                .as_deref()
                .map(|p| !p.trim().is_empty() && p != "NULL" && p != "null")
                .unwrap_or(false);

        let excluded_domains: Vec<String> =
            serde_json::from_str(&excluded_str).unwrap_or_default();

        Ok((
            website_consent,
            enabled_int != 0,
            is_paused,
            excluded_domains,
            cycle_reset_time,
            cycle_timezone,
        ))
    });

    match res {
        Ok((website_consent, website_tracking_enabled, is_paused, excluded_domains, cycle_reset_time, cycle_timezone)) => {
            // Resilient query for Migration V7 YouTube consent columns (fail-closed to 'prompt', false)
            let (youtube_consent, youtube_tracking_enabled) = conn
                .query_row(
                    "SELECT youtube_consent, youtube_tracking_enabled FROM tracking_settings LIMIT 1",
                    [],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? != 0)),
                )
                .unwrap_or_else(|_| ("prompt".to_string(), false));

            Ok(Some(TrackingConsentSnapshot {
                website_consent,
                website_tracking_enabled,
                youtube_consent,
                youtube_tracking_enabled,
                is_paused,
                excluded_domains,
                cycle_reset_time,
                cycle_timezone,
            }))
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(HostError::DatabaseError(format!("Failed to query tracking settings: {}", e))),
    }
}

/// Core message processing logic for native messaging host.
/// Evaluates input payload through privacy and security boundary filters:
/// 1. Ping / health check handler.
/// 2. Payload domain & browser normalization and validation.
/// 3. Filter 4: Win32 Foreground process check (ACC-03).
/// 4. Filter 5: SQLite Consent & pause status check (ACC-02).
/// 5. Filter 6: Domain exclusion check.
/// 6. Authoritative Canonical Cycle Date Resolution (`get_current_cycle_context`).
/// 7. SQLite idempotent deduplication and upsert (ACC-01, ACC-04, ACC-06).
pub fn handle_host_message(
    msg: &Value,
    conn: &mut Connection,
    fg_checker: &dyn ForegroundChecker,
) -> Value {
    // 1. Check for ping / health probe / consent query / consent update
    if let Some(msg_type) = msg
        .get("type")
        .or_else(|| msg.get("action"))
        .and_then(|v| v.as_str())
    {
        if msg_type == "idle_site_rules" {
            let sites = msg["domain"].as_str().filter(|host| website_context_allowed(conn, host))
                .and_then(|root| {
                    let path = std::path::Path::new(conn.path()?).with_file_name("custom_idle_modes.json");
                    let modes: Vec<crate::tracker::CustomIdleModeSnapshot> = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
                    Some(modes.into_iter().filter(|m| m.is_enabled).flat_map(|m| m.resources)
                        .filter(|r| r.resource_type == "domain").map(|r| r.value.to_lowercase())
                        .filter(|s| s.ends_with(&format!(".{root}"))).collect::<Vec<_>>())
                }).unwrap_or_default();
            return json!({"sites": sites});
        }
        if msg_type == "idle_site_context" {
            let Ok(browser) = normalize_browser_family(msg["browserFamily"].as_str().unwrap_or("")) else {
                return json!({"status":"error"});
            };
            let now = chrono::Utc::now().timestamp_millis();
            let Some(at) = msg["at"].as_i64().filter(|v| (0..=75_000).contains(&now.saturating_sub(*v))) else {
                return json!({"status":"expired"});
            };
            let domain = msg["domain"].as_str().and_then(|d| crate::db::queries::validate_normalized_domain(d).ok())
                .filter(|d| fg_checker.is_browser_foreground(browser) && website_context_allowed(conn, d));
            crate::tracker::website_context::send(conn, crate::tracker::website_context::SiteObservation {
                browser: browser.to_owned(), domain, at,
            });
            return json!({"status":"ok"});
        }
        if msg_type == "ping" || msg_type == "get_status" || msg_type == "get_consent" {
            let snap = query_consent_snapshot(conn).ok().flatten();
            return json!({
                "status": "pong",
                "version": env!("CARGO_PKG_VERSION"),
                "host": "app.daybit.desktop",
                "databaseReady": true,
                "websiteConsent": snap.as_ref().map(|s| s.website_consent.as_str()).unwrap_or("prompt"),
                "websiteTrackingEnabled": snap.as_ref().map(|s| s.website_tracking_enabled).unwrap_or(false),
                "youtubeConsent": snap.as_ref().map(|s| s.youtube_consent.as_str()).unwrap_or("prompt"),
                "youtubeTrackingEnabled": snap.as_ref().map(|s| s.youtube_tracking_enabled).unwrap_or(false),
                "isPaused": snap.as_ref().map(|s| s.is_paused).unwrap_or(false),
                "excludedDomains": snap.as_ref().map(|s| &s.excluded_domains).cloned().unwrap_or_default(),
            });
        }

        if msg_type == "set_youtube_consent" {
            let raw_consent = msg.get("youtubeConsent").or_else(|| msg.get("consent")).and_then(|v| v.as_str());
            let enabled = msg.get("youtubeTrackingEnabled").or_else(|| msg.get("enabled")).and_then(|v| v.as_bool());

            let consent_val = match raw_consent {
                Some("granted") => "granted",
                Some("revoked") => "revoked",
                Some("denied") => "denied",
                Some("prompt") => "prompt",
                _ => {
                    return json!({
                        "status": "error",
                        "message": "Invalid YouTube consent value. Must be 'granted', 'revoked', 'denied', or 'prompt'."
                    });
                }
            };

            let enabled_int = if consent_val == "granted" {
                if enabled.unwrap_or(true) { 1 } else { 0 }
            } else {
                0
            };

            let current_now = chrono::Utc::now().to_rfc3339();
            let res = conn.execute(
                "UPDATE tracking_settings SET youtube_consent = ?1, youtube_tracking_enabled = ?2, updated_at = ?3",
                params![consent_val, enabled_int, current_now],
            );

            return match res {
                Ok(_) => json!({
                    "status": "consent_updated",
                    "youtubeConsent": consent_val,
                    "youtubeTrackingEnabled": enabled_int != 0
                }),
                Err(e) => json!({
                    "status": "error",
                    "message": format!("Failed to update SQLite YouTube consent settings: {}", e)
                }),
            };
        }

        if msg_type == "set_website_consent" || msg_type == "set_consent" {
            let raw_consent = msg.get("consent").or_else(|| msg.get("websiteConsent")).and_then(|v| v.as_str());
            let enabled = msg.get("enabled").or_else(|| msg.get("websiteTrackingEnabled")).and_then(|v| v.as_bool());

            let consent_val = match raw_consent {
                Some("granted") => "granted",
                Some("revoked") => "revoked",
                Some("prompt") => "prompt",
                _ => {
                    return json!({
                        "status": "error",
                        "message": "Invalid consent value. Must be 'granted', 'revoked', or 'prompt'."
                    });
                }
            };

            let enabled_int = if let Some(e) = enabled {
                if e { 1 } else { 0 }
            } else if consent_val == "granted" {
                1
            } else {
                0
            };

            let current_now = chrono::Utc::now().to_rfc3339();
            let res = conn.execute(
                "UPDATE tracking_settings SET website_consent = ?1, website_tracking_enabled = ?2, updated_at = ?3",
                params![consent_val, enabled_int, current_now],
            );

            return match res {
                Ok(_) => json!({
                    "status": "consent_updated",
                    "websiteConsent": consent_val,
                    "websiteTrackingEnabled": enabled_int != 0
                }),
                Err(e) => json!({
                    "status": "error",
                    "message": format!("Failed to update SQLite tracking settings: {}", e)
                })
            };
        }
    }

    // 2. Extract and validate domain
    let raw_domain = match msg.get("domain").and_then(|v| v.as_str()) {
        Some(d) if !d.trim().is_empty() => d,
        _ => {
            return json!({
                "status": "error",
                "message": "Missing or empty 'domain' field in request payload"
            });
        }
    };

    let normalized_domain = match crate::db::queries::validate_normalized_domain(raw_domain) {
        Ok(d) => d,
        Err(e) => {
            return json!({
                "status": "error",
                "message": format!("Invalid domain '{}': {}", raw_domain, e)
            });
        }
    };

    // 3. Extract and validate browser family
    let raw_browser = msg
        .get("browserFamily")
        .or_else(|| msg.get("browser_family"))
        .or_else(|| msg.get("browserApp"))
        .or_else(|| msg.get("browser_app"))
        .and_then(|v| v.as_str())
        .unwrap_or("chrome");

    let browser_family = match normalize_browser_family(raw_browser) {
        Ok(bf) => bf,
        Err(e) => {
            return json!({
                "status": "error",
                "message": e
            });
        }
    };

    let duration_delta_seconds = msg
        .get("duration_delta_seconds")
        .or_else(|| msg.get("duration_delta"))
        .or_else(|| msg.get("durationSeconds"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);

    // 4. Foreground Authorization:
    // If the browser is currently the active foreground window, authorize immediately.
    // If not currently foreground:
    //   - Qualitative presence observations (duration_delta_seconds <= 0) are strictly suppressed.
    //   - Website duration deltas (duration_delta_seconds > 0) are reconciled against interval recency and authoritative tracker history.
    let is_fg = fg_checker.is_browser_foreground(browser_family);
    if !is_fg {
        if duration_delta_seconds <= 0 {
            return json!({
                "status": "background_suppressed"
            });
        }

        let start_time_str = msg.get("start_time").or_else(|| msg.get("startTime")).and_then(|v| v.as_str());
        let end_time_str = msg.get("end_time").or_else(|| msg.get("endTime")).and_then(|v| v.as_str());

        if !reconcile_foreground_interval(conn, browser_family, duration_delta_seconds, start_time_str, end_time_str) {
            return json!({
                "status": "background_suppressed"
            });
        }
    }

    // 5. Filter 5: Preliminary fast-path SQLite Consent check (ACC-02)
    let snapshot = match query_consent_snapshot(conn) {
        Ok(Some(s)) => s,
        Ok(None) => {
            return json!({
                "status": "rejected_consent",
                "error": "Website tracking not consented (settings not initialized)"
            });
        }
        Err(e) => {
            return json!({
                "status": "error",
                "message": format!("Failed to read consent settings: {}", e)
            });
        }
    };

    if snapshot.website_consent != "granted" {
        return json!({
            "status": "rejected_consent",
            "error": "Website tracking consent is not granted"
        });
    }

    if !snapshot.website_tracking_enabled {
        return json!({
            "status": "rejected_consent",
            "error": "Website tracking is disabled in settings"
        });
    }

    if snapshot.is_paused {
        return json!({
            "status": "rejected_consent",
            "error": "Tracking is currently paused"
        });
    }

    // 6. Filter 6: Preliminary domain exclusion check
    if snapshot
        .excluded_domains
        .iter()
        .any(|d| d.eq_ignore_ascii_case(&normalized_domain))
    {
        return json!({
            "status": "excluded",
            "domain": normalized_domain
        });
    }

    // 7. Atomic Write Transaction & In-Transaction Consent Re-Verification (P1-01 fix)
    // Acquires an IMMEDIATE write transaction so observation recording serializes
    // strictly against any concurrent purge_all_user_data transaction.
    let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
        Ok(t) => t,
        Err(err) => {
            let err_str = err.to_string();
            if err_str.contains("busy") || err_str.contains("locked") {
                return json!({
                    "status": "busy_deferred",
                    "error": "SQLite lock contention exceeded 5000ms"
                });
            }
            return json!({
                "status": "error",
                "message": format!("Failed to acquire write transaction: {}", err)
            });
        }
    };

    // Re-verify consent and pause state inside the exclusive write transaction
    let tx_snapshot = match query_consent_snapshot(&tx) {
        Ok(Some(s)) => s,
        Ok(None) => {
            return json!({
                "status": "rejected_consent",
                "error": "Website tracking not consented (settings not initialized)"
            });
        }
        Err(e) => {
            return json!({
                "status": "error",
                "message": format!("Failed to read consent settings: {}", e)
            });
        }
    };

    if tx_snapshot.website_consent != "granted" {
        return json!({
            "status": "rejected_consent",
            "error": "Website tracking consent is not granted"
        });
    }

    if !tx_snapshot.website_tracking_enabled {
        return json!({
            "status": "rejected_consent",
            "error": "Website tracking is disabled in settings"
        });
    }

    if tx_snapshot.is_paused {
        return json!({
            "status": "rejected_consent",
            "error": "Tracking is currently paused"
        });
    }

    if tx_snapshot
        .excluded_domains
        .iter()
        .any(|d| d.eq_ignore_ascii_case(&normalized_domain))
    {
        return json!({
            "status": "excluded",
            "domain": normalized_domain
        });
    }

    // 8. Authoritative Canonical Cycle Date Resolution
    let (cycle_date, _, _) = crate::tracker::get_current_cycle_context(
        &tx_snapshot.cycle_reset_time,
        &tx_snapshot.cycle_timezone,
    );

    // 9. Duration Tracking Branch: If duration_delta_seconds > 0, record active dwell time
    if duration_delta_seconds > 0 {
        let session_id = msg.get("session_id").or_else(|| msg.get("sessionId")).and_then(|v| v.as_str());
        let start_time = msg.get("start_time").or_else(|| msg.get("startTime")).and_then(|v| v.as_str());
        let end_time = msg.get("end_time").or_else(|| msg.get("endTime")).and_then(|v| v.as_str());
        let detail_level = msg.get("detail_level").or_else(|| msg.get("detailLevel")).and_then(|v| v.as_str());
        let raw_url = msg.get("url").or_else(|| msg.get("canonical_url")).and_then(|v| v.as_str());
        let raw_video_id = msg.get("video_id").or_else(|| msg.get("videoId")).and_then(|v| v.as_str());
        let raw_playlist_id = msg.get("playlist_id").or_else(|| msg.get("playlistId")).and_then(|v| v.as_str());
        let raw_channel_id = msg.get("channel_id").or_else(|| msg.get("channelId")).and_then(|v| v.as_str());
        let raw_channel_handle = msg.get("channel_handle").or_else(|| msg.get("channelHandle")).and_then(|v| v.as_str());
        let is_youtube_domain = normalized_domain == "youtube.com"
            || normalized_domain == "youtu.be"
            || normalized_domain.ends_with(".youtube.com");
        // Strictly fail-closed privacy boundary in native host: suppress YouTube URL & IDs unless SQLite YouTube consent is granted
        let yt_permitted = is_youtube_domain && tx_snapshot.youtube_consent == "granted" && tx_snapshot.youtube_tracking_enabled;
        let url = if is_youtube_domain {
            if yt_permitted { raw_url } else { None }
        } else {
            raw_url
        };
        let (video_id, playlist_id, channel_id, channel_handle) = if yt_permitted {
            (raw_video_id, raw_playlist_id, raw_channel_id, raw_channel_handle)
        } else {
            (None, None, None, None)
        };

        let resolved_channel_for_storage = channel_handle
            .map(|h| h.trim())
            .filter(|h| !h.is_empty())
            .or_else(|| channel_id.map(|c| c.trim()).filter(|c| !c.is_empty()));

        let record = |date: &str, seconds: i64, start: Option<&str>, end: Option<&str>| {
            crate::db::queries::record_website_duration_delta_with_youtube_and_handle(
                &tx, date, browser_family, &normalized_domain, seconds, session_id, start, end,
                detail_level, None, url, video_id, playlist_id, resolved_channel_for_storage, channel_id,
            )
        };
        let config = crate::tracker::cycle::CycleConfig {
            reset_time: tx_snapshot.cycle_reset_time.clone(),
            timezone: tx_snapshot.cycle_timezone.clone(),
            ..Default::default()
        };
        let outcome = (|| -> Result<Value, String> {
            let (Some(start), Some(end)) = (start_time, end_time) else {
                return record(&cycle_date, duration_delta_seconds, start_time, end_time);
            };
            let parse = |v: &str| chrono::DateTime::parse_from_rfc3339(v).map_err(|_| "Invalid website interval".to_string());
            let start_dt = parse(start)?;
            let end_dt = parse(end)?;
            let span_ms = (end_dt - start_dt).num_milliseconds();
            if span_ms <= 0 || span_ms > 65_000 || (duration_delta_seconds - (span_ms + 500) / 1000).abs() > 1 {
                return Err("Website interval does not match its duration".to_string());
            }
            let slices = crate::tracker::cycle::partition_interval_across_cycles(start, end, &config)?;
            if slices.len() == 1 {
                return record(&slices[0].cycle_date, duration_delta_seconds, Some(start), Some(end));
            }
            let mut assigned = 0;
            let mut written = 0;
            let mut result = Value::Null;
            for (i, slice) in slices.iter().enumerate() {
                let cumulative = if i + 1 == slices.len() { duration_delta_seconds } else {
                    let elapsed = (parse(&slice.end_utc)? - start_dt).num_milliseconds();
                    (duration_delta_seconds * elapsed + span_ms / 2) / span_ms
                };
                let seconds = cumulative - assigned;
                assigned = cumulative;
                if seconds == 0 { continue; }
                result = record(&slice.cycle_date, seconds, Some(&slice.start_utc), Some(&slice.end_utc))?;
                match result["status"].as_str() {
                    Some("recorded") => written += seconds,
                    Some("already_recorded") => {}
                    // A split checkpoint is atomic. Roll back both cycle writes and retry on new foreground evidence.
                    _ => return Err("Insufficient foreground coverage for split checkpoint".to_string()),
                }
            }
            result["requestedDelta"] = json!(duration_delta_seconds);
            result["recordedDelta"] = json!(written);
            result["status"] = json!(if written == 0 { "already_recorded" } else { "recorded" });
            Ok(result)
        })();
        match outcome {
            Ok(res_val) => {
                if let Err(e) = tx.commit() {
                    let err_str = e.to_string();
                    if err_str.contains("busy") || err_str.contains("locked") {
                        return json!({
                            "status": "busy_deferred",
                            "recordedDelta": 0,
                            "requestedDelta": duration_delta_seconds,
                            "error": "SQLite lock contention exceeded 5000ms"
                        });
                    }
                    return json!({
                        "status": "error",
                        "recordedDelta": 0,
                        "requestedDelta": duration_delta_seconds,
                        "message": format!("Failed to commit observation transaction: {}", e)
                    });
                }
                return res_val;
            }
            Err(err) if err.contains("busy") || err.contains("locked") => {
                return json!({
                    "status": "busy_deferred",
                    "recordedDelta": 0,
                    "requestedDelta": duration_delta_seconds,
                    "error": "SQLite lock contention exceeded 5000ms"
                });
            }
            Err(err) => {
                return json!({
                    "status": "error",
                    "recordedDelta": 0,
                    "requestedDelta": duration_delta_seconds,
                    "message": format!("Failed to record website duration: {}", err)
                });
            }
        }
    }

    // 10. Presence-Only Branch (Legacy / Initial Navigation Observation): Check if already recorded (idempotence)
    let already_exists: bool = tx
        .query_row(
            "SELECT 1 FROM daily_domain_observations WHERE cycle_date = ?1 AND browser_family = ?2 AND domain = ?3",
            params![cycle_date, browser_family, normalized_domain],
            |_| Ok(true),
        )
        .unwrap_or(false);

    if already_exists {
        return json!({
            "status": "already_recorded",
            "cycleDate": cycle_date,
            "browserFamily": browser_family,
            "domain": normalized_domain
        });
    }

    // 11. SQLite Upsert via Migration 004 schema contract inside the transaction
    match crate::db::queries::upsert_daily_domain_observation(
        &tx,
        &cycle_date,
        browser_family,
        &normalized_domain,
        None,
    ) {
        Ok(_) => {
            if let Err(e) = tx.commit() {
                let err_str = e.to_string();
                if err_str.contains("busy") || err_str.contains("locked") {
                    return json!({
                        "status": "busy_deferred",
                        "error": "SQLite lock contention exceeded 5000ms"
                    });
                }
                return json!({
                    "status": "error",
                    "message": format!("Failed to commit observation transaction: {}", e)
                });
            }
            json!({
                "status": "recorded",
                "cycleDate": cycle_date,
                "browserFamily": browser_family,
                "domain": normalized_domain
            })
        }
        Err(err) if err.contains("busy") || err.contains("locked") => json!({
            "status": "busy_deferred",
            "error": "SQLite lock contention exceeded 5000ms"
        }),
        Err(err) => json!({
            "status": "error",
            "message": format!("Failed to record observation: {}", err)
        }),
    }
}

pub fn website_context_allowed(conn: &Connection, domain: &str) -> bool {
    query_consent_snapshot(conn).ok().flatten().is_some_and(|s| {
        s.website_consent == "granted" && s.website_tracking_enabled && !s.is_paused &&
            !s.excluded_domains.iter().any(|d| domain.eq_ignore_ascii_case(d) ||
                domain.ends_with(&format!(".{}", d.to_lowercase())))
    })
}

/// Authoritative backend domain observation writer.
/// Enforces foreground checks, consent verification, pause checks, domain exclusions,
/// and rejects forged/mismatched cycle dates.
pub fn record_domain_observation_authorized(
    conn: &mut Connection,
    browser_family: &str,
    domain: &str,
    caller_cycle_date: Option<&str>,
    fg_checker: &dyn ForegroundChecker,
) -> Result<Value, String> {
    // 1. If caller attempts to supply a forged cycle date, validate it beforehand against authoritative context
    if let Some(caller_date) = caller_cycle_date {
        let trimmed = caller_date.trim();
        if !trimmed.is_empty() {
            if let Ok(Some(s)) = query_consent_snapshot(conn) {
                let (auth_date, _, _) = crate::tracker::get_current_cycle_context(
                    &s.cycle_reset_time,
                    &s.cycle_timezone,
                );
                if trimmed != auth_date {
                    return Err(format!(
                        "Forged cycle date rejected: caller provided '{}' but authoritative backend cycle date is '{}'",
                        trimmed, auth_date
                    ));
                }
            }
        }
    }

    // 2. Dispatch through the authoritative handler
    let msg = json!({
        "browserFamily": browser_family,
        "domain": domain,
    });

    let res = handle_host_message(&msg, conn, fg_checker);
    let status = res.get("status").and_then(|v| v.as_str()).unwrap_or("error");

    match status {
        "recorded" | "already_recorded" => Ok(res),
        "background_suppressed" => {
            Err("Observation write rejected: browser application is not in the foreground".to_string())
        }
        "rejected_consent" => {
            let err_msg = res
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("Website tracking consent not granted or currently paused");
            Err(format!("Observation write rejected: {}", err_msg))
        }
        "excluded" => {
            Err(format!("Observation write rejected: domain '{}' is excluded in settings", domain))
        }
        _ => {
            let err_msg = res
                .get("message")
                .or_else(|| res.get("error"))
                .and_then(|v| v.as_str())
                .unwrap_or("Failed to record domain observation");
            Err(format!("Observation write failed: {}", err_msg))
        }
    }
}
