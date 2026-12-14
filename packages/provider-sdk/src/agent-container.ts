import { lstat, mkdir, readFile, readdir, realpath } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import {
  FactoryError,
  type AgentExecutionRequest,
  type AgentExecutionResult,
  type ProviderId,
} from '@factory/contracts';
import { minimalEnv, runProcess, type ProcessOutcome } from './process.js';

/*
 * Agent CLIs in a container of their own (ADR 0026). Each execution gets a container without
 * capabilities, with limits, that sees its workspace and nothing else of the host. Its network has no
 * way out except a proxy that only connects to the addresses the provider needs. When any part of this
 * cannot be set up, the execution does not start: there is no fallback to the host.
 */

/** What an adapter needs to start its CLI somewhere other than directly on the host. */
export interface AgentLauncher {
  readonly description: string;
  /** Where the CLI finds its sign-in. Adapters keep the commands of an agent out of it. */
  readonly signInFolder: string;
  /** How a person signs the CLI in for executions here. */
  signIn(provider: ProviderId, command: string): string;
  /** A short command without a workspace: version, help, sign-in status. */
  probe(provider: ProviderId, argv: readonly string[], env: Record<string, string>): Promise<ProcessOutcome>;
  open(o: {
    provider: ProviderId;
    request: AgentExecutionRequest;
    /** Variables for the CLI. Only their names appear on a command line. */
    env: Record<string, string>;
    /** Host folders the CLI may write besides the workspace, at the same path. */
    writable?: readonly string[];
  }): Promise<AgentBox>;
}
export interface AgentBox {
  argv(command: readonly string[]): string[];
  env: Record<string, string>;
  /** Remove everything. Says why the container was stopped, if it was not the CLI's own end. */
  close(): Promise<{ stopped: string | null }>;
}

export interface BlockedRequest {
  request: AgentExecutionRequest;
  provider: ProviderId;
  hosts: string[];
}
export interface ContainerLauncherOptions {
  image: string;
  /** Docker's default profile plus the namespace calls the CLIs' own sandboxes need. */
  seccompProfile: string;
  /** Holds one folder per provider with a sign-in made for the factory. Personal folders are never used. */
  home: string;
  /** Addresses besides the provider's own, e.g. a package registry. */
  allowedHosts?: readonly string[];
  memoryMb?: number;
  cpus?: number;
  pidsLimit?: number;
  /** An execution that writes more than this into its workspace is stopped. */
  diskMb?: number;
  onBlocked?: (b: BlockedRequest) => void | Promise<void>;
  docker?: string;
  diskCheckMs?: number;
  /** Who the factory runs as (tests). */
  ids?: { uid: number; gid: number };
}

/** What each CLI has to reach. */
export const PROVIDER_HOSTS: Readonly<Record<string, readonly string[]>> = {
  codex: ['api.openai.com', 'auth.openai.com', 'chatgpt.com'],
  'claude-code': ['api.anthropic.com', 'console.anthropic.com', 'platform.claude.com'],
};
const SIGN_IN: Readonly<Record<string, { folder: string; variable: string }>> = {
  codex: { folder: 'codex', variable: 'CODEX_HOME' },
  'claude-code': { folder: 'claude', variable: 'CLAUDE_CONFIG_DIR' },
};
export const agentSignInFolder = (home: string, provider: ProviderId) => {
  const s = SIGN_IN[provider];
  return s ? { path: join(home, s.folder), variable: s.variable } : null;
};

const AGENT_HOME = '/home/agent';
const SIGN_IN_FOLDER = '/agent-sign-in';
const PROXY_PORT = 3128;

/**
 * Connects to the listed names on port 443 and to nothing else. It never sees what is sent: the
 * connection is encrypted end to end. Every refusal is one line of output.
 */
