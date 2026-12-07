# Contributing

1. Read [AGENTS.md](AGENTS.md) and the [constitution](.factory/constitution.md).
2. Set up: `cp .env.example .env && npm ci && docker compose up -d db && npx prisma migrate deploy`.
3. Make a focused change with tests. Domain and policy changes need unit tests; workflow changes need an integration test in `tests/integration/`.
4. Run `npm run lint && npm run typecheck && npm run format:check && npm test`.
5. Significant decisions need an ADR in `docs/adr/`. Update `.factory/PROJECT_STATE.md` and `.factory/NEXT_ACTIONS.md`.
6. Schema changes: edit `prisma/schema.prisma`, then run `npx prisma migrate dev --name <change>` and commit the migration.
