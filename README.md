# Software Factory

An engineering platform that orchestrates **OpenAI Codex** and **Anthropic Claude Code** through interchangeable provider adapters, under deterministic, human-governed workflows.

> **Status:** milestones 0 to 8 are built and tested ([audit](docs/acceptance/m6-m8.md)). The factory built a complete small product with live providers ([report](docs/acceptance/reference-app.md)). Not proven in practice: Claude Code signed in in its own container (#45). M9 and M10 are planned as GitHub issues.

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
    (its required checks passed there, or the factory's gates passed on the merge commit)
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
$F spec approve <spec-id>         # creates the traced tasks and activates the decisions (--planning none|single|dual)
$F task planning <task-id> none   # or for one task, until it runs; critical risk keeps dual planning
$F spec rerun <spec-id> --note "Leave out multi-currency"   # after a rejection or failure, with feedback
$F roles                          # the agent organization: charters, modes, sandbox, outputs
```

A product manager agent (Claude Code by default) writes the requirements, an analyst on the other provider (Codex) critiques them (one revision if it finds blocking defects), and an architect proposes decisions and a task graph from a read-only snapshot of the default branch. The plan is validated deterministically: no cycles, every must requirement covered, and safe file scopes. Your constraints, your answers to open questions and the points of a rerun note become numbered decisions: they stay with the specification, the analyst says which requirement carries each one, and the tasks get those that concern them. Nothing is scheduled until a human approves it in the dashboard's **Specifications** view or with `spec approve` (ADR 0015). Use `--author mock --critic mock` to try it without quota.

### When a provider's usage limit is reached

The task or specification stays where it is and continues by itself from its last checkpoint: at the time the provider names, otherwise after 1, 2, 4 … 60 minutes, for about nine hours. The dashboard, `factory task inspect` and `factory spec show` say what it waits for and until when. **Try now** (`factory task run <id>`, `factory spec continue <id>`) tries earlier. The factory only waits: it never moves the work to another account or provider.

### Start from what you have

```bash
$F project onboard /abs/path/to/repo                       # what it is, how it is tested, what would help; changes nothing
$F project new /abs/path/to/new --name "My app"            # a repository that already passes its own checks
$F spec create --project $P --title "Search" --document brief.md --issue https://github.com/me/app/issues/7 \
   --constraint "No new service" --wait                    # requirements keep their source
```

### Look after existing software

Each command creates a task. It has the same checks, review and approval as a feature, and something more to prove (ADR 0024).

```bash
$F maintain bug $P --title "Totals are wrong" --description "1 + 2 gives 12" \
   --allow 'src/**' --allow 'test/**' --document api.log   # its test must fail on the old code
$F maintain refactor $P --title "One tax module" --description "…" --allow 'src/tax/**'
$F maintain outdated $P && $F maintain update $P react@19.1.0 react-dom@19.1.0
$F maintain scan $P && $F maintain patch $P --scan dependencies --finding GHSA-… --in lodash --to 4.17.21
$F maintain incident $P --title "Checkout was down" --description "10:00 to 10:20" --log api.log
```

### What agents know

```bash
$F skill list $P && $F skill use $P unit-tests             # know-how with a contract and a version (skills/)
$F knowledge review $P                                     # entries that may be outdated, with the reason
$F knowledge history <id>                                  # every version; `knowledge given <execution-id>` shows what was told
$F project instructions $P --propose                       # AGENTS.md and CLAUDE.md, as a reviewed change
```

### Measure how well the factory works

```bash
$F metrics --by provider                                   # outcomes with sample sizes (docs/metrics.md)
$F causes show <task-id>                                   # why it failed or was sent back
$F eval datasets                                           # benchmark cases (evaluations/)
$F eval run factory-core@v1 --variant dry=mock ...         # a benchmark run (docs/evaluation.md)
$F eval validate factory-core@v1                           # their hidden checks fail before the work and pass after it
```

### Release, deploy to staging, clean up

```bash
$F project pipeline $P --system github-actions             # a pipeline from your checks, as a reviewed change
$F release --help && $F deployment --help                  # prepare, approve and deploy a version (ADR 0023)
$F cleanup                                                 # what finished work left on disk; --yes removes it
$F project archive $P                                      # put a project away; `restore` brings it back
npm run cli:pack                                           # the command as a package for another machine
```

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
# Build the project's images and scan the result. This runs Dockerfiles before approval, with a network (ADR 0018).
$F project update $P --scan-infrastructure block --build-images
# Accept one finding that cannot be fixed, until a date. It stays visible, and everything else still blocks.
$F finding list --task $T                 # what stops it, each with a fingerprint
$F finding accept <fingerprint> --task $T --reason "gosu never opens a TLS connection" --until 2027-03-26
$F finding list --project $P              # what was accepted; `finding withdraw` lets it count again

# A database for the tests: started for each run of the gates, without internet, then removed (ADR 0028)
echo '[{"name":"db","image":"postgres:16-alpine","user":"70:70","env":{"POSTGRES_PASSWORD":"test"},
  "ready":["pg_isready","-h","127.0.0.1"],
  "gateEnv":{"DATABASE_URL":"postgresql://postgres:test@db:5432/postgres"}}]' > services.json
$F project services $P --file services.json
$F task criterion $T 2 person             # no gate can show it: the approver checks it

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
| `packages/code-index`                                         | Symbols, imports and tests of a commit; architecture rules                              |
| `skills/`                                                     | Starter skills                                                                          |
| `packages/evaluation`, `evaluations/`                         | Benchmark cases and what checks and runs them (ADR 0029)                                |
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
- `FACTORY_SCANNER_TESTS=1 npx vitest run tests/live`: real scanners, npm, Docker Compose and the agent container. Needs Docker and the network, uses no AI quota. The live provider tests stay off.

## Configuration (`.env`)

| Variable                                                       | Default                  | Meaning                                                                |
| -------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------- |
| `DATABASE_URL`                                                 | compose DB on :5433      | PostgreSQL                                                             |
| `FACTORY_API_PORT` / `FACTORY_API_HOST`                        | 3100 / 127.0.0.1         | API bind                                                               |
| `FACTORY_API_TOKEN`                                            | unset                    | If set, a bearer token is required (except `/health`)                  |
| `FACTORY_PROVIDERS`                                            | `codex,claude-code,mock` | Adapters to register                                                   |
| `FACTORY_AUTONOMY_LEVEL`                                       | 2                        | Autonomy level 0–4 (see `.factory/execution-policy.md`)                |
| `FACTORY_IMPLEMENTER_PREFERENCE`                               | `claude-code,codex`      | Who implements tasks and authors specifications                        |
| `FACTORY_REVIEWER_PREFERENCE`                                  | `codex,claude-code`      | Who reviews tasks and critiques specifications                         |
| `FACTORY_MAX_PARALLEL_EXECUTIONS`                              | 2                        | Worker concurrency                                                     |
| `FACTORY_EXECUTION_TIMEOUT_MS`                                 | 1200000                  | Per-execution timeout                                                  |
| `FACTORY_MAX_BUDGET_USD`                                       | unset                    | Per-execution budget passed to providers that support it               |
| `FACTORY_CLAUDE_MODEL` / `FACTORY_CODEX_MODEL`                 | provider default         | Model for every execution of that provider                             |
| `FACTORY_CLAUDE_EFFORT` / `FACTORY_CODEX_EFFORT`               | provider default         | Effort: Claude `low…max`, Codex `minimal…xhigh`                        |
| `FACTORY_<CLAUDE\|CODEX>_<MODE>_<MODEL\|EFFORT>`               | provider-wide value      | Per mode: `IMPLEMENT`, `REVIEW`, `PLAN`, `VERIFY`, `SPECIFY`           |
| `FACTORY_WORKSPACE_ROOT` / `FACTORY_ARTIFACT_ROOT`             | `./var/...`              | Worktrees and artifacts                                                |
| `FACTORY_AGENT_SANDBOX`                                        | `host`                   | `container`: each agent execution in a container of its own (ADR 0026) |
| `FACTORY_AGENT_ALLOWED_HOSTS`                                  | unset                    | Hosts agents in containers may reach besides their provider            |
| `FACTORY_KEEP_WORKSPACES_DAYS` / `FACTORY_KEEP_ARTIFACTS_DAYS` | 14 / 90                  | From when `factory cleanup` may remove finished work                   |
| `FACTORY_SKILLS_DIR`                                           | `./skills`               | Starter skills                                                         |
| `FACTORY_EVALUATIONS_DIR`                                      | `./evaluations/datasets` | Benchmark datasets                                                     |
| `FACTORY_WORKER`                                               | 1                        | Set to `0` to run the API without a worker                             |