const PROXY = `
const http = require('node:http'), net = require('node:net');
const allowed = new Set(process.argv.slice(1));
const refuse = (target, end) => { console.log(JSON.stringify({ blocked: target })); end(); };
const server = http.createServer((req, res) =>
  refuse(req.url, () => { res.writeHead(403); res.end('blocked by the factory'); }));
server.on('connect', (req, client, head) => {
  client.on('error', () => {});
  const [host, port] = req.url.split(':');
  if (port !== '443' || !allowed.has(host.toLowerCase()))
    return refuse(req.url, () => client.end('HTTP/1.1 403 Forbidden\\r\\n\\r\\n'));
  const up = net.connect(443, host, () => {
    client.write('HTTP/1.1 200 Connection Established\\r\\n\\r\\n');
    if (head.length) up.write(head);
    up.pipe(client); client.pipe(up);
  });
  up.on('error', () => client.destroy());
  client.on('close', () => up.destroy());
});
server.listen(${PROXY_PORT}, () => console.log('ready'));
`;

async function folderSize(path: string, limit: number): Promise<number> {
  let total = 0;
  const visit = async (dir: string): Promise<void> => {
    for (const d of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (total > limit) return; // enough to know
      const p = join(dir, d.name);
      if (d.isDirectory()) await visit(p);
      else total += (await lstat(p).catch(() => null))?.size ?? 0;
    }
  };
  await visit(path);
  return total;
}

/** The repository a worktree belongs to: git inside the container has to be able to read it. */
async function commonGitDir(workspace: string): Promise<string | null> {
  const text = await readFile(join(workspace, '.git'), 'utf8').catch(() => null);
  const dir = text ? /^gitdir:\s*(.+)$/m.exec(text)?.[1]?.trim() : null;
  if (!dir) return null;
  const own = isAbsolute(dir) ? dir : resolve(workspace, dir);
  // The workspace's own file is not proof: an agent could have changed it to have another folder mounted.
  // The repository has to name this workspace as well, and it is not writable for agents.
  const back = (await readFile(join(own, 'gitdir'), 'utf8').catch(() => '')).trim();
  const common = (await readFile(join(own, 'commondir'), 'utf8').catch(() => '')).trim();
  if (
    !common ||
    !back ||
    (await realpath(back).catch(() => null)) !== (await realpath(join(workspace, '.git')))
  )
    throw new FactoryError(
      'POLICY_VIOLATION',
      `the .git file of ${workspace} does not belong to a repository that knows this workspace`,
    );
  return resolve(own, common);
}

export class ContainerLauncher implements AgentLauncher {
  readonly description: string;
  readonly signInFolder = SIGN_IN_FOLDER;
  private readonly o: Required<Omit<ContainerLauncherOptions, 'onBlocked'>> &
    Pick<ContainerLauncherOptions, 'onBlocked'>;

  constructor(opts: ContainerLauncherOptions) {
    this.o = {
      allowedHosts: [],
      memoryMb: 4096,
      cpus: 2,
      pidsLimit: 1024,
      diskMb: 5120,
      docker: 'docker',
      diskCheckMs: 5_000,
      ids: { uid: process.getuid?.() ?? 1000, gid: process.getgid?.() ?? 1000 },
      ...opts,
    };
    this.description = `container ${opts.image}`;
  }

  signIn(provider: ProviderId, command: string): string {
    const s = agentSignInFolder(this.o.home, provider);
    return s ? `mkdir -p ${s.path} && ${s.variable}=${s.path} ${command}` : command;
  }
  private env(extra: Record<string, string> = {}) {
    return { ...minimalEnv(['DOCKER_HOST', 'DOCKER_CONFIG']), ...extra };
  }
  private docker(args: string[], timeoutMs = 60_000) {
    return runProcess([this.o.docker, ...args], { env: this.env(), timeoutMs });
  }
  private async must(what: string, args: string[]) {
    const r = await this.docker(args);
    if (r.exitCode !== 0)
      throw new FactoryError(
        'PROVIDER_UNAVAILABLE',
        `the agent sandbox could not start (${what}): ${(r.stderr || r.stdout || 'docker not reachable').trim().slice(-400)}`,
      );
    return r;
  }

