# Known issues and limitations

1. **Integration limits.** A PR that GitHub reports as conflicting just stays open (the factory does not detect host-side conflicts). Merge conflicts are not resolved by an agent: retry re-implements from the current target (the old branch is archived).
2. **Scheduling limits.** Budgets count reported usage only, and a running execution can overshoot by its own cost. There are no per-provider concurrency limits or task priorities yet.
3. **Review findings are not independently verified** by deterministic reproduction before being returned to the implementer (planned in M3/M7).
4. **Gate E (security scans) and gate C defaults** are not configured automatically; projects declare gate commands explicitly.
5. **Provider cost depends on the CLI's own base prompt.** After ADR 0008 a tiny Claude execution costs about $0.07–0.11 and a Codex execution about 50–80k tokens; most of what remains is the providers' built-in system prompts and repository context.
6. **Codex usage is tokens only** (no USD); cost-based budgets apply to Claude only. Codex usage is `source: reported` tokens.
7. **No cleanup policy** for `var/workspaces` and `var/artifacts`; worktrees are kept for inspection.
8. **Approval expiry** is checked when someone decides, not by a background sweeper.
9. **CLI and API run TypeScript through tsx** (no build artefact); a bundled CLI is needed to install it outside the repo.
10. **CI runs on the local Jenkins, not GitHub Actions.** `Jenkinsfile` runs `ci/run-ci.sh` (containers only: CI image, throwaway PostgreSQL, lint, typecheck, format, tests, audit, gitleaks). Registering the job needs Jenkins credentials and a GitHub credential in Jenkins (`ci/jenkins-setup.sh`). GitHub Actions is manual-only because Actions is limited on the account.
11. **Prisma 6 dev-tool advisories** (RISKS R4).
12. **Planning is advisory.** Plans are passed to the implementer, but open questions in a plan do not pause the task for a human, and there is no human plan approval step at autonomy level 1 yet.
13. **Dashboard scope.** No dependency-graph view or project settings screen yet. The project selector lists every project in the database, including leftovers from test runs made before tests moved to their own schema. The hold-to-approve lever is covered by component tests; there are no browser end-to-end tests yet.
