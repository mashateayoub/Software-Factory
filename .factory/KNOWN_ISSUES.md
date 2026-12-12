# Known issues and limitations

1. **Integration limits.** A PR that GitHub reports as conflicting just stays open (the factory does not detect host-side conflicts). Merge conflicts are not resolved by an agent: retry re-implements from the current target (the old branch is archived).
2. **Scheduling limits.** Budgets count reported usage only, and a running execution can overshoot by its own cost. There are no per-provider concurrency limits or task priorities yet.
3. **Verification is advisory to humans.** Refuted findings are dropped from repairs but still shown to the approver; verification quality depends on the verifier model.
4. **Gate E covers secrets only.** Dependency and static-analysis scanners cannot be configured yet: the gate command policy denies `osv-scanner`, `semgrep` and `trivy`, `npm audit` is held for approval, and gate containers have no network for vulnerability data. Gate C commands are configured per project.
5. **Provider cost depends on the CLI's own base prompt.** After ADR 0008 a tiny Claude execution costs about $0.07–0.11 and a Codex execution about 50–80k tokens; most of what remains is the providers' built-in system prompts and repository context.
6. **Codex usage is tokens only** (no USD); cost-based budgets apply to Claude only. Codex usage is `source: reported` tokens.
7. **No cleanup policy** for `var/workspaces` and `var/artifacts`; worktrees are kept for inspection.
8. **Approval expiry** is checked when someone decides, not by a background sweeper.
9. **CLI and API run TypeScript through tsx** (no build artefact); a bundled CLI is needed to install it outside the repo.
10. **CI runs on the local Jenkins, not GitHub Actions.** `Jenkinsfile` runs `ci/run-ci.sh` (containers only: CI image, throwaway PostgreSQL, lint, typecheck, format, tests, audit, gitleaks). Registering the job needs a Jenkins API token and a read-only GitHub token, read by `ci/jenkins-setup.sh` from a private env file. GitHub Actions is manual-only because Actions is limited on the account.
11. ~~Prisma 6 dev-tool advisories (RISKS R4).~~ Fixed: `deepmerge-ts` and `effect` pinned to patched versions; Vitest upgraded to 4 (tinypool/mocker advisories). `npm audit`: 0 vulnerabilities. Prisma 7 remains a later upgrade.
12. **Planning is advisory.** Plans are passed to the implementer, but open questions in a plan do not pause the task for a human, and there is no human plan approval step at autonomy level 1 yet.
13. **Dashboard limits.** The project selector lists every project in the database, including leftovers from test runs made before tests moved to their own schema. The network map uses a simple layered layout (no edge-crossing minimisation), which is fine for tens of tasks.
14. **Isolation limits.** Provider CLIs run on the host (Codex in its own sandbox, Claude Code with its sandbox for shells). Gate containers need Docker; projects created before M7 run gates on the host until switched in Settings.
15. **Docker image size and socket.** The image is ~3 GB (full dependency tree for the tsx/Prisma runtime plus agent CLIs). The API container mounts the Docker socket (root-equivalent on the host) to start gate sandboxes. Real agents inside the container need `compose.agent-sandbox.yml` or a host API.
