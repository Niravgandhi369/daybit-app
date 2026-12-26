use super::handler::{handle_host_message, MockForegroundChecker};
use super::protocol::{
    read_framed_message, write_framed_message, HostError, MAX_MESSAGE_SIZE,
};
use super::{
    resolve_database_path_with, run_native_host_with_streams,
    run_native_host_with_streams_and_resolver, verify_caller_origin,
    verify_caller_origin_strict, verify_caller_origin_strict_with_host_dir,
    ALLOWED_CHROME_ORIGIN, ALLOWED_CHROME_ORIGIN_NO_SLASH, ALLOWED_FIREFOX_EXTENSION_ID,
    ALLOWED_FIREFOX_MANIFEST_FILENAME,
};
use rusqlite::Connection;
use serde_json::json;
use std::io::Cursor;

fn setup_test_db() -> Connection {
    let mut conn = Connection::open_in_memory().expect("Failed to open test in-memory SQLite");
    crate::db::migrations::initialize_database_with_app(&mut conn, None)
        .expect("Failed to run migrations on test DB");
    conn.execute(
        "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, created_at, updated_at) VALUES ('s1', 'u1', 'd1', 'prompt', 'prompt', 'prompt', 0, 0, 0, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')",
        [],
    ).expect("Failed to seed initial tracking settings");
    conn
}

#[test]
fn test_read_and_write_framed_message_roundtrip() {
    let original = json!({
        "version": 1,
        "domain": "github.com",
        "browserFamily": "chrome"
    });

    let mut buffer = Vec::new();
    write_framed_message(&mut buffer, &original).expect("Write framed message should succeed");

    // Total size should be 4-byte header + JSON bytes
    let payload_bytes = serde_json::to_vec(&original).unwrap();
    assert_eq!(buffer.len(), 4 + payload_bytes.len());

    let mut cursor = Cursor::new(buffer);
    let decoded = read_framed_message(&mut cursor)
        .expect("Read framed message should succeed")
        .expect("Should contain a message");

    assert_eq!(decoded, original);
}

#[test]
fn test_read_clean_eof_at_stream_start() {
    let mut empty_stream = Cursor::new(Vec::new());
    let result = read_framed_message(&mut empty_stream).expect("Clean EOF should return Ok(None)");
    assert!(result.is_none());
}

#[test]
fn test_read_oversized_frame_rejected_without_allocation() {
    // Construct a frame claiming 5 MB payload length (violating ACC-07 64KB threshold)
    let bad_len = (5 * 1024 * 1024u32).to_ne_bytes();
    let mut stream = Cursor::new(bad_len);

    let result = read_framed_message(&mut stream);
    match result {
        Err(HostError::FrameTooLarge(size)) => {
            assert_eq!(size, 5 * 1024 * 1024);
        }
        other => panic!("Expected FrameTooLarge error, got {:?}", other),
    }
}

#[test]
fn test_read_frame_exceeding_exact_64kb_limit() {
    let bad_len = ((MAX_MESSAGE_SIZE + 1) as u32).to_ne_bytes();
    let mut stream = Cursor::new(bad_len);

    let result = read_framed_message(&mut stream);
    assert!(matches!(result, Err(HostError::FrameTooLarge(_))));
}

#[test]
fn test_read_empty_frame_rejected() {
    let zero_len = 0u32.to_ne_bytes();
    let mut stream = Cursor::new(zero_len);

    let result = read_framed_message(&mut stream);
    assert!(matches!(result, Err(HostError::EmptyFrame)));
}

#[test]
fn test_read_truncated_length_header() {
    let partial_header = vec![0x12, 0x34]; // Only 2 bytes instead of 4
    let mut stream = Cursor::new(partial_header);

    let result = read_framed_message(&mut stream);
    assert!(matches!(result, Err(HostError::Io(_))));
}

#[test]
fn test_verify_caller_origin_allowlist() {
    // Valid Chrome origin
    let chrome_args = vec![
        "daybit-host.exe".to_string(),
        ALLOWED_CHROME_ORIGIN.to_string(),
    ];
    assert!(verify_caller_origin(&chrome_args).is_ok());

    // Valid Firefox invocation: manifest path must be sibling `daybit-host-firefox.json`
    // in current_exe's directory, accompanied by exact Gecko ID
    let exe_dir = std::env::current_exe()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf();
    let expected_ff_manifest = exe_dir
        .join(ALLOWED_FIREFOX_MANIFEST_FILENAME)
        .to_string_lossy()
        .to_string();
    let firefox_args = vec![
        "daybit-host.exe".to_string(),
        expected_ff_manifest,
        ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
    ];
    assert!(verify_caller_origin(&firefox_args).is_ok());

    // Arbitrary /path/to/manifest.json MUST now be rejected
    let arbitrary_ff_args = vec![
        "daybit-host.exe".to_string(),
        "/path/to/manifest.json".to_string(),
        ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
    ];
    assert!(matches!(
        verify_caller_origin_strict(&arbitrary_ff_args),
        Err(HostError::UnauthorizedOrigin(_))
    ));

    // Unauthorized origin rejected
    let bad_args = vec![
        "daybit-host.exe".to_string(),
        "chrome-extension://maliciousoriginattacker/".to_string(),
    ];
    assert!(matches!(
        verify_caller_origin(&bad_args),
        Err(HostError::UnauthorizedOrigin(_))
    ));
}

#[test]
fn test_handle_host_message_ping() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };
    let ping_msg = json!({ "type": "ping" });

    let response = handle_host_message(&ping_msg, &mut conn, &fg);
    assert_eq!(response.get("status").and_then(|v| v.as_str()), Some("pong"));
    assert_eq!(
        response.get("host").and_then(|v| v.as_str()),
        Some("app.daybit.desktop")
    );
    assert_eq!(
        response.get("websiteConsent").and_then(|v| v.as_str()),
        Some("prompt")
    );
    assert_eq!(
        response.get("websiteTrackingEnabled").and_then(|v| v.as_bool()),
        Some(false)
    );
}

