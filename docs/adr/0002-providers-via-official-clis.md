# ADR 0002 — Integrate Codex and Claude Code through their official CLIs

- **Status:** Accepted (2026-12-07)

## Context

Inspected: `codex-cli 0.174.0` (ChatGPT login) and `claude 2.1.337` (claude.ai subscription login). The SDKs (Claude Agent SDK, OpenAI APIs) need API-key billing, which is not interchangeable with subscription authentication (§9). Both CLIs offer documented non-interactive modes with JSONL streaming and JSON-schema constrained output:

- `codex exec --json -s <sandbox> -C <dir> --output-schema <file> -o <file> --ephemeral`
- `claude -p --output-format stream-json --verbose --json-schema <schema> --permission-mode <mode> --allowedTools ... --max-budget-usd <n>`

## Decision

Each adapter spawns the official CLI via `runProcess` (execa, argv array, no shell), parses JSONL into normalized `AgentExecutionEvent`s, and extracts the final structured result. Capabilities are discovered from `--version`/`--help`; health from `codex login status` / `claude auth status` (only booleans/method names are kept). Sandbox/permission flags are always explicit; bypass flags are forbidden by the policy engine.

## Consequences

- Uses the user's legitimate authentication without touching credential files.
- Same normalized contract for both; easy to add an SDK-based adapter later behind the same interface.
  − CLI JSON event formats may change between versions → parsers are tolerant (unknown events become `log` events) and covered by fixture tests; versions are recorded per execution.
