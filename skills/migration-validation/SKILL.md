---
id: migration-validation
name: Migration validation
description: Change a database that is in use without losing data or availability
version: 1
triggers:
  roles: ['backend-engineer', 'technical-lead', 'independent-reviewer']
  taskKinds: []
  paths: ['**/migrations/**', '**/alembic/**', '**/db/migrate/**']
inputs: The tables affected, their size, and whether old and new code run together
outputs: A migration that keeps data, works with the previous version of the code, and has a way back
tools: ['read-files', 'edit-files', 'run-commands']
validation:
  - The previous version of the application still works after the migration
  - A destructive statement has a comment that says why it is safe
  - The migration was run on a copy of the old schema with data in it
security: runs-scripts
scripts:
  - { name: destructive-statements, file: check.mjs, runtime: node }
---

1. Never edit a migration that has been applied anywhere. Add a new one.
2. Split a breaking change over releases: add the new column, write both, copy the data, read the new one, and drop the old one in a later release.
3. Add a `not null` column with a default, or fill it first and add the constraint afterwards.
4. On a large table, build indexes with `concurrently` in a migration of its own, and add a constraint as `not valid` before validating it.
5. Copy data in batches that can be repeated.
6. State how to go back. If that loses data, say which.
7. A statement that removes data needs a comment above it: `-- destructive: <why it is safe now>`. The check of this skill refuses it otherwise.
8. Test it on the old schema with realistic rows: duplicates, nulls and very long values.
