# AGENTS.md — instructions for AI agents working on this repository

Read and follow [.factory/constitution.md](.factory/constitution.md) and the policies it links. They take precedence over this file.

- Before changing code, read `.factory/PROJECT_STATE.md`, `.factory/CURRENT_MILESTONE.md` and `.factory/NEXT_ACTIONS.md`.
- Architecture: [docs/architecture/overview.md](docs/architecture/overview.md); decisions: [docs/adr/](docs/adr/).
- Verify with: `npm run lint && npm run typecheck && npm test`. Never claim checks passed without running them.
- Spawn subprocesses only through `runProcess` from `@factory/provider-sdk`.
- Keep domain logic pure (`packages/domain`), validate external input with `@factory/contracts`.
- Record decisions in `.factory/DECISIONS.md`, problems in `.factory/KNOWN_ISSUES.md`, and update `.factory/PROJECT_STATE.md` when a milestone item changes.

## Review guidelines

Report only real problems that this pull request adds or makes worse, and that its author would fix before merging:

- wrong behaviour, a crash, lost or corrupted data, a race that can happen in normal use;
- a security hole, a leaked credential, or a check, limit or approval that can be bypassed;
- a broken migration, API contract or upgrade for existing users;
- a claim of success (a ticked criterion, a passing gate) that the code does not support.

Each finding names the concrete input or state that triggers it and what goes wrong. If you cannot name one, do not report it.

Do not report typos, wording, style, naming, formatting, missing comments, optional refactorings, extra tests for code that works, or theoretical cases that need an unlikely combination of events. Report the same cause once. Finding nothing is a good review.
