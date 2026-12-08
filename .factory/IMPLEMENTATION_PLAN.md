# Software Factory — Milestones 0–1 and the first end-to-end slice

## Context

`Software-Factory` is an empty git repo (on `main`, no commits). The master prompt asks for an AI Software Factory that drives Codex and Claude Code through interchangeable provider adapters. Its build order is Milestone 0 (foundation), then Milestone 1 (dual-provider execution), then the smallest end-to-end flow: project → task → provider run → isolated worktree → tests → independent cross-provider review → persisted result. This plan covers only that scope. Dashboard, memory, skills, the visual workflow builder, self-improvement and Temporal come later and are written into `.factory/NEXT_ACTIONS.md`.

**Environment I inspected (read-only):**

- Ubuntu 24.04 (kernel 7.0), 12 CPUs, 14 GiB RAM (about 5 GiB free).
- Docker 29.10 with Compose v5.8; the daemon is running.
- Node 20.20 and npm 10.8. pnpm is not installed; corepack would download it.
- Python 3.12 and git 2.43. No local `psql`, so PostgreSQL will run in Docker.
- `codex-cli 0.174.0`, signed in with ChatGPT. `codex exec` supports `--json`, `--output-schema`, `-s/--sandbox`, `-C`, `-o`, `--ephemeral` and `resume`.
- `claude 2.1.337`, signed in with claude.ai (subscription). `claude -p` supports `--output-format stream-json`, `--json-schema`, `--allowedTools`/`--disallowedTools`, `--permission-mode`, `--max-budget-usd`, `--resume` and `--mcp-config`.

## Key decisions (to be recorded as ADRs 0001–0006)

1. **Modular monolith, pnpm + Turborepo, TypeScript strict.** Packages are created only when they have real code: `contracts`, `domain`, `provider-sdk`, `codex-provider`, `claude-provider`, `mock-provider`, `workspace-manager`, `policy-engine`, `quality-gates`, `orchestration`, plus `apps/api` (NestJS) and `apps/cli` (commander). No `web` package until Milestone 5.
2. **Providers run through their official CLIs, as subprocesses, never through the SDKs.** Both accounts use subscription auth, and SDK or API billing is not interchangeable with it. Processes are started with `execa` and argv arrays (no shell), and their stdout JSONL is parsed into normalized `AgentExecutionEvent`s.
   - Codex runs as `codex exec --json -s workspace-write -C <wt> --output-schema <f> --ephemeral`.
   - Claude runs as `claude -p --output-format stream-json --verbose --json-schema <s> --permission-mode <mode> --allowedTools … --max-budget-usd …` with cwd set to the worktree.
   - An adapter never uses `--dangerously-bypass-*` or `bypassPermissions`. The policy engine rejects those flags.
3. **Orchestration uses a PostgreSQL job and lease table, not Temporal yet.** Jobs are claimed with `SELECT … FOR UPDATE SKIP LOCKED` and carry heartbeats and idempotency keys. The activity interface is designed so it can move to Temporal later (ADR).
4. **Zod schemas in `packages/contracts` are the single source of truth.** They cover the request, events, result, review findings and task state. Prisma models mirror them, and OpenAPI is generated from them with `@asteasolutions/zod-to-openapi`.
5. **The task state machine is a pure transition table in `domain`.** Only the orchestrator calls `transition()`, and every transition is persisted together with an AuditEvent.
6. **Live-provider tests are opt-in.** They run only when `FACTORY_LIVE_TESTS=1` is set, use one tiny task per provider and a $0.50 cap. CI always uses `MockAgentProvider`.

## Tasks

