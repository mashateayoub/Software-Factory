import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runToCompletion } from '@factory/provider-sdk';
import { MockAgentProvider } from '../src/index.js';
import { makeRequest } from '../../../tests/support/request.js';

describe('MockAgentProvider', () => {
  it('writes scripted edits in implement mode', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mock-'));
    const p = new MockAgentProvider(() => ({ edits: [{ path: 'src/a.js', content: 'x' }] }));
    const r = await runToCompletion(p, makeRequest({ workspacePath: dir }));
    expect(r.status).toBe('succeeded');
    expect(readFileSync(join(dir, 'src/a.js'), 'utf8')).toBe('x');
  });

  it('never writes in review mode', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mock-'));
    const p = new MockAgentProvider(() => ({ edits: [{ path: 'evil.js', content: 'x' }] }));
    await runToCompletion(
      p,
      makeRequest({
        mode: 'review',
        workspacePath: dir,
        policy: { sandbox: 'read-only', networkAccess: false, autonomyLevel: 2 },
      }),
    );
    expect(existsSync(join(dir, 'evil.js'))).toBe(false);
  });

  it('rejects edits escaping the workspace', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mock-'));
    const p = new MockAgentProvider(() => ({ edits: [{ path: '../escape.js', content: 'x' }] }));
    await expect(runToCompletion(p, makeRequest({ workspacePath: dir }))).rejects.toThrow(
      /escapes workspace/,
    );
  });

  it('honours timeout and cancellation', async () => {
    const p = new MockAgentProvider(() => ({ delayMs: 5000 }));
    expect((await runToCompletion(p, makeRequest({ timeoutMs: 100 }))).status).toBe('timed_out');
    const req = makeRequest();
    setTimeout(() => void p.cancel(req.executionId), 100);
    expect((await runToCompletion(p, req)).status).toBe('cancelled');
  });
});
