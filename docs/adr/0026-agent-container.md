# ADR 0026 — Agent CLIs in a container of their own

- **Status:** Accepted as an option (2026-12-13). The default stays `host` until a signed-in run of both CLIs in the container has been made and recorded. Codex: made on 2026-12-14, it implemented and another session of it reviewed (`live-providers.test.ts`, "Codex alone"). Claude Code: not made, it is not signed in for the factory.

## Context

Gates run in locked-down containers. The agent CLIs run on the host, inside the sandboxes they bring themselves (risk R2). Those limit writes and the network of commands, but not what can be read, and not memory, processes or disk.

## Options

| Option                    | Isolation                                             | Cost                                         | Works with the CLIs' own sandboxes                                        |
| ------------------------- | ----------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------- |
| Hardened Docker container | Shared kernel; no capability, seccomp, limits         | Already required; starts in about a second   | Yes, with namespace calls allowed                                         |
| Rootless Docker or Podman | As above, and root in the container is nobody outside | Another daemon setup on each machine         | Yes                                                                       |
| gVisor                    | Own kernel in user space                              | A runtime to install; slower file access     | Not confirmed: it would have to support nested user namespaces and mounts |
| Kata Containers           | Virtual machine per container                         | Needs virtualization and an image pipeline   | Yes                                                                       |
| Firecracker               | Virtual machine                                       | Own image, network and file sharing to build | Yes                                                                       |

## Decision

- `FACTORY_AGENT_SANDBOX=container` runs **every execution in a throwaway container**: not root, no capabilities, no new privileges, read-only system, limits on memory, processor, processes and time. It sees its workspace, the git data of its repository (read-only), and the sign-in folder of its provider.
- **Disk is watched**, because a shared folder cannot have a quota here: an execution that writes more than 5 GB into its workspace is stopped.
- **The network is isolated.** The only neighbour is a proxy that connects to the provider's addresses, and to others a person listed, on port 443. Refused addresses are written to the audit trail. The host itself has no address on that network.
- **Sign-in is made for the factory** with the CLI's own command, in a folder of its own (`~/.config/software-factory/agents`). Personal folders, which also hold past conversations, are never mounted. An API key is passed by name, so it is on no command line.
- **The agent has the user of the factory**, so it can use its own folders. A factory that runs as root is refused in this mode.
- **No fallback.** When the container, the network or the proxy cannot start, the execution does not start.
- **Commands of an agent cannot read the sign-in** (since 2026-12-14): neither the file nor an API key in the environment or in another process. Codex gets a permissions profile that denies the file, Claude Code its `sandbox.credentials` settings and `Read` rules; both are documented settings. Claude Code also runs the git commands of reviewers in its sandbox, and runs nothing when the sandbox does not start.
- The seccomp profile is Docker's default plus the calls for namespaces and mounts, AppArmor's default profile is off, and `/proc` is not partly covered: the kernel allows a new `/proc` only then, and what is covered belongs to root. Without this the CLIs' own sandboxes cannot start, and they separate the commands of an agent from its sign-in and network.

## Consequences

- The kernel is shared. For hostile tenants choose one of the virtual machine options; the launcher is one interface, so it can be replaced.
- The CLI can read its own sign-in, and so could a command that escapes the CLI's sandbox. It could send it only to the provider's own addresses.
- The git data of the repository contains other branches.
- When the API itself runs in a container, it starts these containers through the Docker guard (ADR 0027).