  /**
   * The user of the factory, so that the workspace, the sign-in and the scratch folders are the agent's
   * too. Never root: an agent that is root in its container is one kernel bug away from the host. Another
   * user could not read what a factory running as root made for it, so that is refused.
   */
  private user(): { uid: number; gid: number } {
    const { uid, gid } = this.o.ids;
    if (uid === 0)
      throw new FactoryError(
        'PROVIDER_UNAVAILABLE',
        'the agent sandbox could not start: the factory runs as root. Run it as an ordinary user that may use Docker',
      );
    return { uid, gid };
  }

  private async hardened(provider: ProviderId, env: Record<string, string>): Promise<string[]> {
    const { uid, gid } = this.user();
    const signIn = agentSignInFolder(this.o.home, provider);
    if (signIn) await mkdir(signIn.path, { recursive: true, mode: 0o700 });
    // Where the CLI keeps its sign-in is decided here, not by the environment of the factory.
    const names = Object.keys(env).filter((k) => !Object.values(SIGN_IN).some((s) => s.variable === k));
    return [
      '--init',
      ...['--user', `${uid}:${gid}`],
      ...['--cap-drop', 'ALL'],
      ...['--security-opt', 'no-new-privileges'],
      ...['--security-opt', `seccomp=${this.o.seccompProfile}`],
      // The default AppArmor profile forbids the mounts the CLIs' own sandboxes make in their namespace.
      ...['--security-opt', 'apparmor=unconfined'],
      // The kernel allows a new /proc, which hides the CLI's process from its commands, only where nothing
      // of the old one is covered. What Docker covers belongs to root, and the agent is never root.
      ...['--security-opt', 'systempaths=unconfined'],
      '--read-only',
      ...['--tmpfs', `/tmp:mode=1777,size=1g`],
      ...['--tmpfs', `${AGENT_HOME}:uid=${uid},gid=${gid},mode=700,size=512m`],
      ...['--memory', `${this.o.memoryMb}m`, '--memory-swap', `${this.o.memoryMb}m`],
      ...['--cpus', String(this.o.cpus), '--pids-limit', String(this.o.pidsLimit)],
      ...['--ulimit', 'core=0'],
      ...['--label', 'software-factory=agent'],
      ...['--env', `HOME=${AGENT_HOME}`],
      ...(signIn
        ? [
            ...['--env', `${signIn.variable}=${SIGN_IN_FOLDER}`],
            ...['--mount', `type=bind,source=${signIn.path},target=${SIGN_IN_FOLDER}`],
          ]
        : []),
      // By name only: the value is read from the environment of the docker client.
      ...names.flatMap((k) => ['--env', k]),
    ];
  }

  async probe(provider: ProviderId, argv: readonly string[], env: Record<string, string>) {
    return runProcess(
      [
        this.o.docker,
        ...['run', '--rm', '--network', 'none'],
        ...(await this.hardened(provider, env)),
        this.o.image,
        ...argv,
      ],
      { env: this.env(env), timeoutMs: 60_000 },
    );
  }

