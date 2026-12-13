# Data model (implemented subset)

Source of truth: [`prisma/schema.prisma`](../../prisma/schema.prisma), migration `20261207182022_init`.

```mermaid
erDiagram
  Project ||--o{ Task : has
  Project ||--o{ Approval : has
  Project ||--o{ AgentExecution : has
  Task ||--o{ TaskDependency : "depends on"
  Task ||--o{ WorkflowStep : checkpoints
  Task ||--o{ AgentExecution : runs
  Task ||--o{ QualityGateResult : gates
  Task ||--o{ Review : reviewed
  Task ||--o{ Approval : approvals
  Task ||--o{ Job : jobs
  AgentExecution ||--o{ Review : produces
  Review ||--o{ ReviewFinding : findings
```

| Entity                         | Key / uniqueness                                            | Notes                                                                                                                                                                             |
| ------------------------------ | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project                        | `id` uuid, `slug` unique                                    | Holds the repository path, default branch and gate commands (JSON argv arrays). In this milestone the repository is folded into the project.                                      |
| Task                           | `id`; `(projectId, key)` unique; index `(projectId, state)` | `state` is a PG enum. `runNumber` scopes checkpoints; `reviewCycles` counts repair cycles.                                                                                        |
| TaskDependency                 | PK `(taskId, dependsOnId)`                                  | DAG edges. Cycle detection and scheduling are Milestone 4.                                                                                                                        |
| WorkflowStep                   | PK `(taskId, runNumber, name, cycle)`                       | Durable checkpoint, making steps idempotent across restarts.                                                                                                                      |
| AgentExecution                 | `id`                                                        | One row per provider attempt (this covers "ExecutionAttempt"). Normalized result is JSON, usage columns support aggregation, and the full event stream lives in `eventsArtifact`. |
| QualityGateResult              | `id`; index `(taskId, runNumber, cycle)`                    | Evidence tails in JSON; full logs as artifacts.                                                                                                                                   |
| PromptTemplate / PromptVersion | `id` / `(template, version)`                                | Immutable texts (trigger); one active version per template (partial unique index). ADR 0019.                                                                                      |
| AuditEvent (protection)        | trigger                                                     | Updates, deletes and truncation are refused by the database (ADR 0021).                                                                                                           |
| PromptPin                      | `(ownerId, runNumber)`                                      | The versions a task or specification run started with, written once.                                                                                                              |
| Review / ReviewFinding         | `id`                                                        | Findings normalized for severity analytics.                                                                                                                                       |
| Approval                       | `id`; index `status`                                        | Bound to `boundRef` and `boundSha`; it expires if the branch moves.                                                                                                               |
| AuditEvent                     | `id`; `seq` bigserial; indexes on task, project, type       | Append-only. Payloads are redacted before insert.                                                                                                                                 |
| Job                            | `id`; `idempotencyKey` unique                               | Lease-based queue (`FOR UPDATE SKIP LOCKED`).                                                                                                                                     |

**Not yet modelled** (planned): User, Organization, Membership, Role, Requirement(+Version), Specification, ArchitectureDecision, Epic, UserStory, Workflow definitions, AgentDefinition, Skill(+Version), Budget, UsageRecord (usage is on AgentExecution for now), MemoryEntry, Evaluation*, Release, Deployment, Incident. Each will be added with the milestone that needs it, not speculatively.

**Retention:** artifacts under `var/artifacts` and worktrees under `var/workspaces` are kept indefinitely for now. A cleanup policy is in NEXT_ACTIONS.
