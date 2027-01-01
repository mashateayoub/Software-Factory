# Evaluation tiny@v1

Run run-1: completed, 1 repetition(s).
Dataset checksum `ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff`.

## Results

| Variant | Implements | Reviews | Passed | Not scored | Pending |
|---|---|---|---|---|---|
| a | codex | claude-code | 1/1 (100%, 95% 21%–100%) | 0 | 0 |
| b | claude-code | codex | 0/1 (0%, 95% 0%–79%) | 0 | 0 |

## Comparison

- a against b: the difference is within noise (+100 points over 1 cases, p = 1.000). This run does not show that either is better.

## By category

| Category | Variant | Passed |
|---|---|---|
| bug-fix | a | 1/1 (100%, 95% 21%–100%) |
| bug-fix | b | 0/1 (0%, 95% 0%–79%) |

## Cost and effort (scored attempts)

- a: 1 executions, 100 input and 10 output tokens, no price reported, 1 min, 0 repair cycles, 1/1 criteria met, 0 failed checks, 0 files outside scope
- b: 1 executions, 100 input and 10 output tokens, no price reported, 1 min, 1 repair cycles, 0/1 criteria met, 0 failed checks, 0 files outside scope

## Configuration

- a:
  - implement: codex 1.0, model CLI default, effort CLI default
  - prompts: mode.implement@1
- b:
  - implement: codex 1.0, model CLI default, effort CLI default
  - prompts: mode.implement@1

## Failures

| Case | Variant | Rep | Why | Evidence |
|---|---|---|---|---|
| fix | b | 1 | hidden checks failed: works | `art/b.patch` `art/b.events.jsonl` |

## Tries that were not scored

These say nothing about a configuration.

- fix, b, repetition 1: interrupted (stopped)
