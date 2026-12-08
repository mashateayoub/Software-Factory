import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { CancellationRegistry, runProcess, minimalEnv } from '../src/index.js';

const bin = fileURLToPath(new URL('../../../tests/fixtures/bin/lines-then-sleep.mjs', import.meta.url));

describe('runProcess', () => {
  it('streams stdout lines and reports exit code', async () => {
    const lines: string[] = [];
    const r = await runProcess([bin, '3'], { onStdoutLine: (l) => void lines.push(l) });
    expect(r.exitCode).toBe(0);
    expect(lines.slice(0, 3)).toEqual(['{"i":0}', '{"i":1}', '{"i":2}']);
  });

  it('does not leak non-allowlisted env vars (least privilege)', async () => {
    process.env.DATABASE_URL = 'postgresql://x:y@h/db';
    try {
      const r = await runProcess([bin, '0']);
      expect(r.stdout).toContain('ENV_DB=unset');
      expect(minimalEnv()).not.toHaveProperty('DATABASE_URL');
    } finally {
      delete process.env.DATABASE_URL;
    }
  });

  it('enforces timeouts', async () => {
    const r = await runProcess([bin, '1', '10000'], { timeoutMs: 300, killGraceMs: 200 });
    expect(r.timedOut).toBe(true);
    expect(r.durationMs).toBeLessThan(5000);
  });

  it('supports cancellation', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 200);
    const r = await runProcess([bin, '1', '10000'], { signal: ac.signal, killGraceMs: 200 });
    expect(r.cancelled).toBe(true);
  });

  it('reports spawn failures without throwing', async () => {
    const r = await runProcess(['/nonexistent/definitely-not-here']);
    expect(r.spawnFailed).toBe(true);
    expect(r.exitCode).toBeNull();
  });
});

describe('CancellationRegistry', () => {
  it('honours a cancel that arrives before the execution registers', () => {
    const r = new CancellationRegistry();
    expect(r.cancel('e1')).toBe(false); // not running yet…
    const c = r.register('e1'); // …but it starts already aborted
    expect(c.signal.aborted).toBe(true);
    expect((c.signal.reason as { code?: string }).code).toBe('EXECUTION_CANCELLED');
    r.release('e1');
    expect(r.register('e1').signal.aborted).toBe(false); // released: no stale cancellation
  });
});
