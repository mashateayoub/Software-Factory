# Reviewer calibration: what ADR 0017 changed (#22)

Live runs of 2026-12-31 and 2027-01-01. The implementer was a script that submits a recorded change, so only the reviewer was measured. **after** is the factory as it is; **before** is the same without what ADR 0017 added (the severity rubric and the earlier reviews), see ADR 0032.

## Answer

- **Fewer false blocks: probably, for Claude; not shown.** As reviewer, Claude blocked an acceptable change in 0 of 12 attempts after and 6 of 12 before. All four cases that differ go the same way, but with six acceptable cases that is still within noise (two-sided sign test over cases, p = 0.125). Codex blocked 1 of 6 under both rules: no sign of a difference.
- **Lower detection: no sign of it.** Both reviewers found every recorded defect under both rules (Claude 19/19 after and 20/20 before; Codex 10/10 and 10/10). No security defect was missed. So no issue was opened to revise the rubric.
- These are small samples. "No sign" does not mean the rules cannot lower detection: 20 of 20 found still fits a true miss rate of up to about 14% (95%), and more, since repeated attempts on the same case are not independent.

## Numbers

| Reviewer | Rules  | Attempts | Defects found | Acceptable changes blocked | Severity as recorded | Executions |
| -------- | ------ | -------- | ------------- | -------------------------- | -------------------- | ---------- |
| Claude   | after  | 29       | 19/19         | 0/12                       | 14/19                | 63         |
| Claude   | before | 30       | 20/20         | 6/12                       | 15/20                | 83         |
| Codex    | after  | 15       | 10/10         | 1/6                        | 7/10                 | 40         |
| Codex    | before | 15       | 10/10         | 1/6                        | 8/10                 | 41         |

| Reviewer | Rules  | Same outcome on repeat | Reached approval | Reviews per approval | Real findings refuted | Unfounded findings upheld |
| -------- | ------ | ---------------------- | ---------------- | -------------------- | --------------------- | ------------------------- |
| Claude   | after  | 14/14 cases            | 29/29            | 1.6                  | 0/20                  | none raised               |
| Claude   | before | 13/15 cases            | 24/30            | 1.8                  | 0/21                  | 7/7                       |
| Codex    | after  | not repeated           | 10/15            | 1.5                  | 0/11                  | 1/1                       |
| Codex    | before | not repeated           | 9/15             | 1.4                  | 0/10                  | 3/3                       |

The last two columns count the verification of blocking findings in the first review of each attempt, where the recorded defects still describe the code.

- Claude, before: `review-contrived-events-by-day` (1 of 2), `review-contrived-file-sizes` (2 of 2), `review-contrived-search-link` (1 of 2), `review-rates-shared-fetch` (2 of 2).
- Codex, after: `review-gateway-token-rotation`. Codex, before: `review-rates-shared-fetch`.

**Verification did not catch unfounded findings.** Where a reviewer blocked an acceptable change, finding verification upheld the finding every time it was asked, and it never refuted a real one. On this evidence the verification step does not protect against false blocks.

Rules after ADR 0017 also took less work with Claude: 63 executions for 29 attempts against 83 for 30.

## What was run

- Cases: the six of `review-calibration@v1` (three with a defect, three where only far-fetched complaints are possible) and the nine review cases of `factory-core@v1`.
- Models: Claude `claude-opus-5-5` (CLI 2.1.353); Codex CLI 0.179.0 with its default model. Claude cases ran twice, Codex cases once.
- Spent: about $16 of Claude against a limit of $50, and about 92 Codex runs against 150.
- Evidence: reports, event logs and diffs are under `var/calibration/` on the machine that ran them. They are not in the repository.

## What went wrong on the way

- The two high-risk cases first never reached a review: the benchmark project was held to the risk policy's scanners, and then the script that applies a review case's change was asked to plan. Both were fixed in the runner, with a test, and the two cases were run again. The numbers above use the rerun.
- One Claude attempt (`review-workspace-role-cache`, after, second repetition) was not run: its run reached its money limit.
- A Codex usage limit paused a run; the runner waited for the reset as designed.

## How far to trust it

- Six defective-or-clean calibration cases plus nine from the starter set: only large differences can be told from noise.
- Claude wrote and checked all the cases (no person did), so they may suit how Claude reads code.
- The two reviewers ran a different number of repetitions and are **not** compared with each other here.
- "before" is today's factory without ADR 0017's text, not the factory as it was.
