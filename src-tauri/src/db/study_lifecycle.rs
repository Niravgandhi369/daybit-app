use chrono::{DateTime, Duration, NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{Map, Value};

use crate::tracker::cycle::{
    get_cycle_bounds, get_cycle_date, parse_reset_time, resolve_effective_timezone, CycleBounds,
    CycleConfig, WeekStartDay,
};

fn parse_week_start_day(raw: &str) -> WeekStartDay {
    if raw.eq_ignore_ascii_case("sunday") {
        WeekStartDay::Sunday
    } else {
        WeekStartDay::Monday
    }
}

#[derive(Debug, Clone)]
struct ExistingStudyRow {
    source: String,
    origin_type: Option<String>,
    status: Option<String>,
    start_time: String,
    end_time: String,
    cycle_date: Option<String>,
    cycle_config_snapshot: Option<String>,
    is_historically_locked: bool,
    correction_deadline_utc: Option<String>,
    deleted_at: Option<String>,
}

fn read_str_field(obj: &Map<String, Value>, camel: &str, snake: &str) -> Option<String> {
    obj.get(camel)
        .or_else(|| obj.get(snake))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

fn read_bool_field(obj: &Map<String, Value>, camel: &str, snake: &str) -> Option<bool> {
    obj.get(camel).or_else(|| obj.get(snake)).and_then(|v| {
        if let Some(b) = v.as_bool() {
            Some(b)
        } else if let Some(n) = v.as_i64() {
            Some(n != 0)
        } else {
            None
        }
    })
}

fn parse_utc(ts: &str) -> Result<DateTime<Utc>, String> {
    DateTime::parse_from_rfc3339(ts)
        .map(|dt| dt.with_timezone(&Utc))
        .map_err(|e| format!("Invalid RFC3339 timestamp '{}': {}", ts, e))
}

fn load_active_cycle_config(conn: &Connection) -> CycleConfig {
    let row = conn
        .query_row(
            "SELECT cycle_reset_time, cycle_timezone, week_start_day FROM tracking_settings LIMIT 1",
            [],
            |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .optional()
        .ok()
        .flatten();

    if let Some((rt, tz, wsd)) = row {
        CycleConfig {
            reset_time: rt.unwrap_or_else(|| "00:00".to_string()),
            timezone: tz.unwrap_or_else(|| "auto".to_string()),
            week_start_day: parse_week_start_day(wsd.as_deref().unwrap_or("monday")),
        }
    } else {
        CycleConfig {
            reset_time: "00:00".to_string(),
            timezone: "auto".to_string(),
            week_start_day: WeekStartDay::Monday,
        }
    }
}

fn load_cycle_config_for_timestamp(conn: &Connection, ts: &str) -> CycleConfig {
    let row = conn
        .query_row(
            "SELECT reset_time, timezone, week_start_day FROM cycle_configurations WHERE effective_timestamp <= ?1 ORDER BY configuration_version DESC LIMIT 1",
            params![ts],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)),
        )
        .optional()
        .ok()
        .flatten();

    if let Some((reset_time, timezone, week_start_day)) = row {
        CycleConfig {
            reset_time,
            timezone,
            week_start_day: parse_week_start_day(&week_start_day),
        }
    } else {
        load_active_cycle_config(conn)
    }
}

fn resolve_cycle_bounds_for_timestamp(
    conn: &Connection,
    ts: &str,
    snapshot_json: Option<&str>,
) -> Result<CycleBounds, String> {
    if let Some(raw) = snapshot_json {
        if let Ok(val) = serde_json::from_str::<Value>(raw) {
            if let (Some(cycle_date), Some(start_utc), Some(end_utc)) = (
                val.get("cycleDate").and_then(|v| v.as_str()),
                val.get("startUtc").and_then(|v| v.as_str()),
                val.get("endUtc").and_then(|v| v.as_str()),
            ) {
                let start_dt = parse_utc(start_utc)?;
                let end_dt = parse_utc(end_utc)?;
                return Ok(CycleBounds {
                    cycle_date: cycle_date.to_string(),
                    start_utc: start_utc.to_string(),
                    end_utc: end_utc.to_string(),
                    start_epoch_ms: start_dt.timestamp_millis(),
                    end_epoch_ms: end_dt.timestamp_millis(),
                });
            }
        }
    }

    let dt = parse_utc(ts)?;
    let cfg = load_cycle_config_for_timestamp(conn, ts);
    let (tz, _) = resolve_effective_timezone(Some(&cfg.timezone));
    let (rh, rm, _) = parse_reset_time(&cfg.reset_time);
    let cycle_date = get_cycle_date(dt, &tz, rh, rm);
    get_cycle_bounds(&cycle_date, &cfg)
}

fn resolve_following_cycle_end_ms(
    conn: &Connection,
    cycle_date: &str,
    snapshot_json: Option<&str>,
    fallback_ts: &str,
) -> Result<i64, String> {
    let mut cfg = load_cycle_config_for_timestamp(conn, fallback_ts);
    if let Some(raw) = snapshot_json {
        if let Ok(val) = serde_json::from_str::<Value>(raw) {
            if let (Some(rt), Some(tz), Some(wsd)) = (
                val.get("resetTime").and_then(|v| v.as_str()),
                val.get("timezone").and_then(|v| v.as_str()),
                val.get("weekStartDay").and_then(|v| v.as_str()),
            ) {
                cfg = CycleConfig {
                    reset_time: rt.to_string(),
                    timezone: tz.to_string(),
                    week_start_day: parse_week_start_day(wsd),
                };
            }
        }
    }

    let d = NaiveDate::parse_from_str(cycle_date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid cycle_date '{}': {}", cycle_date, e))?;
    let next_date = (d + Duration::days(1)).format("%Y-%m-%d").to_string();
    let next_bounds = get_cycle_bounds(&next_date, &cfg)?;
    Ok(next_bounds.end_epoch_ms)
}

fn load_existing_study_row(conn: &Connection, id: &str) -> Result<ExistingStudyRow, String> {
    conn.query_row(
        "SELECT source, origin_type, status, start_time, end_time, cycle_date, cycle_config_snapshot, COALESCE(is_historically_locked, 0), correction_deadline_utc, deleted_at FROM study_sessions WHERE id = ?1",
        params![id],
        |r| {
            Ok(ExistingStudyRow {
                source: r.get(0)?,
                origin_type: r.get(1)?,
                status: r.get(2)?,
                start_time: r.get(3)?,
                end_time: r.get(4)?,
                cycle_date: r.get(5)?,
                cycle_config_snapshot: r.get(6)?,
                is_historically_locked: r.get::<_, i64>(7)? != 0,
                correction_deadline_utc: r.get(8)?,
                deleted_at: r.get(9)?,
            })
        },
    )
    .map_err(|e| format!("Study session '{}' not found: {}", id, e))
}

fn is_timer_origin(origin_type: Option<&str>) -> bool {
    matches!(origin_type, Some("timer_timed") | Some("timer_stopwatch"))
}

pub fn validate_study_insert_with_now(
    conn: &Connection,
    mapped_obj: &mut Map<String, Value>,
    now: DateTime<Utc>,
) -> Result<(), String> {
    let source = read_str_field(mapped_obj, "source", "source").unwrap_or_else(|| "manual".to_string());
    if source == "automatic" {
        return Ok(());
    }

    let origin_type = read_str_field(mapped_obj, "originType", "origin_type");
    let status = read_str_field(mapped_obj, "status", "status").unwrap_or_else(|| "confirmed".to_string());
    let start_time = read_str_field(mapped_obj, "startTime", "start_time")
        .ok_or_else(|| "Study session missing startTime.".to_string())?;
    let end_time = read_str_field(mapped_obj, "endTime", "end_time")
        .ok_or_else(|| "Study session missing endTime.".to_string())?;

    let start_dt = parse_utc(&start_time)?;
    let end_dt = parse_utc(&end_time)?;
    if start_dt >= end_dt {
        return Err("Study session startTime must be strictly before endTime.".to_string());
    }

    let now_ms = now.timestamp_millis();
    // Prevent future-dated manual Study (5s tolerance for clock jitter)
    if end_dt.timestamp_millis() > now_ms + 5_000 {
        return Err("Cannot record future-dated Study sessions.".to_string());
    }

    let snap_str = read_str_field(mapped_obj, "cycleConfigSnapshot", "cycle_config_snapshot");
    let bounds = resolve_cycle_bounds_for_timestamp(conn, &start_time, snap_str.as_deref())?;

    if is_timer_origin(origin_type.as_deref())
        || status == "pending_review"
        || status == "discarded"
        || status == "legacy_paused"
        || (origin_type.is_none() && mapped_obj.get("review").is_some())
    {
        // Timer pending_review / reviewed / legacy: populate cycle_date & correction_deadline_utc if absent
        if read_str_field(mapped_obj, "cycleDate", "cycle_date").is_none() {
            mapped_obj.insert("cycleDate".to_string(), Value::String(bounds.cycle_date.clone()));
        }
        if read_str_field(mapped_obj, "correctionDeadlineUtc", "correction_deadline_utc").is_none() {
            mapped_obj.insert(
                "correctionDeadlineUtc".to_string(),
                Value::String(bounds.end_utc.clone()),
            );
        }
        if status == "confirmed" && now_ms >= bounds.end_epoch_ms {
            mapped_obj.insert("isHistoricallyLocked".to_string(), Value::Bool(true));
        }
        return Ok(());
    }

    let following_end_ms = resolve_following_cycle_end_ms(
        conn,
        &bounds.cycle_date,
        snap_str.as_deref(),
        &start_time,
    )?;
    if now_ms >= following_end_ms {
        return Err(format!(
            "Cannot add manual Study session for cycle '{}' after its correction window (end of following cycle) has expired.",
            bounds.cycle_date
        ));
    }

    if read_str_field(mapped_obj, "cycleDate", "cycle_date").is_none() {
        mapped_obj.insert("cycleDate".to_string(), Value::String(bounds.cycle_date));
    }
    let following_end_iso = DateTime::<Utc>::from_timestamp_millis(following_end_ms)
        .unwrap_or(now)
        .to_rfc3339();
    let clamped_deadline = match read_str_field(mapped_obj, "correctionDeadlineUtc", "correction_deadline_utc")
        .and_then(|s| parse_utc(&s).ok())
    {
        Some(existing_dl) if existing_dl.timestamp_millis() < following_end_ms => existing_dl.to_rfc3339(),
        _ => following_end_iso,
    };
    mapped_obj.insert("correctionDeadlineUtc".to_string(), Value::String(clamped_deadline));
    Ok(())
}

pub fn validate_study_update_with_now(
    conn: &Connection,
    id: &str,
    mapped_obj: &mut Map<String, Value>,
    now: DateTime<Utc>,
) -> Result<(), String> {
    let existing = load_existing_study_row(conn, id)?;
    if existing.source == "automatic" {
        return Ok(());
    }

    let now_ms = now.timestamp_millis();
    let eff_origin = existing.origin_type.as_deref();
    let eff_status = existing.status.as_deref().unwrap_or("confirmed");

    // Legacy paused cannot be silently confirmed without explicit review
    if eff_origin == Some("legacy_paused") || eff_status == "legacy_paused" {
        if let Some(next_status) = read_str_field(mapped_obj, "status", "status") {
            if next_status == "confirmed" {
                return Err("Legacy paused Study sessions must be explicitly reviewed before confirmation.".to_string());
            }
        }
    }

    if is_timer_origin(eff_origin) {
        let orig_bounds = resolve_cycle_bounds_for_timestamp(
            conn,
            &existing.start_time,
            existing.cycle_config_snapshot.as_deref(),
        )?;

        if eff_status == "confirmed" {
            // Check if only syncStatus or isHistoricallyLocked is being updated
            let mut has_disallowed_edit = false;
            let mut requests_discard = false;
            for (k, v) in mapped_obj.iter() {
                match k.as_str() {
                    "syncStatus" | "sync_status" | "isHistoricallyLocked" | "is_historically_locked" | "updatedAt" | "updated_at" | "version" => {}
                    "deletedAt" | "deleted_at" => {
                        if !v.is_null() {
                            requests_discard = true;
                        }
                    }
                    "status" => {
                        if v.as_str() == Some("discarded") {
                            requests_discard = true;
                        } else {
                            has_disallowed_edit = true;
                        }
                    }
                    _ => {
                        has_disallowed_edit = true;
                    }
                }
            }
            if has_disallowed_edit {
                return Err("Timer-generated Study sessions cannot be edited after logging.".to_string());
            }
            if requests_discard {
                if existing.is_historically_locked || now_ms >= orig_bounds.end_epoch_ms {
                    return Err("Cannot discard timer-generated Study session after its original tracking cycle has closed.".to_string());
                }
            }
            return Ok(());
        }

        // Transition from pending_review -> confirmed or discarded
        if eff_status == "pending_review" {
            let next_status = read_str_field(mapped_obj, "status", "status");
            if next_status.as_deref() == Some("confirmed") && now_ms >= orig_bounds.end_epoch_ms {
                // Genuine first-time timer review crossing a closed cycle: log authentic portion & immediately lock
                mapped_obj.insert("isHistoricallyLocked".to_string(), Value::Bool(true));
            }
            return Ok(());
        }
        return Ok(());
    }

    // Manual Study entry rules
    let orig_bounds = resolve_cycle_bounds_for_timestamp(
        conn,
        &existing.start_time,
        existing.cycle_config_snapshot.as_deref(),
    )?;
    let orig_following_end_ms = resolve_following_cycle_end_ms(
        conn,
        existing.cycle_date.as_deref().unwrap_or(&orig_bounds.cycle_date),
        existing.cycle_config_snapshot.as_deref(),
        &existing.start_time,
    )?;
    let stored_dl_ms = existing
        .correction_deadline_utc
        .as_deref()
        .and_then(|s| parse_utc(s).ok())
        .map(|dt| dt.timestamp_millis())
        .unwrap_or(orig_following_end_ms);
    let effective_deadline_ms = stored_dl_ms.min(orig_following_end_ms);

    if existing.is_historically_locked || now_ms >= effective_deadline_ms {
        return Err("Cannot modify manual Study session after its correction window (end of following cycle) has closed.".to_string());
    }

    let next_start = read_str_field(mapped_obj, "startTime", "start_time").unwrap_or_else(|| existing.start_time.clone());
    let next_end = read_str_field(mapped_obj, "endTime", "end_time").unwrap_or_else(|| existing.end_time.clone());
    let next_start_dt = parse_utc(&next_start)?;
    let next_end_dt = parse_utc(&next_end)?;
    if next_start_dt >= next_end_dt {
        return Err("Study session startTime must be strictly before endTime.".to_string());
    }
    if next_end_dt.timestamp_millis() > now_ms + 5_000 {
        return Err("Cannot move manual Study session into the future.".to_string());
    }

    // Validate destination cycle if interval moved
    if next_start != existing.start_time || next_end != existing.end_time {
        let dest_bounds = resolve_cycle_bounds_for_timestamp(conn, &next_start, None)?;
        let dest_following_end_ms =
            resolve_following_cycle_end_ms(conn, &dest_bounds.cycle_date, None, &next_start)?;
        if now_ms >= dest_following_end_ms {
            return Err(format!(
                "Cannot move manual Study session into expired tracking cycle '{}'.",
                dest_bounds.cycle_date
            ));
        }
        // Repeated interval moves must NEVER extend an earlier deadline
        let clamped_ms = effective_deadline_ms.min(dest_following_end_ms);
        let clamped_iso = DateTime::<Utc>::from_timestamp_millis(clamped_ms)
            .unwrap_or(now)
            .to_rfc3339();
        mapped_obj.insert("cycleDate".to_string(), Value::String(dest_bounds.cycle_date));
        mapped_obj.insert("correctionDeadlineUtc".to_string(), Value::String(clamped_iso));
    }

    // Also preserve read-only lock if explicitly requested
    if read_bool_field(mapped_obj, "isHistoricallyLocked", "is_historically_locked") == Some(false)
        && existing.is_historically_locked
    {
        return Err("Cannot unlock a historically locked Study session.".to_string());
    }

    Ok(())
}

pub fn validate_study_soft_delete_with_now(
    conn: &Connection,
    id: &str,
    now: DateTime<Utc>,
) -> Result<(), String> {
    let existing = load_existing_study_row(conn, id)?;
    if existing.source == "automatic" {
        return Ok(());
    }
    if existing.deleted_at.is_some() {
        return Ok(());
    }

    let now_ms = now.timestamp_millis();
    let eff_origin = existing.origin_type.as_deref();
    let eff_status = existing.status.as_deref().unwrap_or("confirmed");

    if eff_status == "pending_review" || eff_status == "legacy_paused" {
        return Ok(());
    }

    let orig_bounds = resolve_cycle_bounds_for_timestamp(
        conn,
        &existing.start_time,
        existing.cycle_config_snapshot.as_deref(),
    )?;

    if is_timer_origin(eff_origin) {
        if existing.is_historically_locked || now_ms >= orig_bounds.end_epoch_ms {
            return Err("Cannot discard timer-generated Study session after its original tracking cycle has closed.".to_string());
        }
        return Ok(());
    }

    let orig_following_end_ms = resolve_following_cycle_end_ms(
        conn,
        existing.cycle_date.as_deref().unwrap_or(&orig_bounds.cycle_date),
        existing.cycle_config_snapshot.as_deref(),
        &existing.start_time,
    )?;
    let stored_dl_ms = existing
        .correction_deadline_utc
        .as_deref()
        .and_then(|s| parse_utc(s).ok())
        .map(|dt| dt.timestamp_millis())
        .unwrap_or(orig_following_end_ms);
    let effective_deadline_ms = stored_dl_ms.min(orig_following_end_ms);

    if existing.is_historically_locked || now_ms >= effective_deadline_ms {
        return Err("Cannot discard manual Study session after its correction window (end of following cycle) has closed.".to_string());
    }

    Ok(())
}

pub fn validate_study_restore_with_now(
    conn: &Connection,
    id: &str,
    now: DateTime<Utc>,
) -> Result<(), String> {
    let existing = load_existing_study_row(conn, id)?;
    if existing.source == "automatic" {
        return Ok(());
    }

    let now_ms = now.timestamp_millis();
    let orig_bounds = resolve_cycle_bounds_for_timestamp(
        conn,
        &existing.start_time,
        existing.cycle_config_snapshot.as_deref(),
    )?;

    if is_timer_origin(existing.origin_type.as_deref()) {
        if existing.is_historically_locked || now_ms >= orig_bounds.end_epoch_ms {
            return Err("Cannot restore timer-generated Study session after its original tracking cycle has closed.".to_string());
        }
        return Ok(());
    }

    let orig_following_end_ms = resolve_following_cycle_end_ms(
        conn,
        existing.cycle_date.as_deref().unwrap_or(&orig_bounds.cycle_date),
        existing.cycle_config_snapshot.as_deref(),
        &existing.start_time,
    )?;
    let stored_dl_ms = existing
        .correction_deadline_utc
        .as_deref()
        .and_then(|s| parse_utc(s).ok())
        .map(|dt| dt.timestamp_millis())
        .unwrap_or(orig_following_end_ms);
    let effective_deadline_ms = stored_dl_ms.min(orig_following_end_ms);

    if existing.is_historically_locked || now_ms >= effective_deadline_ms {
        return Err("Cannot restore manual Study session after its correction window has closed.".to_string());
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations::initialize_database;
    use serde_json::json;

    fn setup_v15_conn() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        let ver = initialize_database(&mut conn).unwrap();
        assert!(ver >= 15);
        conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, cycle_reset_time, cycle_timezone, week_start_day, created_at, updated_at) VALUES ('s1', 'u1', 'd1', '00:00', 'UTC', 'monday', '2026-11-28T00:00:00Z', '2026-11-28T00:00:00Z')",
            [],
        ).unwrap();
        conn
    }

    #[test]
    fn test_v15_schema_and_timer_immutability_plus_post_close_initial_lock() {
        let conn = setup_v15_conn();
        let now_in_cycle = parse_utc("2026-11-28T14:00:00Z").unwrap();
        let now_after_cycle = parse_utc("2026-11-29T01:00:00Z").unwrap();

        // Insert pending_review timer session from 2026-11-28
        let mut rec = json!({
            "id": "timer-1", "userId": "u1", "deviceId": "d1", "source": "manual",
            "originType": "timer_timed", "status": "pending_review", "title": "Timed Focus",
            "startTime": "2026-11-28T10:00:00Z", "endTime": "2026-11-28T11:00:00Z",
            "durationSeconds": 0, "grossDurationSeconds": 3600,
            "createdAt": "2026-11-28T11:00:00Z", "updatedAt": "2026-11-28T11:00:00Z"
        }).as_object().unwrap().clone();
        validate_study_insert_with_now(&conn, &mut rec, now_in_cycle).unwrap();
        conn.execute(
            "INSERT INTO study_sessions (id, user_id, device_id, source, origin_type, status, title, start_time, end_time, duration_seconds, gross_duration_seconds, cycle_date, correction_deadline_utc, created_at, updated_at)
             VALUES ('timer-1', 'u1', 'd1', 'manual', 'timer_timed', 'pending_review', 'Timed Focus', '2026-11-28T10:00:00Z', '2026-11-28T11:00:00Z', 0, 3600, '2026-11-28', '2026-11-29T00:00:00Z', '2026-11-28T11:00:00Z', '2026-11-28T11:00:00Z')",
            [],
        ).unwrap();

        // Genuine first-time timer review crossing a closed cycle may initially log & immediately lock
        let mut confirm_patch = json!({ "status": "confirmed", "durationSeconds": 3500 }).as_object().unwrap().clone();
        validate_study_update_with_now(&conn, "timer-1", &mut confirm_patch, now_after_cycle).unwrap();
        assert_eq!(confirm_patch.get("isHistoricallyLocked").and_then(|v| v.as_bool()), Some(true));

        // Apply confirmed + locked state in DB
        conn.execute("UPDATE study_sessions SET status = 'confirmed', duration_seconds = 3500, is_historically_locked = 1 WHERE id = 'timer-1'", []).unwrap();

        // Editing confirmed timer session is strictly rejected
        let mut edit_patch = json!({ "title": "Tampered" }).as_object().unwrap().clone();
        assert!(validate_study_update_with_now(&conn, "timer-1", &mut edit_patch, now_in_cycle).is_err());

        // Discarding locked/post-close timer session is strictly rejected
        assert!(validate_study_soft_delete_with_now(&conn, "timer-1", now_after_cycle).is_err());
    }

    #[test]
    fn test_v15_manual_correction_window_and_no_deadline_extension_on_move() {
        let conn = setup_v15_conn();
        let cycle1_time = parse_utc("2026-11-28T12:00:00Z").unwrap();
        let cycle2_time = parse_utc("2026-11-29T18:00:00Z").unwrap(); // within following cycle (ends 2026-11-30T00:00:00Z)
        let cycle3_time = parse_utc("2026-11-30T00:01:00Z").unwrap(); // expired!

        // Reject future-dated manual entry
        let mut future_rec = json!({
            "id": "m-future", "userId": "u1", "deviceId": "d1", "source": "manual",
            "originType": "manual_entry", "status": "confirmed", "title": "Future",
            "startTime": "2026-11-28T14:00:00Z", "endTime": "2026-11-28T15:00:00Z",
            "durationSeconds": 3600
        }).as_object().unwrap().clone();
        assert!(validate_study_insert_with_now(&conn, &mut future_rec, cycle1_time).is_err());

        // Reject expired backdated manual entry
        let mut expired_rec = json!({
            "id": "m-old", "userId": "u1", "deviceId": "d1", "source": "manual",
            "originType": "manual_entry", "status": "confirmed", "title": "Old",
            "startTime": "2026-11-28T08:00:00Z", "endTime": "2026-11-28T09:00:00Z",
            "durationSeconds": 3600
        }).as_object().unwrap().clone();
        assert!(validate_study_insert_with_now(&conn, &mut expired_rec, cycle3_time).is_err());

        // Insert valid manual entry in cycle 2026-11-28 (deadline = 2026-11-30T00:00:00Z)
        let mut valid_rec = json!({
            "id": "m-1", "userId": "u1", "deviceId": "d1", "source": "manual",
            "originType": "manual_entry", "status": "confirmed", "title": "Valid",
            "startTime": "2026-11-28T08:00:00Z", "endTime": "2026-11-28T09:00:00Z",
            "durationSeconds": 3600
        }).as_object().unwrap().clone();
        validate_study_insert_with_now(&conn, &mut valid_rec, cycle2_time).unwrap();
        let dl = valid_rec.get("correctionDeadlineUtc").and_then(|v| v.as_str()).unwrap().to_string();
        conn.execute(
            "INSERT INTO study_sessions (id, user_id, device_id, source, origin_type, status, title, start_time, end_time, duration_seconds, cycle_date, correction_deadline_utc, created_at, updated_at)
             VALUES ('m-1', 'u1', 'd1', 'manual', 'manual_entry', 'confirmed', 'Valid', '2026-11-28T08:00:00Z', '2026-11-28T09:00:00Z', 3600, '2026-11-28', ?1, '2026-11-28T09:00:00Z', '2026-11-28T09:00:00Z')",
            params![dl],
        ).unwrap();

        // Moving interval forward into 2026-11-29 while still in cycle 2026-11-29 MUST NOT extend deadline beyond 2026-11-30T00:00:00Z
        let mut move_patch = json!({
            "startTime": "2026-11-29T08:00:00Z", "endTime": "2026-11-29T09:00:00Z"
        }).as_object().unwrap().clone();
        validate_study_update_with_now(&conn, "m-1", &mut move_patch, cycle2_time).unwrap();
        let moved_dl = move_patch.get("correctionDeadlineUtc").and_then(|v| v.as_str()).unwrap();
        assert!(parse_utc(moved_dl).unwrap() <= parse_utc(&dl).unwrap());

        // After 2026-11-30T00:00:00Z, edit, soft_delete, and restore are all rejected
        assert!(validate_study_update_with_now(&conn, "m-1", &mut json!({"title": "Late"}).as_object().unwrap().clone(), cycle3_time).is_err());
        assert!(validate_study_soft_delete_with_now(&conn, "m-1", cycle3_time).is_err());
        assert!(validate_study_restore_with_now(&conn, "m-1", cycle3_time).is_err());
    }

    #[test]
    fn test_v14_to_v15_migration_repeated_init_timer_state_and_dst_bounds() {
        let db_path = std::env::temp_dir().join(format!("daybit_v15_test_{}.db", std::process::id()));
        let _ = std::fs::remove_file(&db_path);

        // 1. Initialize at V14 with a pre-existing study_session
        {
            let mut conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(crate::db::schema::PRAGMA_SETUP).unwrap();
            conn.execute_batch(crate::db::schema::MIGRATION_TABLE_DDL).unwrap();
            let v14 = crate::db::migrations::run_migrations(&mut conn, Some(14)).unwrap();
            assert_eq!(v14, 14);
            conn.execute(
                "INSERT INTO study_sessions (id, user_id, device_id, source, title, start_time, end_time, duration_seconds, sync_status, version, created_at, updated_at)
                 VALUES ('legacy-v14', 'u1', 'd1', 'manual', 'Legacy V14', '2026-11-28T09:00:00Z', '2026-11-28T09:30:00Z', 1800, 'local_only', 1, '2026-11-28T09:30:00Z', '2026-11-28T09:30:00Z')",
                [],
            ).unwrap();
        }

        // 2. Upgrade V14 -> V15 and test repeated initialization idempotency
        {
            let mut conn = Connection::open(&db_path).unwrap();
            let v15 = initialize_database(&mut conn).unwrap();
            assert!(v15 >= 15);
            let v15_repeat = initialize_database(&mut conn).unwrap();
            assert_eq!(v15_repeat, v15);

            // Legacy row preserved without inventing status
            let row = crate::db::queries::get_by_id(&conn, "study_sessions", "legacy-v14").unwrap().unwrap();
            assert_eq!(row["durationSeconds"], 1800);
            assert!(row["status"].is_null());

            // Durable study_timer_state roundtrip + CompleteDatabaseStateDigest coverage
            crate::db::queries::insert_record(&conn, "study_timer_state", json!({
                "id": "active-study-timer",
                "userId": "u1",
                "timerId": "timer-dst-1",
                "mode": "timed",
                "isRunning": true,
                "isPaused": false,
                "startedAt": "2026-11-01T05:30:00Z",
                "accumulatedSeconds": 0,
                "title": "DST Focus",
                "targetDurationSeconds": 1800,
                "alarmEnabled": true,
                "alarmSound": "chime",
                "alarmVolume": 0.75,
                "alarmFired": true,
                "alarmEventId": "alarm-timer-dst-1-1800",
                "updatedAt": "2026-11-01T06:00:00Z"
            })).unwrap();

            let loaded_timer = crate::db::queries::get_by_id(&conn, "study_timer_state", "active-study-timer").unwrap().unwrap();
            assert_eq!(loaded_timer["alarmEventId"], "alarm-timer-dst-1-1800");
            assert_eq!(loaded_timer["mode"], "timed");

            let digest = crate::db::backup::CompleteDatabaseStateDigest::capture(&conn).unwrap();
            assert_eq!(digest.table_counts.get("study_timer_state").copied(), Some(1));
        }

        // 3. DST transition cycle bounds (America/New_York fall-back 2026-11-01 has 25h)
        let dst_cfg = CycleConfig {
            reset_time: "00:00".to_string(),
            timezone: "America/New_York".to_string(),
            week_start_day: WeekStartDay::Monday,
        };
        let fall_back = get_cycle_bounds("2026-11-01", &dst_cfg).unwrap();
        assert_eq!(fall_back.end_epoch_ms - fall_back.start_epoch_ms, 25 * 3600 * 1000);
        let spring_fwd = get_cycle_bounds("2026-03-08", &dst_cfg).unwrap();
        assert_eq!(spring_fwd.end_epoch_ms - spring_fwd.start_epoch_ms, 23 * 3600 * 1000);
        let _ = std::fs::remove_file(&db_path);
    }
}
