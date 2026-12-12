# ADR 0019 — Versioned prompt templates

- **Status:** Accepted (2026-12-13)

## Context

The text agents are given lived as constants in several files. An execution recorded its model, effort and context, but not which text it was given. Two wordings could not be compared, and after a change nobody could say what an earlier run had been told. Milestone 9 (evaluating and improving the factory) needs both.

## Decision

- **Templates:** what each kind of execution is asked to do, the review rules, and the specification roles' assignments, criteria and charters. They are shipped in `packages/domain/src/prompt-templates.ts` and stored in the database.
- **A version never changes.** PostgreSQL itself refuses to edit or delete one, and allows one active version per template. Only the status changes: candidate, active, retired.
- **The code's text is the active one by default.** Changing a shipped text creates the next version; running older code activates its version again. If a person activated a version that did not come from the repository, a newly shipped text waits as a candidate and does not replace their choice.
- **A run keeps the versions it started with**, stored once per run, including when it is resumed or when another version is activated meanwhile.
- **Every execution records** the template, version and checksum of each text it was given, also in the `agent.execution.started` event.
- **Safety policy is not a template.** The system instructions stay in code and are recorded by checksum only. Sandboxes, file scope, gates and approvals are enforced whatever a template says.
- Values are inserted in one pass, so braces in someone's idea are never expanded. A missing or unknown variable, or a text that does not match its checksum, stops the execution.
- The API, CLI (`factory prompts list|show|diff`) and dashboard are read-only. Activating another version has no interface yet: that belongs to controlled promotion (#27).

## Consequences

- `tests/integration/prompt-golden.test.ts` holds every prompt byte for byte. It was recorded before this change and did not change with it. Editing a shipped text changes it, so the new wording is visible in review.
- Executions from before this change have no recorded versions.
- The overall layout of a prompt (headings, order) is still code in `packages/provider-sdk/src/prompt.ts`.
