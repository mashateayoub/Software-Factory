# Security

The factory is a privileged engineering platform: it runs AI agents and commands against source repositories. The threat model and controls are in [docs/architecture/security-model.md](docs/architecture/security-model.md) and [.factory/security-policy.md](.factory/security-policy.md).

## Reporting

Report vulnerabilities privately to the repository owner. Do not open public issues for security problems.

## Current limitations (not production-ready)

- The API has no user authentication beyond an optional shared bearer token. It binds to 127.0.0.1 by default; do not expose it to a network.
- Agent isolation relies on provider sandboxes (Codex `--sandbox`, Claude Code permission mode and tool allowlist), git worktrees and a least-privilege environment. Agents are **not** yet run in containers or VMs (Milestone 7).
- See [.factory/KNOWN_ISSUES.md](.factory/KNOWN_ISSUES.md).
