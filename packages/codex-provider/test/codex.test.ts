import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToCompletion, toProviderJsonSchema } from '@factory/provider-sdk';
import { ImplementationReportSchema, type AgentExecutionEvent } from '@factory/contracts';
import { CodexProvider, newCodexState, parseCodexLine } from '../src/index.js';
import { fixture, makeRequest } from '../../../tests/support/request.js';

const bin = fixture('bin/fake-codex.mjs');
// An empty CODEX_HOME so tests never read the developer's real ~/.codex/config.toml.
const emptyCodexHome = mkdtempSync(join(tmpdir(), 'codex-home-'));
const provider = (env: Record<string, string> = {}, codexHome = emptyCodexHome) =>
  new CodexProvider({ binary: bin, extraEnv: env, codexHome });

describe('parseCodexLine', () => {
  it('maps a recorded implement run to normalized events', () => {
    const state = newCodexState();
    const events = readFileSync(fixture('jsonl/codex-implement.jsonl'), 'utf8')
      .split('\n')
      .flatMap((l) => parseCodexLine(l, 'e1', state));
    const types = events.map((e) => e.type);
    expect(types).toContain('command');
    expect(types).toContain('file_change');
    expect(types).toContain('usage');
    expect(state.sessionId).toBe('0199a1b2-thread');
    expect([...state.files]).toEqual([
      ['src/math.js', 'modified'],
      ['test/math.test.js', 'created'],
    ]);
    expect(state.usage).toMatchObject({
      source: 'reported',
      inputTokens: 1200,
      outputTokens: 450,
      cachedInputTokens: 300,
    });
  });
});

