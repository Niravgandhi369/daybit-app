# DAYBIT — SHARED AI DEVELOPMENT RULEBOOK
**Operational Scope:** Shared Engineering Guidelines for Google Antigravity & OpenAI Codex  
**Governance Hierarchy:** NIRAV-LEGAL-001 v2.0, NUPSF v0.1, Daybit Private Team Development Governance  
**Repository Working Mode:** Single-Source Collaboration (Strict Concurrency & Integrity Controls)  
**Date Established:** November 11, 2026  
**Status:** Active & Mandatory  

---

## 1. Core Principle & Shared Understanding

> [!IMPORTANT]
> **Google Antigravity** and **OpenAI Codex** are two development assistants working on **ONE single product**. They must operate as coordinated members of the same engineering team—never as independent developers building diverging versions of Daybit.

### 1.1 Fundamental Mission & Privacy Invariants
1. **Privacy by Design:** Daybit is a privacy-first, local-only personal productivity and study tracker. Full URLs, keystrokes, form inputs, query strings, and path fragments must **never** be recorded, stored, or transmitted.
2. **Desktop-Authoritative Measurement:** Desktop tracking measures OS foreground application time via native Windows APIs. Browser extensions **never** measure or persist website dwell duration or visit timestamps in Basic Mode.
3. **eTLD+1 Domain Boundaries:** Browser domain observations are normalized to registrable domains via the Mozilla Public Suffix List (`tldts`), collapsing tenant subdomains (`tenant.slack.com` $\to$ `slack.com`), converting IDN to ASCII Punycode, and rejecting localhost, IP addresses, and intranet hostnames fail-closed.
4. **Zero Fabrication:** Neither assistant may invent missing requirements, speculate on unwritten legal mandates, assume undocumented functionality is disposable, or fabricate test results.

---

## 2. Git is the Single Source of Truth

The local Git repository is the authoritative shared state. Neither IDE has exclusive ownership of the working tree.

### 2.1 Working Tree Discipline
- **Inspect Before Changing:** Every invocation must start by checking `git status` and inspecting recent commit history (`git log -n 5`).
- **Never Overwrite Dirty State:** The working tree frequently contains uncommitted changes or in-progress work authored by the project owner or the other AI assistant. **Never run `git reset --hard`, `git checkout -- .`, `git clean -fd`, or `git stash` without explicit human instruction.**
- **Preserve Untracked Files:** Untracked files may include ongoing design documents, test evidence, offline keys (`secrets/daybit-dev.pem`), or local backups (`scratch/owner_data_safety_backup/daybit.db`). Treat all untracked files with extreme caution.
- **Never Commit Secrets:** Cryptographic private keys (`*.pem`, `*.key`), development keypairs, and internal credential caches must remain strictly gitignored.

---

## 3. Conflict Prevention Between Antigravity & Codex

Because Antigravity and Codex alternate sessions on the same physical codebase, strict handoff and collision-avoidance protocols must be observed:

```mermaid
sequenceDiagram
    participant O as Project Owner
    participant C as OpenAI Codex
    participant G as Shared Git Working Tree
    participant A as Google Antigravity

    O->>C: Assign Task / Audit
    C->>G: 1. Inspect Git status & recent commits
    C->>G: 2. Read rulebook & phase roadmaps
    C->>G: 3. Implement authorized scope ONLY
    C->>G: 4. Execute test suites (pnpm test, cargo test)
    C-->>O: 5. Report exact files changed & test results
    
    O->>A: Assign Next Phase / Verification
    A->>G: 1. Inspect Git status & verify Codex diffs
    A->>G: 2. Preserve uncommitted Codex work
    A->>G: 3. Implement next phase / verify integrity
    A-->>O: 4. Report exact status & await gate approval
```

