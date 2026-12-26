# Daybit — Privacy Policy
**Draft for Public Beta Review**

*Last updated: November 2026*  
*Document Version: 1.0.0-beta (DRAFT)*

---

> [!IMPORTANT]
> **LEGAL NOTICE & STATUS:** This document is a draft privacy policy prepared for internal and legal counsel review prior to the Daybit Public Beta launch. Bracketed items (e.g., `[LEGAL_ENTITY_NAME]`, `[CONTACT_EMAIL]`) denote operational and governance decisions requiring formal approval by the project owner and qualified legal counsel before public deployment.

---

## 1. Introduction and Core Philosophy

Daybit is a personal productivity and screen time analytics platform designed with a **strict local-first and privacy-first architecture**. 

Unlike conventional productivity and employee-monitoring software, Daybit is built to be a self-contained personal utility:
- **Local Storage by Default:** Tracked application activity, browser-level active-time aggregates, qualitative domain observations, and study data are stored locally. Daybit does not record browsing history or full URLs.
- **Zero Remote Telemetry:** Daybit does not transmit activity logs, window titles, URLs, usage metrics, crash reports, or diagnostic telemetry to any remote server or third party.
- **No Keystroke or Screen Recording:** Daybit does not capture screenshots, record keystrokes, monitor clipboards, or intercept network traffic.
- **User Ownership:** Your productivity data belongs entirely to you. You maintain complete control over data retention, tracking exclusions, and deletion.

---

## 2. Information Daybit Records Locally on Your Device

Daybit records operational data directly to your local file system to provide daily screen time graphs, productivity breakdowns, category analytics, and study session tracking.

### A. System & Application Tracking (Desktop Application)
When tracking is active, the Daybit Windows desktop agent periodically inspects the operating system's active foreground window using standard Windows APIs:
- **Active Process Information:** Executable image path (e.g., `C:\Program Files\Microsoft VS Code\Code.exe`), executable filename (`Code.exe`), and display name.
- **Usage Timestamps & Durations:** Start time, end time, and duration of active application focus.
- **Idle / Inactivity Metrics:** Durations where no keyboard or mouse activity is detected, measured via Windows input tick counts.
- **Window Titles (Subject to Strict Privacy Rules):** Under Detailed Tracking Mode, window titles are retrieved and retained **only** for designated developer and creative applications after strict in-memory sanitization (see Section 4). Under Basic Mode, zero window titles are retained. Window titles are never retrieved or stored for web browsers, communication software, or sensitive utilities.

### B. Browser Activity (Daybit Browser Extension and Desktop Agent)
If enabled, the extension may send a qualitative observation of the active tab's normalized eTLD+1 domain to the desktop agent. Separately, the desktop agent measures foreground active time and stores daily totals by browser family. Domain observations do not determine duration and are not used to reconstruct browsing sessions.
- **Domain observation:** Date, browser family, and normalized eTLD+1 domain, with only the permitted local categorization metadata.
- **Browser active time:** Daily aggregate by browser family, measured by the desktop agent.
- **Not collected:** Full URLs, URL paths, per-domain or per-website duration, visit order, or visit/session timing metadata.

### C. Study & Focus Sessions
If you utilize Daybit's integrated Study Tracker:
- **Focus Intervals:** Focus duration, break duration, session start and completion timestamps.
- **User Goals & Subjects:** Subject labels (e.g., "Mathematics", "Rust Systems"), notes, and task completion status entered manually by you.
- **Audio Feedback:** Real-time completion chimes generated procedurally on your device using the browser-native Web Audio API (no audio files downloaded or uploaded).

### D. User Configuration & Preferences
- **Daily Cycle Boundaries:** User-configured daily tracking reset time (e.g., midnight or 04:00 AM) and configured IANA time zone.
- **Classification Rules:** Custom mappings designating applications or websites as Productive, Neutral, or Distracting.
- **Exclusion Lists:** Applications and domains you have explicitly configured Daybit to ignore.
- **UI Themes:** Active visual theme selection (Zinc Light, Slate Dark, Emerald Green, Indigo Blue).

---

## 3. What Daybit NEVER Records or Collects

To prevent privacy invasion and unauthorized surveillance, Daybit is architecturally incapable of performing the following actions:

