import { randomUUID } from 'node:crypto';
import { cp, lstat, readFile, realpath, rm } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { FactoryError, type GateService } from '@factory/contracts';
import { evaluateGateCommand } from '@factory/policy-engine';
import { minimalEnv, runProcess, type ProcessOutcome } from '@factory/provider-sdk';
import { startServices, type Services, type ServiceState } from './services.js';

/** Where gate commands run. `container` is the default for new projects; `host` is explicit opt-out. */
export interface GateSandbox {
  mode: 'container' | 'host';
  image: string;
  /** Optional command run with network access before the gates (e.g. ["npm","ci"]); network is then removed. */
  setup?: string[];
  memoryMb: number;
  cpus: number;
  pidsLimit: number;
  services?: readonly GateService[] | undefined;
}

export const DEFAULT_GATE_SANDBOX: GateSandbox = {
  mode: 'container',
  image: 'node:20-bookworm',
  memoryMb: 2048,
  cpus: 2,
  pidsLimit: 512,
};

export interface GateExecutor {
  readonly description: string;
  exec(argv: readonly string[], opts: { timeoutMs: number; signal?: AbortSignal }): Promise<ProcessOutcome>;
  /** A text file left by a command; null when it does not exist or is too large. */
  read(path: string, maxBytes?: number): Promise<string | null>;
  /**
   * Copy a file or directory out as evidence. Returns false when there is nothing to copy. A link is
   * refused: read here, it would lead to a file of this machine.
   */
  collect(path: string, to: string): Promise<boolean>;
  /** How the services of this run are, and what they logged. */
  services(): Promise<ServiceState[]>;
  close(): Promise<void>;
}

const MAX_REPORT_BYTES = 20 * 1024 * 1024;

const GATE_ENV = { CI: 'true', FORCE_COLOR: '0' };

const linked = (path: string) =>
  new FactoryError('POLICY_VIOLATION', `${path} is a symbolic link or lies behind one, so it was not kept`);
/** Nothing on the way to a file, nor the file itself, leads out of the folder. */
async function inside(root: string, path: string): Promise<boolean> {
  const [r, p] = [await realpath(root), await realpath(path).catch(() => null)];
  return p !== null && p.startsWith(r + sep);
}
async function notALink(path: string, to: string): Promise<true> {
  if (!(await lstat(to)).isSymbolicLink()) return true;
  await rm(to, { force: true });
  throw linked(path);
}

/** Runs commands directly in the worktree. Only used when a project explicitly opts out of the sandbox. */
export function hostExecutor(workspacePath: string): GateExecutor {
  return {
    description: 'host (no isolation)',
    exec: (argv, o) =>
      runProcess(argv, {
        cwd: workspacePath,
        env: minimalEnv([], GATE_ENV),
        timeoutMs: o.timeoutMs,
        signal: o.signal,
      }),
    read: async (path, max = MAX_REPORT_BYTES) => {
      const file = join(workspacePath, path);
      if (!(await inside(workspacePath, file))) return null;
      const s = await lstat(file).catch(() => null); // never through a link that leaves the worktree
      return s?.isFile() && s.size <= max ? readFile(file, 'utf8') : null;
    },
    collect: async (path, to) => {
      const from = join(workspacePath, path);
      if (!(await lstat(from).catch(() => null))) return false;
      if (!(await inside(workspacePath, from))) throw linked(path);
      await cp(from, to, { recursive: true, verbatimSymlinks: true });
      return notALink(path, to);
    },
    services: async () => [],
    close: async () => undefined,
  };
}

const WORKDIR = '/tmp/work';
const MAX_ARTIFACT_KB = 200 * 1024;
const GATE_HOME = '/tmp/home';

/**
 * The user gate containers run as: the factory's own uid:gid, so the read-only worktree mount is
 * readable exactly when the factory can read it (worktrees may be private, mode 0700). Never root:
 * if the factory itself runs as root, the image's unprivileged `node` user is used instead.
 */
export function gateUser(
  ids: { uid?: number; gid?: number } = { uid: process.getuid?.(), gid: process.getgid?.() },
): string {
  return ids.uid !== undefined && ids.gid !== undefined && ids.uid !== 0 ? `${ids.uid}:${ids.gid}` : 'node';
}

/**
 * A throwaway container per gate run:
 * - the worktree is mounted read-only at /src and copied to a scratch directory, so code under test
 *   can never change what the factory reviews and commits;
 * - non-root user, all capabilities dropped, no-new-privileges, memory/CPU/pid limits;
 * - network only for the optional setup step, disconnected before any gate command runs;
 * - with services: a network that has only them, without internet and without this machine.
 * If the container cannot be started, this throws: gates never fall back to the host.
 */
export async function containerExecutor(
  workspacePath: string,
  sandbox: GateSandbox,
  opts: { docker?: string; signal?: AbortSignal; setupTimeoutMs?: number } = {},
): Promise<
  GateExecutor & { setup: ProcessOutcome | null; put(path: string, content: string): Promise<void> }
