# Changelog

## Unreleased (Open-Source Readiness & Stabilization)

- **Fixed (`DATA-01`):** `MockTrackingService.loadFromStorage(true)` now resets `loadedWindows` and replaces `cachedSessions`, `cachedIdleSessions`, `cachedDailyAppAggregates`, and `cachedDailyIdleAggregates` during authoritative backup restoration.
- **Security:** Upgraded `vite` to `8.4.6` to resolve dev-server RCE advisory; replaced hardcoded developer paths in `scripts/generate-platform-icons.py` and `scripts/test-study-ui-smoke.mjs`.
- **Tests:** Fixed Rust `tracker::tests::test_continuous_session_checkpoints_no_fragmentation_f02` timestamp format assertion, aligned Study/dashboard unit tests, and separated Windows release-artifact tests into `tests/release/` (`pnpm test:release`).
- **Documentation & CI:** Added `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `docs/ARCHITECTURE.md`, `docs/PRIVACY.md`, issue/PR templates, and `.github/workflows/ci.yml`; archived internal session reports outside the source tree.

## v1.0.1

- Enabled Tauri v2 updater artifact generation, production signing workflow, and release verification guardrails.

## v1.0.0

- Initial Daybit desktop (Tauri v2 + SQLite) and browser extension (Chromium/Firefox) release.
