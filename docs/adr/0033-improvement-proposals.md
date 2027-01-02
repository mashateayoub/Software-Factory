# ADR 0033: Improvement proposals

Status: accepted (2027-01-01)

## Context

The factory reports recurring problems (ADR 0030, #24). A change meant to fix one has to be reviewable, tied to its evidence and to a prediction, and must not affect work before it is judged.

## Decision

- What can be changed is what is already versioned text: prompt templates, and three rules that became templates (`rule.context`, `rule.planning`, `rule.routing`), each with a strict schema. Their shipped values are the behaviour from before.
- A proposal holds its candidate text itself. Nothing writes it into the prompt store before promotion, so a run cannot load it.
- States: draft, experiment, evaluated, approved or rejected, promoted, rolled back. The moves are a table in code; each is audited and only one of two concurrent moves wins.
- A proposal leaves draft only with a hypothesis, a metric, how much it should move, and a way back. Only a draft can be edited.
- A rejected change is recognised by its target and checksum.
- A person writes proposals, or one agent drafts one for a pattern, read-only in an empty folder; its author is `agent:<provider>`.

## Consequences

- Code cannot be proposed: a change to behaviour outside these templates is an ordinary task and pull request.
- A routing rule only reorders providers the installation already allows. A planning rule cannot go below what an enforced risk policy needs.
