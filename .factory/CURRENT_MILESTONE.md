# Current milestone

**Completed:** M0 (Foundation), M1 (Dual-provider execution), M2 (isolated execution, deterministic tests, independent cross-provider review), M3 (autonomous engineering loop: merge, pull requests, planning; verified on real GitHub) and M4 (multi-task scheduling).

Milestone 4 deliverables (ADR 0009):

1. Task graphs with deterministic ordering and cycle detection (`task graph`, `POST /projects/:id/task-graph`).
2. File ownership from ASSIGNED to MERGING; overlapping tasks are deferred without spending attempts, disjoint tasks run in parallel.
3. Opt-in auto-run, including dependents released by a merge.
4. Project budgets in USD and tokens, enforced before each execution.

**Next milestone:** M5, the web dashboard (task board, live execution view, diff viewer, approval centre) on the existing REST + SSE API. See NEXT_ACTIONS.md.