| Category | Daybit Policy | Technical Verification |
| :--- | :--- | :--- |
| **Keystrokes** | **STRICTLY PROHIBITED** | Daybit registers zero global keyboard hooks (`WH_KEYBOARD`, `WH_KEYBOARD_LL`). Keystroke characters are never read or logged. |
| **Screen Captures** | **STRICTLY PROHIBITED** | No screen capture APIs (`BitBlt`, `Desktop Duplication API`, `MediaDevices.getDisplayMedia`) are included or called. |
| **Camera & Microphone** | **STRICTLY PROHIBITED** | Daybit does not request webcam or microphone permissions and contains zero audio/video capture code. |
| **Clipboard Contents** | **STRICTLY PROHIBITED** | Daybit never queries the system clipboard (`GetClipboardData`). |
| **Network Traffic** | **STRICTLY PROHIBITED** | Daybit does not inspect network packets, proxy traffic, or monitor background data streams. |
| **Background Tabs** | **STRICTLY PROHIBITED** | The browser extension tracks solely the single active, focused tab. Background tabs and other open windows are ignored. |
| **Private Browsing** | **STRICTLY PROHIBITED** | The extension immediately halts tracking upon encountering Incognito or Private Browsing tabs. |

---

## 4. Tracking Modes and Window Title Privacy

Daybit features two distinct tracking architectures to allow users to select their preferred balance of analytical depth and privacy:

### 1. Basic Mode (Privacy-Preserving Default)
- **Daily Aggregates Only:** Daybit stores daily cumulative durations for applications, browser families, and idle state. Domain observations are qualitative records and have no website-duration field.
- **Zero Intraday Sessions:** Daybit does not record intraday session logs, start/end timestamps of individual app launches, or timeline intervals.
- **Zero Window Titles or URLs Retained:** Window titles and web page paths are never saved to the database.

Browser active time is measured by the desktop agent. Extension domain observations are kept separate and never determine website duration.

### 2. Detailed Mode (Timeline & Deep Analytics)
Detailed Mode provides an intraday timeline of activity transitions. To protect confidential, personal, and sensitive information, Detailed Mode enforces **Option B Window Privacy**:

- **Process-Level Gating & Transient In-Memory Reading:** When tracking foreground activity, Daybit first identifies the active process image name. Window titles are never retrieved from the operating system for browsers, communication apps, password managers, or non-designated software. For approved developer and creative tools, the foreground window title is retrieved into transient memory solely to perform filtering, sanitization, and eligibility checks.
- **Strict In-Memory Sanitization:** Transient window titles from designated tools are immediately evaluated before persistence:
  - File system paths (e.g., `C:\...` or `/home/...`) are replaced with `[path]`.
  - Email addresses, authentication tokens, and API keys are redacted.
  - Length is clamped to a maximum of 120 characters.
- **Strict Whitelist for Permitted Tools:** Window titles are evaluated **exclusively** for approved developer and creative tools where project titles provide productivity utility:
  - Code Editors & IDEs (VS Code, Visual Studio, IntelliJ IDEA, WebStorm, PyCharm, Sublime Text, Vim/Neovim)
  - Terminals & Consoles (Windows Terminal, PowerShell, Command Prompt, Git Bash)
  - Creative Design Tools (Figma Desktop, Blender)
- **Categorical Exclusion of Sensitive Applications:** Window titles are **never retrieved or persisted** for:
  - **All Web Browsers:** Chrome, Microsoft Edge, Firefox, Brave, Opera, Vivaldi. (Web page titles often contain sensitive searches, document names, or personal identities).
  - **All Communication & Collaboration Software:** Slack, Microsoft Teams, Discord, Zoom, WhatsApp, Telegram, Signal, Skype. (Prevents capturing message sender names, chat channel titles, or meeting subjects).
  - **All Password Managers & Financial Tools:** 1Password, Bitwarden, KeePass, LastPass, Windows Security, banking utilities.
- **What Is Never Persisted:** Raw unscrubbed window titles, window titles from any web browser or communication software, web page titles, and window titles for non-designated applications are strictly excluded and never persisted to the database or transmitted anywhere. Unclassified applications default to storing zero window title information.

---

## 5. Browser Extension Behaviour & Data Minimization

The Daybit Browser Extension adheres to rigorous data minimization protocols:

1. **Active Tab Only:** Only the foreground tab in the active browser window is tracked (`chrome.tabs.onActivated`, `chrome.windows.onFocusChanged`). Background tabs consume zero tracking logs.
2. **Incognito & Private Browsing Isolation:** The extension inspects `tab.incognito`. If true, tracking is aborted immediately; no activity event is emitted.
3. **Automated URL Sanitization:** URLs are stripped before storage:
   - **Query Parameters Stripped:** Tokens, authentication sessions, and query strings (e.g., `?token=xyz`, `?search=term`, `&session_id=123`) are completely removed.
   - **Fragments & Anchors Stripped:** Hash identifiers (e.g., `#section-2`, `#/dashboard/view`) are removed.
   - **User Credentials Stripped:** Embedded authentication (e.g., `https://user:password@site.com`) is stripped.
   - **Path Truncation:** Unwhitelisted deep paths are truncated to the host domain (e.g., `github.com`) to prevent recording document or repository paths.
