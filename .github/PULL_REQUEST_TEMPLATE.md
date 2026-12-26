## Summary
Describe the change and why it is needed.

## Verification Checklist
- [ ] `pnpm exec tsc --noEmit` passes
- [ ] `pnpm build` passes
- [ ] `pnpm test:unit` passes
- [ ] `pnpm test:extension` passes
- [ ] `pnpm check:rust` and `pnpm test:rust` pass (if Rust files changed)
- [ ] No secrets, `.db` files, or personal data included
