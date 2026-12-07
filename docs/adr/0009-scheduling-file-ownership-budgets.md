# ADR 0009 — Scheduling: task graphs, file ownership, auto-run and budgets

- **Status:** Accepted (2026-12-07)

## Context

Milestone 4 asks for multi-task execution: dependency graphs, parallel work, and cost control across a project. Parallel agents editing the same files would collide at merge time. Two concurrent workers can pick up conflicting tasks at the same moment. Codex reports tokens but not dollars.

## Decision

- **Task graphs:** `POST /projects/:id/task-graph` creates many tasks with local `ref`s. Kahn's algorithm orders them deterministically. Duplicates, unknown refs, self-dependencies and cycles (reported with their path) are rejected before any task is created.
- **File ownership:** from ASSIGNED until MERGING, a task owns its `allowedPaths`. Right after taking ASSIGNED, a task checks for owners with an overlapping scope; if any exist it goes back to READY and its job is requeued with jittered delay, without spending an attempt. Overlap is exact for the supported glob syntax: two scopes overlap when some path matches both (product of the two globs' automata), cross-checked against the scope matcher by a randomized test. Checking after the transition means two racing tasks always see each other, so they never both proceed; both may back off, and the jitter breaks the tie.
- **Auto-run:** a per-project switch (`scheduling.autoRun`, default off). When on, READY tasks are enqueued on creation, when auto-run is enabled, and when a merge releases dependents.
- **Budgets:** per-project `budget.usd` and/or `budget.tokens`, compared with reported usage summed over all executions. A new execution is refused once a ceiling is reached (task → BUDGET_EXHAUSTED; raise the budget and retry). Each execution's USD cap is the smaller of the per-execution cap and what remains.

## Consequences

- Parallel work is safe by construction for disjoint scopes; overlapping work is serialised until the owner merges.
- Overlap is decided exactly, so only tasks that could really touch the same file are serialised.
- An execution that is already running can overshoot a budget by at most its own cost; USD caps are enforced by Claude itself, while Codex has no USD cap, so token budgets are the control for Codex.
- Executions with unknown usage count as zero.
