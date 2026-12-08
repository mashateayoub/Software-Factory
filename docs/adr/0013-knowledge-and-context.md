# ADR 0013 — Project knowledge and context assembly

- **Status:** Accepted (2026-12-08)

## Context

Agents started every execution knowing only the task and the repository. Project conventions, decisions and lessons from earlier outcomes were lost between tasks. The master prompt asks for a Knowledge and Memory Service, a Context Engineering Engine, reusable skills, and learning from previous outcomes, "pgvector when justified". Context given to agents is also a prompt-injection surface: anything an agent wrote must not feed back into future prompts unreviewed.

## Decision

- **One knowledge model per project:** `convention`, `decision`, `skill` and `lesson` entries.
  - Each entry has optional file-scope globs (`appliesTo`), roles and task kinds.
  - Status is `active`, `proposed` or `archived`, and the source is `human` or `factory`. Only `active` entries reach agents.
- **Learning from outcomes:**
  - When a task completes, every finding that drove a repair (survived verification, or critical) becomes a **proposed** lesson scoped to its file, with provenance (task, review, finding). Lessons are deduplicated by title.
  - A human must approve a proposed lesson before agents receive it. Approval and every other change are audited with the actor.
- **Deterministic context assembly per execution:**
  - **Eligibility:** active entries whose roles, kinds and scope match. Scope uses the exact glob-overlap check from ADR 0009.
  - **Ranking:** a kind weight (decision > convention = skill > lesson), +3 for a specific scope match, and a bonus for terms shared with the task.
  - **History:** summaries of recently completed tasks with overlapping scope, given a quarter of the budget.
  - **Budget:** everything is packed into a 12,000-character budget.
  - **Trust:** knowledge is passed as trusted (human-written or human-approved); history is passed as untrusted data.
  - **Per mode:** reviewers receive the same knowledge so they can judge against it; verification receives none.
- **Traceability:** each execution stores a context manifest (what it was given and why). The dashboard shows it per task, and `GET /tasks/:id/context` previews it.
- **No vector search yet.** Matching by scope, role, kind and terms is explainable and sufficient at the current scale. pgvector stays an option once knowledge bases are large enough that term matching misses relevant entries.

## Consequences

- Agents follow team conventions and decisions without them being pasted into every task.
- The knowledge base grows from real outcomes, but only through human review.
- Context size is bounded and every inclusion is explainable.
- Term matching can miss semantically related entries with different wording; scoping entries by file glob mitigates this.