  async open(o: Parameters<AgentLauncher['open']>[0]): Promise<AgentBox> {
    this.user(); // before anything is created
    const id = `factory-agent-${randomUUID().slice(0, 12)}`;
    const proxy = `${id}-proxy`;
    const { workspacePath, mode, policy } = o.request;
    let stopped: string | null = null;
    let watch: NodeJS.Timeout | null = null;
    const cleanup = async () => {
      if (watch) clearInterval(watch);
      await this.docker(['rm', '-f', id, proxy]);
      await this.docker(['network', 'rm', id]);
    };
    try {
      // Isolated: not even the host's own address on this network exists.
      await this.must('network', [
        ...['network', 'create', '--internal', '--label', 'software-factory=agent'],
        ...['--opt', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', id],
      ]);
      const hosts = [...(PROVIDER_HOSTS[o.provider] ?? []), ...this.o.allowedHosts].map((h) =>
        h.toLowerCase(),
      );
      await this.must('proxy', [
        ...['run', '-d', '--name', proxy, '--label', 'software-factory=agent-proxy'],
        ...[
          '--user',
          '65534:65534',
          '--cap-drop',
          'ALL',
          '--security-opt',
          'no-new-privileges',
          '--read-only',
        ],
        ...['--memory', '128m', '--pids-limit', '64'],
        ...[this.o.image, 'node', '-e', PROXY, '--', ...hosts],
      ]);
      await this.must('proxy network', ['network', 'connect', '--alias', 'proxy', id, proxy]);
      await this.waitForProxy(proxy);
      const mount = (path: string, readonly: boolean) => [
        '--mount',
        `type=bind,source=${path},target=${path}${readonly ? ',readonly' : ''}`,
      ];
      const gitDir = await commonGitDir(workspacePath);
      const url = `http://proxy:${PROXY_PORT}`;
      const head = [
        this.o.docker,
        ...['run', '-i', '--name', id, '--network', id],
        ...(await this.hardened(o.provider, o.env)),
        ...['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy'].flatMap((k) => [
          '--env',
          `${k}=${url}`,
        ]),
        // git must not try to write into the repository it can only read
        ...['--env', 'GIT_OPTIONAL_LOCKS=0'],
        // Outside first, so that a workspace below the repository stays writable.
        ...(gitDir ? mount(gitDir, true) : []),
        ...mount(workspacePath, mode !== 'implement' || policy.sandbox === 'read-only'),
        // On top of the workspace: which repository this is, is not for the agent to change.
        ...((await lstat(join(workspacePath, '.git')).catch(() => null))
          ? mount(join(workspacePath, '.git'), true)
          : []),
        ...(o.writable ?? []).flatMap((p) => mount(p, false)),
        ...['--workdir', workspacePath],
        this.o.image,
      ];
      const limit = this.o.diskMb * 1024 * 1024;
      const before = await folderSize(workspacePath, Number.MAX_SAFE_INTEGER);
      let checking = false;
      watch = setInterval(() => {
        if (checking || stopped) return;
        checking = true;
        void folderSize(workspacePath, before + limit)
          .then(async (now) => {
            if (now - before <= limit) return;
            stopped = `it wrote more than ${this.o.diskMb} MB into its workspace`;
            await this.docker(['rm', '-f', id]);
          })
          .finally(() => (checking = false));
      }, this.o.diskCheckMs);
      return {
        argv: (command) => [...head, ...command],
        env: this.env(o.env),
        close: async () => {
          const state = await this.docker(['inspect', '--format', '{{.State.OOMKilled}}', id]);
          if (!stopped && state.stdout.trim() === 'true')
            stopped = `it used more than ${this.o.memoryMb} MB of memory`;
          const log = await this.docker(['logs', proxy]);
          await cleanup();
          const blocked = [...log.stdout.matchAll(/^\{"blocked":"([^"]{1,300})"\}$/gm)].map((m) => m[1]!);
          if (blocked.length)
            await this.o.onBlocked?.({
              request: o.request,
              provider: o.provider,
              hosts: [...new Set(blocked)].slice(0, 50),
            });
          return { stopped };
        },
      };
    } catch (e) {
      await cleanup();
      throw e;
    }
  }

  private async waitForProxy(name: string) {
    for (let i = 0; i < 50; i++) {
      if ((await this.docker(['logs', name])).stdout.includes('ready')) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new FactoryError('PROVIDER_UNAVAILABLE', 'the agent sandbox could not start (proxy not ready)');
  }
}

/** The result of an execution the sandbox stopped: the CLI's own words would hide the reason. */
export function stoppedResult(r: AgentExecutionResult, stopped: string | null): AgentExecutionResult {
  if (!stopped || r.status === 'succeeded' || r.status === 'cancelled') return r;
  return {
    ...r,
    status: 'failed',
    error: {
      code: 'PROVIDER_PROCESS_FAILED',
      message: `the agent was stopped by its sandbox: ${stopped}`,
      retryable: false,
    },
  };
}
