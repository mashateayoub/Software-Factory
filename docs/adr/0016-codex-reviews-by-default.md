# ADR 0016 — Claude Code implements, Codex reviews by default

- **Status:** Accepted (2026-12-11)

## Context

Routing used one preference order, Codex first. The implementer was the first healthy provider and the reviewer the next different one, so by default Codex implemented and Claude Code reviewed. The specification pipeline used the same order: Codex authored (product manager, architect) and Claude Code critiqued (analyst). The project owner judges Codex to be the stronger reviewer and wants it in the review seat. The two roles also had no independent setting: changing one always changed the other.

## Decision

- **Two orders instead of one.** `providerPreference` stays the implementer order (also the specification author). The new `reviewerPreference` is the reviewer order (also the specification critic, and the alternative `independentCritic` picks). It defaults to `providerPreference`, so a caller that sets only one order behaves as before.
- **New defaults:** implementer `claude-code,codex`, reviewer `codex,claude-code`. Both can be overridden with `FACTORY_IMPLEMENTER_PREFERENCE` and `FACTORY_REVIEWER_PREFERENCE`. An unknown provider, `mock`, or a duplicate stops startup: a typo is never silently ignored.
- **Independence is unchanged.** The reviewer is the first healthy provider in the reviewer order that differs from the implementer. A reviewer list names who is preferred, never who is excluded: the other providers in the implementer order are still tried before a same-provider review or a block (`reviewerOrder`). The specification critic uses the same rule. A same-provider review happens only when no other provider is healthy, and never for high or critical risk (`routeTask`). A task or specification that names its providers explicitly is still routed as requested.
- The role registry's `preferredProviders` (shown by `factory roles`) now matches: authoring roles list Claude Code first, review roles list Codex first.

## Consequences

- With both providers healthy, tasks run as Claude Code → Codex review, and specifications as Claude Code (product manager, architect) → Codex (analyst).
- Finding verification ("never the implementer's provider") is unchanged: it picks a third provider, else the reviewer.
- Specification authoring moves to Claude Code along with implementation. Setting `FACTORY_IMPLEMENTER_PREFERENCE=codex,claude-code` with the default reviewer order makes both roles Codex-first. The reviewer then falls to Claude Code whenever Codex implements, so independence holds.
- The deterministic suite pins its own orders and is unaffected. The live suite already runs both directions.
