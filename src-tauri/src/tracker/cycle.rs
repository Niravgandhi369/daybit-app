use chrono::{DateTime, Datelike, Duration, LocalResult, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Timelike, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WeekStartDay {
    Monday,
    Sunday,
}

impl Default for WeekStartDay {
    fn default() -> Self {
        WeekStartDay::Monday
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CycleConfig {
    pub reset_time: String,          // "HH:MM"
    pub timezone: String,            // IANA or "auto"
    pub week_start_day: WeekStartDay, // Monday or Sunday
}

impl Default for CycleConfig {
    fn default() -> Self {
        Self {
            reset_time: "00:00".to_string(),
            timezone: "auto".to_string(),
            week_start_day: WeekStartDay::Monday,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CycleBounds {
    pub cycle_date: String,
    pub start_utc: String,
    pub end_utc: String,
    pub start_epoch_ms: i64,
    pub end_epoch_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekBounds {
    pub week_start_date: String,
    pub cycle_dates: Vec<String>,
    pub start_utc: String,
    pub end_utc: String,
    pub start_epoch_ms: i64,
    pub end_epoch_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CycleIntervalSlice {
    pub cycle_date: String,
    pub start_utc: String,
    pub end_utc: String,
    pub duration_seconds: i64,
    pub minute_slot: i32,
    pub dst_phase: u8,
}

/// Detect host operating system IANA timezone identifier
pub fn detect_os_timezone() -> Result<String, String> {
    iana_time_zone::get_timezone().map_err(|e| format!("Failed to detect OS timezone: {:?}", e))
}

/// Resolves effective IANA timezone.
/// Safeguard 1: Manual override takes strict precedence over OS detection.
pub fn resolve_effective_timezone(configured: Option<&str>) -> (Tz, String) {
    if let Some(cfg) = configured {
        let trimmed = cfg.trim();
        if !trimmed.is_empty() && trimmed != "auto" {
            if let Ok(tz) = trimmed.parse::<Tz>() {
                return (tz, trimmed.to_string());
            } else {
                log::warn!("[Cycle] Invalid manual IANA timezone '{}'. Falling back to OS timezone.", trimmed);
            }
        }
    }

    match detect_os_timezone() {
        Ok(os_tz) => {
            if let Ok(tz) = os_tz.parse::<Tz>() {
                return (tz, os_tz);
            } else {
                log::warn!("[Cycle] Detected OS timezone '{}' could not be parsed by chrono-tz", os_tz);
            }
        }
        Err(e) => {
            log::warn!("[Cycle] OS timezone detection failed: {}", e);
        }
    }

    (chrono_tz::UTC, "UTC".to_string())
}

/// Parses "HH:MM" into (hour, minute, total_minutes)
pub fn parse_reset_time(reset_time: &str) -> (u32, u32, u32) {
    let parts: Vec<&str> = reset_time.split(':').collect();
    let hour = parts.first().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0).min(23);
    let minute = parts.get(1).and_then(|s| s.parse::<u32>().ok()).unwrap_or(0).min(59);
    (hour, minute, hour * 60 + minute)
}

/// Resolves a naive local wall-clock date and time to UTC, adhering to D-06 POSIX Standard DST rules:
/// - Ambiguous time (fall-back overlap): Resolves to the earliest UTC occurrence (Daylight time).
/// - Nonexistent time (spring-forward gap): Resolves to the exact transition boundary instant.
pub fn resolve_naive_to_utc(naive: NaiveDateTime, tz: &Tz) -> Result<DateTime<Utc>, String> {
    match tz.from_local_datetime(&naive) {
        LocalResult::Single(dt) => Ok(dt.with_timezone(&Utc)),
        LocalResult::Ambiguous(earliest, _latest) => Ok(earliest.with_timezone(&Utc)),
        LocalResult::None => {
            // Binary search for exact transition boundary instant
            let mut low = naive;
            let mut high = naive + Duration::hours(3);
            while (high - low).num_seconds() > 1 {
                let mid = low + Duration::seconds((high - low).num_seconds() / 2);
                match tz.from_local_datetime(&mid) {
                    LocalResult::None => low = mid,
                    LocalResult::Single(_) | LocalResult::Ambiguous(_, _) => high = mid,
                }
            }
            match tz.from_local_datetime(&high) {
                LocalResult::Single(dt) | LocalResult::Ambiguous(dt, _) => Ok(dt.with_timezone(&Utc)),
                LocalResult::None => Err("Failed to resolve DST transition instant".to_string()),
            }
        }
    }
}

/// Determines the canonical Cycle Date (YYYY-MM-DD) for any UTC timestamp.
/// Implements D-01 Circadian Midpoint Rule with Noon Tiebreak:
/// - If reset_minutes <= 720 (12:00 PM noon):
///   - If local_minutes < reset_minutes: previous calendar day.
///   - If local_minutes >= reset_minutes: current calendar day.
/// - If reset_minutes > 720 (evening reset):
///   - If local_minutes >= reset_minutes: next calendar day (cycle anchors to following day).
///   - If local_minutes < reset_minutes: current calendar day.
pub fn get_cycle_date(utc_time: DateTime<Utc>, tz: &Tz, reset_h: u32, reset_m: u32) -> String {
    let local_time = utc_time.with_timezone(tz);
    let reset_minutes = reset_h * 60 + reset_m;
    let local_minutes = local_time.hour() * 60 + local_time.minute();
    let delta = (local_minutes as i32) - (reset_minutes as i32);

    let date = if reset_minutes <= 720 {
        if delta < 0 {
            local_time.date_naive() - Duration::days(1)
        } else {
            local_time.date_naive()
        }
    } else {
        if delta >= 0 {
            local_time.date_naive() + Duration::days(1)
        } else {
            local_time.date_naive()
        }
    };
    date.format("%Y-%m-%d").to_string()
}

/// Evaluates dst_phase for Basic Mode repeated minutes during DST fall-back.
/// Safeguard 2: General resolution across 1h, 30m, and 45m transitions.
/// Returns 0 for first occurrence, 1 for second (repeated) occurrence.
pub fn get_dst_phase(utc_time: DateTime<Utc>, tz: &Tz) -> u8 {
    let local_time = utc_time.with_timezone(tz);
    let naive = local_time.naive_local();
    match tz.from_local_datetime(&naive) {
        LocalResult::Single(_) => 0,
        LocalResult::Ambiguous(earliest, latest) => {
            let ear_utc = earliest.with_timezone(&Utc);
            let lat_utc = latest.with_timezone(&Utc);
            if utc_time == ear_utc {
                0
            } else if utc_time == lat_utc {
                1
            } else {
                if (utc_time - ear_utc).num_seconds().abs() <= (utc_time - lat_utc).num_seconds().abs() {
                    0
                } else {
                    1
                }
            }
        }
        LocalResult::None => 0,
    }
}

/// Returns the exact UTC start and end bounds for a given canonical Cycle Date.
pub fn get_cycle_bounds(cycle_date: &str, config: &CycleConfig) -> Result<CycleBounds, String> {
    let (tz, _) = resolve_effective_timezone(Some(&config.timezone));
    let (reset_h, reset_m, reset_minutes) = parse_reset_time(&config.reset_time);

    let parsed_date = NaiveDate::parse_from_str(cycle_date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid cycle date '{}': {}", cycle_date, e))?;

    let start_calendar_date = if reset_minutes > 720 {
        parsed_date - Duration::days(1)
    } else {
        parsed_date
    };

    let start_naive = NaiveDateTime::new(
        start_calendar_date,
        NaiveTime::from_hms_opt(reset_h, reset_m, 0).ok_or("Invalid reset time components")?,
    );
    let start_utc = resolve_naive_to_utc(start_naive, &tz)?;

    let end_calendar_date = start_calendar_date + Duration::days(1);
    let end_naive = NaiveDateTime::new(
        end_calendar_date,
        NaiveTime::from_hms_opt(reset_h, reset_m, 0).ok_or("Invalid reset time components")?,
    );
    let end_utc = resolve_naive_to_utc(end_naive, &tz)?;

    Ok(CycleBounds {
        cycle_date: cycle_date.to_string(),
        start_utc: start_utc.to_rfc3339(),
        end_utc: end_utc.to_rfc3339(),
        start_epoch_ms: start_utc.timestamp_millis(),
        end_epoch_ms: end_utc.timestamp_millis(),
    })
}

/// Returns aligned week bounds (D-05, D-07) for a given Cycle Date.
pub fn get_aligned_week_bounds(cycle_date: &str, config: &CycleConfig) -> Result<WeekBounds, String> {
    let parsed_date = NaiveDate::parse_from_str(cycle_date, "%Y-%m-%d")
        .map_err(|e| format!("Invalid cycle date '{}': {}", cycle_date, e))?;

    let current_weekday = parsed_date.weekday();
    let days_since_start = match config.week_start_day {
        WeekStartDay::Monday => current_weekday.num_days_from_monday(),
        WeekStartDay::Sunday => current_weekday.num_days_from_sunday(),
    };

    let week_start_date = parsed_date - Duration::days(days_since_start as i64);
    let mut cycle_dates = Vec::with_capacity(7);
    for i in 0..7 {
        let d = week_start_date + Duration::days(i);
        cycle_dates.push(d.format("%Y-%m-%d").to_string());
    }

    let first_bounds = get_cycle_bounds(&cycle_dates[0], config)?;
    let last_bounds = get_cycle_bounds(&cycle_dates[6], config)?;

    Ok(WeekBounds {
        week_start_date: cycle_dates[0].clone(),
        cycle_dates,
        start_utc: first_bounds.start_utc,
        end_utc: last_bounds.end_utc,
        start_epoch_ms: first_bounds.start_epoch_ms,
        end_epoch_ms: last_bounds.end_epoch_ms,
    })
}

/// Partitions any interval [start_utc, end_utc] across daily cycle boundaries.
pub fn partition_interval_across_cycles(
    start_utc_str: &str,
    end_utc_str: &str,
    config: &CycleConfig,
) -> Result<Vec<CycleIntervalSlice>, String> {
    let start_dt = DateTime::parse_from_rfc3339(start_utc_str)
        .map_err(|e| format!("Invalid start_utc: {}", e))?
        .with_timezone(&Utc);
    let end_dt = DateTime::parse_from_rfc3339(end_utc_str)
        .map_err(|e| format!("Invalid end_utc: {}", e))?
        .with_timezone(&Utc);

    if end_dt <= start_dt {
        return Ok(Vec::new());
    }

    let (tz, _) = resolve_effective_timezone(Some(&config.timezone));
    let (reset_h, reset_m, _) = parse_reset_time(&config.reset_time);

    let mut slices = Vec::new();
    let mut cursor = start_dt;

    while cursor < end_dt {
        let cycle_date = get_cycle_date(cursor, &tz, reset_h, reset_m);
        let bounds = get_cycle_bounds(&cycle_date, config)?;
        let cycle_end_dt = DateTime::parse_from_rfc3339(&bounds.end_utc)
            .map_err(|e| format!("Invalid cycle end_utc: {}", e))?
            .with_timezone(&Utc);

        let slice_end = if end_dt < cycle_end_dt { end_dt } else { cycle_end_dt };
        let duration = (slice_end - cursor).num_seconds();

        let local_cursor = cursor.with_timezone(&tz);
        let minute_slot = (local_cursor.hour() * 60 + local_cursor.minute()) as i32;
        let dst_phase = get_dst_phase(cursor, &tz);

        slices.push(CycleIntervalSlice {
            cycle_date,
            start_utc: cursor.to_rfc3339(),
            end_utc: slice_end.to_rfc3339(),
            duration_seconds: duration,
            minute_slot,
            dst_phase,
        });

        cursor = slice_end;
    }

    Ok(slices)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_vector_1_ny_gap() {
        let ny_tz: Tz = "America/New_York".parse().unwrap();
        let naive = NaiveDateTime::new(
            NaiveDate::from_ymd_opt(2026, 3, 8).unwrap(),
            NaiveTime::from_hms_opt(2, 30, 0).unwrap(),
        );
        let utc = resolve_naive_to_utc(naive, &ny_tz).unwrap();
        assert_eq!(utc.to_rfc3339(), "2026-03-08T07:00:00+00:00");
    }

    #[test]
    fn test_vector_2_ny_overlap() {
        let ny_tz: Tz = "America/New_York".parse().unwrap();
        let naive = NaiveDateTime::new(
            NaiveDate::from_ymd_opt(2026, 11, 1).unwrap(),
            NaiveTime::from_hms_opt(1, 30, 0).unwrap(),
        );
        let utc = resolve_naive_to_utc(naive, &ny_tz).unwrap();
        assert_eq!(utc.to_rfc3339(), "2026-11-01T05:30:00+00:00");
    }

    #[test]
    fn test_vector_3_lord_howe_gap_30m() {
        let lh_tz: Tz = "Australia/Lord_Howe".parse().unwrap();
        let naive = NaiveDateTime::new(
            NaiveDate::from_ymd_opt(2026, 10, 4).unwrap(),
            NaiveTime::from_hms_opt(2, 15, 0).unwrap(),
        );
        let utc = resolve_naive_to_utc(naive, &lh_tz).unwrap();
        assert_eq!(utc.to_rfc3339(), "2026-10-03T15:30:00+00:00");
    }

    #[test]
    fn test_vector_4_chatham_overlap_45m() {
        let ch_tz: Tz = "Pacific/Chatham".parse().unwrap();
        let naive = NaiveDateTime::new(
            NaiveDate::from_ymd_opt(2026, 4, 5).unwrap(),
            NaiveTime::from_hms_opt(3, 0, 0).unwrap(),
        );
        let utc = resolve_naive_to_utc(naive, &ch_tz).unwrap();
        assert_eq!(utc.to_rfc3339(), "2026-04-04T13:15:00+00:00");
    }

    #[test]
    fn test_vector_5_noon_tiebreak() {
        let utc_tz: Tz = chrono_tz::UTC;
        let instant1 = DateTime::parse_from_rfc3339("2026-06-15T11:59:59Z").unwrap().with_timezone(&Utc);
        let instant2 = DateTime::parse_from_rfc3339("2026-06-15T12:00:00Z").unwrap().with_timezone(&Utc);
        assert_eq!(get_cycle_date(instant1, &utc_tz, 12, 0), "2026-06-14");
        assert_eq!(get_cycle_date(instant2, &utc_tz, 12, 0), "2026-06-15");
    }

    #[test]
    fn test_vector_6_basic_mode_dst_phase() {
        let ny_tz: Tz = "America/New_York".parse().unwrap();
        let occ1 = DateTime::parse_from_rfc3339("2026-11-01T05:30:00Z").unwrap().with_timezone(&Utc);
        let occ2 = DateTime::parse_from_rfc3339("2026-11-01T06:30:00Z").unwrap().with_timezone(&Utc);
        assert_eq!(get_dst_phase(occ1, &ny_tz), 0);
        assert_eq!(get_dst_phase(occ2, &ny_tz), 1);
    }

    #[test]
    fn test_safeguard_1_manual_override_precedence() {
        let (tz, name) = resolve_effective_timezone(Some("America/Chicago"));
        assert_eq!(name, "America/Chicago");
        assert_eq!(tz, chrono_tz::America::Chicago);
    }
}
