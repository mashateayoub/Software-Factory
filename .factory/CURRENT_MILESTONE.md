# Current milestone

**Completed:** M0–M5: foundation, dual-provider execution, isolated execution with independent review, the autonomous loop (merge, pull requests, planning), multi-task scheduling, and the dashboard (ADR 0010; visual design per ADR 0011, shadcn/ui).

M5 deliverables:

1. Board of tasks by stage, live activity over SSE, light and dark themes.
2. Task drawer: timeline, diff viewer, executions with usage, gates and review findings; run, cancel, retry, merge.
3. Approvals with evidence, a confirmation dialog bound to the exact commit, rejection with a reason, approve-and-merge.
4. Dependency view; project settings (auto-run, budgets); task-graph import; new-task form.
5. Browser end-to-end tests (Playwright) for the main flows, in CI.

**Next milestone:** M6, knowledge and context: project memory, skills, and a context engine that assembles what each execution needs. See NEXT_ACTIONS.md.
