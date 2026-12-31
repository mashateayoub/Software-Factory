import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  UNKNOWN_USAGE,
  type AgentExecutionEvent,
  type AgentExecutionRequest,
  type AgentExecutionResult,
  type ProviderCapabilities,
  type ProviderHealth,
} from '@factory/contracts';
import {
  CancellationRegistry,
  buildPrompt,
  classifyCliFailure,
  limitResetsAt,
  extractJson,
  interruptedBySignal,
  minimalEnv,
  now,
  runProcess,
  stoppedResult,
  streamProcess,
  tail,
  type AgentBox,
  type AgentLauncher,
  type AgentProvider,
  type ProcessOutcome,
} from '@factory/provider-sdk';
import { assertProviderArgvSafe } from '@factory/policy-engine';
import { newCodexState, parseCodexLine } from './codex-events.js';

export interface CodexProviderOptions {
  /** Path to the codex binary (default: `codex` on PATH). */
  binary?: string;
  /** Extra env vars to pass through (tests). Credentials are never injected by the factory. */
  extraEnv?: Record<string, string>;
  /** Where the CLI runs (default: directly on this machine). */
  launcher?: AgentLauncher;
  /**
   * Run with a minimal, explicit context (default true when the CLI supports it): ignore
   * `$CODEX_HOME/config.toml` (MCP servers, plugins, hooks), drop skill instructions and disable
   * features a coding run does not need. Measured in docs/adr/0008.
   */
  isolateUserConfig?: boolean;
  /** Where to read the user's default model from (default: $CODEX_HOME or ~/.codex). */
  codexHome?: string;
}

/** Features a factory coding run never needs; each adds tools or instructions to the context. */
export const CODEX_DISABLED_FEATURES = [
  'apps',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'image_generation',
  'memories',
  'multi_agent',
  'plugins',
  'remote_plugin',
  'goals',
  'hooks',
  'tool_suggest',
  'sleep_tool',
] as const;

const SAFE_VALUE = /^[A-Za-z0-9._-]{1,80}$/;

/**
 * The user's chosen default model and reasoning effort: only these two top-level keys are read
 * from config.toml, so ignoring the rest of the file does not silently change the model.
 */
