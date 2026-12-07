import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gatesPassed, runGates } from '../src/index.js';

describe('runGates', () => {
  const ws = mkdtempSync(join(tmpdir(), 'gates-'));
  writeFileSync(join(ws, 'ok.mjs'), 'console.log("2 tests passed")');
  writeFileSync(
    join(ws, 'fail.mjs'),
    'console.error("expected 6 got 5 token=sk-ant-api03-secretsecretsecret"); process.exit(1)',
  );
  const artifactDir = join(ws, '.artifacts');

  it('passes when commands succeed and stores evidence', async () => {
    const r = await runGates({
      workspacePath: ws,
      artifactDir,
      commands: [{ gate: 'D', name: 'unit', argv: ['node', 'ok.mjs'], timeoutMs: 10_000 }],
    });
    expect(r.find((g) => g.gate === 'D')?.status).toBe('PASSED');
    expect(r.find((g) => g.gate === 'C')?.status).toBe('NOT_APPLICABLE');
    expect(gatesPassed(r)).toBe(true);
    expect(readFileSync(r[1]!.evidence[0]!.artifactPath!, 'utf8')).toContain('2 tests passed');
  });

  it('fails on non-zero exit and redacts secrets in evidence', async () => {
    const r = await runGates({
      workspacePath: ws,
      artifactDir,
      commands: [{ gate: 'D', name: 'unit', argv: ['node', 'fail.mjs'], timeoutMs: 10_000 }],
    });
    const d = r.find((g) => g.gate === 'D')!;
    expect(d.status).toBe('FAILED');
    expect(d.blocking).toBe(true);
    expect(d.evidence[0]!.stderrTail).toContain('expected 6 got 5');
    expect(d.evidence[0]!.stderrTail).not.toContain('secretsecret');
  });

  it('blocks commands denied by policy without running them', async () => {
    const r = await runGates({
      workspacePath: ws,
      artifactDir,
      commands: [{ gate: 'C', name: 'evil', argv: ['bash', '-c', 'echo hi'], timeoutMs: 1000 }],
    });
    expect(r[0]).toMatchObject({ gate: 'C', status: 'FAILED', blocking: true });
    expect(r[0]!.evidence[0]!.exitCode).toBeNull();
  });

  it('warns when no tests are configured', async () => {
    const r = await runGates({ workspacePath: ws, artifactDir, commands: [] });
    expect(r.find((g) => g.gate === 'D')).toMatchObject({ status: 'WARNING', blocking: false });
  });
});