- [x] **T1 Scaffold the monorepo.** Run `corepack enable pnpm`, add `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, ESLint, Prettier and Vitest. Add `.gitignore`, `.env.example`, `docker-compose.yml` (Postgres 16 with a healthcheck), `.github/workflows/ci.yml` (install, lint, typecheck, test, gitleaks), and the README, AGENTS.md, CLAUDE.md, SECURITY.md and CONTRIBUTING.md files, all pointing to `.factory/constitution.md`. → Verify: `pnpm install && pnpm lint && pnpm typecheck` all succeed, and `docker compose up -d db` reports healthy.
- [x] **T2 Write the baseline docs.** Create `.factory/` with the constitution, policies and the state files (PROJECT_STATE, IMPLEMENTATION_PLAN, CURRENT_MILESTONE, DECISIONS, RISKS, KNOWN_ISSUES, NEXT_ACTIONS). Under `docs/architecture/`, write the system context, the control-plane vs execution-plane split, the data model and the security model, and add ADRs 0001–0006. → Verify: the files exist and every ADR has Status, Context, Decision and Consequences sections.
- [x] **T3 Define contracts and the domain.** In `packages/contracts`, add Zod schemas for AgentExecutionRequest, AgentExecutionEvent (a discriminated union), AgentExecutionResult, ReviewResult/Finding, ProviderCapabilities and ProviderHealth, plus a normalized error taxonomy. In `packages/domain`, add the TaskState enum, the transition table, `transition()`, and a risk classifier stub that returns a justification. → Verify: unit tests cover every valid transition and reject invalid ones such as `DRAFT→MERGED`.
- [x] **T4 Add the Prisma schema and migration.** Define these models only: Project, Repository, Task, TaskDependency, AgentProvider, AgentExecution, ExecutionAttempt, ToolInvocation, Workspace, TestRun, QualityGateResult, Review, ReviewFinding, Approval, UsageRecord, Job, AuditEvent. Large logs go to `var/artifacts/` and the database stores only a path and hash. → Verify: `pnpm prisma migrate dev` applies cleanly to the compose database.
- [x] **T5 Build the provider SDK and three adapters.** The `AgentProvider` interface lives in `provider-sdk`, together with a shared subprocess runner that handles timeouts, AbortSignal cancellation, SIGTERM then SIGKILL, secret redaction and a JSONL parser. Each adapter implements `getCapabilities()` from the parsed `--version`/`--help` output and `healthCheck()` from `codex login status` or `claude auth status`, with no credential values. `MockAgentProvider` replays scripted event fixtures and file edits. Usage is marked `unknown` when the provider does not report it. → Verify: unit tests feed recorded JSONL fixtures through each parser, and cancel and timeout tests pass using a fake binary.
- [x] **T6 Add the workspace manager and policy engine.** The workspace manager handles git worktree create, lock and diff, and enforces the branch name `factory/<kind>/TASK-nnn`, a recorded baseline SHA, cleanup policy and a single writer per worktree. The policy engine provides command allow and deny lists, rejects forbidden provider flags, enforces the allowed file scope on the diff, and maps the autonomy level (default L2). → Verify: integration tests against a temporary git repo, including a scope-violation diff that yields `POLICY_VIOLATION`.
- [x] **T7 Implement the orchestrator vertical slice.** This is a `runTask` activity chain with these steps:
  1. Lease the task.
  2. Create the worktree.
  3. Route the execution with a fixed or capability policy.
  4. Run the implementation.
  5. Run the quality gates (C: lint/typecheck and D: test commands from the project config), capturing exit codes and output.
  6. Run an independent review on the other provider. The reviewer gets the spec, the diff and the test evidence, but not the author's summary.
  7. Repair, for at most 3 cycles.
  8. Move to `APPROVAL_PENDING` and persist everything along with the events.

  → Verify: an integration test with the mock provider takes a fixture repo from task to `APPROVAL_PENDING`. It also checks a scripted review finding that leads to a repair and then a pass, and that a restart mid-run does not re-execute completed steps.

- [x] **T8 Build the API and CLI.** NestJS endpoints cover projects, tasks, run, cancel, executions, approvals and providers/status, with an SSE event stream and OpenAPI at `/docs`. The `factory` CLI is a thin HTTP client with these commands: `doctor`, `project create|list`, `task create|run|cancel`, `providers status`, `approvals list|approve|reject` and `logs`. It supports `--json` and meaningful exit codes. → Verify: `factory doctor` reports Docker, Postgres, codex and claude as healthy, and `factory task run` with `--provider mock` returns exit code 0.
- [x] **T9 Run live smoke tests (opt-in).** With `FACTORY_LIVE_TESTS=1`, Codex implements a one-function change in `tests/fixtures/tiny-repo`, Claude reviews it, and then the roles are swapped. → Verify: two persisted executions with real provider events and a structured review that validates against the schema.

## Done When

- [ ] On a fresh clone, `pnpm i && docker compose up -d && pnpm test` passes and CI is green.
- [ ] The mock-provider end-to-end run reaches `APPROVAL_PENDING` with persisted diff, test, review and audit evidence.
- [ ] Both real adapters pass health checks and the opt-in smoke run, or the blocker is recorded with exact recovery steps.
- [ ] The `.factory/` state files separate what was delivered from what is planned.

## Notes

- The skill places plan files in the project root. When execution starts, this plan will be copied to `software-factory-m0-m1.md` and `.factory/IMPLEMENTATION_PLAN.md`.
- Free RAM is about 5 GiB, so concurrent agent runs default to 2.
- Commits use `factory/`-style branches only for agent work. The factory's own work is committed on `main` only if you ask.

## Execution notes (2026-12-07)

- T1 deviated: npm workspaces instead of pnpm + Turborepo (corepack global enable denied). See ADR 0001.
- T4 data model trimmed to the entities the slice uses; see docs/architecture/data-model.md.
- All tasks verified; evidence in PROJECT_STATE.md.
