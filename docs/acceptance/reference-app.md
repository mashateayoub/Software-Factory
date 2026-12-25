# The reference application, built by the factory (#82)

TaskHub is a task management application: sign-in, organizations, projects, roles, tasks, comments, activity history, search and a responsive dashboard, on PostgreSQL with a REST API and Docker Compose. The factory built it on 2026-12-16 and 2026-12-25 with the real Codex and Claude Code, from 5 specifications and 24 tasks. It is version 0.1.0 in the private repository `mashateayoub/factory-reference-taskapp`.

![The board of a project in TaskHub](images/reference-app-board.png)

**Who decided.** The owner asked Claude to act as the approver, in a separate factory instance. Of the 95 decisions below, Claude made 81 on the owner's instruction: 79 under the name `claude-for-owner` and 2 without a name (`local-user`). The other 14 were made in the dashboard by somebody else, who confirmed 14 lessons from earlier reviews as project knowledge. So the record shows that the factory stops and waits for a decision. It does not show that a person read the result. The owner's own check of the application is still to be done.

**The record.** [`tests/acceptance/reference-app.json`](../../tests/acceptance/reference-app.json) is the unedited output of `factory project report <id> --json`. The #82 tests in `m6-m8.test.ts` check it. They start no agent and prove nothing beyond what the record shows.

## What it took

| Provider     | Executions | Failed | Tokens     | Agent time | Reported cost |
| ------------ | ---------- | ------ | ---------- | ---------- | ------------- |
| Claude Code  | 116        | 1      | 592,521    | 81 min     | $21.86        |
| Codex        | 156        | 4      | 18,700,802 | 188 min    | not reported  |
| **Together** | 272        | 5      | 19,293,323 | 269 min    | $21.86        |

- Codex reports tokens and no cost. Its tokens include cached input; those of Claude Code do not, so the two columns cannot be compared.
- Agent time is the sum of all executions. Those that ran side by side both count. 1 execution has no usable time, because the clock of the machine was set back while it ran. It is left out.
- The $20 limit for Claude Code was reached near the end and the owner raised it to $25.

| Specification                                  | Runs | Requirements | Decisions | Endpoints | Tasks |
| ---------------------------------------------- | ---- | ------------ | --------- | --------- | ----- |
| SPEC-001 Sign-in and organizations             | 2    | 17           | 5         | 8         | 5     |
| SPEC-002 Projects, roles and tasks             | 2    | 18           | 5         | 14        | 6     |
| SPEC-003 Dockerized development environment    | 5    | 10           | 4         | 1         | 4     |
| SPEC-004 Comments, activity history and search | 1    | 14           | 5         | 10        | 4     |
| SPEC-005 Responsive web dashboard              | 1    | 23           | 6         | 35        | 4     |