describe('CodexProvider (fake binary)', () => {
  it('discovers capabilities and health without exposing credentials', async () => {
    const p = provider();
    const caps = await p.getCapabilities();
    expect(caps).toMatchObject({
      installed: true,
      version: '0.174.0',
      streaming: true,
      structuredOutput: true,
      sessionResume: true,
    });
    const h = await p.healthCheck();
    expect(h).toMatchObject({ status: 'healthy', authenticated: true, authMethod: 'chatgpt' });
  });

  it('reports unauthenticated state', async () => {
    expect((await provider({ FAKE_AUTH: 'none' }).healthCheck()).status).toBe('unavailable');
    // Logged in, but the sandbox cannot start here: not healthy (executions would fail).
    const noSandbox = await provider({ FAKE_SANDBOX: 'broken' }).healthCheck();
    expect(noSandbox).toMatchObject({ status: 'unavailable', authenticated: true });
    expect(noSandbox.detail).toMatch(/sandbox cannot start/);
  });

  it('runs exec with an explicit sandbox, stdin prompt and schema, and extracts structured output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-test-'));
    const argvOut = join(dir, 'argv.json');
    const stdinOut = join(dir, 'stdin.txt');
    const p = provider({
      FAKE_FIXTURE: fixture('jsonl/codex-implement.jsonl'),
      FAKE_ARGV_OUT: argvOut,
      FAKE_STDIN_OUT: stdinOut,
    });
    const events: AgentExecutionEvent[] = [];
    const result = await runToCompletion(
      p,
      makeRequest({ workspacePath: dir, outputSchema: toProviderJsonSchema(ImplementationReportSchema) }),
      (e) => void events.push(e),
    );
    expect(result.status).toBe('succeeded');
    expect(result.structuredOutput).toEqual({
      summary: 'Added multiply',
      testsAddedOrUpdated: ['test/math.test.js'],
      remainingIssues: [],
    });
    expect(result.usage.source).toBe('reported');
    expect(events[0]?.type).toBe('started');
    const argv = JSON.parse(readFileSync(argvOut, 'utf8')) as string[];
    expect(argv.slice(0, 4)).toEqual(['exec', '--json', '--sandbox', 'workspace-write']);
    expect(argv).toContain('--output-schema');
    expect(argv.at(-1)).toBe('-');
    expect(argv.join(' ')).not.toMatch(/dangerously|danger-full-access/);
    expect(readFileSync(stdinOut, 'utf8')).toContain('Add multiply(a,b)');
  });

  it('runs with a minimal context: no user config, no skill instructions, only known features disabled, same model', async () => {
    const home = mkdtempSync(join(tmpdir(), 'codex-home-'));
    writeFileSync(
      join(home, 'config.toml'),
      'model = "gpt-test-1"\nmodel_reasoning_effort = "medium"\n\n[mcp_servers.secret]\ncommand = "x"\nenv = { TOKEN = "do-not-leak" }\nmodel = "not-top-level"\n',
    );
    const dir = mkdtempSync(join(tmpdir(), 'codex-test-'));
    const argvOf = async (env: Record<string, string>) => {
      const argvOut = join(dir, `argv-${Math.random()}.json`);
      await runToCompletion(
        provider({ FAKE_ARGV_OUT: argvOut, ...env }, home),
        makeRequest({ workspacePath: dir }),
      );
      return JSON.parse(readFileSync(argvOut, 'utf8')) as string[];
    };
    const argv = await argvOf({});
    expect(argv).toEqual(
      expect.arrayContaining([
        '--ignore-user-config',
        '-c',
        'skills.include_instructions=false',
        '--model',
        'gpt-test-1',
      ]),
    );
    expect(argv).toContain('model_reasoning_effort="medium"');
    // Only features this CLI version lists are disabled (shell_tool is never disabled).
    const disabled = argv.flatMap((a, i) => (a === '--disable' ? [argv[i + 1]] : []));
    expect(disabled).toEqual(['apps', 'plugins', 'hooks']);
    expect(argv.join(' ')).not.toMatch(/do-not-leak|not-top-level/);

    const old = await argvOf({ FAKE_OLD_HELP: '1' });
    expect(old).not.toContain('--ignore-user-config');
    expect(old).not.toContain('--model');
  });

  it('a configured model and effort override the user defaults, and what was asked for is recorded', async () => {
    const home = mkdtempSync(join(tmpdir(), 'codex-home-'));
    writeFileSync(join(home, 'config.toml'), 'model = "gpt-test-1"\nmodel_reasoning_effort = "medium"\n');
    const dir = mkdtempSync(join(tmpdir(), 'codex-test-'));
    const run = async (extra: { model?: string; effort?: string }) => {
      const argvOut = join(dir, `argv-${Math.random()}.json`);
      const r = await runToCompletion(
        provider({ FAKE_ARGV_OUT: argvOut }, home),
        makeRequest({ workspacePath: dir, ...extra }),
      );
      return { r, argv: JSON.parse(readFileSync(argvOut, 'utf8')) as string[] };
    };
    const set = await run({ model: 'gpt-review', effort: 'xhigh' });
    expect(set.argv[set.argv.indexOf('--model') + 1]).toBe('gpt-review');
    expect(set.argv).toContain('model_reasoning_effort="xhigh"');
    expect(set.argv).not.toContain('model_reasoning_effort="medium"');
    expect(set.r.providerMetadata).toMatchObject({ model: 'gpt-review', effort: 'xhigh' });
    const unset = await run({});
    expect(unset.argv).toContain('model_reasoning_effort="medium"');
    expect(unset.r.providerMetadata).toMatchObject({ model: 'gpt-test-1', effort: 'medium' });
  });

  it('forces read-only sandbox for reviews', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-test-'));
    const argvOut = join(dir, 'argv.json');
    await runToCompletion(
      provider({ FAKE_ARGV_OUT: argvOut }),
      makeRequest({ mode: 'review', workspacePath: dir }),
    );
    expect(JSON.parse(readFileSync(argvOut, 'utf8'))).toEqual(
      expect.arrayContaining(['--sandbox', 'read-only']),
    );
  });

  it('reports an interruption from outside (handled SIGTERM, or killed by it) as retryable, not a failure', async () => {
    for (const env of [{ FAKE_EXIT: '143' }, { FAKE_SELF_SIGNAL: 'SIGTERM' }] as Record<string, string>[]) {
      const r = await runToCompletion(provider(env), makeRequest({ workspacePath: tmpdir() }));
      expect(r.status).toBe('failed');
      expect(r.error).toMatchObject({ code: 'EXECUTION_INTERRUPTED', retryable: true });
    }
  });

  it('reports a turn that stops without an end (Codex handles SIGTERM and exits 1) as an interruption', async () => {
    const run = (env: Record<string, string>) =>
      runToCompletion(provider(env), makeRequest({ workspacePath: tmpdir() }));
    const stopped = { FAKE_FIXTURE: fixture('jsonl/codex-stopped.jsonl') };
    expect((await run({ ...stopped, FAKE_EXIT: '1' })).error?.code).toBe('EXECUTION_INTERRUPTED');
    // A crash, and a CLI that never started its turn, stay failures.
    expect((await run({ ...stopped, FAKE_EXIT: '101' })).error?.code).toBe('PROVIDER_PROCESS_FAILED');
    const never = await run({ FAKE_FIXTURE: '/dev/null', FAKE_EXIT: '1' });
    expect(never.error?.code).toBe('PROVIDER_PROCESS_FAILED');
  });

  it('classifies usage-limit failures as rate limiting', async () => {
    const r = await runToCompletion(
      provider({ FAKE_FIXTURE: fixture('jsonl/codex-failed.jsonl'), FAKE_EXIT: '1' }),
      makeRequest({ workspacePath: tmpdir() }),
    );
    expect(r.status).toBe('failed');
    expect(r.error?.code).toBe('PROVIDER_RATE_LIMITED');
  });

  it('says when the usage limit ends, in the time zone of the CLI', async () => {
    const r = await runToCompletion(
      provider({ FAKE_FIXTURE: fixture('jsonl/codex-limit.jsonl'), FAKE_EXIT: '1' }),
      makeRequest({ workspacePath: tmpdir() }),
    );
    expect(r.error).toMatchObject({
      code: 'PROVIDER_RATE_LIMITED',
      retryAt: new Date(2099, 11, 28, 14, 24).toISOString(),
    });
  });

  it('enforces timeouts', async () => {
    const r = await runToCompletion(
      provider({ FAKE_SLEEP_MS: '10000' }),
      makeRequest({ workspacePath: tmpdir(), timeoutMs: 400 }),
    );
    expect(r.status).toBe('timed_out');
  });

  it('honours a cancel sent before the execution started (no race with CLI probing)', async () => {
    const p = provider({ FAKE_SLEEP_MS: '10000' });
    const req = makeRequest({ workspacePath: tmpdir() });
    await p.cancel(req.executionId);
    const started = Date.now();
    expect((await runToCompletion(p, req)).status).toBe('cancelled');
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('supports cancellation by execution id', async () => {
    const p = provider({ FAKE_SLEEP_MS: '10000' });
    const req = makeRequest({ workspacePath: tmpdir() });
    setTimeout(() => void p.cancel(req.executionId), 400);
    const r = await runToCompletion(p, req);
    expect(r.status).toBe('cancelled');
  });

  it('reports a missing binary as provider unavailable', async () => {
    const p = new CodexProvider({ binary: '/nonexistent/codex' });
    expect((await p.healthCheck()).status).toBe('unavailable');
  });
});

describe('folders the agent may not read', () => {
  it('replaces --sandbox with a permission profile that denies them, on the host', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-deny-'));
    const argvOut = join(dir, 'argv.json');
    const p = provider({ FAKE_FIXTURE: fixture('jsonl/codex-implement.jsonl'), FAKE_ARGV_OUT: argvOut });
    const base = makeRequest({ workspacePath: dir });
    await runToCompletion(p, { ...base, policy: { ...base.policy, deniedPaths: ['/data/answers'] } });
    const argv = JSON.parse(readFileSync(argvOut, 'utf8')) as string[];
    expect(argv).not.toContain('--sandbox');
    expect(argv).toContain('default_permissions="factory"');
    expect(argv).toContain('permissions.factory={extends=":workspace",filesystem={"/data/answers"="deny"}}');
  });
});
