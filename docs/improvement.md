# Improving the factory

The factory can propose, and later try, changes to how it works. It never changes itself: a person decides (ADR 0033, ADR 0034).

## Proposals

A proposal is a new text for one template, with the evidence and a prediction.

| Target                                                        | What it is                                                                                            |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `mode.*`, `review.rubric`, `specify.*`, `role.*`, `analyze.*` | Prompts given to agents (`factory prompts`).                                                          |
| `rule.context`                                                | `{"budgetChars": 4000–40000}`: how much project knowledge an execution gets.                          |
| `rule.planning`                                               | `{"dualFrom": "medium" \| "high" \| "critical"}`: from which risk a task is planned by two providers. |
| `rule.routing`                                                | `{"prefer": {"fix": ["codex"]}}`: which provider is tried first for a kind of task.                   |

```bash
factory patterns list
factory improve create --target mode.implement --content new.txt --title "Read the tests first" \
  --pattern <id> --hypothesis "fewer repairs" --metric repair_cycles \
  --direction decrease --by 0.2 --rollback "activate the previous version"
factory improve draft <patternId> --target mode.implement   # one agent drafts it; uses quota
factory improve list | show <id> | reject <id> --reason "…"
```

The dashboard's **Improvements** view shows recurring problems, proposals, their exact diff and their evidence.

Nothing in a proposal affects a run. A proposal without a hypothesis, metric, expected move and rollback stays a draft. The same change as a rejected one is refused with the earlier reason.

## What cannot be proposed

Gates, blocking severities, approval rules, autonomy, budgets, file scope, command policy, secret handling, benchmark datasets and scoring, and this list. Prompt wording that asks to get round any of them is refused. See ADR 0034 for the threat model and what these checks do not cover.

## Experiments and promotion

```bash
# While working on it: dev cases. The proposal stays a draft.
factory improve experiment <id> factory-core@v1 --split dev --implementer codex --reviewer claude-code \
  --usd 5 --tokens codex=2000000 --tokens claude-code=2000000 --executions 60 --minutes 120
# The decision: held-out cases, once. Same flags with --split held-out.
factory improve experiments <id>
factory improve approve <id>   # a person; bound to this exact text and experiment
factory improve promote <id>   # new runs use it; started runs keep what they started with
```

The rule is fixed at the start (`--metric`, `--min`, `--max-cost-increase`). The dashboard shows the diff, the rule, the result and the rollback plan together before approval. Promotion is refused without a held-out experiment that is better and broke no limit. See ADR 0035, including what cannot be measured yet.

### Extra evidence from past work

`factory eval replay <taskId>` turns a completed task into a private dataset, `replay-<id>@v1`, when the tests of the accepted change fail on the baseline and pass on the change. Run an experiment on it with `--split dev`. It cannot be used for the promotion decision.
