# Contributing to Daybit

Thank you for your interest in contributing to Daybit!

## Development Setup

1. Ensure **Node.js 22+**, **pnpm 12+**, and **Rust (stable)** are installed.
2. Install dependencies:
   ```bash
   pnpm install --frozen-lockfile
   ```
3. Run verification checks before opening a pull request:
   ```bash
   pnpm exec tsc --noEmit
   pnpm build
   pnpm test:unit
   pnpm test:extension
   pnpm check:rust
   pnpm test:rust
   ```

## Guidelines

- Keep changes focused, minimal, and backed by unit/regression tests.
- Never commit `.env` files, local databases (`*.db`), signing keys (`secrets/`), or personal user data.
- Preserve Daybit's local-first privacy guarantees (no telemetry, no external activity uploads).
- Follow existing code formatting and TypeScript/Rust conventions. See `AGENTS.md` for project-specific engineering invariants.