4. **Unattended Session Heartbeat Ceiling:** If a browser window remains open without user interaction, tracking automatically ceases after 10 continuous minutes to prevent artificial duration inflation.

---

## 6. Data Storage and Local Security Architecture

### Desktop Application (Windows)
- **Engine:** Embedded SQLite database running in Write-Ahead Logging (WAL) mode (`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;`).
- **File System Location:** All database files (`daybit.db`, `daybit.db-wal`, `daybit.db-shm`) are saved in the user's local operating system application data folder:  
  `%APPDATA%\app.daybit.desktop\` on Windows (typically `C:\Users\<Username>\AppData\Roaming\app.daybit.desktop\daybit.db`), resolved by Tauri's `app_data_dir()` using the application identifier `app.daybit.desktop`.
- **Access Restrictions:** Access to this directory is governed by standard Windows NTFS file system permissions (User Access Control Lists). Other non-administrative user accounts on the same machine cannot access this database.

### Web Preview / Standalone Browser Mode
- **Engine:** W3C IndexedDB (`daybit_browser_db`) managed via `indexedDbService.ts`.
- **Sandbox:** Data is isolated within the browser’s origin sandbox (`localhost` or `app.daybit.desktop`).

### Security Notice & Local Encryption Limitations
> [!WARNING]
> **LOCAL STORAGE SECURITY NOTICE:** Daybit stores its local SQLite database unencrypted on disk. Any process or script executing under your Windows user account with standard user privileges has read access to `%APPDATA%\app.daybit.desktop\daybit.db`. If you operate on a shared computer, we strongly recommend using separate Windows user accounts and enabling Windows BitLocker or full-disk encryption to protect data at rest.

---

## 7. Cloud Synchronization & Remote Telemetry Status

- **Zero Remote Telemetry:** Daybit contains no analytics trackers (such as Google Analytics, Mixpanel, or PostHog), no remote error reporting services (such as Sentry or Bugsnag), and no automated marketing beacons.
- **Current Cloud Sync Status:** As of the Public Beta release, **cloud synchronization is completely inactive** (`cloudSyncEnabled: false`, `syncStatus: 'local_only'`).
- **Architectural Readiness:** The local SQLite schema contains a `sync_queue` table designed to support eventual encrypted peer-to-peer or self-hosted synchronization in future releases. In this release, this table functions strictly as an offline staging container and does not communicate with external servers.

---

## 8. User Control, Data Retention, and Deletion

Daybit provides comprehensive built-in tools for local data governance and user autonomy:

1. **Pause Tracking:** You may pause activity tracking at any moment via the dashboard header pill or Settings toggle. Activity tracking pause is governed by a single authoritative state synchronized in real time across the dashboard header and settings interfaces. Pausing persists an immediate pause flag to local SQLite (`is_paused = 1`) and completely halts background foreground window polling and idle detection without discarding accumulated history or revoking permissions. Tracking can be resumed with a single click.
2. **Application & Domain Exclusion:** You can permanently exclude specific applications (e.g., `keepass.exe`, `outlook.exe`) or web domains from being monitored. Excluded activities are discarded in memory and never written to disk.
3. **Data Export & Portability:** You can export an atomic, consistent backup of your complete local SQLite database snapshot (`daybit-backup-*.db`) at any time from the Settings panel.
4. **Data Import & Restoration:** Database backup snapshots can be restored locally using SQLite's atomic online restore mechanism with pre-restoration backup safeguards and cryptographic integrity verification.
5. **Retention Scope:** An automated rolling 90-day retention pruning mechanism is enforced for qualitative website domain observations (`daily_domain_observations`) during application startup and daily cycle transitions. Core desktop application activity records, aggregates, study sessions, and user settings are stored locally on your device and are not automatically pruned on a 90-day rolling cycle; they remain preserved until you manually purge them or clear local storage.
6. **Data Deletion:**
   - **Full Local Data Purge:** You can trigger a complete, atomic local data purge from the Settings panel. This permanently wipes all application activity sessions, daily application aggregates, domain aggregates, idle aggregates, idle sessions, manual entries, active cycle deltas, website domain observations, study sessions, study resources, study goals, goal achievement events, saved reports, classification rules, and sync staging records from the local SQLite database. It also purges linkable device metadata (`devices`), browser extension pairing records (`browser_installations`), and custom cycle configuration history (`cycle_configurations`), and resets tracking permissions to default prompt state in `tracking_settings`. System schema and migration tracking (`_schema_migrations`) are preserved to keep the database structurally operational without holding personal data.
   - **WAL Journal Truncation and Compaction:** The purge transaction terminates active background polling, discards any in-memory in-flight tracking intervals, executes the database purge atomically, and executes `PRAGMA wal_checkpoint(TRUNCATE);` followed by `VACUUM;`. The checkpoint completion status is explicitly queried and validated to distinguish successful journal truncation from busy or incomplete checkpoint states. Logical data deletion is recorded independently of whether WAL journal truncation is deferred due to active database locks.
   - **Storage Boundaries & Media Limitations:** A local SQLite purge constitutes a complete logical deletion and file compaction within Daybit Desktop's database. Due to solid-state drive (SSD) wear leveling, flash block remapping, and operating system caching, SQLite logical purging does not provide physical cryptographic sanitization of underlying SSD flash memory cells. Furthermore, storage boundaries are strictly separated across distinct environments:
     - **Manually Exported Backups:** Previously exported backup snapshots (such as `daybit_backup_*.db`) are stored in locations of your choosing outside Daybit's application directory and must be deleted manually from your filesystem.
     - **Browser Extension Companion Storage:** The browser extension maintains its local state (including unique installation identifier `installationId`, browser pairing tokens, extension pause state, and durable unconfirmed revocation intent `daybit-unconfirmed-revocation`) inside your browser profile's sandboxed storage (`chrome.storage.local` / `browser.storage.local`). **Desktop SQLite purge does not access, modify, or erase browser extension companion storage.** Extension-local records are not deleted by the desktop purge.
     - **Browser-Level Removal and Data Clearing Steps:**
       - **Google Chrome / Chromium-Based Browsers:** To delete all companion data stored by the extension, navigate to `chrome://extensions`, locate the Daybit extension card, and click **Remove**. Removing the extension completely deletes its sandboxed local storage partition (`chrome.storage.local`). Alternatively, while Developer Mode is enabled, click **Inspect views: background page** -> open the **Application** panel -> select **Storage** in the left sidebar -> click **Clear site data**.
       - **Mozilla Firefox:** Navigate to `about:addons`, click the three-dot menu (`...`) next to the Daybit add-on, and select **Remove**. Firefox automatically removes and unlinks the extension's local storage database from your Firefox profile directory. (For temporary add-ons loaded during development via `about:debugging`, clicking **Remove** unloads the add-on and clearing temporary browser storage resets all extension data).
     - **Fail-Closed Revocation Semantics:** If you perform a desktop SQLite purge while the browser extension remains installed, the extension fails closed: because the desktop database's website tracking consent is reset to unconsented prompt status (`website_consent = 'prompt'`), all subsequent observation transmissions from the extension are rejected at the desktop native messaging host interface.
   - **Local Soft Deletion:** In-app item deletions record timestamps (`deleted_at`) directly in the relevant table rows. Daybit is a single-device offline application; cloud synchronization is inactive and no data or deletion markers are transmitted to remote servers.
