# ADR 0004 — Zod contracts are the single source of truth

- **Status:** Accepted (2026-12-07)

## Context

The same shapes cross the API, CLI, providers (structured output schemas), store and tests.

## Decision

`@factory/contracts` (Zod 4) defines requests, events, results, review results, task state, errors. JSON Schemas handed to providers (`--output-schema`, `--json-schema`) are generated with `z.toJSONSchema`. OpenAPI for the API is generated from the same schemas. Prisma models mirror them; JSON columns are parsed through the schemas when read.

## Consequences

- One change point; provider output is validated with the exact schema the provider was given.
  − Prisma types and Zod types are kept in sync manually (mapping functions in `@factory/db`).
