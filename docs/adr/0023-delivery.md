# ADR 0023 — Pipelines, releases and staging deployments

- **Status:** Accepted (2026-12-13)

## Context

Work ended at the merge. Projects had no pipeline of their own, pull-request mode ignored the checks on the host, and nothing turned merged work into a version that could be tried and taken back.

## Decision

- **Changes written by the factory are changes like any other.** A pipeline is generated from the project's gates and arrives as a task: gates, independent review, approval, merge. Protected paths are allowed because a program wrote the file. It cannot be repaired by an agent: if it is blocked, a person decides.
- **Generated pipelines** (GitHub Actions, Jenkins) run the same commands in the same image as the gates, with actions pinned by commit, read-only permission and no secret.
- **Required checks on a pull request count.** A task does not complete while one is missing, running or failing. A failed one is repaired once automatically, with its log, on the same pull request; the new commit needs a new approval.
- **A release is a commit, its artifacts and its evidence.** The version and the changelog are computed from what was merged. The gates run again, the build runs in the gate container, and a CycloneDX bill of materials is made from the lockfiles. Missing evidence is listed as missing. Failed or missing required evidence blocks the approval. The architecture rules apply to what changed since the last release, so a commit made outside the factory is held to them; a first release only names what breaks them. A gate command that changes the source fails the release, and the build starts from the commit.
- **Publishing is reserved first.** An approved release is `PUBLISHING` before its tag exists, and can then no longer be edited or rejected. When the tag did not reach the remote, it is removed and the release waits for approval again. When that is not known, or the factory stopped in between, approving again finishes it.
- **Approval is bound to checksums.** The commit and artifacts are tagged with an annotated tag that names them. A changed artifact invalidates the release and every later deployment.
- **Staging uses Docker Compose**, on this machine or through a Docker context. Gate G checks artifacts, configuration, health check, migrations and rollback before anyone is asked. Nothing is deployed without an approval for that release and environment.
- **Unhealthy means back.** If the health address does not answer twice in a row in time, the previous release is deployed again; a first deployment is stopped. One deployment per environment runs at a time, enforced by the database. An interrupted one starts again.
- **The folder a release runs from is made once.** A restart, a redeployment and going back use it as it is, with what the application saved there; it is refused when its Compose or `.env` file was changed. The next release has a folder of its own, so gate G refuses a service that keeps its files in a relative path the repository does not have: data belongs in a named volume.
- **Production does not exist here.** Environment names that look like production are refused.

## Consequences

- Deploying an older release does not undo a database migration. Destructive ones are named in the release and in gate G.
- The env file of an environment is passed to Docker by path; the factory never opens it. Its logs are redacted before they are stored.
- A Docker context gives the factory control of that host. Use one meant for staging.
- Jenkinsfiles are checked by tests of their text, not by a Jenkins server. GitHub workflows were checked with actionlint.
