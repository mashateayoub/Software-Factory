import { execa } from 'execa';
import { redactSecrets } from './redact.js';

/** Environment variables that are safe and needed for CLIs to locate their own login state. */
const BASE_ENV_ALLOWLIST = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'TERM',
  'SHELL',
  'TMPDIR',
  'TZ',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'XDG_RUNTIME_DIR',
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
];

/**
 * Least-privilege environment: only allowlisted variables plus explicitly requested extras.
 * The factory's own secrets (e.g. DATABASE_URL) never reach agent processes.
 */
export function minimalEnv(
  extraKeys: readonly string[] = [],
  overrides: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of [...BASE_ENV_ALLOWLIST, ...extraKeys]) {
    const v = process.env[k];
    if (v !== undefined) env[k] = v;
  }
  return { ...env, ...overrides };
}

export interface RunProcessOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  input?: string;
  /** Called for each stdout line as it arrives. */
  onStdoutLine?: (line: string) => void | Promise<void>;
  /** Grace period between SIGTERM and SIGKILL. */
  killGraceMs?: number;
  maxBufferBytes?: number;
  /** `latin1` keeps every byte of binary output (decode it with Buffer.from(stdout, 'latin1')). */
  encoding?: 'utf8' | 'latin1';
}

export interface ProcessOutcome {
  argv: string[];
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  cancelled: boolean;
  /** true when the binary could not be spawned (e.g. ENOENT). */
  spawnFailed: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
}

/**
 * The only sanctioned way to start a subprocess: argv array, never a shell,
 * minimal environment, timeout + cancellation with SIGTERM→SIGKILL escalation.
 */
export async function runProcess(
  argv: readonly string[],
  opts: RunProcessOptions = {},
): Promise<ProcessOutcome> {
  const [file, ...args] = argv;
  if (!file) throw new Error('runProcess requires a non-empty argv');
  const started = Date.now();
  const subprocess = execa(file, args, {
    cwd: opts.cwd,
    env: opts.env ?? minimalEnv(),
    extendEnv: false,
    shell: false,
    reject: false,
    timeout: opts.timeoutMs,
    cancelSignal: opts.signal,
    forceKillAfterDelay: opts.killGraceMs ?? 5_000,
    input: opts.input,
    stdin: opts.input === undefined ? 'ignore' : 'pipe',
    stripFinalNewline: false,
    maxBuffer: opts.maxBufferBytes ?? 64 * 1024 * 1024,
    lines: false,
    encoding: opts.encoding ?? 'utf8',
  });

  if (opts.onStdoutLine) {
    try {
      for await (const line of subprocess.iterable({ from: 'stdout' })) {
        await opts.onStdoutLine(String(line));
      }
    } catch {
      // Iteration errors are reflected in the final result below.
    }
  }

  const r = await subprocess;
  const spawnFailed = r.exitCode === undefined && !r.isCanceled && !r.timedOut && r.signal === undefined;
  return {
    argv: [...argv],
    exitCode: r.exitCode ?? null,
    signal: r.signal ?? null,
    timedOut: Boolean(r.timedOut),
    cancelled: Boolean(r.isCanceled),
    spawnFailed,
    durationMs: Date.now() - started,
    stdout: typeof r.stdout === 'string' ? r.stdout : '',
    stderr:
      typeof r.stderr === 'string' ? r.stderr : r.failed && !r.stderr ? redactSecrets(r.message ?? '') : '',
  };
}

/** Last `max` characters, redacted — for persisting evidence without huge logs or secrets. */
export function tail(text: string, max = 4_000): string {
  const t = text.length > max ? `…[truncated ${text.length - max} chars]\n${text.slice(-max)}` : text;
  return redactSecrets(t);
}

/**
 * Run a process and yield stdout lines as they arrive; the generator's return value is the outcome.
 */
export async function* streamProcess(
  argv: readonly string[],
  opts: Omit<RunProcessOptions, 'onStdoutLine'> = {},
): AsyncGenerator<string, ProcessOutcome, void> {
  const queue: string[] = [];
  let wake: (() => void) | null = null;
  let finished = false;
  let outcome: ProcessOutcome | undefined;
  let failure: unknown;
  // Our own abort signal (linked to the caller's): if the consumer stops early, the process must not
  // keep running unobserved; it is terminated and awaited before this generator finishes.
  const local = new AbortController();
  const forward = () => local.abort(opts.signal?.reason);
  if (opts.signal?.aborted) forward();
  else opts.signal?.addEventListener('abort', forward, { once: true });
  const run = runProcess(argv, {
    ...opts,
    signal: local.signal,
    onStdoutLine: (l) => {
      queue.push(l);
      wake?.();
    },
  }).then(
    (o) => {
      outcome = o;
      finished = true;
      wake?.();
    },
    (e: unknown) => {
      failure = e;
      finished = true;
      wake?.();
    },
  );
  try {
    while (true) {
      if (queue.length) {
        yield queue.shift()!;
        continue;
      }
      if (finished) break;
      await new Promise<void>((r) => (wake = r));
      wake = null;
    }
    await run;
    if (failure) throw failure;
    return outcome!;
  } finally {
    opts.signal?.removeEventListener('abort', forward);
    if (!finished) {
      local.abort(new Error('stream consumer stopped'));
      await run; // SIGTERM, then SIGKILL after the grace period; resolves once the process has exited
    }
  }
}

/** Classify a failed CLI run from its output (no credential values are kept). */
export function classifyCliFailure(
  text: string,
): 'PROVIDER_RATE_LIMITED' | 'PROVIDER_AUTH_FAILED' | 'BUDGET_EXHAUSTED' | 'PROVIDER_PROCESS_FAILED' {
  if (
    /rate.?limit|\b429\b|usage limit|quota|too many requests|\b(?:hit|reached) your [\w '’]{0,40}limit\b/i.test(
      text,
    )
  )
    return 'PROVIDER_RATE_LIMITED';
  if (/not logged in|unauthori[sz]ed|\b401\b|authentication|log ?in required|invalid api key/i.test(text))
    return 'PROVIDER_AUTH_FAILED';
  if (/budget/i.test(text)) return 'BUDGET_EXHAUSTED';
  return 'PROVIDER_PROCESS_FAILED';
}

/** Signals (and the matching 128+n exit codes a CLI uses when it handles one) that stop a process from outside. */
const TERMINATION_SIGNALS: ReadonlySet<string> = new Set(['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGKILL']);
const TERMINATION_EXIT_CODES: ReadonlySet<number> = new Set([129, 130, 137, 143]);

/**
 * True when the process was stopped by a termination signal the factory did not send: not our
 * cancellation, not our timeout. Typically the host (or a supervisor) shutting the factory down;
 * the work itself did not fail, so it is retryable.
 */
export function interruptedBySignal(o: ProcessOutcome): boolean {
  if (o.cancelled || o.timedOut || o.spawnFailed) return false;
  return (
    (o.signal !== null && TERMINATION_SIGNALS.has(o.signal)) ||
    (o.exitCode !== null && TERMINATION_EXIT_CODES.has(o.exitCode))
  );
}
