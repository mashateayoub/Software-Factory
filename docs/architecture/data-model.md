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

| Entity                            | Key / uniqueness                                                    | Notes                                                                                                                                                                             |
| --------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project                           | `id` uuid, `slug` unique                                            | Holds the repository path, default branch and gate commands (JSON argv arrays). In this milestone the repository is folded into the project.                                      |
| Task                              | `id`; `(projectId, key)` unique; index `(projectId, state)`         | `state` is a PG enum. `runNumber` scopes checkpoints; `reviewCycles` counts repair cycles.                                                                                        |
| TaskDependency                    | PK `(taskId, dependsOnId)`                                          | DAG edges. Cycle detection and scheduling are Milestone 4.                                                                                                                        |
| WorkflowStep                      | PK `(taskId, runNumber, name, cycle)`                               | Durable checkpoint, making steps idempotent across restarts.                                                                                                                      |
| AgentExecution                    | `id`                                                                | One row per provider attempt (this covers "ExecutionAttempt"). Normalized result is JSON, usage columns support aggregation, and the full event stream lives in `eventsArtifact`. |
| QualityGateResult                 | `id`; index `(taskId, runNumber, cycle)`                            | Evidence tails in JSON; full logs as artifacts.                                                                                                                                   |
| PromptTemplate / PromptVersion    | `id` / `(template, version)`                                        | Immutable texts (trigger); one active version per template (partial unique index). ADR 0019.                                                                                      |
| AuditEvent (protection)           | trigger                                                             | Updates, deletes and truncation are refused by the database (ADR 0021).                                                                                                           |
| PromptPin                         | `(ownerId, runNumber)`                                              | The versions a task or specification run started with, written once.                                                                                                              |
| Review / ReviewFinding            | `id`                                                                | Findings normalized for severity analytics.                                                                                                                                       |
| Approval                          | `id`; index `status`                                                | Bound to `boundRef` and `boundSha`; it expires if the branch moves.                                                                                                               |
| AuditEvent                        | `id`; `seq` bigserial; indexes on task, project, type               | Append-only. Payloads are redacted before insert.                                                                                                                                 |
| Specification                     | `id`; `(projectId, key)` unique                                     | Stages, a person's edit and its revision, the documents it started from (`sources`), intake notes, design review.                                                                 |
| KnowledgeEntry / KnowledgeVersion | `id` / `(entryId, version)`                                         | What agents are told, with every version. Deleting removes the text of all versions. A skill keeps its manifest, checksum and scripts. ADR 0025.                                  |
| Release / Deployment              | `id`; one running deployment per environment (partial unique index) | Version, changelog, evidence, artifacts with checksums; approvals bound to them. ADR 0023.                                                                                        |
| Job                               | `id`; `idempotencyKey` unique                                       | Lease-based queue (`FOR UPDATE SKIP LOCKED`).                                                                                                                                     |

**Not modelled yet:** users, organizations and memberships, workflow definitions, evaluations. Epics and stories live in the design of a specification. A task records its maintenance workflow, its supplied documents and, when the factory wrote the change, the generated files.

**Retention:** `factory cleanup` shows and removes workspaces and logs of completed or cancelled work after 14 and 90 days. Branches and records stay.
