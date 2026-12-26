# ADR 0018 — Dependency and code scans run by the factory

- **Status:** Accepted (2026-12-12), amended 2026-12-26 (#163)

## Context

Gate E scanned changes for secrets only. The documentation said other scanners could be configured as gate E commands. They could not: the command policy refuses `osv-scanner`, `semgrep` and `trivy`, holds `npm audit` for approval, and gate containers have no network to fetch vulnerability data. Allowing those commands would not have been enough. A project command runs inside the code under test, so a change could alter what it scans or how, and it would also report every problem the project already had.

## Decision

- **The factory runs the scanners itself**, like gitleaks: OSV-Scanner for dependencies and Semgrep for source code, as pinned images (`FACTORY_OSV_IMAGE`, `FACTORY_SEMGREP_IMAGE`). The command policy for project commands is unchanged.
- **Per project and per scanner:** `off`, `warn` or `block`, with a minimum severity. Both are **off by default**, because the dependency scan sends package names and versions to `api.osv.dev`. Turning it on is a decision for the project owner.
- **Only what the change introduces counts.** The baseline and the result are scanned together and compared. Vulnerabilities match by package and any shared advisory id. Code findings match by rule and code text, so moving code or renaming a file is not a new problem.
- **Scanners read committed files from a scratch directory**, never the worktree, and never follow symlinks. Containers are unprivileged, read-only, without capabilities, and limited in memory and processes.
- **Source code is never in a container that has a network.** The dependency scanner has a network and sees lockfiles only. Semgrep sees the code and has no network; the factory downloads the rule pack separately and keeps it for a day.
- **A change cannot hide from the scan.** `.semgrepignore`, `nosemgrep` comments and `osv-scanner.toml` in the repository are ignored.
- **A scan that did not happen is never clean.** In warn mode it is a warning. In block mode it raises `GATE_UNAVAILABLE`: the job retries from that step, and the task fails if it keeps happening. No agent is asked to repair an infrastructure problem.
- **Merges onto a moved target are scanned too**, for what the merge adds to the target.
- A finding sends the task to repair and keeps its commit. Only a leaked secret removes the commit from the branch history. Before this change any gate E failure did.

## Consequences

- Unrated advisories count as high, and known-malicious packages as critical.
- A false positive in block mode cannot be silenced from inside the change. A person accepts that one finding (see the amendment).
- Semgrep does not scan `test/`, `tests/`, `__tests__/`, `*.test.*` and `*.spec.*`, or files over 1 MB. Large files and files that could only be partly analysed are named in the result.
- A manifest without a lockfile gives a warning, because its versions are unknown.
- The first scan downloads the two images, about 2 GB on disk together.
- Not covered: advisories published after a change was merged, until the next release or maintenance scan. Images and infrastructure configuration are covered by ADR 0021 and the amendment below.
- The default test suite uses a stand-in `docker`. `tests/live/scanners.test.ts` checks the real images and needs the network: `FACTORY_SCANNER_TESTS=1`.

## Amendment 2026-12-26: built images and accepted findings

The image scan blocked a task of the reference application for problems the project did not ship or could not change: base images of build-only stages, tools the Dockerfile deletes, and a binary inside `postgres:16-alpine`. The only way on was to turn the whole scan to warn.

- **Images of build-only stages are not scanned.** An image counts when the final image, or a target that Compose builds, is based on it. The result names the ones left out. Files copied out of a build stage are therefore only looked at when the image is built (next point).
- **A project can have its images built and the result scanned** (`--build-images`). The factory exports the commit to a scratch folder, builds the images the change affects and the same images of the baseline, scans both with Trivy, and removes them. A changed file in the folder of an image is enough, because the image can contain it. What the Dockerfile deletes is then no finding, and what it installs is one.
- **An image that cannot be built is a finding (high)**, unless it could not be built before the change either. A registry or network that does not answer is a scan that did not happen, as above.
- **Not everything is built.** Services that need secrets, SSH, further build contexts, an inline Dockerfile or a folder set by a variable are scanned by the names in their files, and the result says so. A build never reads outside the repository.
- **A person can accept one finding**, with a reason and a date at most a year ahead. It is matched by scan, advisory, package and place, so the same advisory in another binary still blocks. It stays in every gate result, approval, release and report, the gate is never better than a warning, and it blocks again after the date. It can be withdrawn at any time. Leaked secrets cannot be accepted.

### Consequences

- **Building is off by default, because it runs the Dockerfile of a change before a person has approved it.** The steps run in Docker's build containers, without extra rights, secrets or the repository's history. They do have a network, because most builds install packages, and that can include the local network of this computer. Turn it on for projects whose agents you trust with that.
- Building takes time on each gate run (with the Dockerfile at the top of the repository, for almost every change), and Docker keeps its build cache on disk.
- It does not work behind the Docker guard (ADR 0027), which refuses builds. The scan is then unavailable: a warning, or a block in block mode. Run the API on the host for such projects.
- Accepting does not restart the task. The person retries it, and the gates run again.
