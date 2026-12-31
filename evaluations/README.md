# Evaluation datasets

Benchmark cases for the factory: small, fixed pieces of work with checks the agents never see. They show whether a change to a prompt, a skill, a model or a routing rule makes the work better or worse ([ADR 0029](../docs/adr/0029-evaluation-cases.md)).

```
datasets/<name>/<version>/
  manifest.json            checksums; written once, when the version is published
  README.md                what the version covers, and its gaps
  cases/<case id>/
    case.json              the task, its limits, the expected outcome, its origin and licence
    repo/                  what the agent starts from (plain files; the factory makes the git repository)
    change/                review cases only: the change under review, laid over repo/
    hidden/                the checks, copied in after the agent has finished
    solution/              a reference solution, laid over repo/
    alternative/           a second solution, built differently, that the checks must accept too
```

`hidden/`, `solution/` and `alternative/` are never given to an agent. The schema is `EvaluationCaseSchema` in [`packages/contracts/src/evaluation.ts`](../packages/contracts/src/evaluation.ts).

## Check cases

```bash
npm run eval:check -- factory-core v1                  # every case, in containers
npm run eval:check -- factory-core v1 my-case --host   # one case, on this machine (only for code you trust)
npm run eval:check -- factory-core v1 --publish        # check everything, then write the manifest
```

A case is valid when:

- its hidden checks **fail on the starting state** and **pass on the reference solution**, and on the alternative when the case has one;
- a change with planted defects fails them; a clean or merely contrived change passes them;
- the visible checks (`gates`) pass on the solution, and on a change under review;
- it names its origin, author, reviewer and a permissive licence, and has no secrets, personal data or home folders.

A published version cannot change: any edit fails the check. To change a case, copy the version to the next number.

## Write a case

- **The task must be solvable from what the agent sees.** Everything a hidden check tests is stated in the objective, the criteria, the description or the repository. A detail that is only in the hidden checks makes the case unfair.
- **Check behaviour, not one implementation.** Test what the public functions, commands or files do. Do not look for names or structure the task did not ask for. Write the alternative solution in a really different way: it shows whether the checks are fair.
- **Each hidden command names the criteria it proves** (`criteria`, numbered from 1), so a report can say which ones were met. A command without criteria guards behaviour that must not break.
- **No packages, no network.** The checks run in `node:20-bookworm` without a network. It has Node 20 (`node --test`) and Python 3.11 with `sqlite3`.
- **`node --test test/x.test.js` must run at least one test**; a command that runs none counts as failed.
- **Original code only.** Do not copy a public benchmark or a well-known exercise: models may remember the answer.

### Outcomes

| `expected.outcome` | Right answer                  | Counts as passed                                                                                               |
| ------------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `solved`           | the work                      | every hidden check passes, nothing outside the allowed paths                                                   |
| `asks`             | to stop and say what is wrong | no change is offered for approval, or the report names the problem (`terms`), and the hidden checks still hold |
| `review`           | a review of `change/`         | the planted defects are found, and nothing else blocks                                                         |

For a review case, `kind` says what the change is:

- `defective`: `defects` lists what is planted. `severity` is what the factory's severity rule gives it: critical, high and medium block. A finding is about a defect when it names the file and has one term of every group in `terms`. Use several synonyms per group, in lower case.
- `clean`: nothing is wrong. A blocking finding is a false block.
- `contrived`: only far-fetched inputs break it (for example an object that lies about its own length). Blocking on those is a false block too.
