# Running the Software Factory with Docker

One image (`Dockerfile`) contains the API, the job worker, the dashboard (served at `/ui`) and the `factory` CLI, plus pinned Codex, Claude Code and GitHub CLIs. `docker-compose.yml` runs PostgreSQL, a one-shot migration, the Docker guard and the API.

## Quick start

```bash
cp .env.example .env            # optional: adjust the Docker variables at the bottom
docker compose up -d --build    # db + migrate + api (port 127.0.0.1:3100)
open http://127.0.0.1:3100/ui/
docker compose run --rm cli doctor
```

The defaults assume your repositories live under `~/Projects` and that your user and group are 1000. Set these variables (in `.env` or the shell) if that is not the case:

| Variable                      | Default                             | Meaning                                                                         |
| ----------------------------- | ----------------------------------- | ------------------------------------------------------------------------------- |
| `FACTORY_REPOS_DIR`           | `~/Projects`                        | Folder with the repositories the factory works on, mounted at the **same path** |
| `FACTORY_DATA_DIR`            | `./var` of this checkout            | Worktrees and artifacts, mounted at the **same path**                           |
| `FACTORY_UID` / `FACTORY_GID` | `1000`                              | Your user, so files on the host stay yours (`id -u`, `id -g`)                   |
| `FACTORY_AGENT_HOME`          | `~/.config/software-factory/agents` | Sign-ins made for the factory (with `compose.agents.yml`)                       |
| `FACTORY_HTTP_PORT`           | `3100`                              | Host port (bound to 127.0.0.1)                                                  |
| `FACTORY_PROVIDERS`           | `codex,claude-code,mock`            | Which providers to register                                                     |

### Why identical paths

The API starts quality-gate sandboxes through the **host's** Docker. It passes worktree paths to Docker, so those paths must mean the same thing inside the API container and on the host. Repositories and the data directory are therefore mounted at their host paths.

## Real agents (Codex, Claude Code, GitHub)

Recommended: every agent execution in a throwaway container of its own (ADR 0026), with sign-ins made for the factory.

```bash
npm run agent:image
docker compose -f docker-compose.yml -f compose.agents.yml up -d
docker compose run --rm cli doctor    # prints the sign-in commands; run them on the host
```

The older way runs the CLIs inside the API container and mounts your personal logins:

```bash
docker compose -f docker-compose.yml -f compose.providers.yml up -d
```

This mounts `~/.codex`, `~/.claude`, `~/.claude.json` and `~/.config/gh`. Only the provider CLIs read them; they are never passed to agents as context or environment.

### Agent sandboxes inside the API container

Both agent CLIs sandbox their commands with bubblewrap, which needs user namespaces. Docker's default seccomp and AppArmor profiles forbid those, with these consequences:

| Setup                           | Codex                                                                                                       | Claude Code                                                                                           |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Default container               | **Unavailable**: its health check runs `codex sandbox -- true`, which fails, so routing never sends it work | Healthy, but implementers get **no shell** (file edits only; the factory's gates still run the tests) |
| `+ compose.agent-sandbox.yml`   | Healthy, sandboxed                                                                                          | Healthy, shell sandboxed                                                                              |
| API on the host (`npm run api`) | Healthy, sandboxed                                                                                          | Healthy, shell sandboxed                                                                              |

`compose.agent-sandbox.yml` sets `seccomp=unconfined` and `apparmor=unconfined` on the API container. That relaxes the **container** boundary so the **agent** sandboxes can start: agent commands then have no network and can only write where allowed. For real agent work, running the API on the host (with only PostgreSQL in Docker) remains the recommended setup.

## Security notes

- **The API container has no Docker socket**, because that is control of the host. The `docker-guard` service has it and starts only containers without privileges, as your user, that see only the folders above (ADR 0027). What it refuses is in `docker compose logs docker-guard`. Deploying to environments is not possible from the API container; run the API on the host for that.
- Keep the API bound to 127.0.0.1 (the default) and set `FACTORY_API_TOKEN` if other local users exist.
- The image runs as the unprivileged `node` user (or your UID/GID from compose).
- `.env` files are excluded from the build context (`.dockerignore`); credentials are only ever mounted.

## Other commands

```bash
docker compose up -d db                 # only PostgreSQL, for running the API on the host
docker compose run --rm cli task list   # any CLI command, against the API container
docker compose logs -f api
docker compose down                     # keeps the database volume
```

CI uses its own image (`ci/Dockerfile`, run by `ci/run-ci.sh` and the `Jenkinsfile`). The script
prints how long each step took. On a branch that changes nothing they depend on, it does not run
the benchmark cases.
