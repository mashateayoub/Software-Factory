import { relative, isAbsolute } from 'node:path';
import {
  FactoryError,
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
  parseJsonLine,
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
import { newClaudeState, parseClaudeLine, type ClaudeParseState } from './claude-events.js';

export interface ClaudeCodeProviderOptions {
  binary?: string;
  extraEnv?: Record<string, string>;
  /** Where the CLI runs (default: directly on this machine). */
  launcher?: AgentLauncher;
  /** Override sandbox detection (tests). Default: detected (bubblewrap on Linux, Seatbelt on macOS). */
  shellSandbox?: boolean;
}

/**
 * Claude Code's own shell sandbox for implement executions: commands may write only inside the
 * workspace (and temp), and have no network. Auto-allow lets sandboxed commands run; explicit deny
 * rules below still apply on top of it.
 */
export const CLAUDE_SANDBOX_SETTINGS = JSON.stringify({
  sandbox: { enabled: true, autoAllowBashIfSandboxed: true },
});
/**
 * In a container of its own every command runs in that sandbox, also the git commands of a reviewer
 * (`git diff --no-index` reads any file), and the sign-in is hidden from all of them. If the sandbox
 * cannot start, nothing runs. `Read` rules cover the CLI's own file tools.
 */
export const claudeContainerSettings = (
  signInFolder: string,
  autoAllow: boolean,
  deniedPaths: readonly string[] = [],
) =>
  JSON.stringify({
    permissions: { deny: [signInFolder, ...deniedPaths].map((p) => `Read(/${p}/**)`) },
    sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: autoAllow,
      allowUnsandboxedCommands: false,
      failIfUnavailable: true,
      ...(deniedPaths.length ? { filesystem: { denyRead: [...deniedPaths] } } : {}),
      credentials: {
        files: [{ path: signInFolder, mode: 'deny' }],
        envVars: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'].map((name) => ({ name, mode: 'deny' })),
      },
    },
  });
/** On the host: the file tools and, when there is one, the shell sandbox may not read these folders. */
export const claudeDeniedSettings = (deniedPaths: readonly string[], sandboxedShell: boolean) =>
  JSON.stringify({
    permissions: { deny: deniedPaths.map((p) => `Read(/${p}/**)`) },
    ...(sandboxedShell
      ? {
          sandbox: {
            enabled: true,
            autoAllowBashIfSandboxed: true,
            filesystem: { denyRead: [...deniedPaths] },
          },
        }
      : {}),
  });
/** Shell commands an implementer may never run, sandboxed or not. The factory owns git and the network. */
export const CLAUDE_DENIED_SHELL = [
  'Bash(git commit:*)',
  'Bash(git push:*)',
  'Bash(git reset:*)',
  'Bash(git rebase:*)',
  'Bash(git checkout:*)',
  'Bash(curl:*)',
  'Bash(wget:*)',
  'Bash(ssh:*)',
  'Bash(scp:*)',
  'Bash(sudo:*)',
];

const CLAUDE_ENV_KEYS = [
  'CLAUDE_CONFIG_DIR',
  'ANTHROPIC_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
];

/** Read-only tools for reviewers/planners; git inspection only. */
export const CLAUDE_READ_ONLY_TOOLS = [
  'Read',
  'Glob',
  'Grep',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git status:*)',
];
/** Default implementer tools: edit files in the worktree and run project test/lint commands. */
export const CLAUDE_IMPLEMENT_TOOLS = [
  ...CLAUDE_READ_ONLY_TOOLS,
  'Edit',
  'Write',
  'Bash(npm test:*)',
  'Bash(npm run:*)',
  'Bash(npx vitest:*)',
  'Bash(node --test:*)',
];
const WRITE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

export class ClaudeCodeProvider implements AgentProvider {
  readonly id = 'claude-code' as const;
  private readonly binary: string;
  private readonly cancellations = new CancellationRegistry();
  private capabilities?: ProviderCapabilities;
  /** Whether the installed CLI supports `--tools` (restricts which tool definitions are sent). */
  private supportsToolsFlag = false;
  /** Whether the installed CLI supports `--effort`. */
  private supportsEffortFlag = false;
  private shellSandbox = false;

