# Daybit Architecture

## High-Level Components

1. **Frontend (`src/`):** React 19 + TypeScript + Vite + TailwindCSS 4.
   - `src/pages/dashboard/` — Overview, Activity Timeline, App Usage, Website Usage, Classification, Idle Detection, Reports, Study, and Settings.
   - `src/state/contexts/` — React contexts (`TrackingContext`, `StudyContext`, `SettingsContext`, `NavigationContext`, `AuthContext`, `ThemeContext`).
   - `src/core/` — Domain models, cycle/date utilities (`core/utils/cycle.ts`), storage adapters (`SqliteStorageAdapter`, `IndexedDbStorageAdapter`), and backup/sync services.
2. **Desktop Backend (`src-tauri/src/`):** Tauri v2 + Rust.
   - `tracker/` — Windows foreground window tracking, idle detection, path redaction, and persistence.
   - `db/` — SQLite schema, migrations, backup/restore, and sync queue.
   - `native_host/` — Length-prefixed JSON Native Messaging host (`daybit-host`) for browser extensions.
3. **Browser Extensions (`src/extension/`):** MV3 Chromium and Firefox companion extensions communicating domain-level observations and YouTube metadata to `daybit-host`.
