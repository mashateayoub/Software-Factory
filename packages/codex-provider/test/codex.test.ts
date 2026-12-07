import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToCompletion, toProviderJsonSchema } from '@factory/provider-sdk';
import { ImplementationReportSchema, type AgentExecutionEvent } from '@factory/contracts';
import { CodexProvider, newCodexState, parseCodexLine } from '../src/index.js';
import { fixture, makeRequest } from '../../../tests/support/request.js';

const bin = fixture('bin/fake-codex.mjs');
const provider = (env: Record<string, string> = {}) => new CodexProvider({ binary: bin, extraEnv: env });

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

  it('classifies usage-limit failures as rate limiting', async () => {
    const r = await runToCompletion(
      provider({ FAKE_FIXTURE: fixture('jsonl/codex-failed.jsonl'), FAKE_EXIT: '1' }),
      makeRequest({ workspacePath: tmpdir() }),
    );
    expect(r.status).toBe('failed');
    expect(r.error?.code).toBe('PROVIDER_RATE_LIMITED');
  });

  it('enforces timeouts', async () => {
    const r = await runToCompletion(
      provider({ FAKE_SLEEP_MS: '10000' }),
      makeRequest({ workspacePath: tmpdir(), timeoutMs: 400 }),
    );
    expect(r.status).toBe('timed_out');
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
