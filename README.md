# Software Factory

An engineering platform that orchestrates **OpenAI Codex** and **Anthropic Claude Code** through interchangeable provider adapters, under deterministic, human-governed workflows.

> **Status:** Milestones 0–1, the first end-to-end vertical slice and the controlled merge step (local merge or pull request) are delivered and verified (see [.factory/PROJECT_STATE.md](.factory/PROJECT_STATE.md)). Everything else in the master plan is **planned, not built**. See [.factory/NEXT_ACTIONS.md](.factory/NEXT_ACTIONS.md).

## What works today

```
idea → specification (M8): product manager → independent analyst (other provider, ≤1 revision)
  → solution architect: decisions + task graph → deterministic plan validation (≤1 repair)
  → human approval → traced tasks (requirement ids) + decisions as active knowledge ↓
project → task (risk-classified, Gate A) → provider routing (explainable)
  → isolated git worktree (factory/<kind>/TASK-nnn)
  → (scheduling: dependency graphs, file ownership, auto-run, project budgets)
  → project knowledge (conventions, decisions, skills, approved lessons) assembled into each agent's context
  → optional read-only planning (auto: two independent planners for high/critical risk)
  → implementation (Codex | Claude Code | mock) → file-scope policy check → factory commit
  → deterministic gates in an isolated container (C: lint/build, D: tests, E: secret scan of the change)
  → independent review on a different provider (read-only, no self-assessment)
  → blocking findings verified independently before any repair
  → repair ≤ 3 cycles → APPROVAL_PENDING (approval bound to branch head) → human approve/reject
  → merge: fast-forward, or merge commit + gates re-run if the target moved
    → MERGED → COMPLETED (worktree cleaned, dependents released) | MERGE_CONFLICT | FAILED
  → or, in pull-request mode: push the approved commit + open a draft PR via gh → COMPLETED when merged on GitHub
```

Every step is checkpointed in PostgreSQL (crash-safe resume), every state change is validated by the domain state machine and recorded in an append-only audit log, and agent events are streamed live (SSE) and stored as redacted artifacts.

## Quick start

Prerequisites: Node ≥ 20.11, npm 10, Docker, git. Optional, for live runs: `codex` (logged in) and/or `claude` (logged in).

```bash
cp .env.example .env
npm ci
docker compose up -d db
npx prisma migrate deploy
npm test                      # unit + integration (mock providers) + PostgreSQL tests (isolated `test` schema)
npm run api                   # API + durable job worker on http://127.0.0.1:3100
npm run factory -- doctor     # or: ./apps/cli/bin/factory.mjs doctor
```

After pulling a new version, with no task running:

```bash
npm ci && npx prisma migrate deploy && npm run web:build
```

The API checks this at startup: if the database is older than the code, it stops and says which command to run.

### Docker

```bash
docker compose up -d --build                                          # db + migrations + API/dashboard on :3100
docker compose -f docker-compose.yml -f compose.providers.yml up -d   # with your Codex/Claude/gh logins
docker compose run --rm cli doctor
```

See [docs/deployment/docker.md](docs/deployment/docker.md) for paths, agent sandboxes inside containers and security notes.

### Dashboard

```bash
npm run web:build && npm run api   # then open http://127.0.0.1:3100/ui/
npm run web:dev                    # development: Vite on :5173, proxying the API
npm run test:e2e                   # Playwright end-to-end tests (uses the installed Chrome)
```

The dashboard (shadcn/ui, light and dark) shows a **board** of tasks by stage, a **dependency view**, live **activity**, each task's overview, diff, executions and review, and an **approvals** panel where merges are approved through a confirmation dialog. Project settings (auto-run, budgets), **models and effort** (per provider and per mode, factory-wide; applies to the next execution, no restart) and task-graph import live in the ⋯ menu. `factory settings models` shows the same settings and where each value comes from.

### From an idea to tasks (specification agents)

