/**
 * Daybit Legal Documentation Registry
 *
 * Provides access to the verified legal documentation drafts created for Public Beta:
 * 1. Privacy Policy (PRIVACY-POLICY.md)
 * 2. Proposed EULA (PROPOSED-EULA.md)
 * 3. Third-Party Licenses (THIRD-PARTY-LICENSES.md)
 *
 * Adheres strictly to NIRAV-LEGAL-001 v2.0:
 * - Pre-release draft status is clearly communicated.
 * - Accurate representation of local-first storage, absence of cloud sync,
 *   and strict user data ownership.
 */

export interface LegalDocument {
  id: 'privacy' | 'eula' | 'licenses'
  title: string
  subtitle: string
  version: string
  lastUpdated: string
  statusNotice: string
  isDraft: boolean
  sections: {
    heading: string
    content: string[]
  }[]
}

export const LEGAL_DOCUMENTS: Record<'privacy' | 'eula' | 'licenses', LegalDocument> = {
  privacy: {
    id: 'privacy',
    title: 'Privacy Policy',
    subtitle: 'Strict Local-First Data Sovereignty Policy',
    version: '1.0.0-beta (DRAFT)',
    lastUpdated: 'November 2026',
    isDraft: true,
    statusNotice:
      'DRAFT FOR REVIEW — NIRAV-LEGAL-001 v2.0 Compliance Notice. This document is a pre-release draft prepared for the Daybit Public Beta and is subject to formal legal counsel review before public execution.',
    sections: [
      {
        heading: '1. Core Privacy Philosophy & Local-First Invariant',
        content: [
          'Daybit is engineered as a personal computer activity and study analytics utility with a strict local-first architecture.',
          'Local Storage by Default: All activity logs, application runtimes, browsing history, and study metrics are stored exclusively on your local computer in an embedded SQLite database (daybit.db).',
          'Zero Remote Telemetry: Daybit does not transmit activity logs, window titles, URLs, usage metrics, crash reports, or diagnostic telemetry to any remote server or third party.',
          'No Keystroke or Screen Recording: Daybit does not capture screenshots, record keystrokes, monitor clipboards, or intercept network traffic.',
          'User Ownership: Your productivity data belongs entirely to you. You maintain complete control over data retention, tracking exclusions, and permanent deletion.',
        ],
      },
      {
        heading: '2. Information Recorded Locally on Your Device',
        content: [
          'Active Foreground Window: Executable name (e.g. Code.exe), path, and display name captured at 1-second polling intervals via standard Windows APIs.',
          'Usage Durations & Active Timestamps: Start time, end time, and duration of active window focus.',
          'Idle & Inactivity Metrics: Durations where no keyboard or mouse activity is detected, measured via Windows input tick counts. Pauses tracking automatically.',
          'Web Browsing Telemetry: Domain name and sanitized URLs (query parameters, session tokens, and paths are stripped immediately before storage).',
          'Study Tracking: Dedicated study sessions, custom subject tagging, daily target goals, and streak progression.',
        ],
      },
      {
        heading: '3. Dual Tracking Modes: Basic vs. Detailed',
        content: [
          'Basic Mode (Default): Records only daily aggregate durations per application. Zero chronological timeline intervals, zero intraday session timestamps, and zero window titles are saved.',
          'Detailed Mode (Optional): Records chronological start and end timestamps for focus sessions, enabling timeline visual analysis and intraday audit trails.',
        ],
      },
      {
        heading: '4. Privacy Controls & Exclusions',
        content: [
          'Application Blacklist: Exclude specific desktop applications from ever being tracked.',
          'Domain Exclusions: Blacklist specific websites or top-level domains from extension capture.',
          'Ambiguous Classification: Hide sensitive application names across all user-facing graphs and export summaries.',
          'One-Click Reset: Instantly wipe or export the local SQLite database from Settings at any time.',
        ],
      },
    ],
  },
  eula: {
    id: 'eula',
    title: 'End-User License Agreement (EULA)',
    subtitle: 'Proposed Proprietary Software License Agreement',
    version: '1.0.0-beta (PROPOSED DRAFT)',
    lastUpdated: 'November 2026',
    isDraft: true,
    statusNotice:
      'PROPOSED DRAFT — Subject to formal legal counsel review. This agreement outlines the proposed licensing terms for the Daybit desktop software and companion extensions.',
    sections: [
      {
        heading: '1. Grant of License',
        content: [
          'Subject to the terms of this Agreement, Licensor grants you a personal, revocable, non-exclusive, non-transferable, limited license to install and execute the Daybit software on compatible Windows personal computers.',
          'Daybit is licensed, not sold. You obtain no ownership rights in the Software itself, except for your personal tracking data which remains 100% your own.',
        ],
      },
      {
        heading: '2. Public Beta Status & Disclaimer',
        content: [
          'Beta Designation: You acknowledge that the Software is provided under a Public Beta designation. It is pre-release software undergoing testing and active refinement.',
          'Provided "AS-IS": The Software is provided without warranty of any kind, express or implied. Licensor disclaims all implied warranties of merchantability, fitness for a particular purpose, and non-infringement.',
        ],
      },
      {
        heading: '3. Restrictions on Use',
        content: [
          'No Unauthorized Surveillance: You may not use Daybit to monitor, record, or surveil other individuals without their explicit, informed, and lawful consent under applicable privacy laws.',
          'No Reverse Engineering: You may not decompile, reverse engineer, disassemble, or attempt to derive source code from binary releases, except where permitted by mandatory applicable law.',
          'No Commercial Resale or Redistribution: You may not sublicense, rent, lease, or resell the Software.',
        ],
      },
      {
        heading: '4. User Data Ownership & Local Responsibility',
        content: [
          'You retain 100% sole ownership of all tracking records, study sessions, and notes generated through your use of the Software.',
          'Because Daybit operates offline-first without cloud backups, you are solely responsible for maintaining local backups of your SQLite database and data exports.',
        ],
      },
    ],
  },
  licenses: {
    id: 'licenses',
    title: 'Third-Party Software & Asset Notices',
    subtitle: 'Open-Source Dependencies & Attribution Inventory',
    version: '1.0.0-beta',
    lastUpdated: 'November 2026',
    isDraft: false,
    statusNotice:
      'Verified third-party software attribution and open-source license inventory in compliance with respective upstream licenses.',
    sections: [
      {
        heading: '1. Graphical Icons and Assets',
        content: [
          'Lucide Icons (lucide-react): Licensed under the ISC License. Copyright (c) Cole Bemis 2013-2022 (Feather/MIT), Copyright (c) Lucide Contributors 2022.',
          'Daybit Digital Pulse Logo & Custom Icons: Proprietary design. Copyright (c) Daybit / Nirav Joshi. All rights reserved.',
          'Procedural Audio Synthesizer: 100% synthesized in real time via the W3C Web Audio API. Zero bundled third-party audio files.',
        ],
      },
      {
        heading: '2. Core Frontend Libraries',
        content: [
          'React (v19.0.0) & React DOM: MIT License. Copyright (c) Meta Platforms, Inc. and affiliates.',
          'Vite (v8.3.5): MIT License. Copyright (c) 2019-present Evan You & Vite Contributors. (Fully patched, remediating CVE-2024-45812).',
          'Tailwind CSS (v4.0.0): MIT License. Copyright (c) Tailwind Labs, Inc.',
          'Recharts (v3.10.1): MIT License. Copyright (c) 2015-present Recharts Group.',
        ],
      },
      {
        heading: '3. Desktop Native Engine (Rust & Tauri)',
        content: [
          'Tauri Framework (v2.12.5): Apache-2.0 / MIT Dual License. Copyright (c) 2019-present Tauri Programme within The Commons Conservancy.',
          'rusqlite: MIT License. Copyright (c) 2014-present rusqlite developers.',
          'SQLite 3 (via rusqlite bundled): Public Domain / SQLite Consortium.',
          'windows-rs: MIT / Apache-2.0 Dual License. Copyright (c) Microsoft Corporation.',
          'serde & serde_json: MIT / Apache-2.0 Dual License. Copyright (c) 2014-present Erick Tryzelaar and David Tolnay.',
        ],
      },
    ],
  },
}

