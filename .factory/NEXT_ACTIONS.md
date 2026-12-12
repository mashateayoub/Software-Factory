# Next actions (highest value first)

**Start here:** close the M6–M8 gaps in the order listed in [docs/acceptance/m6-m8.md](../docs/acceptance/m6-m8.md). All remaining work is in GitHub issues: #60 tracks M6–M8, #13 tracks M9 and #33 tracks M10. The numbered list below is older and kept for its follow-ups.

1. ~~Register the Jenkins job.~~ Done: job `software-factory` builds `main`. Kept for reference: Put `JENKINS_USER`, `JENKINS_API_TOKEN`, `GITHUB_USER` and `GITHUB_TOKEN` (fine-grained, read-only Contents on this repository) in `~/.config/software-factory/jenkins.env` (mode 600), then run `ci/jenkins-setup.sh`. It stores the GitHub credential in Jenkins, creates the job for `main` (polled every 5 minutes) and queues a build. Secrets never appear on the command line or in output.
2. ~~Reduce provider run cost (R5).~~ Done (ADR 0008).
3. ~~Findings verification.~~ Done (ADR 0012).
4. ~~M4 scheduling.~~ Done (ADR 0009). Follow-ups: per-provider concurrency limits, priority ordering of READY tasks.
5. ~~Gate E.~~ Secret scan done (ADR 0012). Dependency (OSV) and code (Semgrep) scans done (ADR 0018).
6. ~~M5 dashboard~~, ~~M6 knowledge and context~~ and ~~M8 specification agents~~ done (ADR 0010/0011/0013/0015). M8 follow-ups: independent architecture review on a second provider, editing a specification before approval, a requirement → task → commit traceability view. The live run of the specification pipeline is done (2026-12-11, see PROJECT_STATE).
7. **Workspace and artifact retention policy** plus an approval-expiry sweeper.
8. **Bundle the CLI** (esbuild) so `factory` installs without tsx.

## How to resume

```bash
docker compose up -d db && npx prisma migrate deploy && npm test   # expect 249 passed, 2 skipped; npm run test:e2e   # 6 passed
npm run api & ./apps/cli/bin/factory.mjs doctor
```