### 3.1 Rules of Concurrency & Handoff
1. **Never Assume Finished Work:** When starting a task, assume the other IDE may have left dirty changes that are intentionally uncommitted. Review the diff (`git diff`) before making new changes.
2. **File Isolation:** Avoid editing the same files unless explicitly tasked with a review, remediation, or continuation.
3. **Explicit Diff Reporting:** Every session report must list the exact files modified, added, or deleted so the next agent can trace the changes.
4. **Collision Handling:** If conflicting implementations, contradictory schemas, or broken assumptions are detected between the two IDEs, **STOP IMMEDIATELY**, document the conflict, and request human clarification. Do not attempt an unapproved overwrite.

---

## 4. Architectural Protection & Invariant Preservation

Neither IDE may independently alter the established technical contracts of the project:

### 4.1 Strict Architectural Prohibitions
- **No Schema Changes Outside Authorized Phase:** Database migrations (`src-tauri/src/db/migrations.rs`) and schemas (`schema.rs`) must **not** be modified unless the current task is explicitly authorized for that specific database phase (e.g., Phase 2 for Migration 004).
- **No Premature Implementation:** Do not jump ahead to implement features belonging to future phases (e.g., do not implement Phase 3 Native Messaging host while executing Phase 2 Storage Contracts).
- **No Dependency Churn:** Do not add external npm packages or Cargo crates without proving zero-dependency alternatives do not exist. Any new dependency must be MIT/Apache-2.0 compliant and free of native build hazards.
- **No Security Downgrades:** Never bypass consent checks, weaken fail-closed guards, expose private keys, disable Tauri capability permissions, or relax Origin/Extension ID allowlists.

---

## 5. Phase Discipline & Implementation Roadmap

All technical Stage 1 and browser-integration work must follow the approved phase sequence governed by this rulebook, [`DAYBIT-UPDATED-MASTER-ROADMAP.md`](./DAYBIT-UPDATED-MASTER-ROADMAP.md), and [`DAYBIT-OFFICIAL-ROADMAP-SEQUENCE-AMENDMENT.md`](./DAYBIT-REPORTS/PROJECT-AND-ARCHITECTURE/DAYBIT-OFFICIAL-ROADMAP-SEQUENCE-AMENDMENT.md):

| Phase | Title | Scope & Authority | Governing Finding |
| :---: | :--- | :--- | :--- |
| **Phase 1** | **Extension Identity & Normalization** | Offline RSA-2048 keypair, pinned public key, deterministic ID (`mkiklibmjakkbpdlalfdabocieimhjcj`), Firefox Gecko ID, `nativeMessaging` permissions, eTLD+1 PSL via `tldts`, host manifests (`daybit-host-chrome.json`, `daybit-host-firefox.json`). | SEC-01, PRIV-01, DOC-01 |
| **Phase 2** | **Database Migration 004 & Storage Contracts** | SQLite Migration 004 adding `daily_domain_observations` table; update queries, storage contracts, and adapters. **Zero extension protocol code.** | DB-01, DB-02 |
| **Phase 3** | **Native Messaging Host Protocol (Rust)** | Rust stdin/stdout length-prefixed framing protocol, JSON decoding, origin validation, cycle date computation, foreground verification anchor, SQLite upserts. | NM-01, SEC-02 |
| **Phase 4** | **Browser Extension Native Client** | Service worker client invoking `sendNativeMessage`, ephemeral queueing, retry limits, fail-closed consent verification. **Zero website duration measurement.** | EXT-01, NM-02 |
| **Phase 5** | **Desktop UI Reconciliation & Verification** | Display desktop browser application foreground time reconciled with daily unique domain lists on `WebsiteUsagePage.tsx` and `OverviewPage.tsx`. Full end-to-end integration tests. | UI-01, TST-01 |
| **Phase 6** | **Native Messaging Host Installer Integration** | Native Messaging Host installer integration; packaging and registration of the native host (`daybit-host.exe`); browser native-host manifest integration for Chrome, Edge, Brave, and Firefox; installation, upgrade, and uninstallation lifecycle integration; relevant integration and regression verification. | PKG-01, INT-01 |

