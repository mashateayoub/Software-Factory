# Outcome metrics and causes

`factory metrics` and `GET /metrics/outcomes` report how well the factory works. `factory causes show <task>` says why a task failed or was sent back. Both are computed from what the factory already records; nothing is estimated (ADR 0030).

```bash
factory metrics                                   # every metric, with its sample size
factory metrics --by provider --bucket week       # split by provider, with a weekly trend
factory metrics --project <id> --from 2026-01-01T00:00:00Z
```

## Which work counts

- **A task has "ended"** when it is completed, or stopped: failed, timed out, out of budget, policy violation, merge conflict or blocked. A task waiting for approval has not ended.
- **Counted apart, not in any metric:** cancelled and open tasks, tasks the factory generated itself, tasks run by the mock provider (ask for them with `--provider mock`), and executions that were running, cancelled, interrupted or stopped by a usage limit. The report lists these numbers.
- **No data is `–` (`null`), never 0.**

## The metrics

| Metric                    | Definition                                                                                                               | Summary | Better |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------- | ------ |
| `lead_time`               | Creation of a completed task to its completion, waiting for people included                                              | median  | lower  |
| `cycle_time`              | First start of work to completion                                                                                        | median  | lower  |
| `queue_time`              | Asking for a run to its start, for each run that started                                                                 | median  | lower  |
| `completion_rate`         | Ended tasks an agent implemented: share completed                                                                        | rate    | higher |
| `first_pass_rate`         | The same tasks: share completed without any repair, retry or rejection                                                   | rate    | higher |
| `repair_cycles`           | The same tasks: successful repair executions per task, over all runs                                                     | mean    | lower  |
| `repair_success_rate`     | Repairs after which the checks passed and the review left nothing blocking                                               | rate    | higher |
| `provider_failure_rate`   | Executions that ended by themselves, budget stops aside: share that failed or timed out                                  | rate    | lower  |
| `findings_per_review`     | Findings of an independent review, before verification, also by severity                                                 | mean    | lower  |
| `refuted_rate`            | Blocking findings a verifier confirmed or refuted: share refuted                                                         | rate    | lower  |
| `human_intervention_rate` | Ended tasks that were escalated, or that a person rejected, retried or had to change. The normal approval is not counted | rate    | lower  |
| `merge_conflict_rate`     | Tasks whose merge was started: share with a conflict                                                                     | rate    | lower  |
| `cost_per_merged_task`    | Reported cost of all executions of a completed task                                                                      | median  | lower  |
| `tokens_per_merged_task`  | Reported input and output tokens of the same, cached input included (Claude does not report what it wrote to its cache)  | median  | lower  |

Every value comes with `n` (samples) and `tasks` (different tasks). `GET /metrics/outcomes/<metric>/tasks` lists the tasks behind a value.

## Filters and splits

`project`, `kind` and `risk` pick tasks. `provider`, `model`, `effort`, `mode`, `role` and `prompt` describe executions: a task then belongs to the executions that **implemented** it, unless the filter names a mode, role or prompt. Review metrics belong to whoever **reviewed**. `from` and `to` apply to the time of each sample. Trends use UTC days, weeks (from Monday) or months.

## In the dashboard

The Metrics tab shows the main measures for the chosen project, time range, provider, task kind and risk, each with its trend and sample size. Select a value to list the tasks behind it. A value from fewer than 10 tasks is marked as a small sample, and a cost says when it leaves Codex out. The numbers are those of `GET /metrics/outcomes` for the same filters; the page computes none of its own.

## What can distort them

- **Few samples.** With a handful of tasks, one task moves a rate a lot. Read `n` first. These numbers are not a comparison of providers or prompts; the benchmark (ADR 0029) is for that.
- **Different work.** A provider given the harder tasks looks worse. Compare within the same kind and risk, and even then it is not controlled.
- **Codex reports no price**, so cost is only the part that was reported. The coverage says how many executions reported it.
- **Waiting for people** is part of lead and cycle time.
- **A rule change changes the numbers**: a stricter gate means more repairs, not worse agents.
- **Findings per review** is not quality: a reviewer can report many weak findings.

## Causes

Each failed blocking check, blocking finding and failure of a task gets one cause from a fixed list:

`requirement-gap`, `missing-context`, `wrong-implementation`, `weak-test`, `over-rated-finding`, `contrived-input`, `environment`, `provider-error`, `policy-refusal`, `unclassified`.

- **Rules decide**, from recorded facts (error codes, gate results, verdicts, the words of a finding). The same records always give the same answer. A rule that reads words can be wrong.
- **A problem several reviews reported** is one thread; a cause seen in more than one review or check run is shown as recurring.
- **A person can correct a cause** (`factory causes set <task> <item> <cause> --note …`). The rule's answer and earlier corrections stay on record.
- **`factory causes suggest <task>`** asks one agent about the `unclassified` items only. It uses quota, works read-only in an empty folder, and its answers are marked as suggestions.

## Recurring problems

The factory looks across tasks for what keeps coming back: once a day, and on request (`factory patterns analyze [--project <id>] [--days <n>]`, then `factory patterns list`). It reads its own records, asks no agent and uses no quota. `FACTORY_PATTERN_SCAN_MS` changes the interval; `0` turns the daily scan off.

| Detector          | Reports                                                                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recurring-cause` | The same cause on tasks of the same kind.                                                                                                                |
| `severity-drift`  | Findings rated higher than another review or the verifier rated them.                                                                                    |
| `missing-context` | Findings about project knowledge the agent did not have.                                                                                                 |
| `repair-loop`     | Tasks with 3 or more repairs, or 10 or more executions.                                                                                                  |
| `task-too-large`  | Executions that timed out or reached their budget.                                                                                                       |
| `silent-gate`     | A check with 20 or more results that never failed.                                                                                                       |
| `weak-provider`   | A provider accepted without repair clearly less often than another on the same kind of task (95 % intervals that do not overlap, at least 5 tasks each). |

- A pattern needs two tasks. One task is reported only if it is expensive: 15 or more executions, or $5 or more reported cost.
- Each pattern lists its tasks, their number of executions, reported cost, tokens and elapsed time. Confidence depends only on the number of tasks: low below 4, medium from 4, high from 8.
- Running the analysis again updates the same record. `factory patterns dismiss <id> --reason …` keeps it dismissed.
- Mock executions and factory-generated tasks are not counted.
- Titles and summaries are built from task keys, cause names, check names and provider names, not from text an agent wrote.
