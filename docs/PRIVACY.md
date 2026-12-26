# Daybit Privacy Architecture

Daybit is designed as a **local-first, offline-capable** productivity tracker:

- **What Is Collected Locally:**
  - Active application/process names and path-redacted window titles (`src-tauri/src/tracker/privacy.rs`).
  - Domain-level browser activity (`tldts`) and YouTube video/channel/playlist metadata on `https://www.youtube.com/*` only.
  - Idle periods, study sessions, classifications, and user settings.
- **Where Data Is Stored:**
  - Locally in SQLite (`src-tauri/src/db/`) on desktop or IndexedDB/localStorage in browser mode.
- **External Network Communication:**
  - Daybit contains **no analytics, no crash-reporting SDKs, and no cloud activity upload**.
  - The only configured external endpoint is the Tauri v2 updater check (`https://github.com/Niravgandhi369/daybit/releases/latest/download/latest.json`).
- **User Controls:**
  - Users can export full local backups, restore backups, and delete sessions/data at any time.