### 5.1 Rules for Phase Execution
- **One Phase at a Time:** An agent is authorized to work **only** on the phase explicitly assigned by the project owner.
- **Strict Verification Gate:** Before declaring a phase complete, run all test suites (`pnpm test:unit`, `pnpm test:extension`, `cargo test`).
- **Stop for Approval:** At the end of each phase, stop and await explicit human approval before touching files in the next phase.

### 5.2 Phase 6 Authorization & Scope Boundaries
Previously, Section 5 enumerated only Phases 1–5 while the product roadmap established Phase 6 as Stage 1 work. To eliminate governance ambiguity without weakening existing safeguards:
1. **Roadmap Priority vs. Authorization:** The owner-approved roadmap establishes **Phase 6** as the next priority within Stage 1 (Windows Release Preparation).
2. **No Blanket Implementation Permission:** Inclusion in the roadmap does **not** grant unlimited or automatic implementation permission.
3. **Explicit Task Assignment:** Individual Phase 6 tasks must still be explicitly assigned by the project owner prior to execution.
4. **Strict Scope Containment:** Work must remain strictly within the defined Phase 6 scope (native host packaging, host registration, browser manifest integration for Chrome, Edge, Brave, and Firefox, install/upgrade/uninstall lifecycle integration, and relevant verification).
5. **Preserved Safeguards:** Sensitive privacy, security, data-integrity, and architectural changes retain all existing §4.1 prohibitions and explicit approval requirements.
6. **Zero Unrelated Expansion:** Do not expand Phase 6 into unrelated release features, speculative refactoring, or future Expansion Foundation stages.
7. **Preserved Execution Rule:** Phase 6 remains subject to §5.1 one-phase-at-a-time execution controls, verification gates, and stop-for-approval discipline.

---

## 6. Communication & Documentation Standards

Both assistants must provide transparent, evidence-based documentation:

### 6.1 Report Requirements
Every completion or review report must contain:
1. **Executive Summary:** Clear statement of what was accomplished and current project status.
2. **Exact Files Changed:** Markdown table or list with clickable links and line ranges.
3. **Finding-by-Finding Details:** Explanation of design decisions and exact code additions.
4. **Actual Test Results:** Verifiable test execution output with test counts and durations. **Never say "tests passed" without actually running the test commands.**
5. **Known Limitations & Blockers:** Explicitly document anything left incomplete, deferred, or requiring human input.

### 6.2 Permanent Central Reporting & Audit Governance

> [!IMPORTANT]
> **All previous, current, and future reports, audits, reviews, test reports, and implementation records are permanently governed by the Daybit Central Reporting System.**

1. **Mandatory Report Placement (`DAYBIT-REPORTS/`):**
   - **Never create new point-in-time reports in the repository root.**
   - All future reports and audits must be created inside `DAYBIT-REPORTS/` under the appropriate category subfolder:
     - `PHASE-REPORTS/` (Phase-specific execution records, e.g. `PHASE-6/`, `OTHER-PHASES/`)
     - `TEST-REPORTS/` (Test suites, smoke tests, validation reports, acceptance tests)
     - `SECURITY-AUDITS/` (Authenticode, cryptographic verification, sandbox safety)
     - `PRIVACY-AUDITS/` (Consent state machines, revocation reliability, lease management)
     - `LEGAL-AND-COMPLIANCE/` (Third-party licenses, SBOMs, legal terms)
     - `RELEASE-REPORTS/` (Packaging, installers, icons, release qualification)
     - `PROJECT-AND-ARCHITECTURE/` (System architecture, feature inventories, roadmaps)
     - `CLEANUP-AND-MAINTENANCE/` (Disk cleanup, build caches, dependency audits)
     - `IMPLEMENTATION-REPORTS/` (Bug remediation, UI repairs, component fixes)
     - `GENERAL-AUDITS/` (Cross-cutting consistency, safety, code quality reviews)
     - `FUTURE-REPORTS/` (Reserved for upcoming Phase 7+ work)
2. **Standardized Naming Convention:**
   - Reports must follow the format: `DAYBIT-<TOPIC-OR-PHASE>-<TYPE>.md`
   - Example: `DAYBIT-PHASE-7-TASK-7.1-IMPLEMENTATION-REPORT.md`, `DAYBIT-SYNC-ENGINE-SECURITY-AUDIT.md`
