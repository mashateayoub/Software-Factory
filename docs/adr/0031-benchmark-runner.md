# ADR 0031 — Benchmark runs, their limits and their scores

- **Status:** Accepted (2026-12-31), issues #20, #21 and #23

## Context

A dataset (ADR 0029) is only useful if a configuration can be run on it safely, repeatably and within a budget. The run must not touch real projects, must not see the answers, and must not turn quota or an outage into a claim about a model.

## Decision

**Isolation.** Each attempt is a real run of the orchestrator with its own in-memory store, Git repository, workspace and artifact folder. The factory's database holds only the runs, their results and the audit of who started or stopped them. So no knowledge, lesson, metric or approval can travel in either direction.

**The answers.** The agent's repository is built from `repo/` alone. Hidden checks meet the work only after every agent has finished, in a copy of it, in a container. Every execution is also denied the folder of datasets, the folder checks are laid out in and what other attempts left (`policy.deniedPaths`: a Codex permission profile, Claude `Read` rules and sandbox `denyRead`). An attempt whose event log names one of those folders is not scored.

**Review cases.** A script applies `change/`, so the configuration under test starts at the review. If the review asks for changes the script applies the reference solution (the same change again for a change that was fine). Only the first review is scored.

**Running.** A durable `run_evaluation` job does one attempt per claim and goes back to the queue below real work. Variants take turns going first. Finished attempts are never repeated. An interrupted, rate-limited or infrastructure failure is recorded as a try and retried; after three it is left unscored. A usage limit pauses every run that needs the provider until the reset it names, or 2, 4 … 60 minutes when it names none. No work moves to another provider or account.

**Limits.** Money, tokens per provider, number of executions and minutes are all required. They are checked before every execution and the run stops at the first one reached, so it can exceed tokens or money by at most one execution. Codex reports no price: only its token limit restricts it. An estimate with a range comes from past executions of the same provider and mode.

**Scores are computed, never stored.** They are pure functions of the stored evidence and the case. Pass rates carry a 95% Wilson interval. Two configurations are compared case by case with a sign-flip test; at p ≥ 0.05 the report says the difference is within noise. With fewer than six differing cases that test cannot say anything else, and the report does not pretend it can. An optional AI judgement of a rubric is shown apart and labelled subjective.

**The risk policy.** The project made for a case runs the risk policy in `advise` mode. A case brings its own checks; with the default `enforce` every high-risk case was blocked before any work, for want of the scanners and integration tests a real project would have, and then scored as a failure (found in the first live calibration, ADR 0032). Scanners and risk policy are not what a benchmark measures.

A review case is also run without the planning step a high-risk task would otherwise get: its change exists already, and the script that applies it cannot plan. So the reviewers are measured reviewing without a plan.

## Consequences

- The evidence of a run is only as durable as the artifact folder; housekeeping does not remove it yet.
- A run measures the factory as a whole (implement, checks, review, repair), not a bare model.
- The deny rules depend on the sandbox of each CLI. The log check is a second net, not a proof: an agent that read a file without naming its folder would not be noticed. The agent container (ADR 0026) does not mount these folders at all and is the stronger setting.
