# ADR 0005 — Explicit task state machine in the domain layer

- **Status:** Accepted (2026-12-07)

## Context

Agents must never change workflow state directly (§15).

## Decision

`@factory/domain` contains `TASK_TRANSITIONS` (a pure table) and `transition(from, to, evidence)` which throws `InvalidTransitionError`. Only the orchestrator calls it; every applied transition is persisted with an `AuditEvent` in the same transaction.

## Consequences

- Transitions are unit-testable and auditable.
  − Adding states requires updating the table and tests (intended).
