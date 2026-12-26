# DAYBIT — INT-01 CONTROLLED DEV-ONLY ACTIVATION & ACCEPTANCE PLAN

> [!NOTE]
> **VERDICT: `READY FOR OWNER-AUTHORIZED CONTROLLED DEV ACTIVATION`** — **ENV-01** (`CreateMailslotW` + `website_context_is_volatile_browser_bound_and_expires`, `1 passed; 0 failed`), **FIX-01** (cross-context Web Locks IndexedDB shared/exclusive coordination, `FIX01_REAL_TWO_TAB_IDB_PASS`), and isolated native **WebView2** (`Edg/158.0.4370.45`) performance are all **VERIFIED**. Controlled DEV-only activation now awaits explicit owner authorization to execute Phase A and Phase B below.

---

## Phase A — Pre-Activation Requirements (Before Launching Against `daybit.dev.db`)

1. **FIX-01 & ENV-01 Pre-Activation Gates:**
   - **FIX-01:** **VERIFIED** (`tests/fix01_cross_tab_idb_acceptance.mjs`, `env01-handoff/logs/task-46472.log`) — shared/exclusive Web Locks coordinate all Real-Mode IndexedDB mutations across browser tabs.
   - **ENV-01:** **VERIFIED** (`env01-handoff/logs/env01-execution-20261130-224509.log`) — `STANDALONE_PROBE_PASSED + EXACT_DAYBIT_TEST_PASSED (1 passed; 0 failed)` against `daybit_desktop_lib-f0f0d800256ebb4f.exe` (`8834c10a...`).
2. **Conflict-Safe Application to Authoritative Main Repository (Zero Wildcards):**
   - Apply only the **67** verified files listed in [INT-01-COMBINED-CANDIDATE-MANIFEST.md](file:///P:/Downloads/Project/daybit-integration-isolated/INT-01-COMBINED-CANDIDATE-MANIFEST.md) to `P:\Downloads\Project\tempo-figma-make-source - Copy`, verifying each baseline SHA-256 first so any existing legitimate source changes in the main repository are preserved and reconciled rather than overwritten.
   - Keep `P:\Downloads\Project\tempo-figma-make-source` untouched.
3. **Consistent Pre-Migration SQLite Backup (Mandatory Before First Launch):**
   - Capture a coordinated consistent SQLite snapshot of `daybit.dev.db` using `create_backup` (`sqlite3_backup` API; **never** copy live `.db`/`-wal`/`-shm` files independently).
   - Record `PRAGMA integrity_check`, schema version, and `CompleteDatabaseStateDigest` baseline. Do **not** access or modify the production database.
4. **DEV-Only V12 + V13 + V14 Migration Authorization:**
   - Obtain explicit owner authorization for **v12** (`canonical_channel_id`), **v13** (`classification_rule_history`, `is_backfilled`, triggers/indexes), and **v14** (`daily_browser_domain_aggregates` composite PK `(cycle_date, browser_family, domain, classification, category)`), preserving all field-level historical records.
5. **Matching Artifact, Native Registration & Server Identity Verification:**
   - Verify rebuilt main-repo artifacts match exact SHA-256s in [INT-01-COMBINED-CANDIDATE-MANIFEST.md](file:///P:/Downloads/Project/daybit-integration-isolated/INT-01-COMBINED-CANDIDATE-MANIFEST.md) (`daybit-desktop.exe` `99aa76ab...`, `daybit-host.exe` `fb731a1b...`, rebuilt `dist/` and `dist-extension/chromium` ID `mkiklibmjakkbpdlalfdabocieimhjcj`).
   - Verify native messaging host manifests (`daybit-host-chrome.json` / `daybit-host-firefox.json`) point to the exact intended `daybit-host.exe` path and allowed extension origin (`chrome-extension://mkiklibmjakkbpdlalfdabocieimhjcj/`), and confirm DEV Vite server ownership on `:5173` (`scripts/launch-dev-preview.ps1`).

---

## Phase B — Actual Owner-Runtime Acceptance Checks (Live DEV Runtime Only)

1. **Cold & Warm Extension Worker Acceptance:**
   - Load/reload `dist-extension/chromium` in Brave, confirm pinned ID `mkiklibmjakkbpdlalfdabocieimhjcj`, verify cold worker initialization and warm service-worker reuse without losing consent or active tracking state.
2. **Natural Owner Activity & Study Accounting Acceptance:**
   - Verify existing consent and **currently enabled** owner rules (**do NOT recreate previously deleted personal rules**).
   - Perform natural foreground browsing on an enabled rule, edit a rule mid-session without restarting the worker, and verify prospective checkpoint splitting (full mode & Basic Mode v14 buckets), Study Review calculation, live Study Timer UI ticks, and dashboard parity.
3. **Data-Preserving Failure Recovery:**
   - If activation fails after v12+v13+v14 migration or new activity, **preserve `daybit.dev.db` + `-wal`/`-shm` + logs** and follow [INT-01-MIGRATION-AND-ROLLBACK-PLAN.md](file:///P:/Downloads/Project/daybit-integration-isolated/INT-01-MIGRATION-AND-ROLLBACK-PLAN.md) (fail closed on any common logical user-data divergence).
