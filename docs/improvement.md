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
