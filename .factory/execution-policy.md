# Execution Policy

| Autonomy level             | Agents may                                              | Requires human                          |
| -------------------------- | ------------------------------------------------------- | --------------------------------------- |
| 0 Advisory                 | analyze, plan                                           | any code change                         |
| 1 Assisted                 | edit in isolated workspace                              | every significant change                |
| **2 Supervised (default)** | implement, run tests, repair, prepare PR                | merge, production deploy                |
| 3 Controlled               | full workflows, auto-merge approved low-risk categories | high/critical risk                      |
| 4 Highly autonomous        | staging deploy, maintenance                             | production, destructive, access-control |

- Default per-execution timeout: 20 min; max repair cycles: 3; max parallel executions: 2 (host RAM).
- Budgets are enforced per execution (`maxBudgetUsd`); unknown usage is recorded as `unknown`, never estimated silently.
- Circuit breaker: 3 consecutive provider failures → provider marked unavailable for 10 min.
- Autonomy never authorizes bypassing a security control.