export async function readCodexModelDefaults(
  codexHome: string,
): Promise<{ model?: string; reasoningEffort?: string }> {
  const text = await readFile(join(codexHome, 'config.toml'), 'utf8').catch(() => '');
  const top = text.split(/^\s*\[/m)[0] ?? '';
  const key = (k: string) => {
    const m = new RegExp(`^\\s*${k}\\s*=\\s*"([^"]*)"\\s*$`, 'm').exec(top)?.[1];
    return m && SAFE_VALUE.test(m) ? m : undefined;
  };
  const model = key('model');
  const reasoningEffort = key('model_reasoning_effort');
  return { ...(model ? { model } : {}), ...(reasoningEffort ? { reasoningEffort } : {}) };
}

const denyTable = (paths: readonly string[]) => paths.map((p) => `${JSON.stringify(p)}="deny"`).join(',');

/** On the host, the built-in sandbox with these folders taken away. A profile replaces `--sandbox`. */
export function codexDeniedPermissions(
  deniedPaths: readonly string[],
  sandbox: 'read-only' | 'workspace-write',
  network: boolean,
): string[] {
  const base = sandbox === 'workspace-write' ? ':workspace' : ':read-only';
  const net = sandbox === 'workspace-write' && network ? ',network={enabled=true}' : '';
  return [
    ...['-c', 'default_permissions="factory"'],
    ...['-c', 'approval_policy="never"'],
    '-c',
    `permissions.factory={extends="${base}",filesystem={${denyTable(deniedPaths)}}${net}}`,
  ];
}

/**
 * In a container of its own, Codex's built-in sandbox plus one rule: commands cannot read the sign-in,
 * neither the file nor an API key in their environment. Only a permissions profile can say that, and it
 * replaces `--sandbox`.
 */
export function codexContainerPermissions(
  signInFolder: string,
  sandbox: 'read-only' | 'workspace-write',
  network: boolean,
  deniedPaths: readonly string[] = [],
): string[] {
  const base = sandbox === 'workspace-write' ? ':workspace' : ':read-only';
  const net = sandbox === 'workspace-write' && network ? ',network={enabled=true}' : '';
  return [
    ...['-c', 'default_permissions="factory"'],
    // Nobody is there to ask: what the sandbox refuses stays refused.
    ...['-c', 'approval_policy="never"'],
    '-c',
    `permissions.factory={extends="${base}",filesystem={${denyTable([`${signInFolder}/auth.json`, ...deniedPaths])}}${net}}`,
    ...['-c', 'shell_environment_policy.exclude=["OPENAI_API_KEY","CODEX_API_KEY"]'],
  ];
}

/** Env var names Codex may legitimately need when the user authenticates with an API key. */
const CODEX_ENV_KEYS = ['CODEX_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL'];

export class CodexProvider implements AgentProvider {
  readonly id = 'codex' as const;
  private readonly binary: string;
  private readonly cancellations = new CancellationRegistry();
  private capabilities?: ProviderCapabilities;
  /** Context-minimisation flags supported by the installed CLI (resolved with capabilities). */
  private isolation: { args: string[]; model?: string; reasoningEffort?: string } = { args: [] };

  constructor(private readonly opts: CodexProviderOptions = {}) {
    this.binary = opts.binary ?? 'codex';
  }

  private env() {
    return minimalEnv(CODEX_ENV_KEYS, this.opts.extraEnv);
  }
  /** Only what the CLI itself needs, for a container that has its own PATH and HOME. */
  private ownEnv() {
    const all = this.env();
    return Object.fromEntries(Object.entries(all).filter(([k]) => CODEX_ENV_KEYS.includes(k)));
  }
  /** A short command of the CLI, wherever its executions run. */
  private probe(args: string[]): Promise<ProcessOutcome> {
    return this.opts.launcher
      ? this.opts.launcher.probe(this.id, [this.binary, ...args], this.ownEnv())
      : runProcess([this.binary, ...args], { env: this.env(), timeoutMs: 15_000 });
  }

  async getCapabilities(): Promise<ProviderCapabilities> {
    if (this.capabilities) return this.capabilities;
    const v = await this.probe(['--version']);
    const installed = v.exitCode === 0;
    const help = installed ? (await this.probe(['exec', '--help'])).stdout : '';
    const has = (flag: string) => help.includes(flag);
    if (installed && (this.opts.isolateUserConfig ?? true) && has('--ignore-user-config')) {
      const listed = (await this.probe(['features', 'list'])).stdout;
      const known = new Set(listed.split('\n').map((l) => l.trim().split(/\s+/)[0]));
      const defaults = await readCodexModelDefaults(
        this.opts.codexHome ?? process.env.CODEX_HOME ?? join(homedir(), '.codex'),
      );
      this.isolation = {
        args: [
          '--ignore-user-config',
          '-c',
          'skills.include_instructions=false',
          ...CODEX_DISABLED_FEATURES.filter((f) => known.has(f)).flatMap((f) => ['--disable', f]),
        ],
        ...defaults,
      };
    }
    this.capabilities = {
      provider: 'codex',
      installed,
      version: installed ? (/(\d+\.\d+\.\d+[\w.-]*)/.exec(v.stdout)?.[1] ?? v.stdout.trim()) : null,
      streaming: has('--json'),
      structuredOutput: has('--output-schema'),
      sessionResume: /\bresume\b/.test(help),
      sandboxModes: has('--sandbox') ? ['read-only', 'workspace-write'] : [],
      budgetLimit: false,
      toolAllowlist: false,
      mcp: true,
      supportsModes: ['implement', 'review', 'plan', 'verify', 'specify', 'analyze'],
    };
    return this.capabilities;
  }

  /** Start a no-op inside Codex's own sandbox (Linux only; no model call). */
  private async sandboxWorks(): Promise<boolean> {
    if (process.platform !== 'linux') return true;
    const l = this.opts.launcher;
    // In a container the same start also proves that a command cannot read the sign-in.
    const probe = await this.probe(
      l
        ? [
            'sandbox',
            ...['-P', 'factory', '-C', '/tmp'], // a workspace: Codex prepares folders in it
            ...codexContainerPermissions(l.signInFolder, 'workspace-write', false),
            ...['--', 'test', '!', '-r', `${l.signInFolder}/auth.json`],
          ]
        : ['sandbox', '--', 'true'],
    );
    return probe.exitCode === 0;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const caps = await this.getCapabilities();
    const checkedAt = now();
    if (!caps.installed)
      return {
        provider: 'codex',
        status: 'unavailable',
        installed: false,
        authenticated: null,
        authMethod: null,
        version: null,
        detail: 'codex binary not found',
        checkedAt,
      };
    const r = await this.probe(['login', 'status']);
    const text = `${r.stdout}\n${r.stderr}`;
    const authenticated =
      r.exitCode === 0 && /logged in|api key configured/i.test(text) && !/not logged in/i.test(text);
    const authMethod = /chatgpt/i.test(text) ? 'chatgpt' : /api key/i.test(text) ? 'api-key' : null;
    // Codex runs every execution in its sandbox; where it cannot start (e.g. a container that forbids
    // user namespaces) executions would fail, so report the provider unavailable instead of healthy.
    const sandbox = authenticated ? await this.sandboxWorks() : true;
    if (!sandbox)
      return {
        provider: 'codex',
        status: 'unavailable',
        installed: true,
        authenticated,
        authMethod,
        version: caps.version,
        detail: this.opts.launcher
          ? 'the sandbox of codex does not work in the agent container, or it does not keep commands away from the sign-in; rebuild the image with `npm run agent:image`'
          : 'codex sandbox cannot start here (user namespaces are not permitted); run the API on the host or see docs/deployment/docker.md',
        checkedAt,
      };
    return {
      provider: 'codex',
      status: authenticated ? 'healthy' : 'unavailable',
      installed: true,
      authenticated,
      authMethod,
      version: caps.version,
      detail: authenticated
        ? `authenticated (${authMethod ?? 'unknown method'})`
        : `not authenticated: run \`${this.opts.launcher?.signIn(this.id, 'codex login') ?? 'codex login'}\``,
      checkedAt,
    };
  }

  async cancel(executionId: string): Promise<void> {
    this.cancellations.cancel(executionId);
  }

  async *execute(req: AgentExecutionRequest): AsyncGenerator<AgentExecutionEvent> {
    const caps = await this.getCapabilities();
    const controller = this.cancellations.register(req.executionId);
    const scratch = await mkdtemp(join(tmpdir(), `factory-codex-${req.executionId}-`));
    let stream: AsyncGenerator<string, ProcessOutcome, void> | undefined;
    let box: AgentBox | undefined;
    let closed: { stopped: string | null } | undefined;
    const state = newCodexState();
    try {
      const sandbox = req.mode === 'implement' ? req.policy.sandbox : 'read-only';
      const denied = req.policy.deniedPaths ?? [];
      const argv = [
        this.binary,
        'exec',
        '--json',
        ...(this.opts.launcher
          ? codexContainerPermissions(
              this.opts.launcher.signInFolder,
              sandbox,
              req.policy.networkAccess,
              denied,
            )
          : denied.length
            ? codexDeniedPermissions(denied, sandbox, req.policy.networkAccess)
            : ['--sandbox', sandbox]),
        '--cd',
        req.workspacePath,
        '--ephemeral',
      ];
      if (!this.opts.launcher && !denied.length && sandbox === 'workspace-write')
        argv.push('-c', `sandbox_workspace_write.network_access=${req.policy.networkAccess}`);
      argv.push(...this.isolation.args);
      const model = req.model ?? this.isolation.model;
      if (model) argv.push('--model', model);
      const effort = req.effort ?? this.isolation.reasoningEffort;
      if (effort) argv.push('-c', `model_reasoning_effort="${effort}"`);
      const lastMessageFile = join(scratch, 'last-message.txt');
      argv.push('--output-last-message', lastMessageFile);
      if (req.outputSchema) {
        const schemaFile = join(scratch, 'output-schema.json');
        await writeFile(schemaFile, JSON.stringify(req.outputSchema));
        argv.push('--output-schema', schemaFile);
      }
      argv.push('-'); // prompt from stdin: no prompt text on the command line
      assertProviderArgvSafe(argv);

      yield {
        type: 'started',
        executionId: req.executionId,
        at: now(),
        provider: 'codex',
        ...(caps.version ? { providerVersion: caps.version } : {}),
      };

      // No container, no execution: an error here ends it before the CLI exists.
      box = await this.opts.launcher?.open({
        provider: this.id,
        request: req,
        env: this.ownEnv(),
        writable: [scratch],
      });
      stream = streamProcess(box ? box.argv(argv) : argv, {
        cwd: req.workspacePath,
        env: box ? box.env : this.env(),
        input: buildPrompt(req),
        timeoutMs: req.timeoutMs,
        signal: controller.signal,
      });
      let outcome: ProcessOutcome;
      while (true) {
        const next = await stream.next();
        if (next.done) {
          outcome = next.value;
          break;
        }
        for (const e of parseCodexLine(next.value, req.executionId, state)) yield e;
      }
      closed = await box?.close();

      const lastMessage =
        (await readFile(lastMessageFile, 'utf8').catch(() => undefined)) ?? state.lastMessage;
      yield {
        type: 'completed',
        executionId: req.executionId,
        at: now(),
        result: stoppedResult(this.toResult(outcome, state, lastMessage, req), closed?.stopped ?? null),
      };
    } finally {
      // Stop the CLI and wait for it to exit if our consumer stopped early, before releasing resources.
      await stream?.return(undefined as never);
      if (box && !closed) await box.close();
      this.cancellations.release(req.executionId);
      await rm(scratch, { recursive: true, force: true });
    }
  }

  private toResult(
    o: ProcessOutcome,
    state: ReturnType<typeof newCodexState>,
    lastMessage: string | undefined,
    req: AgentExecutionRequest,
  ): AgentExecutionResult {
    const structuredOutput = req.outputSchema ? extractJson(lastMessage) : undefined;
    const files = [...state.files.entries()];
    const common = {
      summary: (lastMessage ?? '').slice(0, 4000),
      filesCreated: files.filter(([, k]) => k === 'created').map(([p]) => p),
      filesModified: files.filter(([, k]) => k === 'modified').map(([p]) => p),
      filesDeleted: files.filter(([, k]) => k === 'deleted').map(([p]) => p),
      commandsExecuted: state.commands,
      structuredOutput,
      remainingIssues: [],
      providerMetadata: {
        sessionId: state.sessionId,
        // What was asked for: Codex does not report the model or effort it ran with.
        model: req.model ?? this.isolation.model ?? 'cli default',
        effort: req.effort ?? this.isolation.reasoningEffort ?? 'cli default',
        exitCode: o.exitCode,
        durationMs: o.durationMs,
        stderrTail: tail(o.stderr, 2000),
      },
      usage: state.usage
        ? { ...state.usage, durationMs: o.durationMs }
        : { ...UNKNOWN_USAGE, durationMs: o.durationMs },
    };
    if (o.timedOut)
      return {
        ...common,
        status: 'timed_out',
        error: { code: 'EXECUTION_TIMEOUT', message: `codex exceeded ${req.timeoutMs}ms`, retryable: true },
      };
    if (o.cancelled)
      return {
        ...common,
        status: 'cancelled',
        error: { code: 'EXECUTION_CANCELLED', message: 'cancelled', retryable: false },
      };
    if (o.spawnFailed)
      return {
        ...common,
        status: 'failed',
        error: {
          code: 'PROVIDER_UNAVAILABLE',
          message: 'codex binary could not be started',
          retryable: true,
        },
      };
    // Stopped from outside (e.g. the host shutting down): retry, not a failure. Codex handles SIGTERM itself
    // and then exits 1 without saying how its turn ended.
    const stoppedMidTurn =
      o.exitCode === 1 &&
      state.sessionId !== undefined &&
      !state.turnEnded &&
      classifyCliFailure(o.stderr) === 'PROVIDER_PROCESS_FAILED';
    if (interruptedBySignal(o) || stoppedMidTurn)
      return {
        ...common,
        status: 'failed',
        error: {
          code: 'EXECUTION_INTERRUPTED',
          message: `codex was interrupted (${o.signal ?? `exit ${o.exitCode}`}) before it finished`,
          retryable: true,
        },
      };
    if (o.exitCode !== 0 || state.errors.length) {
      const text = [...state.errors, o.stderr].join('\n');
      const code = classifyCliFailure(text);
      const retryAt =
        code === 'PROVIDER_RATE_LIMITED' ? limitResetsAt(text, { utc: !!this.opts.launcher }) : undefined;
      return {
        ...common,
        status: 'failed',
        error: {
          code,
          message: tail(state.errors.at(-1) ?? o.stderr, 1000) || `codex exited ${o.exitCode}`,
          retryable: code !== 'PROVIDER_AUTH_FAILED',
          ...(retryAt ? { retryAt } : {}),
        },
      };
    }
    if (req.outputSchema && structuredOutput === undefined)
      return {
        ...common,
        status: 'failed',
        error: {
          code: 'PROVIDER_INVALID_OUTPUT',
          message: 'final message was not valid JSON',
          retryable: true,
        },
      };
    return { ...common, status: 'succeeded' };
  }
}
