# Next actions (highest value first)

1. **Register the Jenkins job (user action).** With a Jenkins API token and a Jenkins credential that can read the GitHub repository: `JENKINS_USER=… JENKINS_API_TOKEN=… JENKINS_GIT_CREDENTIALS_ID=… ci/jenkins-setup.sh`. `ci/run-ci.sh` already passes locally.
2. ~~Reduce provider run cost (R5).~~ Done (ADR 0008).
3. **Findings verification.** Before a repair, ask a QA execution or a deterministic command to reproduce high/critical findings; record verified/unverified on `ReviewFinding`.
4. ~~M4 scheduling.~~ Done (ADR 0009). Follow-ups: per-provider concurrency limits, priority ordering of READY tasks.
5. **Gate E.** Add gitleaks, `npm audit`/OSV-Scanner and Semgrep as allowlisted gate commands with severity thresholds.
6. **M5 dashboard (in progress, ADR 0010).** Remaining: dependency graph view, project settings and task-graph import in the UI, Playwright end-to-end tests.
7. **Workspace and artifact retention policy** plus an approval-expiry sweeper.
8. **Bundle the CLI** (esbuild) so `factory` installs without tsx.

## How to resume

```bash
docker compose up -d db && npx prisma migrate deploy && npm test   # expect 135 passed, 2 skipped
npm run api & ./apps/cli/bin/factory.mjs doctor
```