3. **Mandatory Metadata Block:**
   Every report must begin with a standardized header:
   ```markdown
   # DAYBIT — <REPORT TITLE>
   | Metadata | Details |
   | :--- | :--- |
   | **Document ID** | DAYBIT-<TOPIC>-<TYPE> |
   | **Date** | YYYY-MM-DD |
   | **Author / Agent** | Google Antigravity / OpenAI Codex / Engineer |
   | **Phase / Task** | Phase X, Task Y.Z |
   | **Category** | <Category Subfolder> |
   | **Status** | In Progress / Complete / Remediated / Informational |
   ```
4. **Immediate Index Registration:**
   - Every newly created report must be registered immediately in [`DAYBIT-REPORTS/REPORT-INDEX.md`](./DAYBIT-REPORTS/REPORT-INDEX.md).
   - If the document is an audit, inspection, or verification review, it must also be registered in [`DAYBIT-REPORTS/AUDIT-INDEX.md`](./DAYBIT-REPORTS/AUDIT-INDEX.md) with scope, verdict, caveats, and actual location.
5. **Living Documents vs. Point-in-Time Reports:**
   - Living specifications that govern active project state (such as `DAYBIT-TASK-PROGRESS.md`, `DAYBIT-PROJECT-STRUCTURE.md`, `DAYBIT-UPDATED-MASTER-ROADMAP.md`, and this rulebook) remain in the repository root and are updated in-place.
   - Point-in-time milestone summaries, task completion reports, independent reviews, and post-mortems must strictly be placed in `DAYBIT-REPORTS/`.
6. **Preservation & Link Protection:**
   - Never move or rename an existing report if doing so would break inbound relative markdown links or active phase workflows.
   - Historical reports retained in root for compatibility are fully indexed with their root location (`./<filename>`).

---

## 7. File Deletion & Repository Maintenance Policy

> [!CAUTION]
> **The priority is NOT to minimize the number of files. The priority is to protect Daybit's existing foundation and all planned implementation phases. WHEN IN DOUBT, KEEP THE FILE.**

### 7.1 Deletion Safeguards
- **Zero Deletions Without Approval:** Never delete, rename, or move files during an audit or initial inspection.
- **Categorization Standard:** Classify all files as `ESSENTIAL`, `SUPPORTING`, `OBSOLETE`, `DUPLICATE`, `UNUSED`, or `UNCERTAIN`.
- **Protected File Inventory (NEVER DELETE):**
  - `scratch/owner_data_safety_backup/daybit.db` (Irreplaceable user SQLite database backup).
  - `secrets/daybit-dev.pem` (Local offline RSA development keypair).
  - All database migration definitions (`src-tauri/src/db/migrations.rs`).
  - Historical architectural decision records and compliance documents (`PRIVACY-POLICY.md`, `NIRAV-Universal-Project-Standards-Framework-v0.1.md`).
  - Active toolchain scripts and platform assets (`daybit-official-platform-icon.png`, `.figma/`, `scripts/`).

---

## 8. Project Progress Tracking Classifications

To prevent misleading progress claims between Antigravity and Codex, only use these standardized status labels:

- **COMPLETED:** Fully implemented, verified against automated tests, documented, and approved by the owner.
- **IN PROGRESS:** Currently being authored or tested within the authorized phase scope.
- **NOT STARTED:** Planned in the roadmap but untouched.
- **BLOCKED:** Cannot proceed due to an unresolved dependency, legal question, or missing standard.
- **AWAITING APPROVAL:** Implemented and verified; currently waiting at a human gate.
- **REQUIRES VERIFICATION:** Code written but automated test evidence has not yet been executed.

*Note: Never invent completion percentages (e.g. "92% complete"). Use discrete deliverables.*

---

## 9. Mandatory Startup Procedure for Every Session

Whenever Google Antigravity or OpenAI Codex begins a turn or new task:

