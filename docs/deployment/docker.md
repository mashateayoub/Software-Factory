# Running the Software Factory with Docker

One image (`Dockerfile`) contains the API, the job worker, the dashboard (served at `/ui`) and the `factory` CLI, plus pinned Codex, Claude Code and GitHub CLIs. `docker-compose.yml` runs PostgreSQL, a one-shot migration and the API.

## Quick start

```bash
cp .env.example .env            # optional: adjust the Docker variables at the bottom
docker compose up -d --build    # db + migrate + api (port 127.0.0.1:3100)
open http://127.0.0.1:3100/ui/
docker compose run --rm cli doctor
```

The defaults assume your repositories live under `~/Projects` and that `/var/run/docker.sock` belongs to group 999. Set these variables (in `.env` or the shell) if that is not the case:

| Variable                      | Default                  | Meaning                                                                         |
| ----------------------------- | ------------------------ | ------------------------------------------------------------------------------- |
| `FACTORY_REPOS_DIR`           | `~/Projects`             | Folder with the repositories the factory works on, mounted at the **same path** |
| `FACTORY_DATA_DIR`            | `./var` of this checkout | Worktrees and artifacts, mounted at the **same path**                           |
| `FACTORY_UID` / `FACTORY_GID` | `1000`                   | Your user, so files on the host stay yours (`id -u`, `id -g`)                   |
| `DOCKER_GID`                  | `999`                    | Group of the Docker socket (`stat -c %g /var/run/docker.sock`)                  |
| `FACTORY_HTTP_PORT`           | `3100`                   | Host port (bound to 127.0.0.1)                                                  |
| `FACTORY_PROVIDERS`           | `codex,claude-code,mock` | Which providers to register                                                     |

### Why identical paths

The API starts quality-gate sandboxes through the **host's** Docker. It passes worktree paths to Docker, so those paths must mean the same thing inside the API container and on the host. Repositories and the data directory are therefore mounted at their host paths.

## Real agents (Codex, Claude Code, GitHub)

Your logins are mounted, never baked into the image:

```bash
docker compose -f docker-compose.yml -f compose.providers.yml up -d
```

This mounts `~/.codex`, `~/.claude`, `~/.claude.json` and `~/.config/gh`. Only the provider CLIs read them; they are never passed to agents as context or environment.

### Agent sandboxes inside a container

Both agent CLIs sandbox their commands with bubblewrap, which needs user namespaces. Docker's default seccomp and AppArmor profiles forbid those, with these consequences:

| Setup                           | Codex                                                                                                       | Claude Code                                                                                           |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Default container               | **Unavailable**: its health check runs `codex sandbox -- true`, which fails, so routing never sends it work | Healthy, but implementers get **no shell** (file edits only; the factory's gates still run the tests) |
| `+ compose.agent-sandbox.yml`   | Healthy, sandboxed                                                                                          | Healthy, shell sandboxed                                                                              |
| API on the host (`npm run api`) | Healthy, sandboxed                                                                                          | Healthy, shell sandboxed                                                                              |

`compose.agent-sandbox.yml` sets `seccomp=unconfined` and `apparmor=unconfined` on the API container. That relaxes the **container** boundary so the **agent** sandboxes can start: agent commands then have no network and can only write where allowed. For real agent work, running the API on the host (with only PostgreSQL in Docker) remains the recommended setup.

## Security notes

- **The Docker socket is root-equivalent on the host.** The API container needs it to start gate sandboxes. Anyone who controls the API container controls the host's Docker. Keep the API bound to 127.0.0.1 (the default) and set `FACTORY_API_TOKEN` if other local users exist.
- The image runs as the unprivileged `node` user (or your UID/GID from compose).
- `.env` files are excluded from the build context (`.dockerignore`); credentials are only ever mounted.

## Other commands

```bash
docker compose up -d db                 # only PostgreSQL, for running the API on the host
docker compose run --rm cli task list   # any CLI command, against the API container
docker compose logs -f api
docker compose down                     # keeps the database volume
```

CI uses its own image (`ci/Dockerfile`, run by `ci/run-ci.sh` and the `Jenkinsfile`).
