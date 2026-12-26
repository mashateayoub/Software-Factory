# ADR 0021 — A quality policy for each project and risk level

- **Status:** Accepted (2026-12-13)

## Context

Every project had a list of gate commands whose exit code decided. A command that ran no test passed. An agent could delete a failing test. Architecture rules existed only as text. A change to payments needed the same checks as a change to a label.

## Decision

- **What tests did is read, not assumed.** Counts come from a report file (JUnit, Vitest, Playwright) or the runner's own summary. A command that executed no test fails. An unreadable report is a visible warning. Coverage of the changed lines is reported without a threshold.
- **Weakened tests need a person.** Tests that a change removes, skips or leaves with fewer assertions are found by comparing the two commits. The gate blocks until a person accepts exactly those tests, with a reason.
- **A test matrix is proposed from the project's files** (TypeScript, JavaScript, Python, Go) and confirmed by a person. A required type without a command is shown to the approver.
- **Architecture rules are checked by a program:** forbidden imports, allowed imports, entry points and import cycles, from the imports of both commits. Only new violations count. The factory checks itself with the same code (`.factory/architecture-rules.json`).
- **Each risk level has a minimum.** High needs an integration test command and the dependency and code scans set to block. Critical also needs an operational plan with a rollback, approved by a person. A project can add to the minimum; nothing it can express removes from it. The check happens before any agent runs.
- **Infrastructure is scanned** like dependencies and code (ADR 0018), with Trivy. Compose files, which Trivy does not read, are checked by the factory. Images a change starts to use are read from their registry, never run. A project can also have its own images built and scanned (ADR 0018, amendment).
- **The audit trail is append-only in the database itself**, by trigger.
- New projects enforce the risk policy. Projects from before it are only advised, so nothing that worked stops.

## Consequences

- The import rules and the assertion counts cover TypeScript and JavaScript. Python and Go tests are recognised by their definitions.
- A weakened test is matched by name: renaming a test needs acceptance too.
- Trivy's vulnerability database takes about 2 GB of disk.
- Deleting audit events, for example for a privacy request, now needs a deliberate database change.
