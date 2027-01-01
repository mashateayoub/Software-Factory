import { describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToCompletion, toProviderJsonSchema } from '@factory/provider-sdk';
import { ReviewResultSchema } from '@factory/contracts';
import { ClaudeCodeProvider, detectShellSandbox } from '../src/index.js';
import { fixture, makeRequest } from '../../../tests/support/request.js';

const bin = fixture('bin/fake-claude.mjs');
const provider = (env: Record<string, string> = {}, shellSandbox = true) =>
  new ClaudeCodeProvider({ binary: bin, extraEnv: env, shellSandbox });

/** Copy a fixture with its `/ws` paths rewritten to a real temp workspace. */
function workspaceFixture(name: string) {
  const ws = mkdtempSync(join(tmpdir(), 'claude-ws-'));
  const file = join(ws, '..', `${name}-${Math.random().toString(36).slice(2)}.jsonl`);
  writeFileSync(file, readFileSync(fixture(`jsonl/${name}.jsonl`), 'utf8').replaceAll('/ws/', `${ws}/`));
  return { ws, file };
}

describe('ClaudeCodeProvider (fake binary)', () => {
  it('discovers capabilities and auth method', async () => {
    const p = provider();
    expect(await p.getCapabilities()).toMatchObject({
      installed: true,
      version: '2.1.337',
      structuredOutput: true,
      budgetLimit: true,
      toolAllowlist: true,
    });
    expect(await p.healthCheck()).toMatchObject({
      status: 'healthy',
      authenticated: true,
      authMethod: 'claude.ai',
    });
  });

  it('review: read-only tools, no write tools even if requested, structured findings parsed', async () => {
    const { ws, file } = workspaceFixture('claude-review');
    const argvOut = join(ws, '..', `argv-${Date.now()}.json`);
    const p = provider({ FAKE_FIXTURE: file, FAKE_ARGV_OUT: argvOut });
    const r = await runToCompletion(
      p,
      makeRequest({
        mode: 'review',
        workspacePath: ws,
        allowedTools: ['Read', 'Edit'],
        outputSchema: toProviderJsonSchema(ReviewResultSchema),
        maxBudgetUsd: 0.5,
      }),
    );
    expect(r.status).toBe('succeeded');
    expect(ReviewResultSchema.parse(r.structuredOutput).findings[0]?.severity).toBe('high');
    expect(r.usage).toMatchObject({ source: 'reported', costUsd: 0.0123, inputTokens: 900 });
    expect(r.commandsExecuted).toEqual(['git diff HEAD']);
    const argv = JSON.parse(readFileSync(argvOut, 'utf8')) as string[];
    const allowed = argv[argv.indexOf('--allowedTools') + 1]!;
    expect(allowed).toBe('Read');
    expect(argv[argv.indexOf('--disallowedTools') + 1]).toMatch(/Edit/);
    expect(argv).toEqual(
      expect.arrayContaining([
        '--permission-mode',
        'dontAsk',
        '--setting-sources',
        '',
        '--strict-mcp-config',
        '--max-budget-usd',
        '0.5',
      ]),
    );
    expect(argv.join(' ')).not.toMatch(/bypassPermissions|dangerously/);
  });

  it('passes a configured effort and records it; an older CLI without --effort refuses rather than drop it', async () => {
    const { ws, file } = workspaceFixture('claude-implement');
    const run = async (env: Record<string, string>, effort?: string) => {
      const argvOut = join(ws, '..', `argv-${Date.now()}-${Math.random()}.json`);
      const r = await runToCompletion(
        provider({ FAKE_FIXTURE: file, FAKE_ARGV_OUT: argvOut, ...env }),
        makeRequest({ workspacePath: ws, ...(effort ? { effort, model: 'claude-test' } : {}) }),
      );
      let argv: string[] = [];
      try {
        argv = JSON.parse(readFileSync(argvOut, 'utf8')) as string[];
      } catch {
        // not started
      }
      return { r, argv };
    };
    const set = await run({}, 'high');
    expect(set.argv[set.argv.indexOf('--effort') + 1]).toBe('high');
    expect(set.argv[set.argv.indexOf('--model') + 1]).toBe('claude-test');
    expect(set.r.providerMetadata).toMatchObject({ effort: 'high' });
    const unset = await run({});
    expect(unset.argv).not.toContain('--effort');
    expect(unset.r.providerMetadata).toMatchObject({ effort: 'cli default' });
    // Refused before the CLI starts (the orchestrator records it as a failed execution).
    await expect(run({ FAKE_OLD_HELP: '1' }, 'high')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringMatching(/no --effort option/),
    });
  });

  it('sends only the allowed tool definitions when the CLI supports --tools, and never loads settings files', async () => {
    const { ws, file } = workspaceFixture('claude-implement');
    const argvOf = async (env: Record<string, string>) => {
      const argvOut = join(ws, '..', `argv-${Date.now()}-${Math.random()}.json`);
      await runToCompletion(
        provider({ FAKE_FIXTURE: file, FAKE_ARGV_OUT: argvOut, ...env }),
        makeRequest({ workspacePath: ws }),
      );
      return JSON.parse(readFileSync(argvOut, 'utf8')) as string[];
    };
    const current = await argvOf({});
    expect(current[current.indexOf('--setting-sources') + 1]).toBe('');
    // Implement defaults: Read, Glob, Grep, Bash(...) patterns, Edit, Write → base tool names only.
    expect(current[current.indexOf('--tools') + 1]).toBe('Read,Glob,Grep,Bash,Edit,Write');
    const old = await argvOf({ FAKE_OLD_HELP: '1' });
    expect(old).not.toContain('--tools');
    expect(old[old.indexOf('--setting-sources') + 1]).toBe('');
  });

  it('implement: tracks file changes relative to the workspace and parses JSON from result text', async () => {
    const { ws, file } = workspaceFixture('claude-implement');
    const r = await runToCompletion(
      provider({ FAKE_FIXTURE: file }),
      makeRequest({ workspacePath: ws, outputSchema: { type: 'object' } }),
    );
    expect(r.status).toBe('succeeded');
    expect(r.filesCreated).toEqual(['src/new.js']);
    expect(r.filesModified).toEqual(['src/math.js']);
    expect(r.structuredOutput).toEqual({ summary: 'ok', testsAddedOrUpdated: [], remainingIssues: [] });
  });

  it('maps budget stop to budget_exhausted', async () => {
    const r = await runToCompletion(
      provider({ FAKE_FIXTURE: fixture('jsonl/claude-budget.jsonl'), FAKE_EXIT: '1' }),
      makeRequest({ workspacePath: tmpdir() }),
    );
    expect(r.status).toBe('budget_exhausted');
    expect(r.error?.code).toBe('BUDGET_EXHAUSTED');
  });

  it('says when the usage limit ends', async () => {
    const r = await runToCompletion(
      provider({ FAKE_FIXTURE: fixture('jsonl/claude-limit.jsonl'), FAKE_EXIT: '1' }),
      makeRequest({ workspacePath: tmpdir() }),
    );
    expect(r.error).toMatchObject({
      code: 'PROVIDER_RATE_LIMITED',
      retryAt: new Date(4102448400_000).toISOString(),
    });
  });

  it('reports an interruption from outside (handled SIGTERM, or killed by it) as retryable, not a failure', async () => {
    for (const env of [{ FAKE_EXIT: '143' }, { FAKE_SELF_SIGNAL: 'SIGTERM' }] as Record<string, string>[]) {
      const r = await runToCompletion(provider(env), makeRequest({ workspacePath: tmpdir() }));
      expect(r.status).toBe('failed');
      expect(r.error).toMatchObject({ code: 'EXECUTION_INTERRUPTED', retryable: true });
    }
    // An ordinary non-zero exit is still an ordinary failure.
    const plain = await runToCompletion(
      provider({ FAKE_EXIT: '1' }),
      makeRequest({ workspacePath: tmpdir() }),
    );
    expect(plain.error?.code).not.toBe('EXECUTION_INTERRUPTED');
  });

  it('fails when no result event arrives', async () => {
    const r = await runToCompletion(provider({}), makeRequest({ workspacePath: tmpdir() }));
    expect(r.status).toBe('failed');
  });

  it('enforces timeouts', async () => {
    const r = await runToCompletion(
      provider({ FAKE_SLEEP_MS: '10000' }),
      makeRequest({ workspacePath: tmpdir(), timeoutMs: 400 }),
    );
    expect(r.status).toBe('timed_out');
  });

  it('implementers get a shell only inside the sandbox; without one, no shell at all', async () => {
    const { ws, file } = workspaceFixture('claude-implement');
    const argvOf = async (shellSandbox: boolean, mode: 'implement' | 'review') => {
      const argvOut = join(ws, '..', `argv-${Math.random()}.json`);
      await runToCompletion(
        provider({ FAKE_FIXTURE: file, FAKE_ARGV_OUT: argvOut }, shellSandbox),
        makeRequest({ workspacePath: ws, mode }),
      );
      return JSON.parse(readFileSync(argvOut, 'utf8')) as string[];
    };
    const after = (argv: string[], flag: string) => argv[argv.indexOf(flag) + 1] ?? '';

    const sandboxed = await argvOf(true, 'implement');
    expect(JSON.parse(after(sandboxed, '--settings'))).toEqual({
      sandbox: { enabled: true, autoAllowBashIfSandboxed: true },
    });
    expect(after(sandboxed, '--allowedTools')).toContain('Bash(npm test:*)');
    for (const denied of ['Bash(git push:*)', 'Bash(git commit:*)', 'Bash(curl:*)', 'Bash(sudo:*)'])
      expect(after(sandboxed, '--disallowedTools')).toContain(denied);

    const noSandbox = await argvOf(false, 'implement');
    expect(noSandbox).not.toContain('--settings');
    expect(after(noSandbox, '--allowedTools')).not.toContain('Bash');
    expect(after(noSandbox, '--tools')).toBe('Read,Glob,Grep,Edit,Write');

    // Read-only modes never get the sandbox's auto-allow (it would permit writes in the workspace).
    const review = await argvOf(true, 'review');
    expect(review).not.toContain('--settings');
    expect(after(review, '--disallowedTools')).toMatch(/Edit/);
  });

  it('detects a usable sandbox by creating one, not by finding the binary', async () => {
    // A bwrap that exists but cannot create namespaces (as inside most containers) must not count.
    const dir = mkdtempSync(join(tmpdir(), 'fake-bwrap-'));
    const fake = join(dir, 'bwrap');
    writeFileSync(
      fake,
      '#!/bin/sh\n[ "$1" = "--version" ] && { echo "bubblewrap 0.9.0"; exit 0; }\necho "No permissions to create new namespace" >&2; exit 1\n',
    );
    chmodSync(fake, 0o755);
    expect(await detectShellSandbox(fake)).toBe(false);
  });
});

