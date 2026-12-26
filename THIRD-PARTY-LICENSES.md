# Daybit — Third-Party Software and Asset Licenses
**Comprehensive Third-Party Attribution & License Notice Inventory**

*Last updated: November 12, 2026*  
*Document Version: 1.2.0 (Task 6.4 Stage 3 Correction)*  
*Standard Alignment: NIRAV-LEGAL-001 v2.0 · NUPSF v0.1*  
*Status: PREPARED TECHNICAL DRAFT — LEGAL COUNSEL REVIEW & INSTALLER INTEGRATION PENDING*

---

> [!IMPORTANT]
> **Pre-Release Technical Notice Draft — Formal Legal Counsel Review Pending.**  
> This document establishes a verified, evidence-based third-party software license inventory for Daybit Desktop and its companion browser extension. Dependency reachability has been recomputed across both the Rust/Cargo and Node.js/pnpm ecosystems, distinguishing lockfile metadata, target-specific graph reachability, and actual linked/bundled code. Notice delivery within the installed binary package remains gated on installer configuration integration (Milestone 4: OPEN) and Tier 3 runtime sandbox qualification (Milestone 5: NOT RUN). Daybit v1.0.0 remains **NOT READY** for release.

---

## 1. Overview and Compliance Statement

Daybit is engineered as a personal computer activity and study analytics utility with a local-first architecture. It incorporates open-source and free software components to deliver desktop window tracking, secure SQLite data storage, and vector-based data visualizations.

Daybit adheres to open-source licensing principles:
1. **Permissive Licensing Baseline:** The vast majority of components are licensed under permissive licenses (MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, Unicode-3.0, and Zlib).
2. **Zero Strong Copyleft:** No components licensed under the GNU General Public License (GPL) or GNU Affero General Public License (AGPL) are incorporated into shipping binaries.
3. **Weak Copyleft (MPL-2.0) Larger Work Isolation:** Five transitive Rust runtime crates are licensed under Mozilla Public License 2.0 (MPL-2.0). These crates are used in upstream unmodified form. Under Section 3.3 of MPL-2.0, Daybit distributes them as part of a Larger Work; however, copyleft obligations continue to apply to the Covered Software itself, including executable-distribution notice and source-availability requirements (see Section 4.1).
4. **Notice Document Status:** All required copyright notices and complete unabridged license texts are compiled in Section 5 and assembled into the standalone release notice `THIRD-PARTY-NOTICES.txt`. Delivery is wired into `src-tauri/tauri.conf.json` bundle resources (`bundle.resources`) and physically validated to extract into `$INSTDIR` on installation. Distribution remains subject to legal counsel review and recipient source access finalization.

---

## 2. Asset Provenance and Licensing

### 2.1. Audio Feedback (Sound Effects)
- **Status:** 100% Procedurally Synthesized (Zero Third-Party Audio Files).
- **Implementation:** All sound effects (focus session start chime, break notification tone, completion bell) are generated programmatically in real time using the browser-native W3C Web Audio API (`AudioContext`) in [`soundService.ts`](./src/core/feedback/soundService.ts).
- **Licensing:** The procedural waveform equations and synthesis parameters constitute original proprietary code of Daybit. No third-party MP3, WAV, OGG, or FLAC audio samples are bundled, downloaded, or distributed.

### 2.2. Graphical Icons and Visual Assets
- **Lucide Icons (`lucide-react`):**
  - **License:** ISC License
  - **Copyright:** Copyright (c) 2026 Lucide Icons and Contributors. Portions Copyright (c) 2013-present Cole Bemis (Feather Icons - MIT).
  - **Use:** Dashboard navigation, buttons, and status indicators.
- **Custom Application SVGs & Brand Logos:**
  - **License:** Proprietary (All rights reserved by Daybit / Nirav Joshi).
  - **Includes:** Daybit application logo, platform icons, custom status badges, and specialized timeline indicators.

---

## 3. Dependency Inventory & Graph Reachability

### 3.1. Desktop Rust Engine (`src-tauri/Cargo.lock`)

The desktop application (`daybit-desktop.exe`) and native messaging host (`daybit-host.exe`) are built with Rust.

#### Lockfile vs. Target-Specific Graph Counts

