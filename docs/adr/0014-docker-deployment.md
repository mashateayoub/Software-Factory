# ADR 0014 — Docker deployment

- **Status:** Accepted (2026-12-08)

## Context

The stack ran on the host apart from PostgreSQL. A containerised deployment has to:

- start gate sandboxes through Docker while itself running in a container;
- operate on repositories by their host paths;
- run agent CLIs with the user's existing logins;
- keep the agents' own sandboxes working, or fail safely where they cannot.

Probes showed that bubblewrap is installed inside the container but cannot create namespaces under Docker's default profiles. As a result, `codex sandbox` fails there, and the factory's previous Claude sandbox detection (`bwrap --version`) gave a false positive.

## Decision

- **One image** (API, worker, dashboard, CLI) with pinned Codex 0.174.0, Claude Code 2.1.339 and gh 2.63.2. It runs as a non-root user, has a healthcheck and is built from a multi-stage Dockerfile.
- **Compose:** `db`, a one-shot `migrate`, `api`, and a `cli` tools profile.
- **Gate sandboxes via the host Docker socket.** Worktrees, the data directory and repositories are mounted at identical paths.
- **Logins in an override file** (`compose.providers.yml`): bind-mounted, never copied into the image.
- **Health checks tell the truth about sandboxes.** Claude's sandbox is detected by creating one; without it, implementers get no shell. Codex's health check runs `codex sandbox -- true`, and Codex is unavailable when that fails, so routing never sends it work that would fail.
- **Relaxing the container profiles is opt-in** (`compose.agent-sandbox.yml`, with the trade-off documented). Running the API on the host stays the recommended setup for real agent work.

## Consequences

- `docker compose up -d --build` gives a working factory for mock work and for Claude (without a shell). The full agent experience needs the opt-in override or a host API.
- The Docker socket makes the API container root-equivalent on the host; documented in docs/deployment/docker.md.
- The image is large (~3 GB: full dependency tree for the tsx/Prisma runtime plus agent CLIs). Pruning development dependencies needs a compiled build and is a follow-up.
