# Next actions (highest value first)

1. **Register the Jenkins job (user action).** With a Jenkins API token and a Jenkins credential that can read the GitHub repository: `JENKINS_USER=… JENKINS_API_TOKEN=… JENKINS_GIT_CREDENTIALS_ID=… ci/jenkins-setup.sh`. `ci/run-ci.sh` already passes locally.
2. ~~Reduce provider run cost (R5).~~ Done (ADR 0008).
3. ~~Findings verification.~~ Done (ADR 0012).
4. ~~M4 scheduling.~~ Done (ADR 0009). Follow-ups: per-provider concurrency limits, priority ordering of READY tasks.
5. ~~Gate E.~~ Secret scan done (ADR 0012). Follow-up: dependency (OSV) and Semgrep scans as configurable gate E commands with severity thresholds.
6. ~~M5 dashboard~~ and ~~M6 knowledge and context~~ done (ADR 0010/0011/0013). Next: M8 SDLC agents (idea → specification → decisions → task graph).
7. **Workspace and artifact retention policy** plus an approval-expiry sweeper.
8. **Bundle the CLI** (esbuild) so `factory` installs without tsx.

## How to resume

```bash
docker compose up -d db && npx prisma migrate deploy && npm test   # expect 161 passed, 2 skipped; npm run test:e2e   # 5 passed
npm run api & ./apps/cli/bin/factory.mjs doctor
```
