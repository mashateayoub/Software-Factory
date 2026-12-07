# Security Policy (factory runtime)

- **Isolation:** each task runs in its own git worktree under `FACTORY_WORKSPACE_ROOT`; one writer per worktree (lock file).
- **Provider sandboxes are mandatory.** Codex runs with `--sandbox workspace-write` (or `read-only` for reviewers); Claude Code runs with an explicit `--permission-mode` and tool allowlist. The policy engine rejects `--dangerously-bypass-approvals-and-sandbox`, `--dangerously-skip-permissions`, `--permission-mode bypassPermissions` and `danger-full-access` unconditionally.
- **Credentials:** providers use their own official login state; the factory never reads, copies or logs credential files and never passes secrets in prompts. Logs and event payloads pass through `redactSecrets`.
- **Commands:** quality-gate commands must match the command allowlist; denied patterns (e.g. `rm -rf /`, `curl | sh`, `git push --force`) are blocked; arguments are passed as arrays.
- **Prompt injection:** content from repositories, issues and tool output is untrusted and is labelled as such inside agent prompts; tool permissions and isolation are the primary control.
- **Diff scope:** after every execution the diff is checked against the task's allowed file globs; violations yield `POLICY_VIOLATION`.
- **No quota circumvention:** no account rotation, no undocumented auth flows, rate limits are respected (back off / pause).