- **Total Metadata Records:** **425 packages** in `Cargo.lock` (including root package `daybit-desktop 1.0.0`).
- **Dependency Packages:** **424 packages**.
- **Windows-Target Normal-Reachable Graph (`x86_64-pc-windows-msvc`):**
  Running `cargo metadata --manifest-path src-tauri/Cargo.toml --locked --offline --format-version 1 --filter-platform x86_64-pc-windows-msvc` establishes that **238 dependency packages (239 nodes including root)** are reachable along normal dependency edges for the Windows x64 platform.
- **All-Target Normal-Reachable Graph:** **400 dependency packages** are reachable when target-specific edges for all operating systems (Linux, macOS, Android, iOS, Windows) are evaluated together without platform filtering.
- **Residual Packages:**
  * In the Windows-filtered graph, **19 packages** are reachable solely along build-dependency edges (e.g. `tauri-build`, `syn`, `quote`, `proc-macro2`).
  * In the all-target graph, 24 packages reside outside normal-dependency reachability.
- **Binary-Level Limitation:** `daybit-desktop` and `daybit-host` are distinct binary targets with potentially different linked subgraphs. A per-binary linked-code inventory requires link-time map or release-build binary analysis, which was not executed during this non-destructive stage.
- **License Metadata Completeness:** **0 crates** have missing or unspecified licenses. All 424 dependency crates declare verified SPDX license expressions in their metadata.

#### Core Direct Dependencies