describe('folders the agent may not read', () => {
  it('denies them to the file tools and to the shell sandbox', async () => {
    const { ws, file } = workspaceFixture('claude-implement');
    const argvOut = join(ws, '..', `argv-deny-${Date.now()}.json`);
    const base = makeRequest({ workspacePath: ws });
    await runToCompletion(provider({ FAKE_FIXTURE: file, FAKE_ARGV_OUT: argvOut }), {
      ...base,
      policy: { ...base.policy, deniedPaths: ['/data/answers'] },
    });
    const argv = JSON.parse(readFileSync(argvOut, 'utf8')) as string[];
    const settings = JSON.parse(argv[argv.indexOf('--settings') + 1]!);
    expect(settings.permissions.deny).toEqual(['Read(//data/answers/**)']);
    expect(settings.sandbox).toMatchObject({ enabled: true, filesystem: { denyRead: ['/data/answers'] } });
  });

  it('gives a read-only execution no shell when folders must stay unread', async () => {
    const { ws, file } = workspaceFixture('claude-implement');
    const argvOut = join(ws, '..', `argv-shell-${Date.now()}.json`);
    const argvFor = async (deniedPaths: string[]) => {
      const base = makeRequest({ workspacePath: ws, mode: 'review', allowedTools: [] });
      await runToCompletion(provider({ FAKE_FIXTURE: file, FAKE_ARGV_OUT: argvOut }), {
        ...base,
        policy: { ...base.policy, sandbox: 'read-only', deniedPaths },
      });
      const argv = JSON.parse(readFileSync(argvOut, 'utf8')) as string[];
      return argv[argv.indexOf('--allowedTools') + 1]!;
    };
    expect(await argvFor([])).toContain('Bash(git diff:*)');
    expect(await argvFor(['/data/answers'])).not.toContain('Bash');
  });
});
