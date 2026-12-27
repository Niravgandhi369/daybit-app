# Daybit

Daybit is a local-first, offline-capable personal productivity, screen-time, and study tracker built with **Tauri v2**, **Rust**, **React 19**, **TypeScript**, **SQLite**, and companion browser extensions for Chromium and Firefox.

## Key Features

- **Local-First Activity & Idle Tracking:** Tracks active Windows applications and idle intervals locally without cloud sync or telemetry (`src-tauri/src/tracker/`).
- **Domain-Level Browser Companion:** Companion MV3 extensions for Chromium and Firefox (`src/extension/`) record domain-level usage and YouTube study attribution via a length-prefixed Native Messaging host (`daybit-host`).
- **Study Timer & Review Lifecycle:** Non-pausable upward/timed Study timer with cycle-aware accounting and pending-session review (`src/core/services/mock/mockStudyService.ts`).
- **Circadian Cycle & Analytics Dashboards:** Customizable cycle reset boundaries, productivity classifications, and daily/weekly/monthly reports (`src/pages/dashboard/`).
- **Local Backup & Restore:** Full database and browser backup export/import (`browserBackupService.ts`, `src-tauri/src/db/backup.rs`).

## Technology Stack

- **Frontend:** React 19, TypeScript 5.7, Vite 8, TailwindCSS 4, Recharts 3
- **Desktop & Backend:** Tauri v2, Rust, `rusqlite` (SQLite), Native Messaging IPC
- **Browser Extensions:** WebExtensions MV3 (Chromium & Firefox)

## Prerequisites

- **Node.js** 22+ and **pnpm** 12+
- **Rust** toolchain (`rustc` / `cargo` stable) for Tauri desktop & native host builds
- **Windows** (`x86_64-pc-windows-msvc`) for native Windows foreground tracking and NSIS packaging

## Development & Verification Commands

```bash
# Install dependencies
pnpm install --frozen-lockfile

# Run frontend development server
pnpm dev

# TypeScript check & production frontend build
pnpm exec tsc --noEmit
pnpm build

# Run unit & browser extension tests
pnpm test:unit
pnpm test:extension

# Run Rust checks & unit tests
pnpm check:rust
pnpm test:rust
```

## Project Structure

- `src/` — React frontend, state contexts, core services, and WebExtensions (`src/extension/`)
- `src-tauri/` — Tauri v2 desktop shell, SQLite persistence (`db/`), Windows tracker (`tracker/`), and native messaging host (`native_host/`)
- `tests/unit/` — JavaScript/TypeScript unit test suites
- `tests/release/` — Windows installer and Authenticode release-artifact verification suites
- `docs/` — Architecture and privacy documentation

## Privacy & Data Handling

Daybit stores activity, idle, and study data locally in SQLite (desktop) or IndexedDB (browser) with zero analytics, crash telemetry, or cloud transmission. See [docs/PRIVACY.md](docs/PRIVACY.md) for details.

## Licensing

Daybit is released under the [MIT License](LICENSE). Third-party dependency attributions and license notices are tracked in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) and [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).
