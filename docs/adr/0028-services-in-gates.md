# ADR 0028 — Services for the quality gates, and criteria a person checks

- **Status:** Accepted (2026-12-26, #162)

## Context

Gates run without a network and without a database (ADR 0012). A task of the reference application had to show that its data survives in PostgreSQL. Nothing the factory runs could show that, so the reviewer asked for evidence in every cycle, the task stopped after three, and a person ran the checks by hand for every task.

## Options

| Option                                         | Result                                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Give the gates the Docker socket, or a network | Tests could start what they need, and code written by agents would control the host or reach the internet     |
| Start the project's own Compose file           | The change under test could alter it: mounts, privileges, ports                                               |
| Services declared in the project settings      | Only a person changes them, the factory decides how they run, and one container per service is easy to remove |

## Decision

- **A project declares up to five services:** image, user, environment, start command, a command that says when it is ready, and the variables the gate commands get to reach it (`DATABASE_URL`). In the dashboard, with `factory project services`, or through the API. There are presets for PostgreSQL and Redis.
- **They start fresh for each run of the gates** and are removed afterwards with their data, also when the run fails.
- **They share a network with the gate container only.** It has no internet and no address of this machine. The setup command still has internet, and runs before the services start.
- **They are as restricted as the gates:** never root, no capabilities, no new privileges, limited memory and processes, and no files of this machine. The code under test can make a database run commands for it, so the container has to be harmless by itself.
- **A service that does not start is not a defect of the change.** The gate is unavailable, with the end of the service's log, and no agent is asked to repair it.
- **The result is evidence like any other gate.** It names the services. When a command fails, the end of each service's log is added for the reviewer and the repair.
- **Agents are told which services exist** and the names of the variables, never the values. They cannot reach the services themselves.
- **A person can take over a criterion** that no gate can show (`[person]` at the start of its text, a switch in the task, or `factory task criterion`). Agents are told that missing evidence for it is not a finding. The approval lists it as unchecked, and approving means that the approver checked it.

## Consequences

- An image that insists on starting as root does not work. Images whose files belong to a user of their own need that user in the settings, for example `70:70` for `postgres:16-alpine`.
- The passwords in the settings are visible to everyone who can read the project, and are written into a generated pipeline. Use throwaway ones.
- All commands of one run share the same services, so tests have to clean up after themselves or use their own schema.
- Services need the gates to run in a container. They are not available to the build of a release.
- The generated GitHub Actions pipeline starts them too. The generated Jenkinsfile cannot, so the factory refuses to write one for such a project.
- If the factory is killed during a run, its containers and their network stay until someone removes them (label `software-factory`).
- Behind the Docker guard (ADR 0027), containers that see no files of the factory may now have another numeric user than the factory's, never root.