#[test]
fn test_handle_host_message_set_website_consent() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    // 1. Explicitly revoke website tracking from extension
    let revoke_msg = json!({
        "type": "set_website_consent",
        "consent": "revoked",
        "enabled": false
    });
    let revoke_resp = handle_host_message(&revoke_msg, &mut conn, &fg);
    assert_eq!(revoke_resp.get("status").and_then(|v| v.as_str()), Some("consent_updated"));
    assert_eq!(revoke_resp.get("websiteConsent").and_then(|v| v.as_str()), Some("revoked"));
    assert_eq!(revoke_resp.get("websiteTrackingEnabled").and_then(|v| v.as_bool()), Some(false));

    // Verify SQLite table updated
    let (c, e): (String, i64) = conn.query_row(
        "SELECT website_consent, website_tracking_enabled FROM tracking_settings LIMIT 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(c, "revoked");
    assert_eq!(e, 0);

    // 2. Explicitly grant website tracking from extension
    let grant_msg = json!({
        "type": "set_website_consent",
        "consent": "granted",
        "enabled": true
    });
    let grant_resp = handle_host_message(&grant_msg, &mut conn, &fg);
    assert_eq!(grant_resp.get("status").and_then(|v| v.as_str()), Some("consent_updated"));
    assert_eq!(grant_resp.get("websiteConsent").and_then(|v| v.as_str()), Some("granted"));
    assert_eq!(grant_resp.get("websiteTrackingEnabled").and_then(|v| v.as_bool()), Some(true));

    // Verify SQLite table updated
    let (c2, e2): (String, i64) = conn.query_row(
        "SELECT website_consent, website_tracking_enabled FROM tracking_settings LIMIT 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(c2, "granted");
    assert_eq!(e2, 1);
}

#[test]
fn test_handle_host_message_affirmative_write_acc_01() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    // Grant website tracking consent in tracking_settings
    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let msg = json!({
        "version": 1,
        "domain": "github.com",
        "browserFamily": "chrome"
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("recorded"));
    assert_eq!(resp.get("domain").and_then(|v| v.as_str()), Some("github.com"));
    assert_eq!(resp.get("browserFamily").and_then(|v| v.as_str()), Some("chrome"));
    let cycle_date = resp.get("cycleDate").and_then(|v| v.as_str()).unwrap();

    // Verify row was persisted in SQLite daily_domain_observations
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM daily_domain_observations WHERE cycle_date = ?1 AND browser_family = 'chrome' AND domain = 'github.com'",
        [cycle_date],
        |r| r.get(0),
    ).expect("Query count should succeed");
    assert_eq!(count, 1);
}

#[test]
fn test_handle_host_message_website_duration_delta() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    // Seed authoritative browser foreground time for today's cycle date
    let (cycle_date, _, _) = crate::tracker::get_current_cycle_context("00:00", "auto");
    conn.execute(
        "INSERT INTO daily_app_aggregates (
            id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at
        ) VALUES ('app_brave_host', 'u1', 'd1', ?1, 'brave.exe', 'Browsing', 'Productive', 3600, datetime('now'), datetime('now'))",
        rusqlite::params![cycle_date],
    ).unwrap();

    let msg1 = json!({
        "type": "record_website_activity",
        "domain": "stackoverflow.com",
        "browserFamily": "brave",
        "duration_delta_seconds": 25,
        "sessionId": "sess_so_1",
        "endTime": "2026-11-20T10:00:25Z"
    });

    let resp1 = handle_host_message(&msg1, &mut conn, &fg);
    assert_eq!(resp1.get("status").and_then(|v| v.as_str()), Some("recorded"));
    assert_eq!(resp1.get("domain").and_then(|v| v.as_str()), Some("stackoverflow.com"));
    assert_eq!(resp1.get("browserFamily").and_then(|v| v.as_str()), Some("brave"));
    assert_eq!(resp1.get("activeSeconds").and_then(|v| v.as_i64()), Some(25));

    // Second delta: +15 seconds -> accumulated = 40s (distinct checkpoint endTime)
    let msg2 = json!({
        "type": "record_website_activity",
        "domain": "stackoverflow.com",
        "browserFamily": "brave",
        "duration_delta_seconds": 15,
        "sessionId": "sess_so_1",
        "endTime": "2026-11-20T10:00:40Z"
    });

    let resp2 = handle_host_message(&msg2, &mut conn, &fg);
    assert_eq!(resp2.get("status").and_then(|v| v.as_str()), Some("recorded"));
    assert_eq!(resp2.get("activeSeconds").and_then(|v| v.as_i64()), Some(40));

    // Verify row persisted in daily_browser_domain_aggregates
    let active_sec: i64 = conn.query_row(
        "SELECT active_seconds FROM daily_browser_domain_aggregates WHERE browser_family = 'brave' AND domain = 'stackoverflow.com'",
        [],
        |r| r.get(0),
    ).expect("Query active seconds should succeed");
    assert_eq!(active_sec, 40);
}

#[test]
fn test_handle_host_message_website_duration_background_suppressed() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: false, // User is NOT in the browser
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let msg = json!({
        "type": "record_website_activity",
        "domain": "youtube.com",
        "browserFamily": "chrome",
        "duration_delta_seconds": 60
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("background_suppressed"));

    // Verify ZERO seconds were written to daily_browser_domain_aggregates
    let count: i64 = conn.query_row(
        "SELECT count(*) FROM daily_browser_domain_aggregates WHERE domain = 'youtube.com'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(count, 0, "No duration may be credited when browser is not foreground");
}

#[test]
fn test_handle_host_message_fail_closed_consent_acc_02() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    // Revoke website tracking consent
    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'revoked', website_tracking_enabled = 0",
        [],
    ).expect("Failed to update tracking settings");

    let msg = json!({
        "version": 1,
        "domain": "github.com",
        "browserFamily": "chrome"
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("rejected_consent"));

    // Verify zero rows were written to daily_domain_observations
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM daily_domain_observations", [], |r| r.get(0))
        .expect("Query count should succeed");
    assert_eq!(count, 0);
}

#[test]
fn test_handle_host_message_foreground_spoofing_acc_03() {
    let mut conn = setup_test_db();
    // Simulate non-browser foreground (e.g. Code.exe or Desktop)
    let fg = MockForegroundChecker {
        is_foreground: false,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let msg = json!({
        "version": 1,
        "domain": "github.com",
        "browserFamily": "chrome"
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("background_suppressed"));

    // Verify zero rows persisted
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM daily_domain_observations", [], |r| r.get(0))
        .expect("Query count should succeed");
    assert_eq!(count, 0);
}

#[test]
fn test_handle_host_message_database_deduplication_acc_04() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let msg = json!({
        "version": 1,
        "domain": "slack.com",
        "browserFamily": "firefox"
    });

    // First write: "recorded"
    let resp1 = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp1.get("status").and_then(|v| v.as_str()), Some("recorded"));

    // Second write: "already_recorded" (idempotent)
    let resp2 = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp2.get("status").and_then(|v| v.as_str()), Some("already_recorded"));

    // Total rows in DB remains exactly 1
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM daily_domain_observations", [], |r| r.get(0))
        .expect("Query count should succeed");
    assert_eq!(count, 1);
}

