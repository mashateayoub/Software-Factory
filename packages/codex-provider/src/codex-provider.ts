import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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
  extractJson,
  minimalEnv,
  now,
  runProcess,
  streamProcess,
  tail,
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
}

/** Env var names Codex may legitimately need when the user authenticates with an API key. */
const CODEX_ENV_KEYS = ['CODEX_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL'];

export class CodexProvider implements AgentProvider {
  readonly id = 'codex' as const;
  private readonly binary: string;
  private readonly cancellations = new CancellationRegistry();
  private capabilities?: ProviderCapabilities;

  constructor(private readonly opts: CodexProviderOptions = {}) {
    this.binary = opts.binary ?? 'codex';
  }

  private env() {
    return minimalEnv(CODEX_ENV_KEYS, this.opts.extraEnv);
  }

  async getCapabilities(): Promise<ProviderCapabilities> {
    if (this.capabilities) return this.capabilities;
    const v = await runProcess([this.binary, '--version'], { env: this.env(), timeoutMs: 15_000 });
    const installed = v.exitCode === 0;
    const help = installed
      ? (await runProcess([this.binary, 'exec', '--help'], { env: this.env(), timeoutMs: 15_000 })).stdout
      : '';
    const has = (flag: string) => help.includes(flag);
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
      supportsModes: ['implement', 'review', 'plan'],
    };
    return this.capabilities;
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
    const r = await runProcess([this.binary, 'login', 'status'], { env: this.env(), timeoutMs: 15_000 });
    const text = `${r.stdout}\n${r.stderr}`;
    const authenticated = r.exitCode === 0 && /logged in/i.test(text) && !/not logged in/i.test(text);
    const authMethod = /chatgpt/i.test(text) ? 'chatgpt' : /api key/i.test(text) ? 'api-key' : null;
    return {
      provider: 'codex',
      status: authenticated ? 'healthy' : 'unavailable',
      installed: true,
      authenticated,
      authMethod,
      version: caps.version,
      detail: authenticated
        ? `authenticated (${authMethod ?? 'unknown method'})`
        : 'not authenticated: run `codex login`',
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
    const state = newCodexState();
    try {
      const sandbox = req.mode === 'implement' ? req.policy.sandbox : 'read-only';
      const argv = [
        this.binary,
        'exec',
        '--json',
        '--sandbox',
        sandbox,
        '--cd',
        req.workspacePath,
        '--ephemeral',
      ];
      if (sandbox === 'workspace-write')
        argv.push('-c', `sandbox_workspace_write.network_access=${req.policy.networkAccess}`);
      if (req.model) argv.push('--model', req.model);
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

      const stream = streamProcess(argv, {
        cwd: req.workspacePath,
        env: this.env(),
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

      const lastMessage =
        (await readFile(lastMessageFile, 'utf8').catch(() => undefined)) ?? state.lastMessage;
      yield {
        type: 'completed',
        executionId: req.executionId,
        at: now(),
        result: this.toResult(outcome, state, lastMessage, req),
      };
    } finally {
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
    if (o.exitCode !== 0 || state.errors.length) {
      const text = [...state.errors, o.stderr].join('\n');
      const code = classifyCliFailure(text);
      return {
        ...common,
        status: 'failed',
        error: {
          code,
          message: tail(state.errors.at(-1) ?? o.stderr, 1000) || `codex exited ${o.exitCode}`,
          retryable: code !== 'PROVIDER_AUTH_FAILED',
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