7. **Application Uninstall:** Uninstalling Daybit via Windows *Add or Remove Programs* removes the application binaries. The NSIS uninstaller preserves the database and backup data in `%APPDATA%\app.daybit.desktop\` to prevent accidental data loss during version upgrades. To completely remove all residual local data, manually delete `%APPDATA%\app.daybit.desktop\` after making any desired backups.

---

## 9. Third-Party Dependencies and Open-Source Notices

Daybit Desktop is constructed using open-source libraries, including Tauri (Rust), React (TypeScript), Recharts, and Lucide icons. These libraries are executed locally on your machine. For a comprehensive inventory of open-source licenses, notices, and source-code availability, please consult [`THIRD-PARTY-LICENSES.md`](./THIRD-PARTY-LICENSES.md).

---

## 10. Children’s Privacy

Daybit is designed as a personal productivity and screen time analytics tool for general audiences. Because Daybit does not collect personal information on remote servers, require account registration, or transmit user data over the internet, it does not knowingly collect or harvest personal data from children under the age of 13 (or applicable age in your jurisdiction).

---

## 11. Changes to this Privacy Policy

We may update this Privacy Policy periodically to reflect enhancements in Daybit’s features, changes in legal requirements, or architectural updates (such as the future introduction of optional end-to-end encrypted cloud sync). 

When material changes are made:
- We will update the "Last updated" date at the top of this document.
- In-app release notes will notify users of substantive privacy architecture updates.
- If cloud synchronization features are introduced in a future release, they will require explicit user opt-in before any data transmission occurs.

---

## 12. Operator Contact & Inquiries

For questions, feedback, or concerns regarding Daybit’s privacy practices or this document, please contact:

- **Project Lead / Operator:** `[OPERATOR_LEGAL_ENTITY_NAME / NIRAV JOSHI]`
- **Official Contact Email:** `[privacy@daybit.app / LEGAL_CONTACT_EMAIL]`
- **Official Repository & Issue Tracker:** `[https://github.com/daybit-app/daybit]`
- **Physical / Registered Address:** `[LEGAL_REGISTERED_OFFICE_ADDRESS]`

