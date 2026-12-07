# Next actions (highest value first)

1. **Unblock CI on GitHub (user action).** Actions runs on this account's private repositories end in `startup_failure` with zero jobs; check Settings → Billing and plans (payment method, spending limit). Then re-run CI on PR #1.
2. **Reduce Claude run cost (R5).** Try `--settings <factory-settings.json>` with hooks and plugins disabled while keeping OAuth. Measure with `npm run test:live` and compare cost.
3. **Findings verification.** Before a repair, ask a QA execution or a deterministic command to reproduce high/critical findings; record verified/unverified on `ReviewFinding`.
4. **M4 scheduling.** DAG cycle detection on task creation (dependents are already released when a prerequisite completes via merge), optional auto-run of released tasks, parallel execution with explicit file ownership, budget enforcement per project.
5. **Gate E.** Add gitleaks, `npm audit`/OSV-Scanner and Semgrep as allowlisted gate commands with severity thresholds.
6. **M5 dashboard.** Next.js app consuming the existing REST and SSE API (task board, live execution view, diff viewer, approval center).
7. **Workspace and artifact retention policy** plus an approval-expiry sweeper.
8. **Bundle the CLI** (esbuild) so `factory` installs without tsx.

## How to resume

```bash
docker compose up -d db && npx prisma migrate deploy && npm test   # expect 115 passed, 2 skipped
npm run api & ./apps/cli/bin/factory.mjs doctor
```
