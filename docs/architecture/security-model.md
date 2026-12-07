# Security model (implemented controls)

## Trust boundaries

1. **Control plane (trusted):** API, orchestrator, store, policy engine. It decides every state transition.
2. **Execution plane (untrusted):** provider CLIs and gate commands acting on repository content. Their output is evidence to verify, not truth.
3. **Content (untrusted):** repository files, diffs, test output, review findings. These are passed to agents as fenced "DATA ONLY" blocks.

## Controls

| Threat                                            | Control                                                                                                                                                                                                                    | Where                        |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Agent escapes its workspace                       | One git worktree per task; Codex `--sandbox workspace-write` (reviews `read-only`); Claude `--permission-mode dontAsk` with an explicit tool allowlist, write tools stripped for reviews                                   | adapters, `buildArgv`        |
| Sandbox disabled by configuration                 | `assertProviderArgvSafe` rejects `--dangerously-*`, `bypassPermissions`, `danger-full-access`, `--yolo`, `--full-auto`                                                                                                     | policy-engine                |
| Credential leakage to agents                      | `minimalEnv` allowlist: factory secrets such as `DATABASE_URL` never reach subprocesses; providers read their own login state                                                                                              | provider-sdk                 |
| Credential leakage to logs                        | `redactSecrets` on event artifacts, gate logs and audit payloads                                                                                                                                                           | provider-sdk, orchestration  |
| Shell injection                                   | No shell anywhere; argv arrays only; `child_process` import is a lint error                                                                                                                                                | provider-sdk, ESLint         |
| Malicious gate commands                           | Executable allowlist; denied args (`sudo`, `curl`, `rm`, `--force`, mutating git); dependency changes need approval                                                                                                        | policy-engine                |
| Prompt injection persisting via instruction files | Protected paths (`AGENTS.md`, `CLAUDE.md`, `.factory/`, `.claude/`, `.codex/`, CI, `.env*`) are a policy violation in any diff                                                                                             | policy-engine scope          |
| Repo-supplied hooks and settings in Claude        | `--setting-sources user` (project/local settings ignored), `--strict-mcp-config`                                                                                                                                           | claude adapter               |
| Agent modifies code outside its task              | Diff is checked against `allowedPaths`; violations are reset and the task moves to `POLICY_VIOLATION`                                                                                                                      | orchestrator                 |
| Agent self-approval                               | Reviewer is a separate read-only execution (different provider when available; required for high/critical risk) that never sees the author's self-assessment; blocking findings override a reviewer's "approved" verdict   | orchestrator, router         |
| Approval reuse after change                       | Approval bound to branch and head SHA; a mismatch expires it, and a merge is refused if the branch moved after approval                                                                                                    | FactoryService, TaskMerge    |
| Pushed code differing from the approval           | PR mode pushes exactly the approved commit (never forced); if the merged PR head differs, a `policy.violation` is audited                                                                                                  | TaskMerge                    |
| Code-host credentials                             | `git push` and `gh` use the user's existing login; only `SSH_AUTH_SOCK`, `GH_TOKEN`, `GITHUB_TOKEN`, `GH_HOST`, `GIT_SSH_COMMAND` pass through to those two processes (never to agents); prompts disabled; output redacted | workspace-manager            |
| Unreviewed code reaching the target branch        | Merge requires a granted approval; if the target moved, the merge commit is built in a throwaway worktree and gates re-run before publishing; the ref moves by compare-and-swap; a dirty human checkout is never touched   | TaskMerge, workspace-manager |
| Agents changing workflow state                    | Only the orchestrator transitions state, via the domain table, atomically with an audit event                                                                                                                              | domain, store                |
| Path traversal                                    | Project and task keys validated as single path segments; mock edits confined to the workspace                                                                                                                              | workspace-manager            |
| API exposure                                      | Binds 127.0.0.1; optional bearer token with constant-time compare; errors never leak stack traces                                                                                                                          | apps/api                     |

## Known gaps

No container or VM isolation for agent processes, no per-user authentication or RBAC, no network egress policy beyond provider sandbox defaults, no SAST/SCA gate (gate E) yet. Tracked in [KNOWN_ISSUES](../../.factory/KNOWN_ISSUES.md).
