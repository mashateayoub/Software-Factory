# ADR 0025 — Project memory: versions, skills, code context and instruction files

- **Status:** Accepted (2026-12-13)

## Context

Knowledge was a list of texts. An edit overwrote the old one, nothing expired, and nobody could say what a past execution had been told. Skills were knowledge entries without a contract. Agents had to find the relevant code themselves.

## Decision

- **Every change of what agents read is a new version**, with author and reason. The manifest of an execution names the version, so its exact text can be shown later. Editing an outdated copy is refused.
- **Expiry is enforced, staleness is only reported.** An expired entry is never given to an agent. Entries whose files are gone or changed a lot, whose review date has come, or that a newer decision may replace are listed with the reason. A person decides.
- **Deleting removes the text of every version.** The id and the title stay, so old manifests can still be read.
- **A skill is a folder with a `SKILL.md`**: a header with its contract (when it applies, inputs, outputs, tools, validation, version) and instructions. Starter skills are in `skills/`; a project keeps its own in `.factory/skills/`, where agents cannot write. A person imports it, with a checksum; the same version can never have two texts.
- **One renderer for all providers.** There is no copy of a skill per provider.
- **Scripts of a skill are checks, run by the factory** in a container without a network, never on the host, also for projects that opted out of the sandbox.
- **Code context is selected by symbol**: what the task names in its files, who uses it (through re-exports and renames), and the tests that cover it. It is read from the baseline commit, is marked as untrusted, takes at most 35% of the context budget, and each item records its reason. No embeddings: nothing has shown a need yet.
- **`AGENTS.md` and `CLAUDE.md` have a managed section**, generated from the same knowledge, delivered as a reviewed task. `CLAUDE.md` refers to `AGENTS.md`. Text outside the markers is never touched.

## Consequences

- Symbols are known for TypeScript and JavaScript. Other languages use paths and file names.
- A contradiction between two texts cannot be detected for certain: the report says "may".
- The title of a deleted entry remains. Do not put anything private in a title.
- A decision that came from a specification also stays in that specification.
- A skill is as trustworthy as the person who imports it: read it first.
