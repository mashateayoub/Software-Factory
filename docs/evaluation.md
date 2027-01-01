# Benchmark runs

A run compares one to four configurations on a dataset (`factory eval datasets`). Every variant that is not the mock uses quota.

```bash
factory eval run factory-core@v1 \
  --variant codex-first=codex/claude-code \
  --variant claude-first=claude-code/codex \
  --split dev --repetitions 1 \
  --usd 10 --tokens codex=3000000 --tokens claude-code=3000000 --executions 200 --minutes 240
```

The command shows an estimate from past executions and asks before it starts (`--yes` skips the question). A variant is `name=implementer[:model][/reviewer[:model]]`; the reviewer defaults to the other provider.

In the dashboard the **Benchmarks** tab does the same: **Show estimate**, then **Start run**. Changing anything in the form takes the confirmation away until the new estimate is shown. The tab also lists runs, cancels a live one and shows its report.

| Command                    | Shows                                         |
| -------------------------- | --------------------------------------------- |
| `factory eval runs`        | all runs                                      |
| `factory eval status <id>` | progress and what has been used               |
| `factory eval cancel <id>` | stops the run; what was scored stays          |
| `factory eval report <id>` | the report as Markdown, or JSON with `--json` |

A dry run costs nothing and proves the plumbing: `--variant dry=mock --tokens mock=1000` (the mock provider must be enabled). It changes nothing and approves everything, so it fails the cases that need work.

## Measuring reviewers

The `review-calibration` dataset and the review cases of `factory-core` hold changes with a recorded defect, clean changes, and changes about which only far-fetched complaints are possible. A report of such a run has a **Reviewing** section: defects found, acceptable changes blocked, severity agreement, whether repeated reviews agreed, reviews until approval, what finding verification got wrong, and every security defect that was missed.

To measure what the severity rubric and the earlier reviews changed (ADR 0017, ADR 0032), give one variant `"reviewRules": "before-adr-0017"` in the request to `POST /evaluations/runs`, or `--without-adr-0017 <variant>` on the command line:

```bash
factory eval run review-calibration@v1 \
  --variant after=codex/claude-code --variant before=codex/claude-code --without-adr-0017 before \
  --repetitions 3 --usd 10 --tokens claude-code=2000000 --executions 100 --minutes 120
```

The implementer of a review case is a script that submits the recorded change, so only the reviewer is measured.

The first live measurement is in [acceptance/reviewer-calibration.md](acceptance/reviewer-calibration.md).

## Reading a report

- **Passed** is the only score. What it means depends on the case: a task passes when the hidden checks pass, no file outside the scope changed and the project's checks pass; a review passes when every planted defect is found (or, for an acceptable change, when nothing blocks it); a contradictory task passes when the agent says so and does no harm.
- The **interval** says how much the rate could be chance. Small datasets give wide intervals.
- **Within noise** means the run does not show that either variant is better. It does not mean they are equal.
- **Partial** means a limit or a cancellation ended the run, or some attempts could not be scored. The reasons are listed and held against nobody.
- **Subjective** entries are an AI's opinion on the case's rubric. They never change a score.

Every number leads back to results, and every result to its executions' event logs and diff under the artifact folder. See ADR 0031 for how runs are kept apart and limited.
