# Current milestone

**Completed:** M0 (Foundation), M1 (Dual-provider execution), M2 (isolated task execution with deterministic tests and independent cross-provider review) and M3 (the autonomous engineering loop), except one opt-in live check.

Milestone 3 deliverables:

1. Merge activity: APPROVED → MERGING → MERGED → COMPLETED, fast-forward or a revalidated merge commit, conflicts → MERGE_CONFLICT. **Done** (`tests/integration/merge.test.ts`).
2. Pull-request integration via `gh` behind an approval. **Done** (`tests/integration/pull-request.test.ts`, fake `gh` and bare remote).
3. Planning mode: optional read-only `plan` executions, dual independent planning for high-risk tasks. **Done** (`tests/integration/planning.test.ts`).

**Open for M3 sign-off:** a live run that opens a draft PR on a scratch GitHub repository. This is opt-in and needs the user's go-ahead because it creates a real repository and pull request.

**Next milestone:** M4, multi-task scheduling: DAG cycle detection, optional auto-run of released dependents, parallel execution with explicit file ownership, per-project budgets.
