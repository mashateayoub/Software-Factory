# Factory Architecture (Milestones 0–1 + first vertical slice)

## System context

```mermaid
flowchart LR
  Human[Engineer / Approver] -->|CLI `factory`| API
  Human -->|HTTP / SSE| API
  subgraph ControlPlane[Control plane — authoritative]
    API[apps/api NestJS] --> ORCH[orchestration: runTask, router, job worker]
    ORCH --> DOMAIN[domain: state machine, risk]
    ORCH --> POLICY[policy-engine]
    ORCH --> STORE[(PostgreSQL via @factory/db)]
  end
  subgraph ExecPlane[Execution plane — untrusted]
    WS[workspace-manager: git worktrees]
    QG[quality-gates: allowlisted commands]
    CODEX[codex exec]
    CLAUDE[claude -p]
  end
  ORCH --> WS
  ORCH --> QG
  ORCH -->|AgentProvider| CODEX
  ORCH -->|AgentProvider| CLAUDE
  ORCH -->|AgentProvider| MOCK[mock-provider]
  ORCH --> ART[(var/artifacts: logs, diffs)]
```

## Vertical slice (runTask)

`lease → workspace → implement → gates(C,D) → review(other provider, read-only) → [repair ≤3] → scope check → APPROVAL_PENDING`, every step checkpointed and every transition audited.

## Packages

| Package                                          | Responsibility                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------- |
| contracts                                        | Zod schemas: execution request/event/result, review, task state, errors       |
| domain                                           | state machine, risk classification (pure)                                     |
| provider-sdk                                     | `AgentProvider` interface, `runProcess`, JSONL parsing, redaction             |
| codex-provider / claude-provider / mock-provider | adapters                                                                      |
| policy-engine                                    | autonomy levels, command + flag policy, file scope                            |
| workspace-manager                                | worktree lifecycle, locks, diff, baseline                                     |
| quality-gates                                    | run allowlisted gate commands, capture evidence                               |
| orchestration                                    | `runTask`, provider router, job worker, `FactoryStore` port + in-memory store |
| db                                               | Prisma client + `PrismaFactoryStore`                                          |
| apps/api                                         | REST + SSE + OpenAPI                                                          |
| apps/cli                                         | `factory` thin HTTP client                                                    |

See [data-model.md](data-model.md) and [security-model.md](security-model.md).
