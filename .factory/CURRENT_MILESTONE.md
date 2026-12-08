# Current milestone

**Completed:**

- **M0–M5:** foundation, dual-provider execution, isolated execution with independent review, the autonomous loop (merge, pull requests, planning), multi-task scheduling, and the dashboard (ADR 0010/0011).
- **M7, security and isolation (ADR 0012), done ahead of M6:**
  1. Quality gates in a throwaway container: read-only source, no network after an optional setup step, non-root, capabilities dropped, resource limits, no host fallback.
  2. Gate E: a secret scan of what the change adds; the offending commit is removed from branch history before the repair.
  3. Independent verification of blocking review findings (never by the implementer's provider; critical findings never dropped).
  4. Claude Code implementer shells in Claude Code's sandbox; no shell without one.

**Remaining isolation gaps:** the provider CLIs themselves are not containerised, and sandboxed agent commands can read (but not exfiltrate) files outside the workspace.

**Next milestone:** M6, knowledge and context: project memory, reusable skills, and assembling the right context for each execution.
