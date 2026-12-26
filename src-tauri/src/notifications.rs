use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeNotificationCapabilities {
    pub supported: bool,
    pub platform: String,
    pub mechanism: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeNotificationResult {
    pub supported: bool,
    pub attempted: bool,
    pub delivered: bool,
    pub platform: String,
    pub detail: Option<String>,
}

pub fn get_capabilities() -> NativeNotificationCapabilities {
    #[cfg(target_os = "windows")]
    {
        NativeNotificationCapabilities {
            supported: true,
            platform: "windows".to_string(),
            mechanism: "winrt_toast".to_string(),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        NativeNotificationCapabilities {
            supported: false,
            platform: std::env::consts::OS.to_string(),
            mechanism: "unsupported".to_string(),
        }
    }
}

pub fn escape_xml(input: &str) -> String {
    input
        .replace('\0', "")
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn build_toast_xml(title: &str, body: &str, silent: bool) -> String {
    let safe_title = escape_xml(title);
    let safe_body = escape_xml(body);
    let audio_node = if silent {
        r#"<audio silent="true"/>"#
    } else {
        ""
    };
    format!(
        r#"<toast><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual>{}</toast>"#,
        safe_title, safe_body, audio_node
    )
}

#[cfg(target_os = "windows")]
pub fn send_native_notification(
    title: &str,
    body: &str,
    silent: bool,
    app_id: Option<&str>,
) -> NativeNotificationResult {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let toast_xml = build_toast_xml(title, body, silent);
    let encoded_xml = toast_xml.replace('\'', "''");
    // Use PowerShell AUMID when running unpackaged in DEV, or Daybit AUMID if provided
    let resolved_app_id = app_id
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe")
        .replace('\'', "''");

    let script = format!(
        "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
         [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null; \
         $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; \
         $xml.LoadXml('{xml}'); \
         $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
         [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{app_id}').Show($toast);",
        xml = encoded_xml,
        app_id = resolved_app_id
    );

    match Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        Ok(out) if out.status.success() => NativeNotificationResult {
            supported: true,
            attempted: true,
            delivered: true,
            platform: "windows".to_string(),
            detail: None,
        },
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            NativeNotificationResult {
                supported: true,
                attempted: true,
                delivered: false,
                platform: "windows".to_string(),
                detail: Some(if stderr.is_empty() {
                    format!("PowerShell exited with status {}", out.status)
                } else {
                    stderr
                }),
            }
        }
        Err(e) => NativeNotificationResult {
            supported: true,
            attempted: true,
            delivered: false,
            platform: "windows".to_string(),
            detail: Some(e.to_string()),
        },
    }
}

#[cfg(not(target_os = "windows"))]
pub fn send_native_notification(
    _title: &str,
    _body: &str,
    _silent: bool,
    _app_id: Option<&str>,
) -> NativeNotificationResult {
    NativeNotificationResult {
        supported: false,
        attempted: false,
        delivered: false,
        platform: std::env::consts::OS.to_string(),
        detail: Some("Native OS notifications are not implemented for this platform.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_toast_xml_escaping_and_silent_audio() {
        let xml = build_toast_xml("Goal & Streak <1>", "You hit \"100%\" today's goal", true);
        assert!(xml.contains("Goal &amp; Streak &lt;1&gt;"));
        assert!(xml.contains("You hit &quot;100%&quot; today&apos;s goal"));
        assert!(xml.contains(r#"<audio silent="true"/>"#));

        let loud_xml = build_toast_xml("Daybit", "Milestone reached", false);
        assert!(!loud_xml.contains(r#"<audio silent="true"/>"#));
    }

    #[test]
    fn test_capabilities_platform_separation() {
        let caps = get_capabilities();
        #[cfg(target_os = "windows")]
        {
            assert!(caps.supported);
            assert_eq!(caps.platform, "windows");
        }
    }
}
