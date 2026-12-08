# Review Policy

- Every implementation gets an independent review execution, on a different provider when available.
- The reviewer receives: approved task spec, acceptance criteria, git diff, deterministic test evidence. It does **not** receive the author's self-assessment.
- Reviewer output must validate against `ReviewResultSchema` (verdict, findings with severity/category/file/evidence/recommendation).
- Reviewers run read-only (Codex `--sandbox read-only`; Claude Code with read-only tools).
- Findings of severity `critical`/`high`/`medium` require rework; `low`/`info` are recorded.
- Maximum 3 review-and-repair cycles, then escalate (task → BLOCKED with an escalation record).
- An agent can never mark its own finding as an accepted exception; only an authorized human approver can.