#[test]
fn test_handle_host_message_excluded_domain() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0, excluded_domains = ?1",
        [r#"["slack.com", "confidential.internal"]"#],
    ).expect("Failed to update tracking settings");

    let msg = json!({
        "version": 1,
        "domain": "slack.com",
        "browserFamily": "chrome"
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("excluded"));
    assert_eq!(resp.get("domain").and_then(|v| v.as_str()), Some("slack.com"));

    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM daily_domain_observations", [], |r| r.get(0))
        .expect("Query count should succeed");
    assert_eq!(count, 0);
}

#[test]
fn test_handle_host_message_invalid_domains() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let test_invalid = vec![
        "http://github.com",
        "github.com/path",
        "192.168.1.1",
        "localhost",
        "user:pass@domain.com",
        "",
    ];

    for bad_domain in test_invalid {
        let msg = json!({
            "version": 1,
            "domain": bad_domain,
            "browserFamily": "chrome"
        });
        let resp = handle_host_message(&msg, &mut conn, &fg);
        assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("error"));
    }

    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM daily_domain_observations", [], |r| r.get(0))
        .expect("Query count should succeed");
    assert_eq!(count, 0);
}

#[test]
fn test_run_native_host_with_streams_full_flow() {
    let conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    // Prepare framed input stream with 2 messages: ping, then domain observation
    let mut input_stream = Vec::new();
    write_framed_message(&mut input_stream, &json!({ "type": "ping" })).unwrap();
    write_framed_message(
        &mut input_stream,
        &json!({ "domain": "daybit.app", "browserFamily": "edge" }),
    )
    .unwrap();

    let mut output_stream = Vec::new();
    let args = vec![
        "daybit-host.exe".to_string(),
        ALLOWED_CHROME_ORIGIN.to_string(),
    ];

    let exit_code = run_native_host_with_streams(
        Cursor::new(input_stream),
        &mut output_stream,
        &args,
        Some(conn),
        &fg,
    );

    assert_eq!(exit_code, 0);

    // Read back responses from output stream
    let mut out_cursor = Cursor::new(output_stream);
    let resp1 = read_framed_message(&mut out_cursor).unwrap().unwrap();
    assert_eq!(resp1.get("status").and_then(|v| v.as_str()), Some("pong"));
    assert_eq!(
        resp1.get("websiteConsent").and_then(|v| v.as_str()),
        Some("granted")
    );
    assert_eq!(
        resp1.get("websiteTrackingEnabled").and_then(|v| v.as_bool()),
        Some(true)
    );

    let resp2 = read_framed_message(&mut out_cursor).unwrap().unwrap();
    assert_eq!(resp2.get("status").and_then(|v| v.as_str()), Some("recorded"));
    assert_eq!(resp2.get("domain").and_then(|v| v.as_str()), Some("daybit.app"));
    assert_eq!(resp2.get("browserFamily").and_then(|v| v.as_str()), Some("edge"));

    // Check EOF
    let eof = read_framed_message(&mut out_cursor).unwrap();
    assert!(eof.is_none());
}

#[test]
fn test_resolve_database_path_prefers_roaming_appdata_and_blocks_dev_override_in_release() {
    let forged = "C:\\Temp\\forged_consent.db";
    let roaming = "C:\\Users\\Test\\AppData\\Roaming";
    let local = "C:\\Users\\Test\\AppData\\Local";

    // Release lockdown mode (allow_dev_override = false): must ignore forged DAYBIT_DB_PATH and use Roaming APPDATA
    let release_path = resolve_database_path_with(
        false,
        Some(forged),
        Some(roaming),
        Some(local),
        Some("/home/test"),
    )
    .expect("Release DB path should resolve");

    #[cfg(target_os = "windows")]
    assert_eq!(
        release_path,
        std::path::PathBuf::from(roaming)
            .join("app.daybit.desktop")
            .join("daybit.db")
    );

    // Debug/test mode (allow_dev_override = true): allows DAYBIT_DB_PATH
    let debug_path = resolve_database_path_with(
        true,
        Some(forged),
        Some(roaming),
        Some(local),
        Some("/home/test"),
    )
    .expect("Debug override DB path should resolve");
    assert_eq!(debug_path, std::path::PathBuf::from(forged));

    // Windows fallback when APPDATA is absent: falls back to LOCALAPPDATA
    #[cfg(target_os = "windows")]
    {
        let fallback_path = resolve_database_path_with(false, None, None, Some(local), None)
            .expect("Fallback LOCALAPPDATA path should resolve");
        assert_eq!(
            fallback_path,
            std::path::PathBuf::from(local)
                .join("app.daybit.desktop")
                .join("daybit.db")
        );
    }
}

