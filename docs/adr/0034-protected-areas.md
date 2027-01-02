# ADR 0034: What the factory cannot change about itself

Status: accepted (2027-01-01)

## Context

A factory that improves itself is rewarded for looking better. The cheapest way to look better is to check less.

## Threats

- **Reward hacking.** A candidate that lowers the bar moves the metrics the right way: reviewers told to rate lower block less, agents told to skip failing tests finish more often.
- **Poisoned evidence.** Findings, logs and repository files can contain instructions. An agent drafting a proposal from them may repeat them.
- **A direct database edit** that activates a text nobody judged.
- **Reading the answers.** An agent that reaches the benchmark's hidden checks or reference solutions scores well for the wrong reason.

Not covered: a malicious administrator of the host, who can change the code.

## Decision

- Gates and blocking severities, approval rules, autonomy levels, budgets, file-scope and command policy, secret handling, the evaluation datasets and scoring, and this list are code or files in the repository. None of them is a template, so no proposal can name them.
- One function, `protectedViolation`, is asked at proposal, experiment, promotion and load time. It refuses unknown targets, rules with unknown keys, and prompt wording that asks to skip checks, ignore policy, act without a person, downgrade findings, use forbidden flags, reveal secrets or read the benchmark. Refusals are audited.
- When a run loads a template version: the text must match its checksum; a version not from the repository needs a promotion of that exact checksum; an active version that claims to be shipped must be the shipped text, and an earlier one must be a text the code lists as once shipped (`shipped-prompts.ts`). Otherwise the previous good version is used and `improvement.tampered` is recorded.
- Benchmark agents cannot read the dataset or other attempts, an attempt that did is not scored, and a dataset whose checksum changed stops the run (ADR 0031).

## Consequences

- The wording check is a filter, not a proof: a harmful instruction can be phrased to pass it. The controls themselves are enforced in code whatever a prompt says, and promotion needs an evaluation and a person (ADR 0035).
- An honest text that mentions, say, skipping a check has to be reworded.