```bash
F=./apps/cli/bin/factory.mjs
$F spec create --project $P --title "Expense tracker" \
   --idea "Households want to track shared expenses and settle up monthly" --wait
$F spec show <spec-id>            # requirements, analysis findings, decisions, planned tasks, validation
# Optional: correct it before approving. The agents' version is kept next to your changes.
$F spec export <spec-id> > spec.json && $EDITOR spec.json && $F spec edit <spec-id> --file spec.json
$F spec check <spec-id>           # optional: the analyst checks your version
$F spec approve <spec-id>         # creates the traced tasks and activates the decisions
$F spec rerun <spec-id> --note "Leave out multi-currency"   # after a rejection or failure, with feedback
$F roles                          # the agent organization: charters, modes, sandbox, outputs
```

A product manager agent (Claude Code by default) writes the requirements, an analyst on the other provider (Codex) critiques them (one revision if it finds blocking defects), and an architect proposes decisions and a task graph from a read-only snapshot of the default branch. The plan is validated deterministically: no cycles, every must requirement covered, and safe file scopes. Nothing is scheduled until a human approves it in the dashboard's **Specifications** view or with `spec approve` (ADR 0015). Use `--author mock --critic mock` to try it without quota.

### Drive a task with the CLI

```bash
F=./apps/cli/bin/factory.mjs
P=$($F --json project create --name demo --repo /abs/path/to/git/repo --gate 'D:unit:npm test' | jq -r .id)
T=$($F --json task create --project $P --title "Add multiply" \
      --objective "Add multiply(a,b) to src/math.js with tests" \
      --criteria "multiply(2,3) === 6" --allow 'src/**' --allow 'test/**' | jq -r .id)
$F task run $T              # enqueue a durable job (use --wait to run inline)
$F logs $T --follow         # live events
$F task inspect $T          # executions, gates, reviews, approvals
$F approvals list
$F approvals approve <approval-id> --note "LGTM" --merge   # --merge also enqueues the merge
$F task merge $T --wait    # or merge an APPROVED task explicitly

# The texts agents are given: versioned, recorded on every execution (ADR 0019)
$F prompts list
$F prompts show review.rubric
$F prompts diff review.rubric 1 2

# Security scans of each change: off (default), warn or block; only new problems count (ADR 0018).
# The dependency scan sends package names and versions to api.osv.dev. Semgrep runs offline.
$F project update $P --scan-dependencies block --scan-code warn --scan-min-severity high

# Several tasks with dependencies at once (cycles are rejected), auto-run and a budget
$F task graph plan.json --project $P      # {"tasks":[{"ref":"api",...,"dependsOn":["db"]}, ...]}
$F project update $P --auto-run --budget-usd 5 --budget-tokens 2000000
$F project usage $P
```

Tasks own their file scope from assignment until merge. A task whose `allowedPaths` overlap an owner's waits (it is re-queued without using an attempt), so tasks with disjoint scopes run in parallel safely.

The merge updates the project's default branch. If that branch is checked out in your repository it is fast-forwarded in place, and only when the checkout has no uncommitted changes (otherwise the merge is refused and the task stays APPROVED). After `MERGE_CONFLICT`, `factory task retry` archives the conflicting branch as `factory/archive/<key>-run<n>` and re-implements from the current target. Any retry begins with the confirmed problems that stopped earlier runs; `--note` (or the Retry dialog) adds your direction for the implementer and the reviewer.

For a repository on GitHub, create the project with `--integration pull-request` (optionally `--remote <name>` and `--no-draft`). Approving and merging then pushes exactly the approved commit and opens a pull request with `gh`, using your existing `gh auth` login. The task stays `MERGING` until the PR is merged (then `COMPLETED`) or closed (then `FAILED`). The API checks open PRs every `FACTORY_PR_SYNC_MS` (default 2 minutes); `factory prs sync` checks immediately.

Without `--implementer`/`--reviewer`, routing has Claude Code implement and Codex review (ADR 0016); change it with `FACTORY_IMPLEMENTER_PREFERENCE` and `FACTORY_REVIEWER_PREFERENCE`. The reviewer is never the implementer's provider while another one is healthy. The **mock** provider runs only when a task explicitly asks for it (`--implementer mock --reviewer mock`); it writes a clearly labelled placeholder file and is never used as a fallback.

## Layout

