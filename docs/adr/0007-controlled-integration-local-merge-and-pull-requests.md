# ADR 0007 — Controlled integration: local merge or pull request

- **Status:** Accepted (2026-12-07)

## Context

At autonomy level 2 the master prompt lets agents implement, test and prepare pull requests, but merging requires human approval (§4). Projects differ: some are local repositories with no code host, others live on GitHub where merging happens in the host's UI under branch protection. Code that reaches the default branch must be exactly what was reviewed and approved, or be re-verified.

## Decision

Each project has an `integration` setting, `local-merge` (default) or `pull-request`. In both modes a granted merge approval bound to the branch head is required. The merge is a separate durable `merge_task` job (`task merge`, or `approvals approve --merge`).

- **local-merge:** fast-forward the default branch to the approved commit when the target has not moved. Otherwise build a `--no-ff` merge commit in a throwaway worktree, re-run the quality gates on it and publish only if they pass. A checked-out target is fast-forwarded in place only when clean; an unchecked-out target is moved with compare-and-swap `update-ref`. Conflicts lead to `MERGE_CONFLICT`; a retry archives the branch and re-implements from the current target.
- **pull-request:** push exactly the approved commit (never forced) and open one PR via the official `gh` CLI, with the user's existing login. The PR is a draft by default, and its body contains factual evidence only. The task stays `MERGING` until a periodic sync (or `task merge`) sees the PR merged (then `MERGED → COMPLETED`) or closed (then `FAILED`). If the merged PR head differs from the approved commit, a `policy.violation` is recorded.
- **pull-request without required checks** (2026-12-26, #164): nothing on the host proves the merged result, so the factory runs the quality gates on the merge commit before the task completes. It skips this when the merged files are exactly the approved ones. When a gate fails, the task fails and its dependents stay blocked; a retry starts from the merged target and opens a new pull request from a new branch name.

## Consequences

- Nothing reaches the default branch without a human approval, and nothing the gates did not see is published locally.
- In pull-request mode the host's branch protection and CI become the last gate; the factory cannot stop a human from merging extra commits, but it detects and audits it.
- No agent resolves merge conflicts yet; conflicted work restarts from the new base (the old branch is kept as `factory/archive/<key>-run<n>`).
- `gh` is a soft dependency: only pull-request projects need it, and `factory doctor` reports it as optional.
