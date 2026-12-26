# Known issues and limitations

1. **Integration limits.** A PR that GitHub reports as conflicting just stays open (the factory does not detect host-side conflicts). Merge conflicts are not resolved by an agent: retry re-implements from the current target (the old branch is archived).
2. **Scheduling limits.** Budgets count reported usage only, and a running execution can overshoot by its own cost. There are no per-provider concurrency limits or task priorities yet.
3. **Verification is advisory to humans.** Refuted findings are dropped from repairs but still shown to the approver; verification quality depends on the verifier model.
4. **Gate E limits.** Secrets are always scanned. Dependency, code and infrastructure scans are off until a project turns them on (ADR 0018, 0021). High and critical work in projects created since 2026-12-13 does not start without them.
5. **Provider cost depends on the CLI's own base prompt.** After ADR 0008 a tiny Claude execution costs about $0.07–0.11 and a Codex execution about 50–80k tokens; most of what remains is the providers' built-in system prompts and repository context.
6. **Codex usage is tokens only** (no USD); cost-based budgets apply to Claude only. Codex usage is `source: reported` tokens.
7. **Cleanup is started by a person** (`factory cleanup`): nothing is removed on a schedule.
8. ~~Approval expiry only on decision.~~ Fixed: the API expires old approvals every five minutes.
9. **The API runs TypeScript through tsx.** The command-line client is bundled (`npm run cli:pack`).
10. **CI runs on the local Jenkins, not GitHub Actions.** `Jenkinsfile` runs `ci/run-ci.sh` (containers only: CI image, throwaway PostgreSQL, lint, typecheck, format, tests, audit, gitleaks). Registering the job needs a Jenkins API token and a read-only GitHub token, read by `ci/jenkins-setup.sh` from a private env file. GitHub Actions is manual-only because Actions is limited on the account.
11. ~~Prisma 6 dev-tool advisories (RISKS R4).~~ Fixed: `deepmerge-ts` and `effect` pinned to patched versions; Vitest upgraded to 4 (tinypool/mocker advisories). `npm audit`: 0 vulnerabilities. Prisma 7 remains a later upgrade.
12. **Planning is advisory.** Plans are passed to the implementer, but open questions in a plan do not pause the task for a human, and there is no human plan approval step at autonomy level 1 yet.
13. **Dashboard limits.** The network map uses a simple layered layout, which is fine for tens of tasks. Old projects can be archived.
14. **Isolation limits.** Agent CLIs run on the host by default, in their own sandboxes. A container for each execution is available (ADR 0026) and was run signed in with Codex; Claude Code ran there only against a scripted model. Projects created before M7 run gates on the host until switched in Settings.
15. **Docker image size and socket.** The image is ~3 GB (full dependency tree for the tsx/Prisma runtime plus agent CLIs). The API container mounts the Docker socket (root-equivalent on the host) to start gate sandboxes. Real agents inside the container need `compose.agent-sandbox.yml` or a host API.
16. **Policy for new projects is strict.** High risk needs an integration test command and two scanners set to block. A project without them cannot run such work; the message says what is missing.
17. **Prompts changed on 2026-12-13.** Agents now also get code context, and product managers name sources. Quality and cost of this have not been measured with live providers.
18. **Found while building the reference application (#82), open:** a rate limit fails a task instead of pausing it (#160); reviews may not converge (#161); gates cannot start a service such as PostgreSQL (#162); findings in base images block a project that cannot fix them (#163); pull-request mode never tests the merged result (#164); owner decisions given for a specification do not reach its tasks (#165); the planning mode of tasks from a specification cannot be chosen (#166).
19. **Symbols, architecture rules and code context** know TypeScript and JavaScript only.
