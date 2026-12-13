# ADR 0022 — Detailed designs, backlog, design review and traceability

- **Status:** Accepted (2026-12-13)

## Context

The architect returned a list of components, decisions and tasks. There was no data model, API contract or threat model; nobody but deterministic rules checked the design; tasks had no level above them; and "is this requirement done, and where?" had no answer in one place.

## Decision

- **The architect returns facts, not documents.** Components and what they use, entities, endpoints, access rules, threats, testing and deployment. The factory generates the diagrams (Mermaid), the OpenAPI description and the Markdown document from them, so they always render and never disagree with the design.
- **Every section is filled in or declared not applicable with a reason.** A small library says so instead of inventing an API.
- **A program checks the facts:** references between components, entities, endpoints and tasks; routes defined twice; path parameters; traces to requirements; every endpoint has a task.
- **User stories sit between requirements and tasks;** epics only when there are several larger goals. Tasks have a relative size with a reason and an uncertainty, never a duration. Progress is computed from task states.
- **A provider that did not write the design reviews it**, for plans of more than three tasks or on request. A blocking finding gets one revision. A revision that breaks the plan is not used, and the findings stay open for the person.
- **A task gets only its own contracts** as trusted context, recorded in the context manifest.
- **Approving a design approves its architecture rules**, which the gates then enforce (ADR 0021).
- **Traceability is derived**, from commits, gate results, reviews and approvals. The implementer says which test checks which criterion; a test that does not exist in the commit is not shown. What is missing is named.

## Consequences

- Designs stored before this are still read, and judged by the rules of their time.
- The architect's output is larger, so that execution costs more. The design review adds one or two executions.
- "Tested" means a test was added or changed with the task, or linked to a criterion. It does not prove that the test is good.
