# ADR 0001 — Modular monolith on npm workspaces, TypeScript strict

- **Status:** Accepted (2026-12-07)

## Context

The factory must start small and real (master prompt §6, §33), on a host with Node 20 + npm 10. The plan proposed pnpm + Turborepo, but enabling pnpm via corepack modifies the global Node install and was denied in this environment.

## Decision

Use **npm workspaces** (`packages/*`, `apps/*`), one root `tsconfig.json` for type checking, Vitest at the root, `tsx` to run TypeScript directly (packages export `./src/index.ts`; no build step yet). No Turborepo until build times justify it. Packages exist only when they contain working code.

## Consequences

- Zero global installs; reproducible with `npm ci`.
- Single typecheck/test invocation keeps feedback fast.
  − No per-package build artefacts yet; a bundling step is required before shipping the CLI outside the repo (tracked in NEXT_ACTIONS).
  − Migration to pnpm later is mechanical (workspace protocol).
