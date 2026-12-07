# Project State — 2026-12-07

## Summary

Milestones 0 and 1, the **first end-to-end vertical slice** and the **controlled merge step** in both local-merge and pull-request modes, and **planning mode**, are delivered and verified. Milestone 3 is complete, including a live pull-request run on real GitHub. Delivered and planned work are separated explicitly below.

## Delivered (verified)

| Capability                                                                                                                                                                                    | Evidence                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| npm-workspaces monorepo, strict TS, ESLint, Prettier, Vitest                                                                                                                                  | `npm run lint`, `typecheck`, `format:check` clean                                           |
| Docker Compose PostgreSQL 16 + Prisma schema + migration `20261207182022_init`                                                                                                                | `prisma migrate status`: up to date                                                         |
| Zod contracts (execution request/event/result, review, task state, events, errors)                                                                                                            | used by API, adapters and store                                                             |
| Task state machine (22 states) + risk classifier                                                                                                                                              | `packages/domain/test`                                                                      |
| `AgentProvider` interface, shell-free subprocess runner (timeout, cancel, SIGTERM→SIGKILL, env allowlist), redaction                                                                          | `packages/provider-sdk/test`                                                                |
| **CodexProvider** (`codex exec --json`, sandbox, `--output-schema`, stdin prompt)                                                                                                             | fake-binary tests + live run                                                                |
| **ClaudeCodeProvider** (`claude -p stream-json`, `dontAsk`, tool allowlist, `--json-schema`, budget cap)                                                                                      | fake-binary tests + live run                                                                |
| **MockAgentProvider** (deterministic, writes real files, honours read-only, timeout, cancel)                                                                                                  | `packages/mock-provider/test`                                                               |
| Policy engine: forbidden provider flags, gate command allowlist, file scope + protected paths, autonomy levels (default L2)                                                                   | `packages/policy-engine/test`                                                               |
| Workspace manager: worktree per task, writer lock, baseline SHA, diff, factory commits, stale-dir protection                                                                                  | `packages/workspace-manager/test`                                                           |
| Quality gates C/D with redacted evidence artifacts                                                                                                                                            | `packages/quality-gates/test`                                                               |
| Orchestrator `runTask`: routing → worktree → implement → scope check → gates → independent review → repair (≤3) → approval; checkpointed, resumable, cancellable                              | `tests/integration/vertical-slice.test.ts` (10 tests)                                       |
| PrismaFactoryStore: CAS transitions + audit in one transaction, normalized findings, SKIP LOCKED job leases                                                                                   | `tests/integration/postgres-store.test.ts`                                                  |
| Durable job worker (leases, heartbeats, backoff, dead-letter → FAILED)                                                                                                                        | integration tests                                                                           |
| Human approvals bound to branch head SHA (expire on change)                                                                                                                                   | integration + API tests                                                                     |
| Controlled merge: APPROVED → MERGING → MERGED → COMPLETED; fast-forward or revalidated merge commit; MERGE_CONFLICT; CAS ref update; crash resume; dependents released                        | `tests/integration/merge.test.ts` (10 tests) + Postgres test                                |
| Pull-request integration: push approved commit, one draft PR via `gh` with evidence body, periodic sync → COMPLETED / FAILED, head-mismatch audit                                             | `tests/integration/pull-request.test.ts` (5 tests, fake `gh` + bare remote) + Postgres test |
| Planning mode: read-only `plan` executions (schema-validated), dual independent planning for high/critical risk, file-set comparison, out-of-scope flagging, plans withheld from the reviewer | `tests/integration/planning.test.ts` (4 tests)                                              |
| NestJS API (REST, SSE `/events`, OpenAPI 3.1 `/openapi.json`, error mapping, optional token)                                                                                                  | `apps/api/test/api.test.ts`                                                                 |
| `factory` CLI (doctor, providers, project, task, approvals, logs; `--json`; exit codes)                                                                                                       | manual end-to-end run below                                                                 |
| CI workflow (Postgres service, lint, typecheck, format, tests, gitleaks)                                                                                                                      | `.github/workflows/ci.yml` (not yet run on GitHub: no remote)                               |

