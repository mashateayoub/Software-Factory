# ADR 0032: Measuring reviewers

Status: accepted (2026-12-31)

## Context

ADR 0017 told reviewers to block only on realistic defects and gave them the earlier reviews. Nobody has measured whether that reduced false blocks, or whether real defects now slip through.

## Decision

- Review cases carry what is true about their change: recorded defects with severities, or none (`clean`, or `contrived` when only far-fetched complaints are possible).
- A benchmark report adds, per variant: defects found, acceptable changes blocked, severity agreement, same result when repeated, reviews until approval, and what finding verification got wrong. Security defects that were missed are listed one by one.
- Variants are compared case by case, for false blocks and for detection separately, with a sign-flip test.
- A variant may set `reviewRules: before-adr-0017`: no severity rubric and no earlier reviews. It exists only in benchmark runs; no setting for real work offers it.
- Whether a finding is about a recorded defect is decided by file and terms (ADR 0029), not by a model.

## Consequences

- With a handful of cases only large differences can be told from noise; the report says so.
- A finding worded outside the recorded terms counts as a miss. Missed security defects are listed, so they can be checked by hand.
- Verification is judged on the first review only: after a repair the recorded defects may be gone, and nothing records what is true of the repaired version.
- The "before" rules are the text the factory sends today minus what ADR 0017 added, not the factory as it was then: later changes (verification of findings, prompt versions) stay.
