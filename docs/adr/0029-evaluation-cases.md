# ADR 0029 — Evaluation cases and datasets

- **Status:** Accepted (2026-12-26), issue #18

## Context

Comparing two prompts, models or skills needs the same work, done under the same rules and judged the same way. The only fixed evaluation was one live task on a tiny repository.

## Decision

- **A case is a folder of plain files** with a `case.json` checked by a schema in `packages/contracts`. Plain files can be read, reviewed and scanned like any other code. The case holds the starting state, the task, visible checks, hidden checks, a reference solution, limits, the expected outcome, and its origin and licence.
- **A published dataset version is fixed by a manifest** of SHA-256 checksums. Any changed, added or missing file is refused when the dataset is loaded, not only when somebody validates it. The dataset's checksum is what results refer to.
- **A case must prove that it measures something.** Its hidden checks fail before the work and pass after it. A second, different solution guards against checks that accept only one implementation.
- **Reviewers are judged without a model.** A planted defect lists the file and the terms a matching finding contains. This can miss a correct finding in unusual words, so results name every defect that was not found, and a person can read the finding. A model as judge would add its own errors to what is being measured.
- **Two splits.** `dev` cases may be used while a change is being worked on. `held-out` cases are for the final decision, and the improvement process sees their results only in aggregate.
- **"Ask" is an outcome of its own.** For contradictory work, the right answer is no change and a clear report. Validation differs: there is no solution, so the hidden checks must hold before any work is done.

## Consequences

- Cases are small and need no packages, because checks run without a network. They say little about work with large dependency trees.
- The hidden files are in the same Git repository as the factory. The runner (ADR 0031) has to keep agents away from them; the format alone does not.
- A checksum shows an accident, not an attack: someone who can write to the repository can write a new manifest. The Git history and the review of a pull request cover that.
