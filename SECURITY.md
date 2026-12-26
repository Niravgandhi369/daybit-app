# Security Policy

## Reporting a Vulnerability

If you discover a security or privacy vulnerability in Daybit, please **do not** open a public issue with exploit details.

Instead, report it privately to the repository maintainer via GitHub Security Advisories (once enabled) or by contacting the maintainer directly with:

- A clear description of the vulnerability and affected component (`src/`, `src-tauri/`, `src/extension/`).
- Steps to reproduce or a minimal proof of concept.
- Potential impact on user data, local privilege boundaries, or native messaging IPC.

## Security Design Principles

- **Minimal Tauri Capabilities:** Only `core:default` and `updater:default` on the `main` window.
- **Native Messaging Framing:** 64 KB maximum message size (`MAX_MESSAGE_SIZE`) and strict origin validation in `src-tauri/src/native_host/`.
- **Local-First Storage:** Activity data remains local in SQLite / IndexedDB; no remote activity upload endpoints exist.
