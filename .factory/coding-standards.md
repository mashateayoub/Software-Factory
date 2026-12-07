# Coding Standards

- TypeScript strict mode (`noUncheckedIndexedAccess`), ESM, Node >= 20.11.
- Runtime validation at every trust boundary with Zod schemas from `@factory/contracts`.
- Domain logic (`@factory/domain`) is pure: no I/O, no framework imports.
- Subprocesses only through `@factory/provider-sdk` `runProcess` (argv arrays, never a shell). Importing `child_process` directly is a lint error.
- Ports-and-adapters: orchestration depends on interfaces (`FactoryStore`, `AgentProvider`), not on Prisma or a provider.
- No speculative abstractions; a package exists only if it holds working code.
- Errors are normalized to `FactoryError` codes; never swallow errors silently.
- Prettier formatting, ESLint (`npm run lint`) clean, `npm run typecheck` clean.
