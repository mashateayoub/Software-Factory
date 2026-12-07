# ADR 0006 — Live provider tests are opt-in

- **Status:** Accepted (2026-12-07)

## Context

Live runs consume subscription quota and are non-deterministic.

## Decision

CI and `npm test` use `MockAgentProvider` and fake CLI binaries that replay recorded JSONL. Live smoke tests live in `tests/live/` and run only with `FACTORY_LIVE_TESTS=1`, with a per-run budget cap ($0.50 for Claude via `--max-budget-usd`; Codex reports token usage only).

## Consequences

- Deterministic, free CI.
  − Real-provider regressions are only caught when the live suite is run; results are recorded in `.factory/PROJECT_STATE.md` with dates and versions.