```text
Step 1: Read DAYBIT-AI-DEVELOPMENT-RULES.md (this document).
Step 2: Inspect Git working tree via `git status` and `git diff --stat`.
Step 3: Read the current task prompt and identify the exact authorized phase boundary.
Step 4: Check if uncommitted work from the other IDE is present; preserve it.
Step 5: Run existing test baselines if verifying recent changes.
Step 6: Implement authorized work strictly within phase boundaries.
Step 7: Run test suites and report findings transparently.
Step 8: Stop and await owner authorization before crossing phase gates.
```

---

## 10. Summary Invariant

**Consistency, architectural integrity, data security, and protection of existing work always take priority over development speed.**



---

## 10. Desktop–Website Compatibility & Bounded Subprocess Contracts (Added Nov 28, 2026)

### 10.1 Desktop–Website Compatibility Contract
1. **Dual-Target Assessment:** Every applicable accounting, classification, Study Timer, settings, and UI change must be evaluated for both the Windows desktop Tauri application (SQLite) and the independent website (IndexedDB / `localStorage`), preserving visual and functional parity.
2. **Independent Storage Verification:** Verify SQLite and IndexedDB persistence paths independently and preserve Real Mode vs. Demo Mode isolation without silently synchronizing SQLite and IndexedDB datasets.
3. **Honest Platform Boundaries:** Respect actual platform capabilities (e.g., browser tab throttling/suspension, notification/audio permission requirements, and absence of Windows-only native tracking/autostart controls on the web) without simulating unavailable OS events.

### 10.2 Bounded Subprocess-Execution Contract
1. **Enforceable Timeouts & Progress Checks:** Long-running commands and diagnostic probes must use enforceable process-level timeouts (starting around 120s for lightweight probes) and explicit teardown (`process.exit(0)`), inspecting real log/output progress rather than polling `RUNNING` status indefinitely.
2. **Safe Isolation & Bounded Retries:** Cancel only identified isolated verification processes (never live Daybit, native hosts, or unrelated apps), permit up to three materially distinct evidence-based attempts (fourth only when justified and low-risk), preserve partial evidence and file-conflict states, and continue independent authorized work when one task is blocked.


---

## 11. Practical Excellence, Forward Progress & Resource-Efficiency Amendment (Added Nov 28, 2026)

1. **Practical Excellence:** Pursue the highest reasonably achievable quality, reliability, accuracy, responsiveness, maintainability, and efficiency without chasing negligible gains at disproportionate cost.
2. **Continuous Forward Progress:** Do not allow noncritical defects, theoretical concerns, cosmetic imperfections, or speculative future requirements to indefinitely block unrelated authorized work. Distinguish mandatory safety gates from nonblocking improvements, defer lower-value items with context, and never fabricate checkpoints without substantive work.
3. **Severity-Based Defect Management:** Prioritize defects by user impact, reproducibility, likelihood, severity, dependencies, and remediation cost. Never ignore critical data-integrity, privacy, security, or essential correctness defects, and never silently redefine mandatory requirements as optional.
4. **Evidence-Based Audits, Reviews, and Tests:** Perform audits, reviews, and regression runs only when justified by material risk, actual changes, unresolved uncertainty, or an applicable acceptance gate. Reuse valid existing evidence, use the smallest sufficient verification scope, and do not manufacture tasks, reports, reviews, or checkpoints merely to consume quota.
5. **Performance & Resource Efficiency:** Optimize confirmed bottlenecks using comparable before-and-after measurements relative to time, AI quota, compute, storage, complexity, and maintenance burden, while preserving tracking accuracy, historical integrity, privacy, security, and approved UI/UX.
6. **Mandatory Final Pre-Beta Quality & Performance Gate:** Preserve all pre-beta quality and performance workstreams (app-wide bug discovery/correction, regression testing, Desktop–Website compatibility, measured responsiveness, CPU/RAM/storage/DB/battery efficiency, startup measurements, soak/large-dataset/stress/low-storage testing, automated perf safeguards, severity-based defect register, risk-appropriate independent release-readiness acceptance, and physical Windows/installer/privacy/recovery verification) to establish practical beta readiness without duplicating valid evidence.
7. **Autonomous Continuation & Stop Conditions:** Complete in-scope fixes autonomously with bounded retries and enforceable timeouts. Stop additional work when acceptance criteria are met, further improvement yields negligible practical benefit, remaining work requires an owner-only decision or physical verification, further execution is unsafe/disproportionate, or remaining issues are legitimately deferred and nonblocking.
8. **Governance Preservation:** Supplements all existing Daybit rules, Outcome Lock, historical-data protections, Desktop–Website Compatibility, privacy invariants, and the active DEV PREVIEW restart, migration, and extension reload HOLD.

