# ADR 0018 — Dependency and code scans run by the factory

- **Status:** Accepted (2026-12-12)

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
- A false positive in block mode cannot be silenced from inside the change. A person switches the scanner to warn, or raises the minimum severity.
- Semgrep does not scan `test/`, `tests/`, `__tests__/`, `*.test.*` and `*.spec.*`, or files over 1 MB. Large files and files that could only be partly analysed are named in the result.
- A manifest without a lockfile gives a warning, because its versions are unknown.
- The first scan downloads the two images, about 2 GB on disk together.
- Not covered: container images, infrastructure configuration, and advisories published after a change was merged.
- The default test suite uses a stand-in `docker`. `tests/live/scanners.test.ts` checks the real images and needs the network: `FACTORY_SCANNER_TESTS=1`.
