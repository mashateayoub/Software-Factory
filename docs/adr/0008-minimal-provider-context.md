# ADR 0008 — Minimal, explicit provider context

- **Status:** Accepted (2026-12-07)

## Context

Factory executions inherited the operator's personal agent setup. Claude Code loaded user settings (plugins, hooks, a SessionStart hook injecting a large skill document) and every built-in tool definition. Codex loaded `~/.codex/config.toml` (8 MCP servers, 11 plugins, hooks) and listed over 1,376 skills from `~/.agents/skills`. A two-file change cost $0.29–0.43 per Claude execution and about 175k input tokens per Codex execution (RISKS R5). It also meant personal hooks ran inside factory executions, against the "explicit context only" policy.

## Decision

Each adapter passes only documented CLI flags, keeps the subscription login and sends an explicit, minimal context.

- **Claude Code:** `--setting-sources ""` (no settings files, so no user plugins or hooks) and `--tools <base names of the allowlist>` (only the allowed tool definitions are sent), added only when the CLI lists `--tools`. `--bare` stays unused because it disables OAuth.
- **Codex:** `--ignore-user-config`, `-c skills.include_instructions=false` and `--disable <feature>` for apps, browser and computer use, image generation, memories, multi-agent, plugins, remote plugins, goals, hooks, tool suggestions and sleep. A feature is disabled only if `codex features list` reports it. The user's default `model` and `model_reasoning_effort`, the only two keys read from `config.toml`, are passed explicitly so the model does not change silently; `FACTORY_CODEX_MODEL` still overrides.

## Evidence

Probes: one-line prompt, context tokens per turn. Claude (Haiku, same context size as other models): 43,321 → 8,750 implement / 8,166 review. Codex: 33,837 → 14,159.

Live suite (`npm run test:live`, "add multiply + tests", both directions, same outcomes: gates passed, reviews approved, 0 repairs):

| Execution        | Before                 | After                            |
| ---------------- | ---------------------- | -------------------------------- |
| Claude review    | $0.2936                | $0.0681–0.1053 (cache-dependent) |
| Claude implement | $0.4302                | $0.0765–0.1118                   |
| Codex implement  | 175,343 tokens, 40.9 s | 76,926 tokens, 18.2 s            |
| Codex review     | 106,742 tokens         | 46,859 tokens                    |

## Consequences

- Claude is 64–82% cheaper per execution and Codex uses about 56% fewer tokens; runs are faster.
- Personal plugins, hooks, MCP servers and skills no longer reach factory agents (least privilege).
- Repository `CLAUDE.md` / `AGENTS.md` instructions still load; they are part of the project.
- CLI upgrades can rename flags or features: adapters probe `--help` and `features list` and fall back to the previous behaviour when a flag is missing; the adapter tests cover both paths.