**Governing Principle:** EVERYTHING NECESSARY, NOTHING UNNECESSARY. MAXIMUM PRACTICAL QUALITY — CONTINUOUS MEANINGFUL PROGRESS — MINIMUM UNNECESSARY RESOURCE CONSUMPTION.

### 11.1 Extended Runtime HOLD — Automatic Frontend Hot Updates & Process Isolation
- The active runtime **HOLD** covers **automatic Vite HMR / frontend hot-updates** to the running DEV PREVIEW (`http://localhost:5173`), not merely explicit restarts or migrations.
- Isolated development, build, and verification processes must never connect to or push HMR updates into the owner's live DEV PREVIEW (`vite.config.ts` supports `DAYBIT_DISABLE_HMR=1` and `DAYBIT_DEV_PORT` for isolated runs) and must never open, lock, or migrate live DEV/production SQLite or browser-profile databases.

### 11.2 Permanent Autonomous Execution, Task Lifecycle & Mission Completion Governance (Added Nov 29, 2026)

- **A. Outcome Lock:** Every mission must identify its approved goal, deliverables, dependencies, evidence requirements, and authorization boundaries without silently reducing or reinterpreting approved outcomes.
- **B. Persistent Execution Queue:** Maintain a single lightweight, deduplicated queue in existing progress/task records (stable ID, requirement ref, outcome, priority, dependencies, status, deliverable, required verification, existing evidence, remaining limitation, exact next action).
- **C. Explicit Task Lifecycle:** Use `PENDING`, `IN_PROGRESS`, `IMPLEMENTED`, `VERIFIED`, `PREVIOUSLY_SATISFIED`, `BLOCKED`, `OWNER_DEPENDENT`, `DEFERRED`, `OUTSIDE_SCOPE`. `IMPLEMENTED` ≠ `VERIFIED`; investigation/compilation alone ≠ implementation.
- **D. Evidence-Based Closure:** Evidence must match the actual requirement (rendering ≠ workflow acceptance; categorizing a test failure ≠ fixing it; unit test ≠ physical Windows behavior; page reload ≠ full browser-process restart; accelerated simulation ≠ real-duration soak; Node heap ≠ total desktop RAM; registry path ≠ DB isolation).
- **E. Mandatory Autonomous Progression:** After completing a task, continue immediately to the next safely actionable authorized task and its in-scope follow-ups without requesting routine approval for reversible engineering choices.
- **F. Blocker Handling:** Up to 3 distinct evidence-based attempts (4th only when justified); record exact blockers/dependencies, do not bypass blocked critical foundations, and continue independent authorized work.
- **G. Mandatory Mission Completion Gate:** Before concluding any substantive mission, reconcile the entire authorized queue: verify sufficient evidence for every deliverable, zero pending safely actionable tasks, zero unresolved code edits, and honest disposition of any blocked/owner-dependent/deferred/out-of-scope items. Record `PARTIAL` or `INTERRUPTED` if stopped early by quota/API/resource limits.
- **H. Cross-Session Continuity:** Save compact resumable state after coherent batches (last coherent state, modified files, completed tasks, unfinished edits, verification evidence, pending dependencies, exact next action) without unauthorized Git commits/stashes/resets.
- **I. Integration-Ready Engineering:** Isolated workspaces must preserve baseline reference, cumulative change inventory, modified files/tests, verification scripts, and conflict-aware integration instructions without overwriting the main repo or auto-deploying to an active owner runtime.
- **J. Workload Planning:** Estimate workload from concrete remaining deliverables across primary, extended, and reserve queues; finish early only when all genuine authorized work is complete, and never manufacture filler work.