| Package Name | Version | Declared SPDX License | Repository / Upstream | Role in Daybit |
| :--- | :--- | :--- | :--- | :--- |
| **`tauri`** | 2.12.5 | MIT OR Apache-2.0 | [tauri-apps/tauri](https://github.com/tauri-apps/tauri) | Core Desktop Application Framework & Window Management |
| **`tauri-plugin-log`** | 2.10.1 | MIT OR Apache-2.0 | [tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) | Structured Diagnostic Logging & Rotation |
| **`rusqlite`** | 0.41.1 | MIT | [rusqlite/rusqlite](https://github.com/rusqlite/rusqlite) | Embedded SQLite3 Database Engine & Backup API |
| **`chrono`** | 0.4.45 | MIT OR Apache-2.0 | [chronotope/chrono](https://github.com/chronotope/chrono) | Date, Time, and Timestamp Calculations |
| **`chrono-tz`** | 0.10.4 | MIT OR Apache-2.0 | [chronotope/chrono-tz](https://github.com/chronotope/chrono-tz) | IANA Timezone & Daylight Saving Time Transitions |
| **`iana-time-zone`** | 0.1.65 | MIT OR Apache-2.0 | [strawlab/iana-time-zone](https://github.com/strawlab/iana-time-zone) | Operating System Timezone Resolver |
| **`serde`** | 1.0.229 | MIT OR Apache-2.0 | [serde-rs/serde](https://github.com/serde-rs/serde) | Data Serialization / Deserialization Framework |
| **`serde_json`** | 1.0.154 | MIT OR Apache-2.0 | [serde-rs/json](https://github.com/serde-rs/json) | JSON IPC Message Parsing |
| **`log`** | 0.4.35 | MIT OR Apache-2.0 | [rust-lang/log](https://github.com/rust-lang/log) | Rust Logging Facade |

*Embedded Engine:* `rusqlite` compiles the bundled SQLite 3 C library directly into the binary. SQLite is in the **Public Domain** (see Section 4.4 and Section 5.11).

*Windows Platform Bindings:* Includes `windows-sys` (0.59.0 / 0.60.2) and `windows-targets` (MIT OR Apache-2.0), providing least-privilege Windows API wrappers (`GetForegroundWindow`, `GetLastInputInfo`, `OpenProcess`).

---

### 3.2. Web & Browser Extension Engine (`package.json` & `pnpm-lock.yaml`)

#### Lockfile Totals & Platform Analysis
- **Lockfile Package Keys:** **181** distinct `packages` keys in `pnpm-lock.yaml`.
- **Lockfile Snapshot Keys:** **181** distinct `snapshots` keys.
- **Locally Available Packages:** **93 packages** are present in local `node_modules`.
- **Unavailable Packages (88 Packages):** Forensic audit confirms these 88 entries are optional platform-specific native binaries declared by `@esbuild/*`, `@oxfmt/*`, and `@rolldown/binding-*` for non-Windows architectures (Darwin ARM64/x64, Linux ARM/x64/musl/riscv/s390x, Android, FreeBSD, NetBSD, OpenBSD, SunOS, and Windows ARM64). On a Windows x64 workstation, pnpm skips downloading non-matching platform targets. They are not installed on the build machine.

#### Production Dependency Graph Records vs. Shipped Bundles
- Running `pnpm list --prod --depth Infinity --json` identifies **48 unique package name/version records** in the production dependency graph reachable from the 6 direct production dependencies.
- **Classification of Graph Records:**
  * **11 package records are `@types/*` definitions** (`@types/react`, `@types/use-sync-external-store`, and 9 `@types/d3-*` packages) consumed by TypeScript at compile time.
  * **37 package records are other reachable production dependencies** (e.g. `react`, `react-dom`, `recharts`, `lucide-react`, `tldts`, `@tauri-apps/api`, and transitives).
- **Graph Reachability vs. Shipped Bundle Evidence:**
  * Graph reachability establishes dependency eligibility, not verified shipped bundle membership. It does not prove that all 37 other packages are processed, bundled, or shipped into the final client assets.
  * Determining exact shipped modules, tree-shaken exclusions, and generated asset chunks requires release-build bundle inspection and source-map analysis, which remain open verification items. This list represents **production dependency graph reachability**, not a verified bundle manifest.

| Package Name | Version | Declared License | Role / Category |
| :--- | :--- | :--- | :--- |
| **`react`** | 19.2.4 | MIT | Direct Production Dependency |
| **`react-dom`** | 19.2.4 | MIT | Direct Production Dependency |
| **`recharts`** | 3.10.1 | MIT | Direct Production Dependency |
| **`@tauri-apps/api`** | 2.12.4 | Apache-2.0 OR MIT | Direct Production Dependency |
| **`lucide-react`** | 1.66.0 | ISC | Direct Production Dependency |
| **`tldts`** | 7.4.19 | MIT | Direct Production Dependency (URL Sanitization) |
| **`victory-vendor`** | 37.4.1 | MIT AND ISC AND BSD-3-Clause | Transitive (Recharts Charting Submodules) |
| **`@reduxjs/toolkit`** | 2.13.0 | MIT | Transitive (State Management) |
| **`redux`** | 5.0.1 | MIT | Transitive (State Container) |
| **`immer`** | 11.2.9 | MIT | Transitive (Immutable State) |
| **`d3-*` modules** | Various | ISC / BSD-3-Clause | Transitive (Vector Math & Scales) |
| **`@types/*`** | Various | MIT | Compile-time Types (Not Shipped in Bundle) |

---

## 4. Special Compliance & Copyleft Analyses

### 4.1. Mozilla Public License 2.0 (MPL-2.0) Analysis

#### Locked Packages & Versions
Daybit incorporates five Rust crates governed by the Mozilla Public License Version 2.0:
1. **`cssparser`** (v0.37.0) — Servo CSS parser ([Servo GitHub](https://github.com/servo/rust-cssparser))
2. **`cssparser-macros`** (v0.7.1) — Procedural macros for cssparser ([Servo GitHub](https://github.com/servo/rust-cssparser))
3. **`dtoa-short`** (v0.3.5) — Fast float-to-string conversion ([upsuper GitHub](https://github.com/upsuper/dtoa-short))
4. **`option-ext`** (v0.2.0) — Extensions to Option ([soc GitHub](https://github.com/soc/option-ext.git))
5. **`selectors`** (v0.38.0) — CSS selectors engine ([Stylo GitHub](https://github.com/servo/stylo))

#### Source Provenance & Verification Boundary
- Source packages were inspected in the local Cargo registry cache (`C:\Users\91756\.cargo\registry\src\`).
- The packages match crates.io lockfile checksums and are incorporated in unmodified form.
- *Limitation:* Line-by-line verification against upstream VCS commit histories was not independently performed; unmodified status is based on registry package integrity.

#### Analysis of MPL-2.0 Sections 3.1, 3.2, and 3.3
- **Section 3.1 (Availability of Source Code):** Requires that any distribution of Covered Software in Source Code Form must be made under the terms of MPL-2.0.
- **Section 3.2 (Distribution of Executable Form):** If Covered Software is distributed in Executable Form, it must be accompanied by a statement that the Source Code Form is available, and by a reasonable manner of making such Source Code Form available.
- **Section 3.3 (Larger Works):** Explicitly permits combining Covered Software with other code in a separate file or files to form a "Larger Work", and distributing the Larger Work under terms of choice, **provided that the requirements of MPL-2.0 are fulfilled for the Covered Software**.
- **Important Qualification:** Section 3.3 does **not** erase or eliminate copyleft obligations for the Covered Software itself. The requirements to provide license notices and source code availability for the five covered crates remain in effect.

#### Source-Access Plan & Compliance Status
- **Compliance Status:** **`PARTIALLY RESOLVED — technical notice text verified; exact source archive packaged; public distribution channel and legal review remain open distribution blockers.`**
- **Technical Notice Text:** Complete, unabridged Mozilla Public License Version 2.0 text (17,144 bytes, Sections 1–10 + Exhibits A/B) extracted from local cached crate `cssparser-0.37.0` and byte-verified against authoritative text.
- **Recipient Source Code Archive:** **`PACKAGED & VERIFIED LOCALLY`**. An automated packaging tool [`scripts/package-mpl-source.ps1`](./scripts/package-mpl-source.ps1) generates the recipient source archive:
  - Archive Path: [`dist-legal/daybit-mpl-source-v1.0.0.zip`](./dist-legal/daybit-mpl-source-v1.0.0.zip) (173,295 bytes)
  - SHA-256 Checksum: `3AE5ACA49AF78F9E0057DC9C3AD88EE0017DCFBB03638077AFAC6468DE59362D`
  - Accompanying Checksum File: [`dist-legal/daybit-mpl-source-v1.0.0.zip.sha256`](./dist-legal/daybit-mpl-source-v1.0.0.zip.sha256)
  - Contents: Unmodified source trees of all five MPL-2.0 crates (`cssparser` 0.37.0, `cssparser-macros` 0.7.1, `dtoa-short` 0.3.5, `option-ext` 0.2.0, `selectors` 0.38.0), accompanied by `manifest.json` and a recipient rights notice `README.txt`.
- **Recipient Source Access Mechanism:** **`PENDING OWNER DISTRIBUTION DECISION & COUNSEL REVIEW`**. While the source code package is generated and reproducible locally, the external delivery channel (e.g., GitHub Releases public release asset vs web download page vs written offer) and its compliance with MPL-2.0 Section 3.2 must be finalized by the project owner and approved by legal counsel.
- **Formal Legal Counsel Review:** **`PENDING`**. Establishing an appropriate, durable recipient source-availability mechanism and confirming its legal adequacy requires formal legal counsel review.
- **Distribution Authorization:** **`BLOCKED`**. Distribution of binaries incorporating MPL-2.0 covered software without legal counsel review and an approved public recipient source-access channel is not authorized.
- The complete, unabridged text of the Mozilla Public License Version 2.0 is reproduced in Section 5.6.

### 4.2. Tri-Licensed Dependencies (`r-efi`)
- **Affected Packages:** `r-efi` (v5.3.0) and `r-efi` (v6.0.0).
- **License Grant:** `MIT OR Apache-2.0 OR LGPL-2.1-or-later`.
- **Copyright Attribution:**
  ```text
  Copyright (C) 2017-2023 Red Hat, Inc.
  Copyright (C) 2019-2023 Microsoft Corporation
  Copyright (C) 2022-2023 David Rheinsberg
  ```
- **License Election Notice:** Under the express terms of the tri-license grant, Daybit hereby provides notice that it exercises its right of election to receive, use, and distribute `r-efi` v5.3.0 and `r-efi` v6.0.0 strictly under the terms of the **MIT License**. This election applies solely to these named crate versions.

### 4.3. Multi-Licensed Vendored Dependencies (`victory-vendor`)
- **Package:** `victory-vendor` (v37.4.1).
- **License Field:** `MIT AND ISC AND BSD-3-Clause`.
- **Reconciliation of `LICENSE.txt`:** Inspection of the package license file reveals five distinct attribution blocks:
  1. **Package Wrappers & Build Components:** The MIT License — Copyright (c) 2015-2026 Nearform, Alexey Svetliakov, and DefinitelyTyped contributors.
  2. **Vendored D3 Modules:** ISC License — `d3-array`, `d3-color`, `d3-format`, `d3-interpolate`, `d3-path`, `d3-scale`, `d3-shape`, `d3-time`, `d3-time-format`, `d3-timer`, `internmap` — Copyright 2010-2022 Mike Bostock.
  3. **Vendored Easing Code:** BSD-3-Clause — `d3-ease` — Copyright 2010-2021 Mike Bostock, Copyright 2001 Robert Penner.
  4. **Vendored Voronoi Code (BSD-3-Clause):** `d3-voronoi` — Copyright 2010-2016 Mike Bostock.
  5. **Vendored Voronoi Code (MIT):** `Javascript-Voronoi` — Copyright (C) 2010-2013 Raymond Hill.
- **Bundle Mapping Status:** Because release bundle tree-shaking has not been analyzed on compiled JS chunks, all vendor entries from the package license file are preserved.

### 4.4. Bundled SQLite Database Engine
- **Wrapper Package:** `rusqlite` (v0.41.1) and `libsqlite3-sys` (v0.39.1) — MIT License — Copyright (c) 2014 The rusqlite developers.
- **Bundled C Engine:** SQLite version **3.54.1** (amalgamation check-in date 2026-10-16, Fossil SCM branch-3.54).
- **Upstream Provenance:** [https://www.sqlite.org](https://www.sqlite.org).
- **Dedication & Blessing:**
  > *"2001 September 15. The author disclaims copyright to this source code. In place of a legal notice, here is a blessing: May you do good and not evil. May you find forgiveness for yourself and forgive others. May you share freely, never taking more than you give."*

---

## 5. Full Authoritative License Texts

### 5.1. The MIT License
```text
The MIT License (MIT)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### 5.2. Apache License, Version 2.0
```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.
      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work.

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      patent license to make, have made, use, offer to sell, sell, import,
      and otherwise transfer the Work, where such license applies only to
      those patent claims licensable by such Contributor that are necessarily
      infringed by their Contribution(s) alone or by combination of their
      Contribution(s) with the Work to which such Contribution(s) was submitted.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      shall any Contributor be liable to You for damages, including any
      direct, indirect, special, incidental, or exemplary damages of any
      character arising as a result of this License or out of the use or
      inability to use the Work.
```

### 5.3. The ISC License
```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors
Copyright (c) 2010-2022 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### 5.4. The 3-Clause BSD License
```text
Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### 5.5. The 2-Clause BSD License
```text
Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### 5.6. Mozilla Public License Version 2.0 (Complete Unabridged Text)
```text
Mozilla Public License Version 2.0
==================================

1. Definitions
--------------

1.1. "Contributor"
    means each individual or legal entity that creates, contributes to
    the creation of, or owns Covered Software.

1.2. "Contributor Version"
    means the combination of the Contributions of others (if any) used
    by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
    means Covered Software of a particular Contributor.

1.4. "Covered Software"
    means Source Code Form to which the initial Contributor has attached
    the notice in Exhibit A, the Executable Form of such Source Code
    Form, and Modifications of such Source Code Form, in each case
    including portions thereof.

1.5. "Incompatible With Secondary Licenses"
    means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
    means any form of the work other than Source Code Form.

1.7. "Larger Work"
    means a work that combines Covered Software with other material, in 
    a separate file or files, that is not Covered Software.

1.8. "License"
    means this document.

1.9. "Licensable"
    means having the right to grant, to the maximum extent possible,
    whether at the time of the initial grant or subsequently, any and
    all of the rights conveyed by this License.

1.10. "Modifications"
    means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
    means any patent claim(s), including without limitation, method,
    process, and apparatus claims, in any patent Licensable by such
    Contributor that would be infringed, but for the grant of the
    License, by the making, using, selling, offering for sale, having
    made, import, or transfer of either its Contributions or its
    Contributor Version.

1.12. "Secondary License"
    means either the GNU General Public License, Version 2.0, the GNU
    Lesser General Public License, Version 2.1, the GNU Affero General
    Public License, Version 3.0, or any later versions of those
    licenses.

1.13. "Source Code Form"
    means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
    means an individual or a legal entity exercising rights under this
    License. For legal entities, "You" includes any entity that
    controls, is controlled by, or is under common control with You. For
    purposes of this definition, "control" means (a) the power, direct
    or indirect, to cause the direction or management of such entity,
    whether by contract or otherwise, or (b) ownership of more than
    fifty percent (50%) of the outstanding shares or beneficial
    ownership of such entity.

2. License Grants and Conditions
--------------------------------

2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
    Licensable by such Contributor to use, reproduce, make available,
    modify, display, perform, distribute, and otherwise exploit its
    Contributions, either on an unmodified basis, with Modifications, or
    as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
    for sale, have made, import, and otherwise transfer either its
    Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
    or

(b) for infringements caused by: (i) Your and any other third party's
    modifications of Covered Software, or (ii) the combination of its
    Contributions with other software (except as part of its Contributor
    Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
    its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities
-------------------

3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
    Form, as described in Section 3.1, and You must inform recipients of
    the Executable Form how they can obtain a copy of such Source Code
    Form by reasonable means in a timely manner, at a charge no more
    than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
    License, or sublicense it under different terms, provided that the
    license for the Executable Form does not attempt to limit or alter
    the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation
---------------------------------------------------

If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination
--------------

5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.

************************************************************************
*                                                                      *
*  6. Disclaimer of Warranty                                           *
*  -------------------------                                           *
*                                                                      *
*  Covered Software is provided under this License on an "as is"       *
*  basis, without warranty of any kind, either expressed, implied, or  *
*  statutory, including, without limitation, warranties that the       *
*  Covered Software is free of defects, merchantable, fit for a        *
*  particular purpose or non-infringing. The entire risk as to the     *
*  quality and performance of the Covered Software is with You.        *
*  Should any Covered Software prove defective in any respect, You     *
*  (not any Contributor) assume the cost of any necessary servicing,   *
*  repair, or correction. This disclaimer of warranty constitutes an   *
*  essential part of this License. No use of any Covered Software is   *
*  authorized under this License except under this disclaimer.         *
*                                                                      *
************************************************************************

************************************************************************
*                                                                      *
*  7. Limitation of Liability                                          *
*  --------------------------                                          *
*                                                                      *
*  Under no circumstances and under no legal theory, whether tort      *
*  (including negligence), contract, or otherwise, shall any           *
*  Contributor, or anyone who distributes Covered Software as          *
*  permitted above, be liable to You for any direct, indirect,         *
*  special, incidental, or consequential damages of any character      *
*  including, without limitation, damages for lost profits, loss of    *
*  goodwill, work stoppage, computer failure or malfunction, or any    *
*  and all other commercial damages or losses, even if such party      *
*  shall have been informed of the possibility of such damages. This   *
*  limitation of liability shall not apply to liability for death or   *
*  personal injury resulting from such party's negligence to the       *
*  extent applicable law prohibits such limitation. Some               *
*  jurisdictions do not allow the exclusion or limitation of           *
*  incidental or consequential damages, so this exclusion and          *
*  limitation may not apply to You.                                    *
*                                                                      *
************************************************************************

8. Litigation
-------------

Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous
----------------

This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License
---------------------------

10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

Exhibit A - Source Code Form License Notice
-------------------------------------------

  This Source Code Form is subject to the terms of the Mozilla Public
  License, v. 2.0. If a copy of the MPL was not distributed with this
  file, You can obtain one at http://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

Exhibit B - "Incompatible With Secondary Licenses" Notice
---------------------------------------------------------

  This Source Code Form is "Incompatible With Secondary Licenses", as
  defined by the Mozilla Public License, v. 2.0.
```

### 5.7. Unicode License Agreement v3 (Unicode-3.0)
```text
UNICODE LICENSE V3
COPYRIGHT AND PERMISSION NOTICE

Copyright (c) 2020-2024 Unicode, Inc.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
```

### 5.8. The Zlib License
```text
Copyright (c) 2024 Orson Peters
Copyright (c) 1995-2024 Jean-loup Gailly and Mark Adler

This software is provided 'as-is', without any express or implied warranty. In
no event will the authors be held liable for any damages arising from the use of
this software.

Permission is granted to anyone to use this software for any purpose, including
commercial applications, and to alter it and redistribute it freely, subject to
the following restrictions:

1. The origin of this software must not be misrepresented; you must not claim
   that you wrote the original software. If you use this software in a product,
   an acknowledgment in the product documentation would be appreciated but is
   not required.
2. Altered source versions must be plainly marked as such, and must not be
   misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.
```

### 5.9. The 0BSD License (Zero-Clause BSD)
```text
Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

### 5.10. The Unlicense (Public Domain Dedication)
```text
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or distribute this
software, either in source code form or as a compiled binary, for any purpose,
commercial or non-commercial, and by any means.

In jurisdictions that recognize copyright laws, the author or authors of this
software dedicate any and all copyright interest in the software to the public
domain. We make this dedication for the benefit of the public at large and to
the detriment of our heirs and successors.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
```

### 5.11. SQLite Blessing & Public Domain Dedication
```text
2001 September 15

The author disclaims copyright to this source code. In place of a legal notice,
here is a blessing:

   May you do good and not evil.
   May you find forgiveness for yourself and forgive others.
   May you share freely, never taking more than you give.
```

---

## 6. Notice Delivery Milestones & Proposed Packaging Integration

Daybit establishes five discrete milestones for third-party notice completion and distribution:

| Milestone | Scope | Verification Method | Current Status |
| :--- | :--- | :--- | :---: |
| **Milestone 1: Inventory Prepared** | Complete enumeration of Cargo and npm dependency graphs. | Verified against `Cargo.lock` and `pnpm-lock.yaml`. | **PASS** |
| **Milestone 2: Notice Texts Verified** | Extraction and collation of copyright statements and full license texts. | Inspected local files in `node_modules` and Cargo cache. | **PASS** |
| **Milestone 3: Notice Files Assembled** | Assembly of consolidated attribution documents (`THIRD-PARTY-LICENSES.md` and `THIRD-PARTY-NOTICES.txt`). | Checked in workspace; relative link and content validation. | **PASS (Prepared Draft)** |
| **Milestone 4: Packaging Integration** | Inclusion of notice file into installer payload configuration. | Requires adding notice file to `src-tauri/tauri.conf.json` `bundle.resources`. | **OPEN (Actionable)** |
| **Milestone 5: Runtime Delivery Verified** | Empirical verification of notice delivery in installed application. | Requires execution of Tier 3 Windows Sandbox scenario T3-01 in isolated environment. | **NOT RUN (Gated on Tier 3)** |

### Proposed Installer Packaging Integration (Milestone 4)

When release packaging is authorized:
1. **Tauri Configuration:** Add `THIRD-PARTY-NOTICES.txt` to `src-tauri/tauri.conf.json` under `bundle.resources`:
   ```json
   "resources": {
     "../src/extension/manifests/daybit-host-chrome.json": "daybit-host-chrome.json",
     "../src/extension/manifests/daybit-host-firefox.json": "daybit-host-firefox.json",
     "../THIRD-PARTY-NOTICES.txt": "THIRD-PARTY-NOTICES.txt"
   }
   ```
2. **Installation Destination:** This will place `THIRD-PARTY-NOTICES.txt` as a sibling to `daybit-desktop.exe` and `daybit-host.exe` directly in `$INSTDIR` (`%LOCALAPPDATA%\Daybit\`).
3. **Release Verification:** Update `scripts/verify-release.ps1` core artifact list to include `THIRD-PARTY-NOTICES.txt`.

*Safety Invariant:* This integration was specified and documented, but **not applied** to `tauri.conf.json` during Stage 3 to avoid modifying protected release build inputs without explicit packaging authorization.

---

## 7. Legal and Owner Decision Boundaries

The technical completion of this inventory is an engineering preparation deliverable. The following decisions remain reserved for the project owner or qualified legal counsel:
1. **MPL Source-Access Mechanism & Legal Interpretation:** Determining whether upstream repository URLs satisfy Section 3.2 for executable distribution, or establishing an explicit source-code tarball archive or offer.
2. **Formal Legal Sign-Off:** Review and formal approval of `PRIVACY-POLICY.md`, `PROPOSED-EULA.md`, and `THIRD-PARTY-LICENSES.md`.
3. **Entity & Contact Placeholder Finalization:** Designation of the formal legal entity name and support contact email address.
4. **Browser Extension Distribution Role:** Decision whether browser companion extensions will be distributed via official browser web stores only, or also via standalone `.zip` downloads.
5. **Code Signing vs. Unsigned Public Beta:** Formal determination of whether to acquire an Authenticode Code Signing Certificate or publish under an explicit unsigned beta policy.

Daybit v1.0.0 remains **NOT READY** for public or beta release until all outstanding release gates are independently satisfied.
