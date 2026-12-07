# CLAUDE.md

Shared instructions live in [AGENTS.md](AGENTS.md) and [.factory/constitution.md](.factory/constitution.md); follow them.

Claude Code–specific notes:

- The Claude adapter runs `claude -p --output-format stream-json --permission-mode dontAsk --setting-sources "" --strict-mcp-config --tools <allowlist>` with an explicit tool allowlist (ADR 0008). Never add `bypassPermissions` or `--dangerously-skip-permissions`; the policy engine rejects them.
- Live tests (`npm run test:live`) consume quota. Run them only when asked.
