# ADR 0030 — Outcome metrics and causes of failures

- **Status:** Accepted (2026-12-31), issues #15 and #17

## Context

Improving the factory needs to know whether it works well and why it fails. It recorded everything (tasks, executions, reviews, audit events) but answered neither question.

## Decision

- **Computed when asked, from the records.** Both stores return the few facts needed (`outcomeFacts`); the definitions are pure functions in `packages/domain`. There is no second copy of the numbers that could drift. 100,000 audit events are answered in under 2 seconds, which a test measures.
- **Every value has its sample size**, "no data" is never 0, and interrupted, cancelled, rate-limited, mock and generated work is counted apart.
- **Causes are a fixed list, decided by rules.** Deterministic rules give the same answer every time and cost nothing. They are computed when asked, so a better rule also applies to old tasks. Only corrections and suggestions are stored (`CauseLabel`), and they never overwrite the rule's answer.
- **An agent may only fill gaps, and only when a person asks.** It sees the recorded texts as untrusted data, has no repository, and cannot change anything. It is asked about `unclassified` items only, so it never argues with a rule or a person.

## Consequences

- Rules that read words can misjudge. The correction keeps both answers, which is the evidence for improving a rule.
- Cost cannot be compared between providers while one of them reports none; the report says how much is missing.
- Very large histories will need stored aggregates; not before it is measured.