### 11.3 Project Organization, Storage Optimization & Context Preservation Safeguards (Added Nov 29, 2026)

- **Governance Reference:** Follows [`DAYBIT-MASTER-ROADMAP.md`](./DAYBIT-MASTER-ROADMAP.md) §10 and the future backlog item `FUT-02` in `DAYBIT-EXECUTION-REGISTER.json`.
- **Approved Sequence:** Current development performs only necessary, safely authorized cleanup; essential cleanup and release preparation occur before private friends beta; comprehensive repository organization, storage optimization, and context preservation occur **only after initial beta stabilization** under explicit owner authorization.
- **Preservation & Safety:** Never delete uncertain material, unique uncommitted/isolated changes, databases, backups, release artifacts, meaningful regression tests, or historical context; archive superseded-but-valuable records and maintain the three-layer context model (active authoritative context, searchable indexed history, recoverable archives).
- **Balanced Efficiency & Dependency Protection:** Do not remove useful caches solely for size, and do not restructure files merely for visual consistency when existing locations are technically appropriate. Protect all imports, build configs, desktop shortcuts, native messaging registrations, browser extension paths, backup locations, IDE instruction entrypoints, and execution-register references; verify recoverability, actual allocated disk savings, and affected workflows whenever authorized cleanup occurs.

### 11.4 Authorized Isolated Engineering & Legal Counsel Postponement Reconciliation (Added Nov 29, 2026)

- **Authoritative Repo & Isolated Workspaces:** `P:\Downloads\Project\tempo-figma-make-source - Copy` remains the authoritative Daybit repository and holds the single authoritative governance and execution state (`DAYBIT-MASTER-ROADMAP.md`, `DAYBIT-AI-DEVELOPMENT-RULES.md`, `DAYBIT-EXECUTION-REGISTER.json`). Explicitly authorized isolated engineering workspaces (such as `P:\Downloads\Project\daybit-eng-isolated`) are permitted when they protect the active personal-use runtime, live DEV/production databases, shared `node_modules`, native host, extension artifacts, protected historical backups/directories, and owner activity; integration and activation always require explicit owner authorization.
- **Legal Counsel Postponement (`DEP-03`):** Per the Nov 29, 2026 owner decision recorded in `DAYBIT-MASTER-ROADMAP.md`, mandatory formal legal counsel review is postponed until company formation, commercialization, or broader public distribution and is no longer an internal prerequisite for personal use or initial private friends beta. This governance decision does not waive applicable open-source/third-party licensing (including MPL-2.0 source-access), privacy/data-protection obligations, pre-distribution compliance verification, or technical/security/product gates.

### 11.5 Permanent Privacy & Authorized Sharing Architecture (Added Nov 29, 2026)

- **Governance Reference:** Follows [`DAYBIT-MASTER-ROADMAP.md`](./DAYBIT-MASTER-ROADMAP.md) §11 and future backlog item `FUT-03` in `DAYBIT-EXECUTION-REGISTER.json`.
- **Core Principle:** Private by default; shared by explicit authorization; access limited by identity, role, purpose, information category, scope, and duration; revocable wherever technically possible.
- **Non-Bypassable Boundaries:** Role assignment alone never grants unrestricted personal-data access; mentor access remains aggregate-only unless explicitly amended; raw window titles, full URLs, and raw activity intervals stay strictly within the private local boundary; future server-side APIs/queries/sync/caches/exports must enforce authorization with permission-boundary and revocation verification, and leaderboard statistics must use authoritative Daybit accounting semantics.
- **Authorization Boundary:** Documentation-only; do not implement cloud infrastructure, account systems, or community features until explicitly authorized.


### 11.6 Progressive Data Loading, Resource Efficiency & Long-Term Scalability (Added Nov 30, 2026)

