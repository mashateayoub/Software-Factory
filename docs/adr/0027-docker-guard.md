# ADR 0027 — A guard in front of the Docker socket

- **Status:** Accepted (2026-12-14). Applies when the factory itself runs in a container.

## Context

The factory starts containers for gates, scanners and agents. In the Docker deployment its container had the Docker socket for this, and the socket is control of the host: one request starts a container as root that sees every file. A mistake in the API, or an agent CLI that runs inside the API container, was enough.

## Options

| Option                                                 | Result                                                                                                            |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| A general socket proxy that allows or forbids requests | "May create containers" is already control of the host: the content of the request has to be checked              |
| Rootless Docker, or Docker in Docker                   | Good isolation, but another daemon on each machine, its own images, and nested containers need privileges         |
| A service of the factory that checks what is created   | Small, works with the installed Docker and the unchanged `docker` command, and can be tested against the real one |

## Decision

- **Only `docker-guard` has the socket** (`apps/api/src/docker-guard.ts`). It has no network, no capabilities and a read-only system. The API gets a socket made by the guard, in a volume only the two share.
- **Containers must be harmless:** the factory's own user or nobody (another user that is not root, when the container sees no files of the factory; ADR 0028), all capabilities dropped, `no-new-privileges`, a memory limit, no ports, devices or namespaces of the host, and no seccomp profile but Docker's and the one of ADR 0026.
- **Only the factory's folders can be mounted.** The guard turns a path into a path inside a volume, so that Docker does not follow a link out of the folder, also when the link appears after the check.
- **Only what was made through the guard can be used:** it labels containers and networks, and looks for the label before every further request.
- **Nothing is passed on as received.** Requests to Docker are written anew from checked values; an unknown option is refused. Docker would also accept names in another case.

## Consequences

- Someone who controls the API can still use the factory's folders, start harmless containers and use their network. They have the first anyway, and no longer control the host.
- One of the folders holds your repositories. If it also holds the checkout this deployment is started from, its files could be changed before you start it again; keep that checkout elsewhere if this matters.
- Deployments to environments need `docker compose`, which the API image does not contain and the guard would refuse. They need the API on the host, as before.
- A new option for a container has to be added to the guard too. The tests run the real gates, scans and agent containers through it.
- On the host the factory uses Docker as your user does; nothing changes there.
