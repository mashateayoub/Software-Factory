# Testing Policy

- Deterministic gates decide; an agent saying "done" is not evidence.
- Gates capture exit code, stdout/stderr (redacted, stored as artifacts), duration.
- CI and default tests use `MockAgentProvider`. Live provider tests are opt-in (`FACTORY_LIVE_TESTS=1`) and labelled separately.
- Tests must not be weakened, skipped or deleted to pass a gate. Behaviour changes require an approved requirement change.
- No arbitrary coverage thresholds; test the contracts, state machine, policies and the end-to-end slice.

## Database isolation

Tests never use the development schema. `tests/support/test-database.ts` points `DATABASE_URL` at the `test` schema (override with `FACTORY_TEST_SCHEMA`), and `tests/support/global-setup.ts` migrates it before the suite. Tests that claim jobs clear the job table first, because jobs are claimed oldest-first.
