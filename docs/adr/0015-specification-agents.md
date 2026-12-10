# ADR 0015 — Specification agents: from idea to an approved task graph

- **Status:** Accepted (2026-12-10)

## Context

Until M8 the factory started from tasks a human wrote. The master prompt asks for the whole lifecycle: turning a raw idea into a product specification, finding ambiguous, conflicting and missing requirements, recording architecture decisions, and decomposing the work into a dependency graph with traceability from requirements to code. It also asks for an organization of agent roles, each with responsibilities, non-responsibilities, allowed tools, output schema and escalation. Everything an agent produces is untrusted, and at autonomy level 2 nothing may be scheduled without human approval.

## Decision

- **Roles are configurations, not processes.** `ROLES` in `@factory/domain` defines every role: charter, responsibilities, non-responsibilities, execution modes, sandbox, output contract, preferred providers, escalation and evaluation. It is rendered into the role's system instructions and served at `GET /roles`. Three roles are new: `product-manager`, `business-analyst` and `solution-architect`. All three run only in the new read-only `specify` mode.
- **A specification is a project-level record with its own workflow.** It is not a task: it has no branch, no gates and no merge. Its states are `DRAFTING → REVIEW_PENDING → APPROVED | REJECTED`, plus `FAILED` and `CANCELLED`, and reruns move from a terminal state back to `DRAFTING`.
  - The workflow runs as a durable `run_specification` job.
  - A job or an execution belongs to exactly one task or one specification, enforced by a database check constraint.
  - Every stage output is checkpointed under a compare-and-set on state and run number, so a crashed job resumes after the last completed stage, and a cancelled or stale run cannot write into a newer one.
- **The pipeline:**
  1. The product manager (author provider) writes the requirements: `FR-n`/`NFR-n`, priorities and acceptance criteria.
  2. The business analyst critiques them on a different provider whenever one is healthy (the same routing rule as reviews).
  3. If the critique has blocking findings, there is exactly **one** revision and one re-analysis. Findings that remain are shown to the approver; they are not looped on.
  4. The solution architect (author provider) records decisions (`ADR-n`) and proposes a task graph with file scopes, dependencies and the requirement ids each task implements.
- **Deterministic plan validation** (`validatePlan`). No agent statement can skip it. It checks:
  - the graph is acyclic and all references exist;
  - every requirement a task traces to exists;
  - every `must` requirement is covered;
  - ids are unique;
  - no task scope is absolute, escapes the repository, or targets `.git`, `.env*` or the whole repository;
  - every task passes the task service's own schema.

  On failure the architect gets **one** repair with the issues as trusted factory context; if that still fails, the specification is FAILED with the issues.

- **Agents read a snapshot, never the working copy.** Each run gets a detached worktree of the default branch, removed afterwards, so uncommitted files (for example `.env`) are never visible. Providers already force read-only for every mode except `implement`. Each role's output reaches the next role as untrusted data.
- **Same governance as task work.** Executions are recorded with redacted event artifacts and context manifests. Project knowledge is assembled into their context. Specification work counts against the project budget: no stage starts once the budget is spent, and each execution's cap is the remaining budget.
- **Only a human approval creates work.** Approval re-validates the plan, then:
  - claims the specification with a compare-and-set (a concurrent approval fails before any task exists);
  - creates the tasks through the normal task-graph path (Gate A, risk classification, scheduling, auto-run), each carrying `specificationId` and `requirementIds`;
  - activates the decisions as `decision` knowledge.

  If task creation fails before any task exists, the approval is undone. Each task still needs its own merge approval later.

## Consequences

- An idea reaches the scheduler with a reviewed specification, recorded decisions and requirement-to-task traceability, and every step is audited.
- A specification costs three to six read-only executions. Reruns take human feedback, which is passed to the product manager and the architect.
- Bounded loops (one revision, one repair) keep cost predictable; quality beyond that is the approver's call, made with the critique in front of them.
- Not yet built: an independent architecture review by a second provider, editing a specification by hand before approval, and traceability views from requirements to merged commits.
