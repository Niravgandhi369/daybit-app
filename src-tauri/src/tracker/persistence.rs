use rusqlite::{params, Connection, OptionalExtension};
use serde_json::json;
use crate::db::sync::{enqueue_change, EnqueueChangeInput};

#[derive(Clone)]
pub struct ActivityInterval {
    pub session_id: Option<String>,
    pub user_id: String,
    pub device_id: String,
    pub date: String,
    pub app_name: String,
    pub start_time: String,
    pub end_time: String,
    pub duration_seconds: i64,
    pub delta_seconds: Option<i64>,
    pub window_title: Option<String>,
    pub detail_level: String, // "basic" | "detailed"
    pub is_final: bool,
    pub minute_slot: Option<i32>,
    pub dst_phase: Option<u8>,
}

impl ActivityInterval {
    pub fn simple(
        user_id: String,
        device_id: String,
        date: String,
        app_name: String,
        start_time: String,
        end_time: String,
        duration_seconds: i64,
        window_title: Option<String>,
        detail_level: String,
    ) -> Self {
        Self {
            session_id: None,
            user_id,
            device_id,
            date,
            app_name,
            start_time,
            end_time,
            duration_seconds,
            delta_seconds: None,
            window_title,
            detail_level,
            is_final: true,
            minute_slot: None,
            dst_phase: None,
        }
    }
}

pub struct IdleInterval {
    pub user_id: String,
    pub device_id: String,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    pub duration_seconds: i64,
    pub threshold_minutes: i64,
    pub detail_level: String,
    pub context: Option<String>,
}

pub fn is_cloud_sync_enabled(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT cloud_sync_enabled FROM tracking_settings LIMIT 1",
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|v| v != 0)
    .unwrap_or(false)
}

fn default_app_classification(app_lower: &str) -> (String, String) {
    match app_lower {
        "code.exe" | "devenv.exe" | "idea64.exe" | "cursor.exe" | "zed.exe"
        | "pycharm64.exe" | "webstorm64.exe" | "clion64.exe" | "sublime_text.exe"
        | "windowsterminal.exe" | "powershell.exe" | "pwsh.exe" | "cmd.exe" => {
            ("Productive".to_string(), "Development".to_string())
        }
        "figma.exe" | "blender.exe" | "photoshop.exe" | "illustrator.exe" | "canva.exe" => {
            ("Productive".to_string(), "Design".to_string())
        }
        "slack.exe" | "teams.exe" | "ms-teams.exe" | "discord.exe" | "zoom.exe" => {
            ("Neutral".to_string(), "Communication".to_string())
        }
        "spotify.exe" => ("Neutral".to_string(), "Media".to_string()),
        "chrome.exe" | "msedge.exe" | "firefox.exe" | "brave.exe" => {
            ("Neutral".to_string(), "Browsing".to_string())
        }
        "windows desktop" | "desktop" => {
            ("Neutral".to_string(), "System".to_string())
        }
        _ => ("Neutral".to_string(), "Other".to_string()),
    }
}

pub fn classify_application_at(conn: &Connection, app_name: &str, at_ms: i64) -> (String, String) {
    let app_lower = app_name.to_lowercase();
    if let Some(rules) = crate::db::queries::load_effective_rules_at(conn, at_ms) {
        if let Some(matched) = rules
            .into_iter()
            .filter(|r| r.target_type == "app" && r.match_pattern.to_lowercase() == app_lower)
            .min_by(|a, b| a.priority.cmp(&b.priority).then_with(|| a.rule_id.cmp(&b.rule_id)))
        {
            return (matched.classification, matched.category);
        }
        return default_app_classification(&app_lower);
    }
    classify_application(conn, app_name)
}

pub fn classify_application(conn: &Connection, app_name: &str) -> (String, String) {
    let app_lower = app_name.to_lowercase();

    // 1. Query user classification rules ordered by priority ASC
    let stmt = conn
        .prepare(
            "SELECT classification, category FROM classification_rules
             WHERE target_type = 'app' AND is_enabled = 1 AND LOWER(match_pattern) = ?1
             ORDER BY priority ASC LIMIT 1"
        )
        .ok();

    if let Some(mut s) = stmt {
        let rule_result = s.query_row(params![app_lower], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        });
        if let Ok(res) = rule_result {
            return res;
        }
    }

    // 2. Built-in defaults for common development and design tools
    default_app_classification(&app_lower)
}