> {
  // Checked here as well as by the callers: the setup is the one command that has a network.
  const allowed = sandbox.setup?.length ? evaluateGateCommand(sandbox.setup) : null;
  if (allowed && allowed.decision !== 'allow')
    throw new FactoryError('POLICY_VIOLATION', `setup command ${allowed.decision}: ${allowed.reason}`);
  const docker = opts.docker ?? 'docker';
  const name = `factory-gates-${randomUUID().slice(0, 12)}`;
  const env = minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']);
  const d = (args: string[], timeoutMs = 120_000, signal?: AbortSignal) =>
    runProcess([docker, ...args], { env, timeoutMs, ...(signal ? { signal } : {}) });
  // Nothing of the project runs before `bridge` is left again, except the setup. A container that starts
  // without a network could not join the one of the services.
  const network = sandbox.setup?.length || sandbox.services?.length ? 'bridge' : 'none';
  const started = await d(
    [
      'run',
      '-d',
      '--rm',
      '--name',
      name,
      '--network',
      network,
      '--user',
      gateUser(),
      // An arbitrary uid has no home directory in the image; give tools (npm, caches) a scratch one.
      '--env',
      `HOME=${GATE_HOME}`,
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--memory',
      `${sandbox.memoryMb}m`,
      '--cpus',
      String(sandbox.cpus),
      '--pids-limit',
      String(sandbox.pidsLimit),
      '--mount',
      `type=bind,source=${workspacePath},target=/src,readonly`,
      '--label',
      'software-factory=gates',
      sandbox.image,
      'sleep',
      'infinity',
    ],
    600_000,
    opts.signal,
  );
  if (started.exitCode !== 0)
    throw new FactoryError(
      'WORKSPACE_ERROR',
      `gate sandbox unavailable: ${(started.stderr || started.stdout || 'docker not reachable').trim().slice(-500)}`,
    );
  let services: Services | null = null;
  const close = async () => {
    await d(['rm', '-f', name], 60_000);
    await services?.close(); // after the gates: a network in use cannot be removed
  };
  const must = async (args: string[]) => {
    const r = await d(args);
    if (r.exitCode !== 0)
      throw new FactoryError('GATE_UNAVAILABLE', `gate sandbox: ${args[0]} ${args[1]}: ${r.stderr.trim()}`);
  };
  try {
    for (const step of [
      ['mkdir', '-p', WORKDIR, GATE_HOME],
      ['cp', '-a', '/src/.', `${WORKDIR}/`],
    ]) {
      const r = await d(['exec', name, ...step], 300_000);
      if (r.exitCode !== 0)
        throw new FactoryError('WORKSPACE_ERROR', `gate sandbox: ${step[0]} failed: ${r.stderr.trim()}`);
    }
    let setup: ProcessOutcome | null = null;
    if (sandbox.setup?.length)
      setup = await d(
        ['exec', '-w', WORKDIR, ...envArgs(), name, ...sandbox.setup],
        opts.setupTimeoutMs ?? 600_000,
        opts.signal,
      );
    if (network === 'bridge') {
      const cut = await d(['network', 'disconnect', '--force', 'bridge', name]);
      if (cut.exitCode !== 0)
        throw new FactoryError(
          'WORKSPACE_ERROR',
          `gate sandbox: could not remove network: ${cut.stderr.trim()}`,
        );
    }
    if (sandbox.services?.length && (setup?.exitCode ?? 0) === 0) {
      const user = gateUser();
      services = await startServices(
        sandbox.services,
        `${name}-net`,
        user === 'node' ? '65534:65534' : user,
        d,
        opts.signal,
      );
      await must(['network', 'connect', services.network, name]);
    }
    const variables = envArgs(services?.env);
    return {
      description: `container ${sandbox.image} (${services ? `no internet, services: ${services.describe}` : 'no network'}, read-only source)`,
      setup,
      services: async () => (await services?.states()) ?? [],
      exec: (argv, o) => d(['exec', '-w', WORKDIR, ...variables, name, ...argv], o.timeoutMs, o.signal),
      put: async (path, content) => {
        const r = await runProcess(
          [docker, 'exec', '-i', name, 'sh', '-c', 'mkdir -p "$(dirname "$1")" && cat > "$1"', 'sh', path],
          { env, timeoutMs: 60_000, input: content },
        );
        if (r.exitCode !== 0)
          throw new FactoryError('WORKSPACE_ERROR', `gate sandbox: could not write ${path}: ${r.stderr}`);
      },
      read: async (path, max = MAX_REPORT_BYTES) => {
        const r = await d(['exec', '-w', WORKDIR, name, 'head', '-c', String(max + 1), '--', path]);
        return r.exitCode === 0 && Buffer.byteLength(r.stdout) <= max ? r.stdout : null;
      },
      collect: async (path, to) => {
        // Size first: a test must not be able to fill the host's disk through its "evidence".
        const size = await d(['exec', '-w', WORKDIR, name, 'du', '-sk', '--', path]);
        const kb = Number(/^(\d+)/.exec(size.stdout)?.[1] ?? NaN);
        if (size.exitCode !== 0 || !(kb <= MAX_ARTIFACT_KB)) return false;
        return (await d(['cp', `${name}:${WORKDIR}/${path}`, to])).exitCode === 0 && notALink(path, to);
      },
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}

const envArgs = (more: Record<string, string> = {}) =>
  Object.entries({ ...more, ...GATE_ENV }).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
