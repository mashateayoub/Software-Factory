# Current milestone

**Completed:** M0–M8, with M7 delivered before M6:

- **M0–M5:** foundation, dual-provider execution, isolated execution with independent review, the autonomous loop (merge, pull requests, planning), scheduling, and the dashboard.
- **M7, security and isolation (ADR 0012):** container gates, the secret scan, verified findings, sandboxed agent shells.
- **M6, knowledge and context (ADR 0013):** targeted project knowledge, budgeted context assembly, lessons learned from outcomes after human approval.
- **M8, specification agents (ADR 0015):**
  1. An agent organization: every role with a charter, modes, sandbox, output contract and escalation (`GET /roles`, `factory roles`).
  2. An idea goes through the product manager, then an independent business analyst on the other provider (one bounded revision), then a solution architect. The architect's decisions and task graph are validated deterministically (one bounded repair).
  3. A human approval creates tasks traced to requirement ids and activates the decisions as knowledge; the tasks are then scheduled as usual.
  4. Durable `run_specification` jobs with stage checkpoints, read-only snapshots of the default branch, project budgets, cancellation and reruns with feedback.
  5. A dashboard Specifications view, `factory spec` commands, and REST endpoints documented in OpenAPI.

**Next:** the M8 follow-ups in NEXT_ACTIONS (an independent architecture review, editing a specification before approval, a traceability view), then a workspace and artifact retention policy.
