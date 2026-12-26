# DAYBIT — INT-01 MIGRATION AND DATA-PRESERVING RECOVERY PLAN

## 1. Pre-Migration Prerequisites (DEV-Only First, Owner Authorization Required)
- **Migration Scope (`v11 -> v12 -> v13 -> v14`):** Integrating `daybit-integration-isolated` introduces:
  - **SQLite v12** (`012_canonical_youtube_channel_identity`): adds `canonical_channel_id` on `activity_sessions` + index.
  - **SQLite v13** (`013_classification_rule_history`): creates `classification_rule_history`, adds `is_backfilled`, creates `idx_crh_rule_effective`, `idx_crh_pattern_effective`, `idx_crh_effective_from`, partial `idx_crh_effective_to`, and atomic triggers.
  - **SQLite v14** (`014_basic_mode_classification_buckets`, `SCHEMA_V14_BASIC_MODE_BUCKETS`): recreates `daily_browser_domain_aggregates` with expanded `PRIMARY KEY (cycle_date, browser_family, domain, classification, category)` and `CHECK(classification IN ('Study', 'Productive', 'Unproductive', 'Neutral', 'Undefined'))`, preserving all pre-existing domain aggregate rows via `SUM(active_seconds) ... GROUP BY ...` and recreating indexes.
- **Owner Authorization Required:** All three schema migrations (**v12 + v13 + v14**) require explicit owner authorization before launching the combined binary against `daybit.dev.db` (DEV-only first; never touch production during DEV activation).
- **Consistent Pre-Migration Backup (Mandatory):** Before launching against a target database, acquire a coordinated consistent SQLite snapshot using `create_backup` / `sqlite3_backup` API (never independently copied live `.db` / `-wal` / `-shm` files, which is unsafe under WAL mode). Record `PRAGMA integrity_check`, schema version, per-table logical digests, and `CompleteDatabaseStateDigest::capture(&conn)`.
- **No Presumed Binary-Only Downgrade:** Once v12+v13+v14 migrations are applied, pre-v14 binaries cannot safely assume primary-key compatibility on `daily_browser_domain_aggregates`; do **not** presume binary-only downgrade compatibility.

## 2. Data-Preserving Failure & Recovery Contract (ZERO Silent Data Loss)
- **Preserve Post-Migration Database:** If migration or post-migration runtime fails, **preserve the post-migration SQLite database, WAL/SHM files, logs, and exact built artifact identities** intact for forensic recovery.
- **PROHIBITED Actions:**
  - **NEVER** blindly restore or overwrite a post-migration database with a pre-migration backup (`post_migration_recovery_preserves_newer_activity_after_v13`).
  - **NEVER** rely solely on row counts or timestamps (`MAX(updated_at)`) to assume no newer data exists — in-place edits to existing rows, consent, settings, classifications, Study sessions, tombstones, or pending retry/sync state alter content without changing row counts (`canonical_digest_detects_in_place_field_updates_even_with_equal_row_counts` verified).
  - **NEVER** perform blind downmigration or delete `.db-wal` / `.db-shm` files manually.

### 2.1 Cross-Version User-Data Equivalence Comparison (Distinguishing Expected Schema Changes)
- **Do NOT expect raw full-`schema_digest` equality across schema upgrades:** Applying `v12 -> v13 -> v14` intentionally mutates `sqlite_master` (`canonical_channel_id`, `classification_rule_history`, `is_backfilled`, triggers/indexes, and `daily_browser_domain_aggregates` composite primary key).
- **Permissible Pre-Migration Backup Restoration (Two-Part Fail-Closed Gate):** Restoration of the pre-migration backup is permissible **only** when:
  1. Explicitly authorized by the owner, **AND**
  2. Cross-version verification proves **zero logical user-data divergence** between the pre-migration snapshot and the preserved post-migration DB:
     - **Expected Schema Transformation Check:** Confirm `sqlite_master` differences consist *solely* of the deterministic documented `v12` / `v13` / `v14` DDL additions/rebuilds (no unexpected table drops, triggers, or constraint corruption).
     - **Canonical Logical Record Comparison (Fail Closed):** Compare every common table on projected logical user columns — including `activity_sessions` (all pre-existing columns plus normalized `canonical_channel_id` / nullability), `daily_browser_domain_aggregates` (canonical `(cycle_date, browser_family, domain, classification, category, active_seconds)` sums/buckets), `classification_rules` (plus initial seed entries in `classification_rule_history`), `youtube_classification_settings`, consent state, `tracking_settings`, `study_sessions`, tombstones (`deleted_at`), pending retry/sync queues, and user preferences — sorted canonically.
     - **Fail Closed Policy:** If *any* field-level divergence exists in common user records, OR if structural comparison cannot deterministically map pre- and post-migration tables/rows, **FAIL CLOSED**: refuse automatic pre-migration restore, keep the post-migration DB + WAL/SHM intact, and execute a separately authorized reconciled merge/export from the preserved post-migration DB.

## 3. Conflict-Safe Source Rollback Procedure (Zero Wildcards)
- Restore modified source files individually from pre-integration backups (verifying exact SHA-256 against [INT-01-COMBINED-CANDIDATE-MANIFEST.md](file:///P:/Downloads/Project/daybit-integration-isolated/INT-01-COMBINED-CANDIDATE-MANIFEST.md) before overwriting).
- Remove newly added files individually after verifying exact SHA-256 match against the manifest.