- **Governance Reference:** Follows [`DAYBIT-MASTER-ROADMAP.md`](./DAYBIT-MASTER-ROADMAP.md) §12 and `PERF-01` in `DAYBIT-EXECUTION-REGISTER.json`.
- **Mandatory Engineering Standard:**
  - **Evidence-Driven Optimization:** Profile before optimizing; measure cold/warm navigation, render counts, CPU, memory, and query counts with comparable workloads.
  - **Bounded Retrieval & Progressive Rendering:** Bound initial chronological/list rendering (with Show More / pagination) while keeping full-scope statistics, search, filtering, sorting, and exports accurate and independent of visible rows. Never confuse frontend row slicing with backend SQLite bounded retrieval.
  - **Event-Driven Refresh & Targeted Invalidation:** Isolate high-frequency UI ticks (e.g., 1-second Study timer display) from unrelated contexts and dashboards; avoid periodic full-history polling and speculative caching; preserve revision/watermark-based invalidation.
  - **Prioritized Loading & Resource Budgets:** Load essential initialization and the active dashboard first; split non-initial views on demand; avoid background work when minimized/hidden; preserve multi-year historical data, privacy, and durability.

### 11.7 Approved Study Session Lifecycle & Historical Cycle Integrity (Added Nov 30, 2026 — Upcoming Mission)

- **Governance Reference:** Follows [`DAYBIT-MASTER-ROADMAP.md`](./DAYBIT-MASTER-ROADMAP.md) §13 and `STUDY-LIFECYCLE-01` in `DAYBIT-EXECUTION-REGISTER.json`.
- **Status:** Owner-approved requirement set (`PENDING` implementation; **not authorized during `PERF-01`**). Previous superseded pause/resume, separate overtime, Review Later, and automatic review confirmation proposals are non-authoritative (retained in historical logs only).
- **Authoritative Contract (for upcoming implementation):**
  - Timed Focus counts upward with a target-duration alarm and continues until ended; Stopwatch counts upward without a target alarm.
  - Remove Pause, Resume, separate overtime, Review Later, and automatic review confirmation; additional manual Study contributes only after explicit logging.
  - Split completed multi-cycle sessions into individual historical cycle review cards (using authoritative historical cycle configs) with individual selection and Select All; resolve each portion explicitly by logging or discarding.
  - Timer-generated logs cannot be edited and may be discarded only before their original cycle closes (except genuine multi-cycle timer portions initially logged after their original cycles close, which become immediately locked).
  - Manually entered logs may be added, edited, or discarded until the end of the following tracking cycle (measured from the original Study cycle).
  - Reuse the existing review popup for logged session details; preserve automatic Study, interval-union accounting, historical goals, streaks, legacy records, and crash recovery.

### 11.8 Isolated Workspace Lifecycle & Retirement Governance (Added Dec 2, 2026)

- **Reuse Before Creation:** Before creating a new isolated workspace, check for an existing inactive workspace at a compatible baseline that can be safely reconciled and reused without colliding with active concurrent work.
- **Identity, Ownership & Junctions:** Every isolated workspace must record its baseline identity, active owner/mission, and shared dependency links (`node_modules` NTFS junction to `tempo-figma-make-source - Copy\node_modules`). Never traverse or delete through a junction target during cleanup.
- **No Indefinite Redundant Retention:** Once a workspace's changes are verified, integrated into `tempo-figma-make-source - Copy`, and accepted in DEV, its reproducible build caches (`src-tauri/target`, `.cargo-target`, `dist`, `dist-extension`) become eligible for retirement.
- **Preservation Before Retirement:** Before retiring any isolated workspace, hash-compare all non-build files against Main, archive unique/uncertain files, reports, manifests, lockfiles, and logs into a compact verified preservation archive (`tar.gz` + SHA-256 + tested extraction round-trip), and obtain explicit owner authorization before removing exact verified paths. Never touch `tempo-figma-make-source`, `tempo-figma-make-source - Copy`, personal databases, or existing Recycle Bin contents.
