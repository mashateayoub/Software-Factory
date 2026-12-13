---
id: postgresql-schema
name: PostgreSQL schema
description: Design tables, constraints and indexes for PostgreSQL
version: 1
triggers:
  roles: ['backend-engineer', 'technical-lead', 'independent-reviewer']
  taskKinds: []
  paths: ['**/*.sql', '**/schema.prisma', '**/migrations/**']
inputs: The entities, how they are read, and how many rows are expected
outputs: A schema that refuses invalid data and serves the known queries
tools: ['read-files', 'edit-files', 'run-commands']
validation:
  - Every rule the database can enforce is a constraint
  - Every foreign key used to find rows has an index
  - No query of the change scans a large table without a reason
security: instructions-only
---

1. Give every table a primary key. Prefer `bigint generated always as identity`, or `uuid` when ids leave the system.
2. Use `text` with a check for limits, `timestamptz` for moments, `numeric` for money. Avoid `timestamp` without zone and `float` for amounts.
3. Make columns `not null` unless the absence has a meaning you can state.
4. Let the database hold the rules: foreign keys with a chosen `on delete`, `unique` for natural keys, `check` for ranges and states.
5. PostgreSQL does not index foreign keys by itself. Add an index for each one that is joined or filtered on.
6. Add other indexes for real queries: equality columns first, then the range or sort column. A partial index fits a small active subset.
7. Use `jsonb` for data the database does not need to understand, never to avoid designing a relation.
8. Think about two writers at once. Use a unique constraint, `select … for update` or a compare-and-set `update … where state = …`, not a check in the application alone.
