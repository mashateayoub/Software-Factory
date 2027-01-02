# ADR 0035: Experiments and promotion

Status: accepted (2027-01-02)

## Context

A proposal (ADR 0033) is a guess. It may only reach real work when a fair test supports it and a person agrees (#26, #27).

## Decision

- **An experiment is a benchmark run** (ADR 0031) of two variants, `baseline` and `candidate`, with the same providers, models, cases and repetitions. The one difference is the proposal's template text, installed in the private store of each attempt and loaded there like any promoted text. The report lists everything the executions did not share; more than the one template means no conclusion.
- **The success rule is fixed in the run request**, which nothing can update: a main metric (pass rate, repair cycles, executions or cost), the smallest improvement worth having, and how much more an attempt may cost. A failed security case or a check broken more often than by the baseline fails the candidate whatever the metric says.
- **The decision** compares case by case with a sign-flip test: better, worse or inconclusive. An incomplete run, or one whose candidate text no agent was given, is inconclusive. With fewer than six differing cases nothing can be shown.
- **Dev and held-out.** `dev` experiments leave the proposal a draft. One held-out experiment judges it; only a run that ended without any score may be repeated.
- **Independent judgement.** Scores come from hidden checks and recorded defects, not from a model. An agent's proposal cannot be measured with that agent as reviewer (ADR 0016).
- **Approval** is a person's, bound to the checksum of the text and the experiment. Promotion checks both again, that the baseline is still the active version, and the protected list, and writes the version, its promotion record and the audit entry in one step.
- Templates the benchmark does not exercise (specification and analysis prompts and their roles, `rule.routing`, `rule.context`) cannot be experimented on, and so cannot be promoted.

## Consequences

- An improvement to a specification prompt or to routing has no way to promotion yet. That is deliberate: no measurement, no promotion.
- A held-out set is spent by use. New cases are needed over time.
- A finished task can be replayed (`factory eval replay <taskId>`). It becomes a private `dev` dataset: the agent starts from the task's baseline, and the tests the accepted change added or edited are the hidden checks. It is kept only if those tests fail on the baseline and pass on the change, so tasks without such tests, with deleted or renamed files or with binary files cannot be replayed. Being `dev`, it is extra evidence and never promotes anything. Nobody reviewed such a case, and it holds project code, so it stays out of the factory's repository.
- Promotion applies to all new runs; there is no gradual start.
