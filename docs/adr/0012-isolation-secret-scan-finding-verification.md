# ADR 0012 — Isolation: sandboxed gates, secret scan, verified findings, sandboxed agent shells

- **Status:** Accepted (2026-12-07)

## Context

Several paths ran untrusted, agent-written code or let unverified claims drive work:

- **Gates on the host:** quality gates (`npm test`, `node --test`) executed agent-written code directly on the host, with full filesystem and network access.
- **No secret check:** nothing checked a change for secrets. Even a later fix would leave a secret in the branch history, which a fast-forward merge or a pushed pull request publishes.
- **Unverified findings:** blocking review findings drove repairs without anyone checking them.
- **Claude's shell:** an allowlisted shell command (for example `node`) could write anywhere and use the network. This was observed in a probe.

## Decision

1. **Gates run in a throwaway container (default for new projects).**
   - The worktree is mounted read-only and copied to a scratch directory.
   - The container runs as a non-root user with all capabilities dropped, `no-new-privileges`, and memory, CPU and pid limits.
   - An optional setup command (for example `npm ci`) runs with network access; the network is then disconnected before any gate command runs.
   - The gate command policy still applies inside the container.
   - If the container cannot start, the gates fail; there is never a fallback to the host. `host` mode is an explicit, audited project setting, and existing projects were migrated to it so their behaviour did not change silently.
2. **Gate E, a built-in secret scan.**
   - gitleaks scans only the lines the change adds, in a network-less container, and keeps only redacted findings mapped to file and line.
   - A finding blocks the task.
   - The commit that introduced the secret is removed from the branch (`reset --mixed`), and its files are kept for the repair. The secret never stays in history.
   - If the scanner cannot run, Gate E is a visible, non-blocking warning.
3. **Independent verification of blocking findings.**
   - A read-only `verify` execution (QA role) answers confirmed, refuted or inconclusive for each finding, with evidence.
   - The verifier is never the implementer's provider. It is a third provider if one is available, otherwise a fresh session of the reviewer's provider.
   - Only findings refuted with evidence are dropped from the repair. Critical findings are never dropped, and failed or unreadable verification keeps everything.
   - Verdicts are stored with the review and shown to the approver.
4. **Claude Code shells are sandboxed.**
   - In implement mode Claude Code's own sandbox is enabled (bubblewrap on Linux, Seatbelt on macOS): writes only in the workspace and temp, no network.
   - Explicit deny rules (git commit, push and reset, network tools, sudo) apply on top of it.
   - Without a sandbox, implementers get no shell at all.
   - Read-only modes do not use the sandbox's auto-allow, because the sandbox permits writes in the workspace.

## Consequences

- Agent-written code no longer executes on the host during validation, and secrets cannot reach the target branch through the factory.
- Gates need Docker and a pulled image; the first run of a project pulls the image.
- A verification execution adds cost to reviews with blocking findings; `verifyFindings: false` turns it off.
- **Remaining gaps:**
  - The provider CLIs themselves are not containerised: Codex relies on its own sandbox and Claude Code on its sandbox and tool allowlist.
  - Sandboxed agent commands can still read files outside the workspace (although they cannot send them anywhere).
