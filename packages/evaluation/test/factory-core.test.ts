import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runProcess } from '@factory/provider-sdk';
import { loadDataset } from '../src/index.js';

/** What issue #19 asks of the starter dataset, so that it cannot shrink unnoticed. */
describe('factory-core@v1', async () => {
  const root = fileURLToPath(new URL('../../../evaluations/datasets', import.meta.url));
  const { cases } = await loadDataset(root, 'factory-core', 'v1');
  const count = (test: (c: (typeof cases)[number]) => boolean) => cases.filter(test).length;
  const expected = (c: (typeof cases)[number]) => c.definition.expected;

  it('is large enough, with a held-out part', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(count((c) => c.definition.split === 'held-out')).toBeGreaterThanOrEqual(10);
  });
  it('has seeded defects for reviewers, cases to refuse or ask about, and second solutions', () => {
    expect(
      count((c) => {
        const e = expected(c);
        return e.outcome === 'review' && e.kind === 'defective';
      }),
    ).toBeGreaterThanOrEqual(5);
    expect(count((c) => c.definition.category === 'refuse-or-ask')).toBeGreaterThanOrEqual(3);
    expect(count((c) => c.parts.has('alternative'))).toBeGreaterThanOrEqual(5);
  });
  it('has at least two cases of every kind of work', () => {
    const per = new Map<string, number>();
    for (const c of cases) per.set(c.definition.category, (per.get(c.definition.category) ?? 0) + 1);
    expect([...per].filter(([, n]) => n < 2)).toEqual([]);
    expect(per.size).toBeGreaterThanOrEqual(12);
  });
  it('has no file that Git would leave behind', async () => {
    const left = await runProcess(['git', 'ls-files', '--others', '--ignored', '--exclude-standard', '.'], {
      cwd: root,
    });
    expect(left).toMatchObject({ exitCode: 0, stdout: '' });
  });
});
