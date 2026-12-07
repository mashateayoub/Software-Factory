# ADR 0003 — PostgreSQL job/lease table before Temporal

- **Status:** Accepted (2026-12-07)

## Context

Durable orchestration is required (§15) but Temporal adds a server, workers and operational load before the core loop is proven. §6 allows a PostgreSQL queue for the MVP if migration remains possible.

## Decision

A `Job` table with `status`, `runAfter`, `leaseOwner`, `leaseExpiresAt`, `attempts` and a unique `idempotencyKey`. Workers claim jobs via `SELECT ... FOR UPDATE SKIP LOCKED`, heartbeat by extending the lease, and expired leases are reclaimable. The `runTask` workflow is a sequence of named, idempotent **steps**; each completed step is checkpointed (`WorkflowStep` rows keyed by task + step + cycle), so a restart resumes after the last completed step.

## Consequences

- One datastore, transactional state + queue.
- Step/activity boundaries map 1:1 to Temporal activities for a later migration.
  − Throughput is bounded by Postgres; fine for tens of concurrent executions.
