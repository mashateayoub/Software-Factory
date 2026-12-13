# ADR 0024 — Looking after existing software, and starting from what is there

- **Status:** Accepted (2026-12-13)

## Context

The factory was built around new features from a typed idea. Most work is on software that exists: bugs, updates, security patches, incidents. And most starting points are documents, issues and repositories.

## Decision

- **A maintenance workflow prepares an ordinary task.** Gates, independent review, approval and merge are the same as for a feature. A workflow adds what has to be proven, and its id and version are recorded on the task.
- **Promises about the old code are tested on the old code.** The tests of a change run in a temporary checkout of the baseline, in the same sandbox as the gates. For a bug fix they must fail there; for a refactoring they must pass. No agent statement can replace this.
- **A security patch starts from a finding the scanner reports now**, and the scanner has to agree that it is gone. When the change puts something out of the scanner's reach (an image named by a build argument, or beyond the 25 of one scan), that is not proof, and the gate fails as "could not check".
- **The factory writes dependency updates itself.** npm resolves versions in a container that sees only manifests and runs no package code. One update at a time. If the tests break, the task fails and is never offered for approval. Release notes reach the reviewer as untrusted text.
- **Text from outside is data.** Documents, issues and logs are stored with origin and checksum, with credentials removed, and reach agents marked as untrusted. Permissions, scope and approvals do not depend on them. Each requirement names its sources.
- **Onboarding reads git objects only.** Nothing is checked out, run or written. Proposed commands are shown as not run, with a setup command that installs what they need (npm, pnpm, yarn 1, pip, Go). When none can be proposed, the report asks for one.
- **A new repository must pass its own gates before it becomes a project.** Otherwise everything created is removed. The project and its audit event are saved together; when the database cannot say whether they were, the repository stays.

## Consequences

- Updates support npm with a `package-lock.json`. Private registries are not supported, because `.npmrc` can hold a token and is never read.
- Package names are sent to registry.npmjs.org and api.osv.dev, and release notes are read from api.github.com, when a person asks for an update or a scan.
- A bug whose test cannot be named in the output of the runner gives a warning to the approver, not a proof.
- A project without a test command cannot use these workflows, except for incident reports.
