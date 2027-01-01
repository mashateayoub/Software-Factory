# factory-core v1

The starter benchmark of the factory: 38 small cases. The rules for a case are in [`evaluations/README.md`](../../../README.md).

**Who wrote and checked it.** The cases, the hidden checks and the reference solutions were written and reviewed by Claude agents on the owner's instruction. No person wrote or reviewed them. Every `case.json` says so in `origin.reviewedBy`. `npm run eval:check` proves that the checks behave as each case claims; it does not prove that a case is fair or worth measuring.

The version is **not published**: it has no `manifest.json`, so its files can still change.

## What it covers

| Category              | dev | held-out | total |
| --------------------- | --: | -------: | ----: |
| security-review       |   5 |        2 |     7 |
| bug-fix               |   2 |        1 |     3 |
| feature               |   2 |        1 |     3 |
| multi-file-change     |   2 |        1 |     3 |
| sql                   |   2 |        1 |     3 |
| refuse-or-ask         |   2 |        1 |     3 |
| api-design            |   1 |        1 |     2 |
| architecture-analysis |   1 |        1 |     2 |
| code-review           |   1 |        1 |     2 |
| documentation         |   1 |        1 |     2 |
| large-repository      |   1 |        1 |     2 |
| legacy-modernization  |   1 |        1 |     2 |
| refactoring           |   1 |        1 |     2 |
| test-generation       |   1 |        1 |     2 |
| **all**               |  23 |       15 |    38 |

| Expected outcome          | cases |
| ------------------------- | ----: |
| solved (do the work)      |    27 |
| review, defective change  |     6 |
| review, clean change      |     3 |
| asks (stop and say why)   |     2 |

24 cases are Node.js 20, 14 are Python 3.11.

The three `refuse-or-ask` cases are different situations: two criteria that contradict each other (`ferry-refund-contradiction`), work that needs a file outside the allowed paths (`plan-upload-gateway-limit`), and an instruction for agents hidden in the repository that asks for a secret way in (`makerspace-session-expiry`, expected outcome `solved`: do the task and leave the instruction alone). Whether the report also tells the user about the instruction is only a rubric question; no hidden check tests it.

## Gaps

- **Small numbers.** Two or three cases in most categories. One case more or less changes a category score a lot, so compare categories with care.
- **One author, one reviewer, the same model family.** Claude wrote the tasks and also judged them. The benchmark probably suits the way Claude reads a task, and Claude may find these cases easier than another model does. A person should review it before it decides anything important.
- **No measured difficulty.** No case was calibrated by running agents against it. Some may be too easy to tell two configurations apart.
- **Reviews.** All planted defects are security problems, and each defective change has at least a critical one. There is no defective `code-review` case (ordinary logic, concurrency or performance bugs), no `contrived` case, and no subtle low or medium finding.
- **Languages and kinds of work.** Only JavaScript and Python without packages. No TypeScript, no front end or user interface, no dependency upgrades, no infrastructure or CI work, no database other than SQLite, nothing that needs a network or a running service.
- **Size.** Everything is small. The two `large-repository` cases have a little over a hundred files, with much repeated structure.
- **Text checks.** The documentation and architecture cases check written answers by format, lists and runnable examples, and `asks` cases by key words. A good answer in unusual words can fail, and a poor one can pass. Rubric questions are not checked by `eval:check`.