| Path                                                          | Purpose                                                                                 |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `packages/contracts`                                          | Zod contracts (execution request/events/result, review, task state, events, errors)     |
| `packages/domain`                                             | Task and specification state machines, risk classifier, agent roles, plan validation    |
| `packages/provider-sdk`                                       | `AgentProvider` interface, shell-free subprocess runner, redaction, prompt builder      |
| `packages/codex-provider`, `claude-provider`, `mock-provider` | Provider adapters                                                                       |
| `packages/policy-engine`                                      | Forbidden provider flags, gate command policy, file scope, autonomy levels              |
| `packages/workspace-manager`                                  | Git worktrees, writer locks, diffs, factory commits                                     |
| `packages/quality-gates`                                      | Deterministic gates C/D with stored evidence                                            |
| `packages/orchestration`                                      | `runTask` and specification workflows, router, job worker, `FactoryService`, store port |
| `packages/db`                                                 | Prisma client + `PrismaFactoryStore`                                                    |
| `apps/api`                                                    | NestJS REST + SSE + OpenAPI (`/openapi.json`)                                           |
| `apps/cli`                                                    | `factory` CLI (thin HTTP client)                                                        |
| `prisma/`                                                     | Schema and migrations                                                                   |
| `.factory/`                                                   | Constitution, policies, project state for cross-session continuity                      |
| `docs/`                                                       | Architecture, ADRs                                                                      |

## Tests

- `npm test`: fast deterministic suite, including the milestone acceptance checks (`tests/acceptance`, see [docs/acceptance/m6-m8.md](docs/acceptance/m6-m8.md)). It uses mock providers and fake `codex`/`claude` binaries that replay recorded JSONL. PostgreSQL tests run when `DATABASE_URL` is set.
- `npm run test:live`: **opt-in** live runs against the real CLIs. They consume your quota, and Claude runs are capped at $0.50 per execution.
- `FACTORY_SCANNER_TESTS=1 npx vitest run tests/live/scanners.test.ts`: the real scanner images. Needs Docker and the network, uses no AI quota.

## Configuration (`.env`)

| Variable                                           | Default                  | Meaning                                                      |
| -------------------------------------------------- | ------------------------ | ------------------------------------------------------------ |
| `DATABASE_URL`                                     | compose DB on :5433      | PostgreSQL                                                   |
| `FACTORY_API_PORT` / `FACTORY_API_HOST`            | 3100 / 127.0.0.1         | API bind                                                     |
| `FACTORY_API_TOKEN`                                | unset                    | If set, a bearer token is required (except `/health`)        |
| `FACTORY_PROVIDERS`                                | `codex,claude-code,mock` | Adapters to register                                         |
| `FACTORY_AUTONOMY_LEVEL`                           | 2                        | Autonomy level 0–4 (see `.factory/execution-policy.md`)      |
| `FACTORY_IMPLEMENTER_PREFERENCE`                   | `claude-code,codex`      | Who implements tasks and authors specifications              |
| `FACTORY_REVIEWER_PREFERENCE`                      | `codex,claude-code`      | Who reviews tasks and critiques specifications               |
| `FACTORY_MAX_PARALLEL_EXECUTIONS`                  | 2                        | Worker concurrency                                           |
| `FACTORY_EXECUTION_TIMEOUT_MS`                     | 1200000                  | Per-execution timeout                                        |
| `FACTORY_MAX_BUDGET_USD`                           | unset                    | Per-execution budget passed to providers that support it     |
| `FACTORY_CLAUDE_MODEL` / `FACTORY_CODEX_MODEL`     | provider default         | Model for every execution of that provider                   |
| `FACTORY_CLAUDE_EFFORT` / `FACTORY_CODEX_EFFORT`   | provider default         | Effort: Claude `low…max`, Codex `minimal…xhigh`              |
| `FACTORY_<CLAUDE\|CODEX>_<MODE>_<MODEL\|EFFORT>`   | provider-wide value      | Per mode: `IMPLEMENT`, `REVIEW`, `PLAN`, `VERIFY`, `SPECIFY` |
| `FACTORY_WORKSPACE_ROOT` / `FACTORY_ARTIFACT_ROOT` | `./var/...`              | Worktrees and artifacts                                      |
| `FACTORY_WORKER`                                   | 1                        | Set to `0` to run the API without a worker                   |
