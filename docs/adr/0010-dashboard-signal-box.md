# ADR 0010 — Dashboard: a Vite SPA served by the API ("Signal Box")

- **Status:** Accepted (2026-12-07). Visual design superseded by ADR 0011 (shadcn/ui); stack and serving decisions stand.

## Context

Milestone 5 needs a web dashboard: a task board, a live execution view, a diff viewer and an approval centre. The reference stack names Next.js. The dashboard is a local operator console for an API that already exists (REST, SSE, optional bearer token, bound to 127.0.0.1); it has no SEO needs and no server-side data needs of its own.

## Decision

- **Stack:** Vite + React 19 + TanStack Query, with hand-written CSS variables (no Tailwind or component-kit defaults). Fonts are bundled with `@fontsource`, so there are no external requests. The build output (`apps/web/dist`) is served by the API at `/ui`, on the same origin, with an SPA fallback. There is no second server, no CORS and no new auth path; static files are public but every data request goes through the API's token guard.
- **Live data:** `fetch` streaming of `/events` (EventSource cannot send the bearer token) with reconnection and backoff. Events invalidate the affected queries; high-frequency agent events are shown live without refetching.
- **Design, "Signal Box":** the workflow is drawn as a railway line. State groups are stations on a track, tasks are tokens, and stopped work sits on a siding. Lamps carry the only colours: amber = live, brass = needs attention, green = clear, vermilion = stopped. Approvals live in the "Interlocking" panel and need a press-and-hold lever (pointer or keyboard) instead of a click, because approving a merge must be a deliberate act. Typography: Big Shoulders Display (industrial signage) for structure, IBM Plex Sans for reading, IBM Plex Mono for SHAs, logs and diffs.

## Consequences

- One process serves API and UI; `npm run web:build` must run before `/ui` is available (CI builds it).
- Next.js server features (SSR, server actions) are not available; adding them later would mean a separate server.
- The diff comes from git (`GET /tasks/:id/diff`), so it survives worktree cleanup as long as the branch exists.