| Task                                                                      | Risk     | Written by  | Runs | Repairs | Findings                | PR  |
| ------------------------------------------------------------------------- | -------- | ----------- | ---- | ------- | ----------------------- | --- |
| TASK-001 Define the storage contract and memory adapter                   | high     | Claude Code | 2    | 2       | 3 medium, 4 low         | #1  |
| TASK-002 Build the HTTP contract and account and session routes           | high     | Claude Code | 2    | 5       | 7 medium, 3 low         | #2  |
| TASK-003 Expose organization and membership operations                    | medium   | Claude Code | 2    | 5       | 8 medium, 2 low         | #3  |
| TASK-004 Add PostgreSQL persistence and the standalone contract verifier  | critical | Claude Code | 5    | 7       | 10 medium               | #4  |
| TASK-005 Wire runtime storage selection and document operation            | critical | Claude Code | 1    | 3       | 3 medium, 3 low         | #5  |
| TASK-006 Add scoped project lifecycle and reads                           | high     | Claude Code | 1    | 2       | 2 medium, 3 low         | #6  |
| TASK-007 Add maintainer designation, revocation and roster                | high     | Claude Code | 1    | 0       | 2 low                   | #7  |
| TASK-008 Add task creation, item reads and filtered lists                 | high     | Claude Code | 2    | 1       | 1 medium, 1 low         | #8  |
| TASK-009 Add authorized task editing and deletion                         | high     | Claude Code | 1    | 0       | 1 low                   | #9  |
| TASK-010 Clean up open assignments and designations on membership removal | medium   | Claude Code | 1    | 1       | 1 medium, 3 low         | #10 |
| TASK-011 Verify PostgreSQL durability and document rollout                | high     | Claude Code | 2    | 4       | 1 high, 6 medium, 3 low | #11 |
| TASK-012 Add storage-aware API readiness                                  | medium   | Codex       | 1    | 0       | 1 low, 1 info           | #12 |
| TASK-013 Implement the standalone migration runner                        | high     | Codex       | 2    | 0       | 4 low                   | #13 |
| TASK-014 Package the runtime targets and wire Compose                     | high     | Codex       | 2    | 4       | 1 low, 1 info           | #14 |
| TASK-015 Document Compose operation and verify live acceptance            | high     | Codex       | 1    | 0       | 1 low, 1 info           | #15 |
| TASK-016 Deliver literal task search and finalize migration 003           | high     | Codex       | 1    | 0       | 1 low, 2 info           | #16 |
| TASK-017 Record task and assignment activity atomically                   | medium   | Codex       | 1    | 0       | 1 low, 2 info           | #17 |
| TASK-018 Expose project history with cursor pagination                    | medium   | Codex       | 1    | 0       | 2 low, 1 info           | #18 |
| TASK-019 Deliver task comment operations and comment activity             | medium   | Codex       | 1    | 0       | 1 low, 1 info           | #20 |
| TASK-020 Serve the dashboard and deliver account and organization entry   | high     | Codex       | 1    | 0       | 2 low, 1 info           | #19 |
| TASK-021 Deliver organization projects and membership management          | high     | Codex       | 1    | 0       | 3 low                   | #21 |
| TASK-022 Deliver the project board, task editor and lifecycle controls    | high     | Codex       | 1    | 0       | 2 low, 1 info           | #22 |
| TASK-023 Deliver comments, project activity and dashboard documentation   | high     | Codex       | 2    | 0       | 4 low, 2 info           | #23 |
| TASK-024 Install Alpine security fixes in the runtime image               | medium   | Codex       | 2    | 0       | 1 info                  | #24 |

Each review counts its own findings, so one that was still open in the next review counts twice.

## The 17 points of the original prompt (§38)

| Point                                   | Shown by                                                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1. Accepting the idea                   | 5 short texts, each the start of a specification                                                      |
| 2. PRD                                  | 82 requirements with acceptance criteria                                                              |
| 3. Architecture                         | 25 recorded decisions, with components, data model, access control and threats                        |
| 4. API contracts                        | Endpoints with inputs, answers and access in each specification                                       |
| 5. Backlog                              | 24 tasks; all but one, a security fix, were created from approved specifications                      |
| 6. Creating the repository              | The first commit is the factory's own                                                                 |
| 7. Assigning tasks                      | Every task has one provider that writes and the other that reviews                                    |
| 8. Codex and Claude Code                | Codex wrote 13 tasks, Claude Code 11                                                                  |
| 9. Isolated parallel work               | A worktree for each task, up to 2 tasks at once (the limit that was set)                              |
| 10. Automated tests                     | 422 passed gates; the application has its own tests                                                   |
| 11. Defects found by independent review | 1 high, 41 medium, 48 low and 14 informational findings                                               |
| 12. Repairing defects                   | 34 repair cycles                                                                                      |
| 13. Pull requests                       | One for each task, on GitHub                                                                          |
| 14. Enforcing quality gates             | 4 failed gates stopped a task; high risk was refused until integration tests and scanners were set up |
| 15. Progress in the dashboard           | The factory's dashboard, [here at the end of the run](images/reference-app-factory-board.png)         |
| 16. Staging release                     | Version 0.1.0, approved, deployed with Docker Compose and healthy                                     |
| 17. Execution report                    | The record named above                                                                                |

