# AGENTS.md — instructions for AI agents working on this repository

Read and follow [.factory/constitution.md](.factory/constitution.md) and the policies it links. They take precedence over this file.

- Before changing code, read `.factory/PROJECT_STATE.md`, `.factory/CURRENT_MILESTONE.md` and `.factory/NEXT_ACTIONS.md`.
- Architecture: [docs/architecture/overview.md](docs/architecture/overview.md); decisions: [docs/adr/](docs/adr/).
- Verify with: `npm run lint && npm run typecheck && npm test`. Never claim checks passed without running them.
- Spawn subprocesses only through `runProcess` from `@factory/provider-sdk`.
- Keep domain logic pure (`packages/domain`), validate external input with `@factory/contracts`.
- Record decisions in `.factory/DECISIONS.md`, problems in `.factory/KNOWN_ISSUES.md`, and update `.factory/PROJECT_STATE.md` when a milestone item changes.
