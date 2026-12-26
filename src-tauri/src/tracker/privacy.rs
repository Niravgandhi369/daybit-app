/// Approved Option B Window-Title Privacy Engine
/// Standard: Phase 2.6 Approved Architecture Baseline (Section 1.1)
/// 
/// Privacy Invariants:
/// - Process-Level Gate: GetWindowTextW is never called for web browsers, communication tools, or non-designated apps.
/// - Transient In-Memory Evaluation: Window titles for designated developer/creative tools are retrieved into
///   transient memory solely to apply filtering and sanitization rules.
/// - Sanitization: Filesystem paths, email addresses, and security tokens are redacted; max length clamped to 120 chars.
/// - Non-Persistence: Raw window titles, browser web page titles, and communication channel names are NEVER persisted.

const DESIGNATED_DESKTOP_TOOLS: &[&str] = &[
    // IDEs & Code Editors
    "code.exe",
    "devenv.exe",
    "idea64.exe",
    "pycharm64.exe",
    "webstorm64.exe",
    "clion64.exe",
    "rider64.exe",
    "sublime_text.exe",
    "notepad++.exe",
    "cursor.exe",
    "zed.exe",
    "nvim.exe",
    "vim.exe",
    "emacs.exe",
    "androidstudio64.exe",
    
    // Terminals & Consoles
    "windowsterminal.exe",
    "powershell.exe",
    "pwsh.exe",
    "cmd.exe",
    "alacritty.exe",
    "wezterm-gui.exe",
    "hyper.exe",
    "mintty.exe",
    "conhost.exe",
    "git-bash.exe",

    // Design Tools & 3D Suites
    "figma.exe",
    "photoshop.exe",
    "illustrator.exe",
    "blender.exe",
    "canva.exe",
    "inkscape.exe",
    "gimp.exe",
    "affinitydesigner.exe",
    "affinityphoto.exe",
];

const BROWSER_AND_COMMUNICATION_APPS: &[&str] = &[
    // Web Browsers (Strictly NO window titles collected via Windows agent)
    "chrome.exe",
    "msedge.exe",
    "firefox.exe",
    "brave.exe",
    "opera.exe",
    "vivaldi.exe",
    "arc.exe",
    "tor.exe",
    "safari.exe",
    "chromium.exe",

    // Communication, Meetings & Email
    "slack.exe",
    "teams.exe",
    "ms-teams.exe",
    "discord.exe",
    "zoom.exe",
    "outlook.exe",
    "thunderbird.exe",
    "telegram.exe",
    "whatsapp.exe",
    "signal.exe",
    "skype.exe",
    "webex.exe",
    "element.exe",

    // Password Managers & Security
    "1password.exe",
    "keepass.exe",
    "bitwarden.exe",
    "lastpass.exe",
];

pub fn is_title_collection_allowed(process_name: &str) -> bool {
    let lower = process_name.to_lowercase();
    for &tool in DESIGNATED_DESKTOP_TOOLS {
        if lower == tool {
            return true;
        }
    }
    false
}

pub fn is_browser_or_comm_app(process_name: &str) -> bool {
    let lower = process_name.to_lowercase();
    for &app in BROWSER_AND_COMMUNICATION_APPS {
        if lower == app {
            return true;
        }
    }
    false
}

/// Sanitizes a window title according to Option B requirements:
/// - Strips file system paths (e.g. C:\Users\... or /home/...)
/// - Strips email addresses
/// - Strips auth tokens, hashes, and API keys
/// - Clamps max title length to 120 characters
pub fn sanitize_window_title(raw_title: &str) -> String {
    let mut title = raw_title.trim().to_string();

    // 1. Remove Windows drive paths: C:\...\...
    while let Some(start_idx) = title.find(":\\") {
        if start_idx >= 1 {
            let drive_start = start_idx - 1;
            let path_end = title[start_idx..]
                .find(|c: char| c.is_whitespace() || c == '-' || c == '|' || c == '(' || c == ')')
                .map(|idx| start_idx + idx)
                .unwrap_or(title.len());
            
            title.replace_range(drive_start..path_end, "[path]");
        } else {
            break;
        }
    }

    // 2. Remove Unix-style paths: /Users/... or /home/...
    for prefix in &["/Users/", "/home/", "/var/", "/etc/"] {
        while let Some(start_idx) = title.find(prefix) {
            let path_end = title[start_idx..]
                .find(|c: char| c.is_whitespace() || c == '-' || c == '|' || c == ')')
                .map(|idx| start_idx + idx)
                .unwrap_or(title.len());
            title.replace_range(start_idx..path_end, "[path]");
        }
    }

    // 3. Remove email addresses: name@domain.tld
    if title.contains('@') {
        let words: Vec<&str> = title.split_whitespace().collect();
        let mut clean_words = Vec::new();
        for w in words {
            if w.contains('@') && w.contains('.') {
                clean_words.push("[email]");
            } else {
                clean_words.push(w);
            }
        }
        title = clean_words.join(" ");
    }

    // 4. Remove obvious security tokens / hex secrets (> 20 contiguous hex chars)
    let words: Vec<&str> = title.split_whitespace().collect();
    let mut scrubbed_words = Vec::new();
    let mut redact_next_word = false;
    for w in words {
        if redact_next_word {
            redact_next_word = false;
            continue;
        }

        let lower = w.to_ascii_lowercase();
        if lower == "bearer" {
            scrubbed_words.push("[secret]");
            redact_next_word = true;
            continue;
        }

        let is_token = w.len() >= 24 && w.chars().all(|c| c.is_ascii_hexdigit() || c == '-' || c == '_');
        if is_token || lower.starts_with("token=") {
            scrubbed_words.push("[secret]");
        } else {
            scrubbed_words.push(w);
        }
    }
    title = scrubbed_words.join(" ");

    // 5. Length clamp
    if title.chars().count() > 120 {
        title = title.chars().take(117).collect();
        title.push_str("...");
    }

    title
}

/// Applies Option B privacy policy to foreground process and raw title
pub fn resolve_private_window_title(process_name: &str, raw_title: Option<&str>) -> Option<String> {
    if is_browser_or_comm_app(process_name) {
        // Strict invariant: Browsers and comm tools NEVER collect window title
        return None;
    }

    if !is_title_collection_allowed(process_name) {
        // Non-designated desktop tools do not collect window title
        return None;
    }

    let title = raw_title?;
    let sanitized = sanitize_window_title(title);
    if sanitized.is_empty() {
        None
    } else {
        Some(sanitized)
    }
}