## Where the approver had to step in

| Decision                        | Times |
| ------------------------------- | ----: |
| approved a change               |    24 |
| changed project knowledge       |    14 |
| changed the project settings    |    13 |
| retried a task                  |    13 |
| asked for a specification again |     6 |
| rejected a specification        |     5 |
| approved a specification        |     5 |
| edited a specification          |     5 |
| wrote an operational plan       |     2 |
| approved an operational plan    |     2 |
| rejected a change               |     2 |
| added project knowledge         |     1 |
| rejected a release              |     1 |
| approved a release              |     1 |
| approved a deployment           |     1 |

Apart from normal approvals, the reasons were:

- **Decisions that belong to the owner.** Open questions in all specifications. SPEC-001, 002 and 003 were sent back at least once because the plan was too large, was made from an old snapshot, or contradicted the owner's rules.
- **Reviews that do not converge.** TASK-002, 003 and 004 used all their repair cycles: each review found another edge case, two reviews contradicted each other, or the reviewer asked for something the task could not contain. The approver decided (#161).
- **No database or browser for agents.** The approver ran the changes that needed one against a real PostgreSQL or in a real browser. That found two defects that gates and review had missed: a migration error whose cause was hidden (TASK-013), and a broken layout of comments (TASK-023).
- **Image scans.** TASK-014 was stopped by findings in official base images. The built images had none that were high or critical. The scan was set to warn for this task and again for the release, then back to block (#163). Findings in the official PostgreSQL image were accepted; its port is not published in staging.
- **The check before the release.** It refused the first try. The approver had saved the build command wrongly, and the images that ship had a vulnerability published after the last scan. A security task (TASK-024) fixed it.
- **Files that agents may not write.** `.env.example`, `.gitignore` for `.env`, and one test script were committed by hand (three commits).
- **Limits and the machine.** Two Codex usage limits, a restart of the machine, a removed database container (its data was intact) and restarts of the API. Each time the work went on from the database.
- **Tests of merged changes.** GitHub Actions cannot start on this account, so no check ran on the merged result. The approver tested the merge by hand where tasks had run side by side (#164).

## Problems found in the factory

Fixed during the run:

- A new dependency could not be installed by a gate, because agents cannot write the lockfile (#156), and the factory's own lockfile then counted as a violation (#157).
- Redaction damaged harmless Compose references in an owner note (#158).
- A build command that could never run was accepted, and the release did not say why the build failed.
- A retry did not start with auto-run on, and an interrupted Codex run counted as a failure (#159).

Open, as issues: a rate limit fails a task instead of pausing it (#160), reviews that do not converge (#161), gates that need a service (#162), findings in base images (#163), merged results that are never tested (#164), owner decisions that do not reach the tasks (#165), and the planning mode of tasks from a specification (#166).

## Accepted limits of the application

- "Load more" in the activity history fails after a restart of the server until the page is loaded again.
- Behaviour of the dashboard in a browser has no automated test in the application. It was checked in Chromium with scripts from outside.
- Maintainers of a project are managed through the API only.
- An archived project still accepts comments. This was decided in SPEC-004.

## Run it from a clean copy

```bash
gh repo clone mashateayoub/factory-reference-taskapp && cd factory-reference-taskapp
POSTGRES_PASSWORD="$(openssl rand -hex 16)" docker compose up -d --build --wait
```

Checked on 2026-12-25 with a fresh clone of `v0.1.0`: the application was healthy and served its dashboard. Then open <http://localhost:3000>. The password has to stay the same for later starts, so keep it in `.env` for more than a try; the README of the application explains it.
