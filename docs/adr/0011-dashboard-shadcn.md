# ADR 0011 — Dashboard visual design: shadcn/ui

- **Status:** Accepted (2026-12-07). Supersedes the visual-design part of ADR 0010; its stack and serving decisions stand.

## Context

The first dashboard used a bespoke "Signal Box" look: industrial display type, a railway-line metaphor, amber lamps, grain texture and a press-and-hold approval lever. The user found it unprofessional and asked for a minimal, clean interface built with shadcn/ui.

## Decision

- **Components:** shadcn/ui (new-york style, neutral base colour) on Tailwind CSS v4 and Radix primitives, Geist and Geist Mono fonts bundled locally. Light and dark themes, defaulting to the system setting.
- **Layout:**
  - a top bar: project switcher, Board / Dependencies tabs, budget usage, live status, New task and an overflow menu (import, settings, theme);
  - a board with six columns (Backlog, In progress, In review, Approval, Done, Needs attention);
  - a right sidebar with Approvals and Activity;
  - a non-modal task sheet with Overview, Changes, Executions and Review tabs.
- **Colour:** status colour appears only as small dots and badges (live, attention, clear, stopped).
- **Approvals:** a standard confirmation dialog replaces the hold lever. It shows the commit and branch the approval binds to and offers "merge after approval". Approving remains a deliberate two-step action. Rejection requires a reason.

## Consequences

- The UI follows familiar conventions and stays consistent as screens are added.
- The bundle is larger (~165 kB gzipped) because of Radix and Tailwind; acceptable for a local operator console.
- End-to-end tests check the governance rule: opening and cancelling the confirmation approves nothing.
