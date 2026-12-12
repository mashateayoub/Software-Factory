# ADR 0017 — Reviews block on realistic defects and see their own history

- **Status:** Accepted (2026-12-12)

## Context

In the live SPEC-002 run, one small task (`addTaggedNote`) took three runs, eleven reviews and 32 of the specification's 42 agent executions. The gates passed throughout. Each review blocked on a true but contrived input, such as an array proxy that lies about its length; each repair was followed by another variation. The same slow de-duplication was rated low in one review and medium in later ones. Verification could not help: it checks whether a finding is true, not whether it matters. Reviewers were told nothing about what blocks, and every review started without knowing about the earlier ones.

When the task finally passed, its history said "independent review approved", although the reviewer's verdict was `changes_required` with one low finding open.

## Decision

- **A severity rule in the review prompt** (`REVIEW_RUBRIC`). Critical, high and medium are for defects a realistic caller would hit, that break an acceptance criterion under such use, or that are security problems. Contrived inputs are low. Security findings are never downgraded for being unlikely.
- **Earlier reviews are given to the reviewer**, from every run of the task, as untrusted data, newest first, up to 20,000 characters (the newest review is always included). The reviewer checks that earlier findings are fixed, rates the same problem consistently or says why not, and still reviews the whole diff. The verifier does not get this history: it judges each finding on the evidence alone.
- **The outcome is described by what is still open.** The approval's evidence and justification, the transition to APPROVAL_PENDING and the dashboard say, for example, "no blocking findings; 1 low open". "Approved" appears only when the reviewer approved with no findings.

Which severities block is unchanged (critical, high, medium), and so are verification, the repair limit and the human approval.

## Consequences

- Reviews are deliberately less strict about unusual inputs. Those findings are still recorded and shown to the approver. A task that needs such inputs handled must say so in its acceptance criteria.
- The rule is an instruction to a model, not an enforced check. A reviewer can still over-rate a finding; the repair limit and escalation remain the backstop.
- Seeing earlier reviews can anchor a reviewer. The prompt says they may be wrong or incomplete, and the implementer's self-assessment is still never shared.