  constructor(private readonly opts: ClaudeCodeProviderOptions = {}) {
    this.binary = opts.binary ?? 'claude';
  }

  private env() {
    return minimalEnv(CLAUDE_ENV_KEYS, this.opts.extraEnv);
  }
  /** Only what the CLI itself needs, for a container that has its own PATH and HOME. */
  private ownEnv() {
    const all = this.env();
    return Object.fromEntries(Object.entries(all).filter(([k]) => CLAUDE_ENV_KEYS.includes(k)));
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
    const help = installed ? (await this.probe(['--help'])).stdout : '';
    const has = (flag: string) => help.includes(flag);
    this.supportsToolsFlag = /^\s*--tools\b/m.test(help);
    this.supportsEffortFlag = /^\s*--effort\b/m.test(help);
    this.shellSandbox =
      this.opts.shellSandbox ??
      (this.opts.launcher
        ? (await this.opts.launcher.probe(this.id, ['bwrap', ...BWRAP_PROBE], {})).exitCode === 0
        : await detectShellSandbox());
    this.capabilities = {
      provider: 'claude-code',
      installed,
      version: installed ? (/(\d+\.\d+\.\d+[\w.-]*)/.exec(v.stdout)?.[1] ?? v.stdout.trim()) : null,
      streaming: has('stream-json'),
      structuredOutput: has('--json-schema'),
      sessionResume: has('--resume'),
      sandboxModes: has('--permission-mode') ? ['read-only', 'workspace-write'] : [],
      budgetLimit: has('--max-budget-usd'),
      toolAllowlist: has('--allowedTools') || has('--allowed-tools'),
      mcp: has('--mcp-config'),
      supportsModes: ['implement', 'review', 'plan', 'verify', 'specify', 'analyze'],
    };
    return this.capabilities;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const caps = await this.getCapabilities();
    const checkedAt = now();
    if (!caps.installed)
      return {
        provider: 'claude-code',
        status: 'unavailable',
        installed: false,
        authenticated: null,
        authMethod: null,
        version: null,
        detail: 'claude binary not found',
        checkedAt,
      };
    const r = await this.probe(['auth', 'status']);
    const status = parseJsonLine(r.stdout.replace(/\n/g, ' '));
    const authenticated = status ? status.loggedIn === true : r.exitCode === 0 && /logged in/i.test(r.stdout);
    const authMethod = status && typeof status.authMethod === 'string' ? status.authMethod : null;
    return {
      provider: 'claude-code',
      status: authenticated ? 'healthy' : 'unavailable',
      installed: true,
      authenticated,
      authMethod,
      version: caps.version,
      detail: authenticated
        ? `authenticated (${authMethod ?? 'unknown method'})`
        : `not authenticated: run \`${this.opts.launcher?.signIn(this.id, 'claude auth login') ?? 'claude auth login'}\``,
      checkedAt,
    };
  }

  async cancel(executionId: string): Promise<void> {
    this.cancellations.cancel(executionId);
  }