## Test evidence (2026-12-07)

- `npm test`: **115 passed**, 2 skipped (live). 18 files. Includes the PostgreSQL suite (requires `docker compose up -d db`).
- gitleaks v8.28.0 working-tree scan: no leaks.
- Merge end-to-end (API + Postgres + worker + CLI, mock provider, scratch repo): `task run --wait` → APPROVAL_PENDING; `approvals approve --merge` → merge_task job → `fast-forward:checkout-fast-forward` → COMPLETED; the scratch repo's `main` held the factory commit with a clean checkout; `task merge` on the COMPLETED task was refused with exit 6.
- Pull-request end-to-end (API + worker + CLI, mock provider, fake `gh`, bare remote): `project create --integration pull-request`; `approvals approve --merge` pushed the approved commit to the remote and opened draft PR #1 with an evidence body; local `main` unchanged; after the PR was marked merged on the fake host, the background sync moved the task to COMPLETED. `factory doctor` reports the real `gh` as authenticated (optional check).
- **Pull-request mode on real GitHub** (2026-12-07, mock provider so no AI quota, private scratch repo `mashateayoub/factory-pr-smoke`): the factory pushed the approved commit `820dfe9` and opened draft PR #1 with the evidence body; `prs sync` while open changed nothing; after the PR was marked ready and merged on GitHub, `prs sync` recorded merge commit `38f3584`, `prHeadSha` equal to the approved commit (no policy violation) and moved the task to COMPLETED.
- **GitHub repository:** `mashateayoub/Software-Factory` (private), PR #1 `feat/foundation-m0-m3` → `main`. **CI has not run:** GitHub returns `startup_failure` with zero jobs for every private repository on this account (also `datascript`, `portfolio-website`); `actionlint` passes on the workflow. This is an account-level Actions billing or settings issue.
- Planning end-to-end (API + CLI, mock provider): `task create --planning single` → executions `plan`, `implement`, `review` all succeeded → APPROVAL_PENDING; audit shows `ASSIGNED → EXECUTING: planning (single)` and `plan.completed`.
- Manual CLI end-to-end (API + Postgres + worker): `factory doctor` all green (node 20.20.2, git 2.43.0, docker 29.10.1, db ok, codex 0.174.0 chatgpt auth, claude 2.1.337 claude.ai auth). The mock task went READY → … → APPROVAL_PENDING via a durable job, was approved, and an illegal re-run was refused with exit 6.
- **Live provider smoke tests** (`npm run test:live`, opt-in), tiny repo "add multiply + tests":

  | Implementer → Reviewer              | Result                                                            | Implement usage                                      | Review usage                       |
  | ----------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------- |
  | Codex 0.174.0 → Claude Code 2.1.337 | APPROVAL_PENDING, gate D PASSED, review approved, 0 repair cycles | 175,082 in (139,264 cached) / 451 out tokens, 22.8 s | $0.2936, 10.9 s (claude-opus-5-5)  |
  | Claude Code → Codex                 | APPROVAL_PENDING, gate D PASSED, review approved, 0 repair cycles | $0.4302, 16.6 s                                      | 70,599 in / 262 out tokens, 13.9 s |

  After ADR 0008 (minimal provider context), same suite, Codex 0.174.0 and Claude Code 2.1.339, same outcomes:

  | Implementer → Reviewer | Implement usage                                    | Review usage                       |
  | ---------------------- | -------------------------------------------------- | ---------------------------------- |
  | Codex → Claude Code    | 76,926 in (60,672 cached) / 473 out tokens, 18.2 s | $0.0681, 9.7 s                     |
  | Claude Code → Codex    | $0.0765, 11.8 s                                    | 46,859 in / 296 out tokens, 12.5 s |

## Not delivered (planned)

Web dashboard (M5), DAG scheduling and parallel multi-task execution (M4), CI on GitHub (blocked at account level, see Test evidence), skills/memory/context engine (M6), security gates E and sandbox containers (M7), SDLC generation (M8), evaluation and self-improvement (M9), enterprise features (M10). See NEXT_ACTIONS.md.
