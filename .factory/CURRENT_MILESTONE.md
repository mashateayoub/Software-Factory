# Current milestone

**Completed:** M0–M4 (foundation, dual-provider execution, isolated execution with independent review, the autonomous loop with merge, pull requests and planning, and multi-task scheduling).

**In progress: M5, the web dashboard (ADR 0010, "Signal Box").**

Delivered:

1. Line board: workflow stations, task tokens, siding for stopped work, live lamps.
2. Live register (SSE via fetch streaming, reconnecting) and live agent activity in the task drawer.
3. Task drawer: timeline, diff viewer (`GET /tasks/:id/diff`), executions with usage, quality gates and review findings, and actions (run, cancel, retry, merge).
4. Interlocking: pending approvals with evidence, hold-to-approve lever (pointer and keyboard), reject with a reason, approve-and-merge.
5. New-task form, budget gauge, operator name in the audit trail, token gate.

Remaining for M5:

- Dependency graph view of a project's tasks (task graphs from M4).
- Project settings in the UI (auto-run, budget), task-graph import.
- Browser end-to-end tests (Playwright) for the main flows, including a real hold-to-approve.
