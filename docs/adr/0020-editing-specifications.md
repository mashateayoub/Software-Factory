# ADR 0020 — People can edit a specification before approving it

- **Status:** Accepted (2026-12-13)

## Context

A specification could be approved, rejected or run again. SPEC-002 of the notes app contained an acceptance criterion that was known to be wrong; it was approved anyway, because running everything again for one sentence was worse. Its open questions could not be answered either, so the agents' assumptions stood.

## Decision

- **While a specification waits for approval, a person can edit** its requirements, criteria, tasks, dependencies and file scopes, and answer its open questions. The API accepts the whole document; the dashboard covers these fields.
- **The agents' version is never changed.** The edit is stored next to it, and the difference is computed, shown, and written to the audit trail with the person's name.
- **Every save is a new revision, saved by compare-and-set.** The number also grows with every new run and is never reset, so it names exactly one version. An edit based on an older revision is refused, so nobody overwrites a change they have not seen.
- **Approval is bound to a revision.** Once edited, an approval must name the revision. One that was edited in between is refused, also when both happen at the same moment.
- **The plan is validated on every save.** A broken plan is kept as work in progress and cannot be approved.
- **Corrections reach the agents.** A task repeats only the statement of its requirements, so tasks also get, in full, any requirement a person corrected that they implement, marked as taking precedence, and every answered question.
- **The analyst can check an edit on request.** The check runs on a provider that did not write the original, applies to that revision only, and is optional: the person decides.

## Consequences

- An edit belongs to one run. Running the specification again starts from the idea and the feedback, without the edits; the dashboard says so.
- The architecture is not redone after an edit. If a change invalidates the design, rejecting with feedback is the better choice.
- The dashboard cannot add requirements or tasks, or edit decisions; `factory spec export` and `factory spec edit` can.
- After approval nothing can be edited.

## Amendment (2026-12-26): decisions of the owner (#165)

Answers and rerun notes lived only in the run they were given in, and nobody checked whether the requirements followed them.

- **What a person settles is a numbered decision of the specification** (`D-1`, `D-2`, …): each constraint given with the idea, each answer to an open question, and each item of a rerun note. Decisions stay across runs. A decision said again, or an answer changed, after another one gets the next number. Where two disagree, the one with the higher number is right.
- **Every role gets them**, the analyst and the reviewer of the design too.
- **The analyst says which requirement carries each decision.** One that none carries causes the one revision, like a blocking finding, and is shown to the approver if it is still open. The factory checks that the named requirements exist. A decision made after the analysis is shown as not checked.
- **Tasks get the decisions that concern them**: those their requirements carry, and those that belong to no requirement. An acceptance criterion names them, so the reviewer checks them.

Whether a requirement really carries a decision is the analyst's judgment; the factory only checks that the answer is complete.