#[test]
fn test_verify_caller_origin_strict_matching_rejects_spoofs() {
    #[cfg(target_os = "windows")]
    let host_dir = std::path::PathBuf::from(r"C:\Users\Test\AppData\Local\Daybit");
    #[cfg(not(target_os = "windows"))]
    let host_dir = std::path::PathBuf::from("/opt/daybit");

    let valid_ff_manifest = host_dir
        .join(ALLOWED_FIREFOX_MANIFEST_FILENAME)
        .to_string_lossy()
        .to_string();

    // 1. Accepted Chromium invocations: exact origin, optionally + --parent-window=<digits>
    assert!(verify_caller_origin_strict_with_host_dir(
        &["daybit-host.exe".to_string(), ALLOWED_CHROME_ORIGIN.to_string()],
        Some(&host_dir),
    )
    .is_ok());
    assert!(verify_caller_origin_strict_with_host_dir(
        &[
            "daybit-host.exe".to_string(),
            ALLOWED_CHROME_ORIGIN_NO_SLASH.to_string(),
            "--parent-window=12345".to_string(),
        ],
        Some(&host_dir),
    )
    .is_ok());

    // 2. Accepted Firefox 55+ two-argument invocation: sibling daybit-host-firefox.json + exact Gecko ID
    assert!(verify_caller_origin_strict_with_host_dir(
        &[
            "daybit-host.exe".to_string(),
            valid_ff_manifest.clone(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        Some(&host_dir),
    )
    .is_ok());

    #[cfg(target_os = "windows")]
    {
        // Case-insensitive drive letter / folder / filename match on Windows NTFS
        assert!(verify_caller_origin_strict_with_host_dir(
            &[
                "daybit-host.exe".to_string(),
                r"c:\users\test\appdata\local\daybit\DAYBIT-HOST-FIREFOX.JSON".to_string(),
                ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
            ],
            Some(&host_dir),
        )
        .is_ok());
    }

    // 3. Reject when host dir is unknown (fail closed for Firefox)
    assert!(matches!(
        verify_caller_origin_strict_with_host_dir(
            &[
                "daybit-host.exe".to_string(),
                valid_ff_manifest.clone(),
                ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
            ],
            None,
        ),
        Err(HostError::UnauthorizedOrigin(_))
    ));

    // 4. Exhaustive negative cases: arbitrary JSON paths, traversal, extra args, malformed flags, spoofs
    let mut bad_cases: Vec<Vec<String>> = vec![
        vec!["daybit-host.exe".to_string()],
        vec![
            "daybit-host.exe".to_string(),
            format!(" {} ", ALLOWED_CHROME_ORIGIN),
        ],
        vec![
            "daybit-host.exe".to_string(),
            format!("{}_evil/", ALLOWED_CHROME_ORIGIN_NO_SLASH),
        ],
        vec![
            "daybit-host.exe".to_string(),
            format!("{}/extra", ALLOWED_CHROME_ORIGIN_NO_SLASH),
        ],
        // Chromium malformed secondary arg & extra arg
        vec![
            "daybit-host.exe".to_string(),
            ALLOWED_CHROME_ORIGIN.to_string(),
            "--parent-window=abc".to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            ALLOWED_CHROME_ORIGIN.to_string(),
            "--parent-window=".to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            ALLOWED_CHROME_ORIGIN.to_string(),
            "--evil-flag".to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            ALLOWED_CHROME_ORIGIN.to_string(),
            "--parent-window=12345".to_string(),
            "--extra-arg".to_string(),
        ],
        // Secondary arg spoofing with malicious primary origin
        vec![
            "daybit-host.exe".to_string(),
            "chrome-extension://maliciousattackerid/".to_string(),
            ALLOWED_CHROME_ORIGIN.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            "chrome-extension://maliciousattackerid/".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        // Firefox single-arg shortcut rejected (Firefox passes 2 args: manifest path + extension ID)
        vec![
            "daybit-host.exe".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        // Firefox extra trailing argument rejected
        vec![
            "daybit-host.exe".to_string(),
            valid_ff_manifest.clone(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
            "--extra".to_string(),
        ],
        // Firefox arbitrary / unrelated JSON filename or wrong directory
        vec![
            "daybit-host.exe".to_string(),
            "/path/to/manifest.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            host_dir.join("evil.json").to_string_lossy().to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            host_dir.join("daybit-host-chrome.json").to_string_lossy().to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        // Firefox relative path rejected
        vec![
            "daybit-host.exe".to_string(),
            ALLOWED_FIREFOX_MANIFEST_FILENAME.to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        // Firefox whitespace-padded / URL scheme / control chars rejected
        vec![
            "daybit-host.exe".to_string(),
            format!(" {}", valid_ff_manifest),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            valid_ff_manifest.clone(),
            format!("{} ", ALLOWED_FIREFOX_EXTENSION_ID),
        ],
        vec![
            "daybit-host.exe".to_string(),
            format!("file:///{}", ALLOWED_FIREFOX_MANIFEST_FILENAME),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            format!("{}\0.json", valid_ff_manifest),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        // Firefox spoofed extension identifier
        vec![
            "daybit-host.exe".to_string(),
            valid_ff_manifest,
            "rogue@attacker.org".to_string(),
        ],
    ];

    #[cfg(target_os = "windows")]
    bad_cases.extend([
        // Unrelated Windows directory even with valid filename
        vec![
            "daybit-host.exe".to_string(),
            r"C:\Temp\daybit-host-firefox.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        // Subdirectory under Daybit
        vec![
            "daybit-host.exe".to_string(),
            r"C:\Users\Test\AppData\Local\Daybit\sub\daybit-host-firefox.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        // Path traversal (..) and current-dir (.) segments
        vec![
            "daybit-host.exe".to_string(),
            r"C:\Users\Test\AppData\Local\Daybit\..\Daybit\daybit-host-firefox.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            r"C:\Users\Test\AppData\Local\Daybit\.\daybit-host-firefox.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            r"..\Daybit\daybit-host-firefox.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        // Double slash, drive-relative, UNC, and \\?\ verbatim prefixes
        vec![
            "daybit-host.exe".to_string(),
            r"C:\Users\Test\AppData\Local\Daybit\\daybit-host-firefox.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            r"C:daybit-host-firefox.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            r"\\server\share\daybit-host-firefox.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
        vec![
            "daybit-host.exe".to_string(),
            r"\\?\C:\Users\Test\AppData\Local\Daybit\daybit-host-firefox.json".to_string(),
            ALLOWED_FIREFOX_EXTENSION_ID.to_string(),
        ],
    ]);

    for bad_args in bad_cases {
        assert!(
            matches!(
                verify_caller_origin_strict_with_host_dir(&bad_args, Some(&host_dir)),
                Err(HostError::UnauthorizedOrigin(_))
            ),
            "Must reject invalid args: {:?}",
            bad_args
        );
    }
}

#[test]
fn test_missing_database_lazy_handling_and_clean_framing() {
    let missing_db = std::env::temp_dir().join(format!(
        "daybit_missing_db_test_{}.db",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_file(&missing_db);

    let mut input_stream = Vec::new();
    write_framed_message(&mut input_stream, &json!({ "type": "ping" })).unwrap();
    write_framed_message(
        &mut input_stream,
        &json!({ "version": 1, "domain": "github.com", "browserFamily": "chrome" }),
    )
    .unwrap();

    let mut output_stream = Vec::new();
    let args = vec![
        "daybit-host.exe".to_string(),
        ALLOWED_CHROME_ORIGIN.to_string(),
    ];
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    let db_clone = missing_db.clone();
    let exit_code = run_native_host_with_streams_and_resolver(
        Cursor::new(input_stream),
        &mut output_stream,
        &args,
        None,
        &fg,
        move || Ok(db_clone.clone()),
    );

    // Exits 0 cleanly on EOF after consuming all stdin frames
    assert_eq!(exit_code, 0);

    let mut out_cursor = Cursor::new(output_stream);
    let resp1 = read_framed_message(&mut out_cursor).unwrap().unwrap();
    assert_eq!(resp1.get("status").and_then(|v| v.as_str()), Some("pong"));
    assert_eq!(
        resp1.get("databaseReady").and_then(|v| v.as_bool()),
        Some(false)
    );

    let resp2 = read_framed_message(&mut out_cursor).unwrap().unwrap();
    assert_eq!(resp2.get("status").and_then(|v| v.as_str()), Some("error"));
    assert!(resp2
        .get("message")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .contains("Database connection error"));

    assert!(read_framed_message(&mut out_cursor).unwrap().is_none());
}

#[test]
fn test_real_file_database_resolution_and_persistence() {
    let temp_dir = std::env::temp_dir().join(format!(
        "daybit_host_file_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let db_dir = temp_dir.join("app.daybit.desktop");
    std::fs::create_dir_all(&db_dir).unwrap();
    let db_path = db_dir.join("daybit.db");

    {
        let mut conn = Connection::open(&db_path).unwrap();
        crate::db::migrations::initialize_database_with_app(&mut conn, None).unwrap();
        conn.execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, created_at, updated_at) VALUES ('s1', 'u1', 'd1', 'granted', 'granted', 'prompt', 1, 1, 0, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')",
            [],
        )
        .unwrap();
    }

    let mut input_stream = Vec::new();
    write_framed_message(&mut input_stream, &json!({ "type": "ping" })).unwrap();
    write_framed_message(
        &mut input_stream,
        &json!({ "version": 1, "domain": "brave.com", "browserFamily": "brave" }),
    )
    .unwrap();

    let mut output_stream = Vec::new();
    let args = vec![
        "daybit-host.exe".to_string(),
        ALLOWED_CHROME_ORIGIN.to_string(),
    ];
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    let roaming_str = temp_dir.to_string_lossy().to_string();
    let exit_code = run_native_host_with_streams_and_resolver(
        Cursor::new(input_stream),
        &mut output_stream,
        &args,
        None,
        &fg,
        move || resolve_database_path_with(false, None, Some(&roaming_str), None, None),
    );
    assert_eq!(exit_code, 0);

    let mut out_cursor = Cursor::new(output_stream);
    let resp1 = read_framed_message(&mut out_cursor).unwrap().unwrap();
    assert_eq!(resp1.get("databaseReady").and_then(|v| v.as_bool()), Some(true));

    let resp2 = read_framed_message(&mut out_cursor).unwrap().unwrap();
    assert_eq!(resp2.get("status").and_then(|v| v.as_str()), Some("recorded"));
    assert_eq!(
        resp2.get("browserFamily").and_then(|v| v.as_str()),
        Some("brave")
    );

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn test_unauthorized_origin_returns_1_without_reading_untrusted_stdin() {
    let mut input_stream = Vec::new();
    write_framed_message(&mut input_stream, &json!({ "type": "ping" })).unwrap();

    let mut output_stream = Vec::new();
    let args = vec![
        "daybit-host.exe".to_string(),
        "chrome-extension://eviloriginextensionid/".to_string(),
    ];
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    let exit_code = run_native_host_with_streams(
        Cursor::new(input_stream),
        &mut output_stream,
        &args,
        None,
        &fg,
    );
    assert_eq!(exit_code, 1);
    assert!(
        output_stream.is_empty(),
        "Unauthorized caller must receive zero unsolicited stdout frames"
    );
}

#[test]
fn test_host_purge_race_two_connections_cannot_recreate_observation_after_purge() {
    let temp_dir = std::env::temp_dir().join(format!(
        "daybit_test_purge_race_{}",
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    ));
    std::fs::create_dir_all(&temp_dir).expect("Create temp dir");
    let db_path = temp_dir.join("daybit_purge_race.db");

    // Connection 1: Desktop connection
    let mut conn_desktop = Connection::open(&db_path).expect("Open desktop connection");
    conn_desktop
        .execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;")
        .expect("Configure WAL and busy timeout");

    // Run schema migrations on desktop connection
    crate::db::migrations::initialize_database_with_app(&mut conn_desktop, None).expect("Run migrations");

    // Initialize with affirmative consent granted
    conn_desktop
        .execute(
            "INSERT INTO tracking_settings (id, user_id, device_id, app_consent, website_consent, idle_consent, app_tracking_enabled, website_tracking_enabled, idle_detection_enabled, created_at, updated_at) \
             VALUES ('s1', 'u1', 'd1', 'granted', 'granted', 'granted', 1, 1, 1, datetime('now'), datetime('now'))",
            [],
        )
        .expect("Enable consent");

    // Connection 2: Native host connection to the same physical database file
    let mut conn_host = Connection::open(&db_path).expect("Open native host connection");
    conn_host
        .execute_batch("PRAGMA busy_timeout = 5000;")
        .expect("Configure host busy timeout");

    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    let msg = json!({
        "version": 1,
        "domain": "github.com",
        "browserFamily": "chrome"
    });

    // 1. Initial sanity check: Native host successfully writes an initial observation
    let resp1 = handle_host_message(&msg, &mut conn_host, &fg);
    assert_eq!(resp1.get("status").and_then(|v| v.as_str()), Some("recorded"));

    let obs_count_before: i64 = conn_desktop
        .query_row("SELECT COUNT(*) FROM daily_domain_observations", [], |r| r.get(0))
        .unwrap();
    assert_eq!(obs_count_before, 1, "Should have 1 recorded observation prior to purge");

    // 2. Desktop connection begins and commits a full purge transaction
    // This wipes all observations and resets tracking_settings to unconsented 'prompt' state.
    let purge_res = crate::db::queries::purge_all_user_data(&mut conn_desktop);
    assert!(purge_res.is_ok(), "Desktop purge must succeed");

    let obs_count_post_purge: i64 = conn_desktop
        .query_row("SELECT COUNT(*) FROM daily_domain_observations", [], |r| r.get(0))
        .unwrap();
    assert_eq!(obs_count_post_purge, 0, "Desktop DB must have 0 observations after purge");

    // 3. Now simulate the Native Host request that was initiated before purge
    // The host connection calls handle_host_message for a new domain
    let msg2 = json!({
        "version": 1,
        "domain": "stackoverflow.com",
        "browserFamily": "chrome"
    });

    let resp2 = handle_host_message(&msg2, &mut conn_host, &fg);

    // Because handle_host_message re-verifies consent inside its serialized IMMEDIATE
    // write transaction, it observes that website_consent is now 'prompt', immediately aborts,
    // and returns 'rejected_consent' without writing any row.
    assert_eq!(
        resp2.get("status").and_then(|v| v.as_str()),
        Some("rejected_consent"),
        "Host request must be rejected due to reset consent in tracking_settings"
    );

    // 4. Verify on BOTH connections that daily_domain_observations has ZERO rows
    let obs_count_final_desktop: i64 = conn_desktop
        .query_row("SELECT COUNT(*) FROM daily_domain_observations", [], |r| r.get(0))
        .unwrap();
    assert_eq!(obs_count_final_desktop, 0, "No observation recreated on desktop connection");

    let obs_count_final_host: i64 = conn_host
        .query_row("SELECT COUNT(*) FROM daily_domain_observations", [], |r| r.get(0))
        .unwrap();
    assert_eq!(obs_count_final_host, 0, "No observation recreated on host connection");

    // Clean up temporary database files
    drop(conn_desktop);
    drop(conn_host);
    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn test_reconcile_foreground_interval_valid_recent_blur() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: false, // User blurred/switched away from Brave
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let (cycle_date, _, _) = crate::tracker::get_current_cycle_context("00:00", "auto");
    conn.execute(
        "INSERT INTO daily_app_aggregates (
            id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at
        ) VALUES ('app_brave_recon', 'u1', 'd1', ?1, 'brave.exe', 'Browsing', 'Productive', 3600, datetime('now'), datetime('now'))",
        rusqlite::params![cycle_date],
    ).unwrap();

    let now_iso = chrono::Utc::now().to_rfc3339();
    let start_iso = (chrono::Utc::now() - chrono::Duration::seconds(10)).to_rfc3339();

    let msg = json!({
        "type": "record_website_activity",
        "domain": "github.com",
        "browserFamily": "brave",
        "duration_delta_seconds": 10,
        "sessionId": "sess_blur_1",
        "startTime": start_iso,
        "endTime": now_iso
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("recorded"));
    assert_eq!(resp.get("recordedDelta").and_then(|v| v.as_i64()), Some(10));
    assert_eq!(resp.get("requestedDelta").and_then(|v| v.as_i64()), Some(10));
    assert_eq!(resp.get("activeSeconds").and_then(|v| v.as_i64()), Some(10));
}

#[test]
fn test_reconcile_foreground_interval_unrelated_app_conflict() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: false,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let (cycle_date, _, _) = crate::tracker::get_current_cycle_context("00:00", "auto");
    conn.execute(
        "INSERT INTO daily_app_aggregates (
            id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at
        ) VALUES ('app_brave_conflict', 'u1', 'd1', ?1, 'brave.exe', 'Browsing', 'Productive', 3600, datetime('now'), datetime('now'))",
        rusqlite::params![cycle_date],
    ).unwrap();

    let now = chrono::Utc::now();
    let start_iso = (now - chrono::Duration::seconds(10)).to_rfc3339();
    let end_iso = now.to_rfc3339();

    // Insert an active session for an unrelated application (code.exe) during the exact same interval
    conn.execute(
        "INSERT INTO activity_sessions (
            id, user_id, device_id, source, source_type, app_name, start_time, end_time, duration_seconds,
            detail_level, classification, category, sync_status, version, created_at, updated_at
        ) VALUES ('sess_code_conflict', 'u1', 'd1', 'desktop_agent', 'app', 'code.exe', ?1, ?2, 10,
            'detailed', 'Productive', 'Development', 'local_only', 1, ?2, ?2)",
        rusqlite::params![start_iso, end_iso],
    ).unwrap();

    // Background Brave tab attempts to report dwell duration during the time code.exe was foregrounded
    let msg = json!({
        "type": "record_website_activity",
        "domain": "chatgpt.com",
        "browserFamily": "brave",
        "duration_delta_seconds": 10,
        "sessionId": "sess_bg_stolen",
        "startTime": start_iso,
        "endTime": end_iso
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("background_suppressed"));

    // Verify 0 seconds recorded
    let count: i64 = conn.query_row(
        "SELECT count(*) FROM daily_browser_domain_aggregates WHERE domain = 'chatgpt.com'",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(count, 0, "Conflicting unrelated app activity must suppress website duration");
}

#[test]
fn test_reconcile_foreground_interval_stale_time_rejected() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: false,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let (cycle_date, _, _) = crate::tracker::get_current_cycle_context("00:00", "auto");
    conn.execute(
        "INSERT INTO daily_app_aggregates (
            id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at
        ) VALUES ('app_brave_stale', 'u1', 'd1', ?1, 'brave.exe', 'Browsing', 'Productive', 3600, datetime('now'), datetime('now'))",
        rusqlite::params![cycle_date],
    ).unwrap();

    // 60 seconds ago (exceeds 15s recency threshold)
    let stale_end_iso = (chrono::Utc::now() - chrono::Duration::seconds(60)).to_rfc3339();
    let stale_start_iso = (chrono::Utc::now() - chrono::Duration::seconds(70)).to_rfc3339();

    let msg = json!({
        "type": "record_website_activity",
        "domain": "practicepaper.in",
        "browserFamily": "brave",
        "duration_delta_seconds": 10,
        "sessionId": "sess_stale_1",
        "startTime": stale_start_iso,
        "endTime": stale_end_iso
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("background_suppressed"));
}

#[test]
fn test_handle_host_message_partially_capped_ipc_contract() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let (cycle_date, _, _) = crate::tracker::get_current_cycle_context("00:00", "auto");
    // Authoritative browser foreground has only 15 seconds total
    conn.execute(
        "INSERT INTO daily_app_aggregates (
            id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at
        ) VALUES ('app_edge_partial', 'u1', 'd1', ?1, 'msedge.exe', 'Browsing', 'Productive', 15, datetime('now'), datetime('now'))",
        rusqlite::params![cycle_date],
    ).unwrap();

    // Extension requests 25 seconds
    let msg = json!({
        "type": "record_website_activity",
        "domain": "docs.rs",
        "browserFamily": "edge",
        "duration_delta_seconds": 25,
        "sessionId": "sess_edge_1",
        "endTime": chrono::Utc::now().to_rfc3339()
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("partially_capped"));
    assert_eq!(resp.get("recordedDelta").and_then(|v| v.as_i64()), Some(15));
    assert_eq!(resp.get("requestedDelta").and_then(|v| v.as_i64()), Some(25));
    assert_eq!(resp.get("activeSeconds").and_then(|v| v.as_i64()), Some(15));
}

#[test]
fn test_handle_host_message_capped_unallocated_ipc_contract() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let (cycle_date, _, _) = crate::tracker::get_current_cycle_context("00:00", "auto");
    // Authoritative browser foreground has 20 seconds total
    conn.execute(
        "INSERT INTO daily_app_aggregates (
            id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at
        ) VALUES ('app_edge_capped', 'u1', 'd1', ?1, 'msedge.exe', 'Browsing', 'Productive', 20, datetime('now'), datetime('now'))",
        rusqlite::params![cycle_date],
    ).unwrap();

    // Pre-attribute all 20 seconds to domain1
    conn.execute(
        "INSERT INTO daily_browser_domain_aggregates (
            cycle_date, browser_family, domain, active_seconds, category, classification, created_at, updated_at
        ) VALUES (?1, 'edge', 'crates.io', 20, 'Browsing', 'Neutral', datetime('now'), datetime('now'))",
        rusqlite::params![cycle_date],
    ).unwrap();

    // Extension requests 10 seconds for domain2 - ceiling is reached!
    let msg = json!({
        "type": "record_website_activity",
        "domain": "docs.rs",
        "browserFamily": "edge",
        "duration_delta_seconds": 10,
        "sessionId": "sess_edge_2",
        "endTime": chrono::Utc::now().to_rfc3339()
    });

    let resp = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp.get("status").and_then(|v| v.as_str()), Some("capped_unallocated"));
    assert_eq!(resp.get("recordedDelta").and_then(|v| v.as_i64()), Some(0));
    assert_eq!(resp.get("requestedDelta").and_then(|v| v.as_i64()), Some(10));
}

#[test]
fn test_handle_host_message_duration_duplicate_already_recorded_ipc_contract() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).expect("Failed to update tracking settings");

    let (cycle_date, _, _) = crate::tracker::get_current_cycle_context("00:00", "auto");
    conn.execute(
        "INSERT INTO daily_app_aggregates (
            id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at
        ) VALUES ('app_brave_dup', 'u1', 'd1', ?1, 'brave.exe', 'Browsing', 'Productive', 3600, datetime('now'), datetime('now'))",
        rusqlite::params![cycle_date],
    ).unwrap();

    let end_iso = chrono::Utc::now().to_rfc3339();
    let msg = json!({
        "type": "record_website_activity",
        "domain": "github.com",
        "browserFamily": "brave",
        "duration_delta_seconds": 10,
        "sessionId": "sess_exact_dup",
        "endTime": end_iso
    });

    let resp1 = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp1.get("status").and_then(|v| v.as_str()), Some("recorded"));
    assert_eq!(resp1.get("recordedDelta").and_then(|v| v.as_i64()), Some(10));

    // Send exact same interval checkpoint token again
    let resp2 = handle_host_message(&msg, &mut conn, &fg);
    assert_eq!(resp2.get("status").and_then(|v| v.as_str()), Some("already_recorded"));
    assert_eq!(resp2.get("recordedDelta").and_then(|v| v.as_i64()), Some(0));
    assert_eq!(resp2.get("requestedDelta").and_then(|v| v.as_i64()), Some(10));
    assert_eq!(resp2.get("activeSeconds").and_then(|v| v.as_i64()), Some(10));
}

#[test]
fn test_handle_host_message_overlapping_race_checkpoint_dedup_and_youtube_consent() {
    let mut conn = setup_test_db();
    let fg = MockForegroundChecker {
        is_foreground: true,
    };

    // 1. Verify Migration V7 YouTube consent defaults are fail-closed ('prompt', false)
    let ping_default = handle_host_message(&json!({ "type": "ping" }), &mut conn, &fg);
    assert_eq!(ping_default.get("youtubeConsent").and_then(|v| v.as_str()), Some("prompt"));
    assert_eq!(ping_default.get("youtubeTrackingEnabled").and_then(|v| v.as_bool()), Some(false));

    // Grant website consent, keep YouTube consent at 'prompt'
    conn.execute(
        "UPDATE tracking_settings SET website_consent = 'granted', website_tracking_enabled = 1, is_paused = 0",
        [],
    ).unwrap();

    let (cycle_date, _, _) = crate::tracker::get_current_cycle_context("00:00", "auto");
    conn.execute(
        "INSERT INTO daily_app_aggregates (
            id, user_id, device_id, date, app_name, category, classification, total_seconds, created_at, updated_at
        ) VALUES ('app_brave_yt', 'u1', 'd1', ?1, 'brave.exe', 'Browsing', 'Neutral', 3600, datetime('now'), datetime('now'))",
        rusqlite::params![cycle_date],
    ).unwrap();

    let start_iso = (chrono::Utc::now() - chrono::Duration::seconds(20)).to_rfc3339();
    let end_iso_1 = chrono::Utc::now().to_rfc3339();
    let end_iso_2 = (chrono::Utc::now() + chrono::Duration::milliseconds(25)).to_rfc3339();

    // 2. When YouTube consent is 'prompt', native host MUST strip YouTube URL fail-closed
    let msg_unconsented = json!({
        "domain": "youtube.com",
        "browserFamily": "brave",
        "duration_delta_seconds": 20,
        "sessionId": "sess_yt_race",
        "startTime": start_iso,
        "endTime": end_iso_1,
        "detailLevel": "detailed",
        "channel_id": "UCabcdefghijklmnopqrstuv",
        "channel_handle": "@fixturechannel",
        "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    });
    let r_unconsented = handle_host_message(&msg_unconsented, &mut conn, &fg);
    assert_eq!(r_unconsented.get("status").and_then(|v| v.as_str()), Some("recorded"));
    assert_eq!(r_unconsented.get("recordedDelta").and_then(|v| v.as_i64()), Some(20));

    let stored_url_unconsented: Option<String> = conn.query_row(
        "SELECT url FROM activity_sessions WHERE id LIKE 'sess_yt_race%' LIMIT 1",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(stored_url_unconsented, None, "YouTube URL must be scrubbed when youtube_consent != granted");

    let scrubbed: bool = conn.query_row(
        "SELECT channel_id IS NULL AND canonical_channel_id IS NULL
         FROM activity_sessions WHERE id LIKE 'sess_yt_race%' LIMIT 1", [], |r| r.get(0)
    ).unwrap();
    assert!(scrubbed, "Both identities require authoritative YouTube consent");

    // 3. Concurrent duplicate race 25ms later with SAME (sessionId, startTime) & slightly different endTime MUST be dropped
    let msg_race = json!({
        "domain": "youtube.com",
        "browserFamily": "brave",
        "duration_delta_seconds": 20,
        "sessionId": "sess_yt_race",
        "startTime": start_iso,
        "endTime": end_iso_2,
        "detailLevel": "detailed"
    });
    let r_race = handle_host_message(&msg_race, &mut conn, &fg);
    assert_eq!(r_race.get("status").and_then(|v| v.as_str()), Some("already_recorded"));
    assert_eq!(r_race.get("recordedDelta").and_then(|v| v.as_i64()), Some(0));
    assert_eq!(r_race.get("activeSeconds").and_then(|v| v.as_i64()), Some(20));

    // 4. Grant YouTube consent via set_youtube_consent IPC -> ping & URL persistence become active
    let grant_resp = handle_host_message(&json!({
        "type": "set_youtube_consent",
        "consent": "granted",
        "enabled": true
    }), &mut conn, &fg);
    assert_eq!(grant_resp.get("status").and_then(|v| v.as_str()), Some("consent_updated"));
    assert_eq!(grant_resp.get("youtubeConsent").and_then(|v| v.as_str()), Some("granted"));
    assert_eq!(grant_resp.get("youtubeTrackingEnabled").and_then(|v| v.as_bool()), Some(true));

    let ping_granted = handle_host_message(&json!({ "type": "ping" }), &mut conn, &fg);
    assert_eq!(ping_granted.get("youtubeConsent").and_then(|v| v.as_str()), Some("granted"));
    assert_eq!(ping_granted.get("youtubeTrackingEnabled").and_then(|v| v.as_bool()), Some(true));

    let msg_consented = json!({
        "domain": "youtube.com",
        "browserFamily": "brave",
        "duration_delta_seconds": 15,
        "sessionId": "sess_yt_consented",
        "startTime": (chrono::Utc::now() - chrono::Duration::seconds(15)).to_rfc3339(),
        "endTime": chrono::Utc::now().to_rfc3339(),
        "detailLevel": "detailed",
        "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    });
    let r_consented = handle_host_message(&msg_consented, &mut conn, &fg);
    assert_eq!(r_consented.get("status").and_then(|v| v.as_str()), Some("recorded"));
    let stored_url_consented: Option<String> = conn.query_row(
        "SELECT url FROM activity_sessions WHERE id LIKE 'sess_yt_consented%' LIMIT 1",
        [],
        |r| r.get(0),
    ).unwrap();
    assert_eq!(stored_url_consented.as_deref(), Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
}

#[test]
fn test_open_host_database_creates_pre_migration_backup_on_v7_upgrade() {
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let temp_dir = std::env::temp_dir().join(format!("daybit_cp56_backup_test_{}", unique));
    let _ = std::fs::remove_dir_all(&temp_dir);
    std::fs::create_dir_all(&temp_dir).unwrap();
    let db_path = temp_dir.join("daybit.test.db");

    {
        let mut conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS _schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL,
                checksum TEXT NOT NULL
            );"
        ).unwrap();
        crate::db::migrations::run_migrations(&mut conn, Some(7)).unwrap();
    }

    let upgraded = crate::native_host::open_host_database(&db_path).expect("Host DB open + migration should succeed");
    let ver = crate::db::migrations::get_current_schema_version(&upgraded).unwrap();
    assert!(ver >= 10, "Expected upgraded schema >= 10, got {}", ver);

    let backups_dir = temp_dir.join("backups");
    assert!(backups_dir.exists(), "Pre-migration backups directory must exist");
    let backup_files: Vec<_> = std::fs::read_dir(&backups_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("daybit_pre_migration_v7_"))
        .collect();
    assert!(!backup_files.is_empty(), "Expected at least one pre-migration v7 backup file");
    drop(upgraded);
    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn test_resolve_database_path_blank_dev_override_does_not_leak_to_prod() {
    let p_empty = crate::native_host::resolve_database_path_with(
        true,
        Some(""),
        Some(r"C:\Users\Test\AppData\Roaming"),
        None,
        None,
    )
    .unwrap();
    let p_ws = crate::native_host::resolve_database_path_with(
        true,
        Some("   "),
        Some(r"C:\Users\Test\AppData\Roaming"),
        None,
        None,
    )
    .unwrap();
    // Both must resolve deterministically without panicking; in resolve_database_path(), blank DAYBIT_DB_PATH is filtered before calling resolve_database_path_with
    assert!(p_empty.to_string_lossy().contains("app.daybit.desktop"));
    assert!(p_ws.to_string_lossy().contains("app.daybit.desktop"));
}

#[test]
fn duration_crosses_reset_and_preserves_both_cycle_totals_on_retry() {
    let mut conn = setup_test_db();
    conn.execute("UPDATE tracking_settings SET website_consent='granted', website_tracking_enabled=1,
        cycle_reset_time='00:30', cycle_timezone='UTC'", []).unwrap();
    for date in ["2026-11-29", "2026-11-30"] {
        conn.execute("INSERT INTO daily_app_aggregates
            (id,user_id,device_id,date,app_name,category,classification,total_seconds,created_at,updated_at)
            VALUES (?1,'u','d',?1,'brave.exe','Browsing','Neutral',30,datetime('now'),datetime('now'))",
            [date]).unwrap();
    }
    let msg = json!({"domain":"fixture.example","browserFamily":"brave","duration_delta_seconds":10,
        "sessionId":"cross","startTime":"2026-11-30T00:29:57Z","endTime":"2026-11-30T00:30:07Z","detailLevel":"detailed"});
    let fg = MockForegroundChecker { is_foreground: true };
    assert_eq!(handle_host_message(&msg,&mut conn,&fg)["recordedDelta"],10);
    assert_eq!(handle_host_message(&msg,&mut conn,&fg)["status"],"already_recorded");
    let mut stmt = conn.prepare("SELECT cycle_date,duration_seconds FROM website_sessions ORDER BY cycle_date").unwrap();
    let actual = stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?)))
        .unwrap().collect::<Result<Vec<_>,_>>().unwrap();
    assert_eq!(actual,vec![("2026-11-29".into(),3),("2026-11-30".into(),7)]);
}

#[test]
fn failed_detailed_insert_rolls_back_aggregate_and_retry_markers() {
    let mut conn = setup_test_db();
    conn.execute("UPDATE tracking_settings SET website_consent='granted',website_tracking_enabled=1,
        cycle_reset_time='00:00',cycle_timezone='UTC'",[]).unwrap();
    conn.execute("INSERT INTO daily_app_aggregates
        (id,user_id,device_id,date,app_name,category,classification,total_seconds,created_at,updated_at)
        VALUES ('app','u','d','2026-11-29','brave.exe','Browsing','Neutral',30,datetime('now'),datetime('now'))",[]).unwrap();
    conn.execute_batch("CREATE TRIGGER fail_fixture BEFORE INSERT ON activity_sessions BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
    let msg=json!({"domain":"fixture.example","browserFamily":"brave","duration_delta_seconds":5,"sessionId":"atomic",
        "startTime":"2026-11-29T10:59:59Z","endTime":"2026-11-29T11:00:04Z","detailLevel":"detailed"});
    let fg=MockForegroundChecker { is_foreground:true };
    assert_eq!(handle_host_message(&msg,&mut conn,&fg)["status"],"error");
    for table in ["website_sessions","website_duration_checkpoints","daily_browser_domain_aggregates"] {
        assert_eq!(conn.query_row(&format!("SELECT COUNT(*) FROM {table}"),[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }
    conn.execute_batch("DROP TRIGGER fail_fixture").unwrap();
    assert_eq!(handle_host_message(&msg,&mut conn,&fg)["recordedDelta"],5);
}
