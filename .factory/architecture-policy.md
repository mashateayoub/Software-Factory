# Architecture Policy

- Modular monolith + isolated execution (subprocess workers in worktrees). No microservices until justified by an ADR.
- Control plane (API, orchestrator, store, policies, approvals) is authoritative; execution plane (provider CLIs, gate commands) is untrusted.
- Dependency direction: apps → orchestration → (domain, contracts, provider-sdk, policy-engine, workspace-manager, quality-gates); domain → contracts only.
- Every significant decision is an ADR in `docs/adr/`.