  /**
   * Build argv. Read-only modes can never receive write tools, whatever the request says.
   *
   * Context is kept minimal (measured, see docs/adr/0008): no settings files are loaded, so the
   * user's plugins, hooks and skills never enter factory executions, and with `--tools` only the
   * definitions of the allowed built-in tools are sent. OAuth login is unaffected.
   */
  buildArgv(req: AgentExecutionRequest, opts: { restrictToolDefinitions?: boolean } = {}): string[] {
    const readOnly = req.mode !== 'implement' || req.policy.sandbox === 'read-only';
    const requested = req.allowedTools.length
      ? req.allowedTools
      : readOnly
        ? CLAUDE_READ_ONLY_TOOLS
        : CLAUDE_IMPLEMENT_TOOLS;
    // Implementers get a shell only inside Claude Code's sandbox; without one, no shell at all
    // (the factory's quality gates still run the tests). Read-only modes keep their git read commands.
    const sandboxedShell = !readOnly && this.shellSandbox;
    // On the host, `Read` rules do not bind the shell (`git diff --no-index` reads any file). Where folders
    // must stay unread and there is no shell sandbox around it, a read-only execution gets no shell.
    const openShell = !this.opts.launcher && !!req.policy.deniedPaths?.length;
    const allowed = readOnly
      ? requested.filter(
          (t) => !WRITE_TOOLS.includes(t.split('(')[0]!) && !(openShell && t.split('(')[0] === 'Bash'),
        )
      : sandboxedShell
        ? requested
        : requested.filter((t) => t.split('(')[0] !== 'Bash');
    const denied = [
      ...new Set([
        ...req.deniedTools,
        'WebFetch',
        'WebSearch',
        ...(readOnly ? WRITE_TOOLS : []),
        ...(sandboxedShell ? CLAUDE_DENIED_SHELL : []),
      ]),
    ];
    const argv = [
      this.binary,
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'dontAsk',
      '--setting-sources',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--allowedTools',
      allowed.join(','),
      '--disallowedTools',
      denied.join(','),
    ];
    if (opts.restrictToolDefinitions ?? this.supportsToolsFlag)
      argv.push('--tools', [...new Set(allowed.map((t) => t.split('(')[0]!))].join(','));
    const unreadable = req.policy.deniedPaths ?? [];
    if (this.opts.launcher)
      argv.push(
        '--settings',
        claudeContainerSettings(this.opts.launcher.signInFolder, sandboxedShell, unreadable),
      );
    else if (unreadable.length) argv.push('--settings', claudeDeniedSettings(unreadable, sandboxedShell));
    else if (sandboxedShell) argv.push('--settings', CLAUDE_SANDBOX_SETTINGS);
    if (req.model) argv.push('--model', req.model);
    if (req.effort) {
      // A configured effort is never silently dropped: an older CLI without --effort refuses the run.
      if (!this.supportsEffortFlag)
        throw new FactoryError(
          'VALIDATION_FAILED',
          `effort "${req.effort}" is configured, but this claude CLI has no --effort option; upgrade it or unset the effort`,
        );
      argv.push('--effort', req.effort);
    }
    if (req.maxBudgetUsd) argv.push('--max-budget-usd', String(req.maxBudgetUsd));
    if (req.maxIterations) argv.push('--max-turns', String(req.maxIterations));
    if (req.outputSchema) argv.push('--json-schema', JSON.stringify(req.outputSchema));
    assertProviderArgvSafe(argv);
    return argv;
  }