pub fn normalize_db_classification(c: &str) -> &'static str {
    match c {
        "Productive" => "Productive",
        "Unproductive" => "Unproductive",
        "Neutral" => "Neutral",
        "Undefined" => "Undefined",
        "Study" => "Productive",
        "Ambiguous" => "Neutral",
        _ => "Neutral",
    }
}

pub fn persist_activity_intervals_batch(
    conn: &mut Connection,
    intervals: Vec<ActivityInterval>,
) -> Result<(), String> {
    if intervals.is_empty() {
        return Ok(());
    }

    // Wrap all batch operations in a single atomic SQLite transaction (F-03)
    let tx = conn.transaction().map_err(|e| format!("Failed to begin transaction: {}", e))?;

    let is_sync = is_cloud_sync_enabled(&tx);
    let sync_status = if is_sync { "pending_sync" } else { "local_only" };

    for interval in intervals {
        if interval.duration_seconds < 0 {
            continue;
        }

        let delta = interval.delta_seconds.unwrap_or(interval.duration_seconds);
        if delta == 0 && !interval.is_final {
            continue;
        }

        let (raw_classification, category) = classify_application(&tx, &interval.app_name);
        let classification = normalize_db_classification(&raw_classification);

        let session_id = interval.session_id.unwrap_or_else(|| {
            format!("sess_{}", &interval.start_time.replace(['-', ':', 'T', 'Z', '.'], ""))
        });

        if interval.detail_level == "detailed" {
            let seg_pattern = format!("{}_seg%", session_id);
            let latest_seg: Option<(String, String, i64, String, String)> = tx
                .query_row(
                    "SELECT id, end_time, duration_seconds, classification, category
                     FROM activity_sessions
                     WHERE id = ?1 OR id LIKE ?2
                     ORDER BY end_time DESC, id DESC
                     LIMIT 1",
                    params![session_id, seg_pattern],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .ok();

            let window_start = match &latest_seg {
                Some((_, prev_end, ..)) if prev_end <= &interval.end_time => prev_end.clone(),
                _ => interval.start_time.clone(),
            };
            let alloc_secs = if latest_seg.is_some() { delta } else { interval.duration_seconds };

            #[derive(Clone)]
            struct AppSplitSeg {
                start_iso: String,
                end_iso: String,
                duration_seconds: i64,
                classification: &'static str,
                category: String,
            }

            let mut app_segments: Vec<AppSplitSeg> = Vec::new();
            if alloc_secs > 0 {
                if let (Some(st_ms), Some(et_ms)) = (
                    crate::db::queries::parse_utc_ms(&window_start),
                    crate::db::queries::parse_utc_ms(&interval.end_time),
                ) {
                    if et_ms > st_ms {
                        let bounds = crate::db::queries::collect_rule_boundaries_in_interval(&tx, st_ms, et_ms);
                        let sec_alloc = crate::db::queries::allocate_segment_seconds(&bounds, alloc_secs);
                        for (i, dur_sec) in sec_alloc.into_iter().enumerate() {
                            if dur_sec <= 0 {
                                continue;
                            }
                            let sub_st_ms = bounds[i];
                            let sub_et_ms = bounds[i + 1];
                            let (r_cls, r_cat) = classify_application_at(&tx, &interval.app_name, sub_st_ms);
                            let n_cls = normalize_db_classification(&r_cls);
                            if let Some(last) = app_segments.last_mut() {
                                if last.classification == n_cls && last.category == r_cat {
                                    last.end_iso = crate::db::queries::format_utc_ms(sub_et_ms);
                                    last.duration_seconds += dur_sec;
                                    continue;
                                }
                            }
                            app_segments.push(AppSplitSeg {
                                start_iso: crate::db::queries::format_utc_ms(sub_st_ms),
                                end_iso: crate::db::queries::format_utc_ms(sub_et_ms),
                                duration_seconds: dur_sec,
                                classification: n_cls,
                                category: r_cat,
                            });
                        }
                    }
                }
            }

            if app_segments.is_empty() {
                app_segments.push(AppSplitSeg {
                    start_iso: window_start,
                    end_iso: interval.end_time.clone(),
                    duration_seconds: alloc_secs,
                    classification,
                    category: category.clone(),
                });
            }

            let sql = r#"
            INSERT INTO activity_sessions (
                id, user_id, device_id, source, source_type,
                app_name, start_time, end_time, duration_seconds,
                detail_level, window_title, classification, category,
                sync_status, version, created_at, updated_at
            ) VALUES (?1, ?2, ?3, 'desktop_agent', 'app', ?4, ?5, ?6, ?7, 'detailed', ?8, ?9, ?10, ?11, 1, ?12, ?12)
            ON CONFLICT(id) DO UPDATE SET
                end_time = excluded.end_time,
                duration_seconds = excluded.duration_seconds,
                window_title = excluded.window_title,
                updated_at = excluded.updated_at
            "#;

            let mut cur_latest = latest_seg;
            for seg in app_segments {
                let (target_id, target_start, target_dur) = match &cur_latest {
                    Some((prev_id, _prev_end, prev_dur, prev_cls, prev_cat))
                        if prev_cls == seg.classification && prev_cat == &seg.category =>
                    {
                        let prev_start: String = tx
                            .query_row(
                                "SELECT start_time FROM activity_sessions WHERE id = ?1",
                                params![prev_id],
                                |r| r.get(0),
                            )
                            .unwrap_or_else(|_| seg.start_iso.clone());
                        (prev_id.clone(), prev_start, prev_dur + seg.duration_seconds)
                    }
                    Some(_) => {
                        let seg_count: i64 = tx
                            .query_row(
                                "SELECT COUNT(*) FROM activity_sessions WHERE id = ?1 OR id LIKE ?2",
                                params![session_id, seg_pattern],
                                |r| r.get(0),
                            )
                            .unwrap_or(1);
                        (format!("{}_seg{}", session_id, seg_count), seg.start_iso.clone(), seg.duration_seconds)
                    }
                    None => (session_id.clone(), seg.start_iso.clone(), seg.duration_seconds),
                };

                tx.execute(
                    sql,
                    params![
                        target_id, interval.user_id, interval.device_id, interval.app_name,
                        target_start, seg.end_iso, target_dur,
                        interval.window_title, seg.classification, seg.category, sync_status, seg.end_iso
                    ],
                ).map_err(|e| format!("Failed to persist activity session: {}", e))?;

                cur_latest = Some((
                    target_id.clone(),
                    seg.end_iso.clone(),
                    target_dur,
                    seg.classification.to_string(),
                    seg.category.clone(),
                ));

                if interval.is_final && is_sync {
                    let sync_input = EnqueueChangeInput {
                        entity: "activity_sessions".to_string(),
                        entity_id: target_id.clone(),
                        operation: "create".to_string(),
                        user_id: interval.user_id.clone(),
                        device_id: interval.device_id.clone(),
                        version: 1,
                        payload: json!({
                            "id": target_id,
                            "userId": interval.user_id,
                            "deviceId": interval.device_id,
                            "appName": interval.app_name,
                            "startTime": target_start,
                            "endTime": seg.end_iso,
                            "durationSeconds": target_dur,
                            "detailLevel": "detailed",
                            "classification": seg.classification,
                            "category": seg.category,
                            "windowTitle": interval.window_title,
                        }),
                        max_retries: Some(5),
                    };
                    enqueue_change(&tx, sync_input).map_err(|e| format!("Failed to enqueue activity session sync: {}", e))?;
                }
            }
        }

        // D-11: Basic Mode Ephemeral Discrete Minute Delta Accumulator
        if interval.detail_level == "basic" && delta != 0 {
            if let (Some(ms), Some(dp)) = (interval.minute_slot, interval.dst_phase) {
                let delta_sql = r#"
                INSERT INTO active_cycle_deltas (
                    user_id, cycle_date, minute_slot, dst_phase, app_name, duration_seconds
                ) VALUES (?1, ?2, ?3, ?4, ?5, MAX(0, ?6))
                ON CONFLICT(user_id, cycle_date, minute_slot, dst_phase, app_name) DO UPDATE SET
                    duration_seconds = MAX(0, duration_seconds + ?6)
                "#;
                tx.execute(
                    delta_sql,
                    params![interval.user_id, interval.date, ms, dp, interval.app_name, delta],
                ).map_err(|e| format!("Failed to record active cycle delta: {}", e))?;

                // Atomically purge deltas from sealed prior cycles (D-11 Risk 3 mitigation)
                let _ = tx.execute(
                    "DELETE FROM active_cycle_deltas WHERE user_id = ?1 AND cycle_date < ?2",
                    params![interval.user_id, interval.date],
                );
            }
        }

        // Both Basic & Detailed Modes maintain daily app aggregates with reliable version-aware sync queue entries (F-01)
        if delta != 0 {
            let agg_id = format!("agg_app_{}_{}_{}", interval.user_id, interval.date, interval.app_name);
            let sql = r#"
            INSERT INTO daily_app_aggregates (
                id, user_id, device_id, date, app_name, category, classification,
                total_seconds, sync_status, version, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, MAX(0, ?8), ?9, 1, ?10, ?10)
            ON CONFLICT(user_id, device_id, date, app_name) DO UPDATE SET
                total_seconds = MAX(0, total_seconds + ?8),
                updated_at = excluded.updated_at,
                sync_status = ?9,
                version = version + 1
            RETURNING id, version, total_seconds
            "#;

            let (actual_id, actual_version, actual_total_seconds): (String, i64, i64) = {
                let mut stmt = tx.prepare(sql).map_err(|e| format!("Failed to prepare daily app aggregate statement: {}", e))?;
                stmt.query_row(
                    params![
                        agg_id, interval.user_id, interval.device_id, interval.date,
                        interval.app_name, category, classification, delta, sync_status,
                        interval.end_time
                    ],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                ).map_err(|e| format!("Failed to update daily app aggregate: {}", e))?
            };

            if is_sync {
                let sync_input = EnqueueChangeInput {
                    entity: "daily_app_aggregates".to_string(),
                    entity_id: actual_id.clone(),
                    operation: "update".to_string(),
                    user_id: interval.user_id.clone(),
                    device_id: interval.device_id.clone(),
                    version: actual_version, // Version-aware idempotency key: entity:id:op:version
                    payload: json!({
                        "id": actual_id,
                        "userId": interval.user_id,
                        "deviceId": interval.device_id,
                        "date": interval.date,
                        "appName": interval.app_name,
                        "category": category,
                        "classification": classification,
                        "totalSeconds": actual_total_seconds,
                        "version": actual_version,
                        "updatedAt": interval.end_time,
                    }),
                    max_retries: Some(5),
                };
                enqueue_change(&tx, sync_input).map_err(|e| format!("Failed to enqueue daily app aggregate sync: {}", e))?;
            }
        }
    }

    tx.commit().map_err(|e| format!("Failed to commit activity transaction: {}", e))?;
    Ok(())
}

pub fn persist_application_activity(
    conn: &mut Connection,
    interval: ActivityInterval,
) -> Result<(), String> {
    persist_activity_intervals_batch(conn, vec![interval])
}

#[derive(Default)]
pub(super) struct IdleCheckpoint {
    start: String,
    committed_seconds: i64,
}

impl IdleCheckpoint {
    pub(super) fn persist(&mut self, conn: &mut Connection, mut interval: IdleInterval) -> Result<(), String> {
        let total = interval.duration_seconds;
        let start = interval.start_time.clone();
        if interval.detail_level != "detailed" && self.start == start {
            interval.duration_seconds = (total - self.committed_seconds).max(0);
        }
        persist_idle_activity(conn, interval)?;
        self.start = start;
        self.committed_seconds = total;
        Ok(())
    }
}

pub fn persist_idle_activity(
    conn: &mut Connection,
    interval: IdleInterval,
) -> Result<(), String> {
    if interval.duration_seconds <= 0 {
        return Ok(());
    }

    // Wrap logically related operations in atomic SQLite transaction (F-03)
    let tx = conn.transaction().map_err(|e| format!("Failed to begin transaction: {}", e))?;

    let is_sync = is_cloud_sync_enabled(&tx);
    let sync_status = if is_sync { "pending_sync" } else { "local_only" };
    let mut delta_idle_seconds = interval.duration_seconds;

    if interval.detail_level == "detailed" {
        // Detailed Mode: Persist exact IdleSession
        let idle_id = format!("idle_{}", &interval.start_time.replace(['-', ':', 'T', 'Z', '.'], ""));

        // Check if an existing Auto-detected idle session covers, overlaps, or shares this start time
        // Preserves distinct manual or classified idle records (status != 'Auto-detected') from being merged
        let existing_match: Option<(String, String, String, i64, String, Option<String>)> = {
            let mut stmt = tx.prepare(
                "SELECT id, start_time, end_time, duration_seconds, status, context FROM idle_sessions
                 WHERE user_id = ?1 AND status = 'Auto-detected' AND device_id = ?5 AND context IS ?6 AND threshold_minutes = ?7
                   AND (
                     id = ?2
                     OR (start_time < ?4 AND end_time > ?3)
                   )
                 ORDER BY start_time ASC LIMIT 1"
            ).map_err(|e| format!("Failed to prepare idle match statement: {}", e))?;

            stmt.query_row(
                params![interval.user_id, idle_id, interval.start_time, interval.end_time, interval.device_id, interval.context.as_deref().unwrap_or("Away from desk"), interval.threshold_minutes],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            ).optional().map_err(|e| format!("Failed to query existing idle match: {}", e))?
        };

        if let Some((exist_id, exist_start, exist_end, exist_dur, _exist_status, exist_context)) = existing_match {
            let t_exist_start = chrono::DateTime::parse_from_rfc3339(&exist_start)
                .ok().map(|dt| dt.timestamp()).unwrap_or(0);
            let t_exist_end = chrono::DateTime::parse_from_rfc3339(&exist_end)
                .ok().map(|dt| dt.timestamp()).unwrap_or(0);
            let t_in_start = chrono::DateTime::parse_from_rfc3339(&interval.start_time)
                .ok().map(|dt| dt.timestamp()).unwrap_or(0);
            let t_in_end = chrono::DateTime::parse_from_rfc3339(&interval.end_time)
                .ok().map(|dt| dt.timestamp()).unwrap_or(0);

            // Determine merged boundaries, strictly preventing extension across sleep suspension gaps
            let (merged_start, merged_end, merged_dur) = if (t_in_start - t_exist_start).abs() <= 5 {
                // Same input cessation event
                if t_in_end <= t_exist_end {
                    // Incoming is a full subset duplicate
                    delta_idle_seconds = 0;
                    (exist_start.clone(), exist_end.clone(), exist_dur)
                } else {
                    let gap = t_in_end - t_exist_end;
                    if gap <= 10 || interval.start_time == exist_start {
                        // Subsecond / timer tick jitter: extend safely, bounded by wall-clock interval
                        let wall_span = (t_in_end - t_exist_start).max(1);
                        let new_dur = (exist_dur + gap).min(wall_span).max(interval.duration_seconds);
                        let delta = new_dur.saturating_sub(exist_dur);
                        delta_idle_seconds = delta;
                        (exist_start.clone(), interval.end_time.clone(), new_dur)
                    } else {
                        // The existing session was already finalized at exist_end (e.g. before sleep / suspension).
                        // Extending across this gap (> 10s) would falsely absorb sleep into idle time!
                        // Preserve the finalized awake idle duration.
                        delta_idle_seconds = 0;
                        (exist_start.clone(), exist_end.clone(), exist_dur)
                    }
                }
            } else if t_in_start < t_exist_start && t_in_end >= t_exist_start {
                // Incoming started earlier
                let prepended_secs = t_exist_start - t_in_start;
                let end_gap = t_in_end - t_exist_end;
                let (final_end, added_end_secs) = if end_gap > 10 {
                    (exist_end.clone(), 0) // sleep boundary safeguard
                } else if end_gap > 0 {
                    (interval.end_time.clone(), end_gap)
                } else {
                    (exist_end.clone(), 0)
                };
                let new_dur = exist_dur + prepended_secs + added_end_secs;
                delta_idle_seconds = new_dur.saturating_sub(exist_dur);
                (interval.start_time.clone(), final_end, new_dur)
            } else if t_in_start >= t_exist_start && t_in_start <= t_exist_end {
                // Incoming started inside existing
                if t_in_end <= t_exist_end {
                    delta_idle_seconds = 0;
                    (exist_start.clone(), exist_end.clone(), exist_dur)
                } else {
                    let end_gap = t_in_end - t_exist_end;
                    if end_gap <= 10 {
                        let new_dur = exist_dur + end_gap;
                        delta_idle_seconds = end_gap;
                        (exist_start.clone(), interval.end_time.clone(), new_dur)
                    } else {
                        // Sleep gap boundary: do not extend across suspension
                        delta_idle_seconds = 0;
                        (exist_start.clone(), exist_end.clone(), exist_dur)
                    }
                }
            } else {
                delta_idle_seconds = 0;
                (exist_start.clone(), exist_end.clone(), exist_dur)
            };

            let is_lock_session = interval.context.as_deref().map(|c| c.to_lowercase().contains("lock")).unwrap_or(false);
            let merged_context = if is_lock_session {
                interval.context.clone()
            } else {
                exist_context.or(interval.context.clone())
            };

            if delta_idle_seconds > 0 || merged_start != exist_start || merged_end != exist_end {
                let update_sql = r#"
                UPDATE idle_sessions SET
                    start_time = ?1,
                    end_time = ?2,
                    duration_seconds = ?3,
                    context = COALESCE(?4, context),
                    updated_at = ?5,
                    sync_status = ?6
                WHERE id = ?7
                "#;
                tx.execute(
                    update_sql,
                    params![merged_start, merged_end, merged_dur, merged_context, interval.end_time, sync_status, exist_id],
                ).map_err(|e| format!("Failed to update existing idle session: {}", e))?;

                if is_sync && delta_idle_seconds > 0 {
                    let sync_input = EnqueueChangeInput {
                        entity: "idle_sessions".to_string(),
                        entity_id: exist_id.clone(),
                        operation: "update".to_string(),
                        user_id: interval.user_id.clone(),
                        device_id: interval.device_id.clone(),
                        version: 2,
                        payload: json!({
                            "id": exist_id,
                            "userId": interval.user_id,
                            "deviceId": interval.device_id,
                            "startTime": merged_start,
                            "endTime": merged_end,
                            "durationSeconds": merged_dur,
                            "thresholdMinutes": interval.threshold_minutes,
                            "status": "Auto-detected",
                            "context": merged_context,
                            "version": 2,
                            "updatedAt": interval.end_time,
                        }),
                        max_retries: Some(5),
                    };
                    enqueue_change(&tx, sync_input).map_err(|e| format!("Failed to enqueue idle session sync: {}", e))?;
                }
            }
        } else {
            // New distinct idle session
            let default_context = "Away from desk".to_string();
            let resolved_context = interval.context.clone().unwrap_or(default_context);

            let sql = r#"
            INSERT INTO idle_sessions (
                id, user_id, device_id, start_time, end_time, duration_seconds,
                threshold_minutes, status, context, sync_status, version, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'Auto-detected', ?8, ?9, 1, ?10, ?10)
            ON CONFLICT(id) DO UPDATE SET
                end_time = excluded.end_time,
                duration_seconds = excluded.duration_seconds,
                context = COALESCE(excluded.context, idle_sessions.context),
                updated_at = excluded.updated_at
                WHERE idle_sessions.status = 'Auto-detected'
            "#;

            tx.execute(
                sql,
                params![
                    idle_id, interval.user_id, interval.device_id, interval.start_time,
                    interval.end_time, interval.duration_seconds, interval.threshold_minutes,
                    resolved_context, sync_status, interval.end_time
                ],
            ).map_err(|e| format!("Failed to persist idle session: {}", e))?;

            if is_sync {
                let sync_input = EnqueueChangeInput {
                    entity: "idle_sessions".to_string(),
                    entity_id: idle_id.clone(),
                    operation: "create".to_string(),
                    user_id: interval.user_id.clone(),
                    device_id: interval.device_id.clone(),
                    version: 1,
                    payload: json!({
                        "id": idle_id,
                        "userId": interval.user_id,
                        "deviceId": interval.device_id,
                        "startTime": interval.start_time,
                        "endTime": interval.end_time,
                        "durationSeconds": interval.duration_seconds,
                        "thresholdMinutes": interval.threshold_minutes,
                        "status": "Auto-detected",
                        "context": resolved_context,
                        "version": 1,
                        "updatedAt": interval.end_time,
                    }),
                    max_retries: Some(5),
                };
                enqueue_change(&tx, sync_input).map_err(|e| format!("Failed to enqueue idle session sync: {}", e))?;
            }
        }
    }

    // Both Basic & Detailed Modes maintain daily idle aggregates with reliable version-aware sync queue entries (F-01)
    // Invariant: Exclude Sleep Time (including Windows Lock) from daily idle aggregates (F-01)
    let is_sleep_or_lock = interval.context.as_deref().map(|c| {
        let lower = c.to_lowercase();
        lower.contains("lock") || lower.contains("sleep")
    }).unwrap_or(false);

    if delta_idle_seconds > 0 && !is_sleep_or_lock {
        let agg_id = format!("agg_idle_{}_{}", interval.user_id, interval.date);
        let sql = r#"
        INSERT INTO daily_idle_aggregates (
            id, user_id, device_id, date, total_idle_seconds, threshold_minutes,
            sync_status, version, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?8)
        ON CONFLICT(user_id, device_id, date) DO UPDATE SET
            total_idle_seconds = total_idle_seconds + excluded.total_idle_seconds,
            updated_at = excluded.updated_at,
            sync_status = ?7,
            version = version + 1
        RETURNING id, version, total_idle_seconds
        "#;

        let (actual_id, actual_version, actual_total_idle_seconds): (String, i64, i64) = {
            let mut stmt = tx.prepare(sql).map_err(|e| format!("Failed to prepare daily idle aggregate statement: {}", e))?;
            stmt.query_row(
                params![
                    agg_id, interval.user_id, interval.device_id, interval.date,
                    delta_idle_seconds, interval.threshold_minutes, sync_status, interval.end_time
                ],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            ).map_err(|e| format!("Failed to update daily idle aggregate: {}", e))?
        };

        if is_sync {
            let sync_input = EnqueueChangeInput {
                entity: "daily_idle_aggregates".to_string(),
                entity_id: actual_id.clone(),
                operation: "update".to_string(),
                user_id: interval.user_id.clone(),
                device_id: interval.device_id.clone(),
                version: actual_version, // Version-aware idempotency key: entity:id:op:version
                payload: json!({
                    "id": actual_id,
                    "userId": interval.user_id,
                    "deviceId": interval.device_id,
                    "date": interval.date,
                    "totalIdleSeconds": actual_total_idle_seconds,
                    "thresholdMinutes": interval.threshold_minutes,
                    "version": actual_version,
                    "updatedAt": interval.end_time,
                }),
                max_retries: Some(5),
            };
            enqueue_change(&tx, sync_input).map_err(|e| format!("Failed to enqueue daily idle aggregate sync: {}", e))?;
        }
    }

    tx.commit().map_err(|e| format!("Failed to commit idle transaction: {}", e))?;
    Ok(())
}

/// Recovers any in-flight un-enqueued sessions from previous abrupt termination (F-02 crash recovery)
pub fn recover_in_flight_sessions(conn: &mut Connection) -> Result<i64, String> {
    if !is_cloud_sync_enabled(conn) {
        return Ok(0);
    }

    let sql = r#"
    SELECT id, user_id, device_id, app_name, start_time, end_time, duration_seconds,
           detail_level, classification, category, window_title
    FROM activity_sessions
    WHERE sync_status = 'pending_sync'
      AND id NOT IN (SELECT entity_id FROM sync_queue WHERE entity = 'activity_sessions')
    "#;

    let orphaned: Vec<(String, String, String, String, String, String, i64, String, String, String, Option<String>)> = {
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        stmt.query_map([], |row| {
            Ok((
                row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?,
                row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?,
                row.get(8)?, row.get(9)?, row.get(10)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect()
    };

    let count = orphaned.len();
    if count > 0 {
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        for s in orphaned {
            let sync_input = EnqueueChangeInput {
                entity: "activity_sessions".to_string(),
                entity_id: s.0.clone(),
                operation: "create".to_string(),
                user_id: s.1.clone(),
                device_id: s.2.clone(),
                version: 1,
                payload: json!({
                    "id": s.0,
                    "userId": s.1,
                    "deviceId": s.2,
                    "appName": s.3,
                    "startTime": s.4,
                    "endTime": s.5,
                    "durationSeconds": s.6,
                    "detailLevel": s.7,
                    "classification": s.8,
                    "category": s.9,
                    "windowTitle": s.10,
                }),
                max_retries: Some(5),
            };
            let _ = enqueue_change(&tx, sync_input);
        }
        tx.commit().map_err(|e| e.to_string())?;
    }

    Ok(count as i64)
}
