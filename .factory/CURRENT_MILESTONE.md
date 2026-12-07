# Current milestone

**Completed:** M0 (Foundation), M1 (Dual-provider execution), and the vertical slice spanning M2 and part of M3 (isolated task execution, deterministic tests, independent cross-provider review, repair loop, approval).

**Next:** finish Milestone 3, the autonomous engineering loop:

1. ~~Merge activity: APPROVED → MERGING → MERGED with baseline revalidation, conflict → MERGE_CONFLICT.~~ **Done** (`tests/integration/merge.test.ts`).
2. ~~Pull-request preparation via `gh` behind an approval.~~ **Done** (`tests/integration/pull-request.test.ts`); a live run against a scratch GitHub repository is still pending your go-ahead.
3. Planning mode: an optional `plan` execution before implementation, with dual independent planning for high-risk tasks.

Acceptance: the integration test drives a task to MERGED on a fixture repo, and a live run opens a draft PR on a scratch GitHub repo (opt-in).