  async *execute(req: AgentExecutionRequest): AsyncGenerator<AgentExecutionEvent> {
    const caps = await this.getCapabilities();
    const controller = this.cancellations.register(req.executionId);
    const state = newClaudeState();
    let stream: AsyncGenerator<string, ProcessOutcome, void> | undefined;
    let box: AgentBox | undefined;
    let closed: { stopped: string | null } | undefined;
    try {
      yield {
        type: 'started',
        executionId: req.executionId,
        at: now(),
        provider: 'claude-code',
        ...(caps.version ? { providerVersion: caps.version } : {}),
      };
      // No container, no execution: an error here ends it before the CLI exists.
      box = await this.opts.launcher?.open({ provider: this.id, request: req, env: this.ownEnv() });
      stream = streamProcess(box ? box.argv(this.buildArgv(req)) : this.buildArgv(req), {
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
        for (const e of parseClaudeLine(next.value, req.executionId, state)) yield e;
      }
      closed = await box?.close();
      yield {
        type: 'completed',
        executionId: req.executionId,
        at: now(),
        result: stoppedResult(this.toResult(outcome, state, req), closed?.stopped ?? null),
      };
    } finally {
      // If our consumer stopped early (e.g. it failed to record an event), stop the CLI and wait for it
      // to exit before the execution's resources (worktree lock, registry entry) are released.
      await stream?.return(undefined as never);
      if (box && !closed) await box.close();
      this.cancellations.release(req.executionId);
    }
  }

  private toResult(
    o: ProcessOutcome,
    state: ClaudeParseState,
    req: AgentExecutionRequest,
  ): AgentExecutionResult {
    const rel = (p: string) => (isAbsolute(p) ? relative(req.workspacePath, p) : p);
    const files = [...state.files.entries()].map(([p, k]) => [rel(p), k] as const);
    const structuredOutput = req.outputSchema
      ? (state.final?.structuredOutput ?? extractJson(state.final?.resultText))
      : undefined;
    const common = {
      summary: (state.final?.resultText ?? '').slice(0, 4000),
      filesCreated: files.filter(([, k]) => k === 'created').map(([p]) => p),
      filesModified: files.filter(([, k]) => k === 'modified').map(([p]) => p),
      filesDeleted: [],
      commandsExecuted: state.commands,
      structuredOutput,
      remainingIssues: [],
      providerMetadata: {
        sessionId: state.sessionId,
        model: state.model,
        effort: req.effort ?? 'cli default',
        numTurns: state.final?.numTurns,
        resultSubtype: state.final?.subtype,
        exitCode: o.exitCode,
        stderrTail: tail(o.stderr, 2000),
      },
      usage: state.usage ?? { ...UNKNOWN_USAGE, durationMs: o.durationMs },
    };
    if (o.timedOut)
      return {
        ...common,
        status: 'timed_out',
        error: { code: 'EXECUTION_TIMEOUT', message: `claude exceeded ${req.timeoutMs}ms`, retryable: true },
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
          message: 'claude binary could not be started',
          retryable: true,
        },
      };
    // Stopped from outside before it reported a result (e.g. the host shutting down): retry, not a failure.
    if (!state.final && interruptedBySignal(o))
      return {
        ...common,
        status: 'failed',
        error: {
          code: 'EXECUTION_INTERRUPTED',
          message: `claude was interrupted (${o.signal ?? `exit ${o.exitCode}`}) before it finished`,
          retryable: true,
        },
      };
    const subtype = state.final?.subtype ?? '';
    if (/budget/i.test(subtype))
      return {
        ...common,
        status: 'budget_exhausted',
        error: { code: 'BUDGET_EXHAUSTED', message: `claude stopped: ${subtype}`, retryable: false },
      };
    if (o.exitCode !== 0 || !state.final || state.final.isError) {
      const text = `${state.final?.resultText ?? ''}\n${o.stderr}`;
      const code = classifyCliFailure(text);
      const status = code === 'BUDGET_EXHAUSTED' ? 'budget_exhausted' : 'failed';
      const retryAt =
        code === 'PROVIDER_RATE_LIMITED'
          ? (state.limitResetsAt ?? limitResetsAt(text, { utc: !!this.opts.launcher }))
          : undefined;
      return {
        ...common,
        status,
        error: {
          code,
          message: tail(
            state.final?.resultText ||
              o.stderr ||
              `claude exited ${o.exitCode} (${subtype || 'no result event'})`,
            1000,
          ),
          retryable: code !== 'PROVIDER_AUTH_FAILED',
          ...(retryAt ? { retryAt } : {}),
        },
      };
    }
    if (req.outputSchema && structuredOutput === undefined)
      return {
        ...common,
        status: 'failed',
        error: { code: 'PROVIDER_INVALID_OUTPUT', message: 'no structured output returned', retryable: true },
      };
    return { ...common, status: 'succeeded' };
  }
}

const BWRAP_PROBE = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-all', 'true'];

/**
 * Claude Code's sandbox uses bubblewrap on Linux and the built-in Seatbelt on macOS. On Linux, an
 * installed bwrap is not enough: inside most containers it cannot create namespaces. So actually
 * create a throwaway sandbox; if that fails, implementers get no shell.
 */
export async function detectShellSandbox(bwrap = 'bwrap'): Promise<boolean> {
  if (process.platform === 'darwin') return true;
  if (process.platform !== 'linux') return false;
  const probe = await runProcess([bwrap, ...BWRAP_PROBE], { timeoutMs: 10_000 });
  return probe.exitCode === 0;
}
