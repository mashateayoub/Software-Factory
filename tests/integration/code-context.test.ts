// The code an agent is shown: what the task names, who uses it and which tests cover it (ADR 0025).
import { describe, expect, it } from 'vitest';
import { commitIndex } from '@factory/code-index';
import { CONTEXT_BUDGET_CHARS, assembleContext, codeContext, selectCode } from '@factory/orchestration';
import { repository } from '../../packages/code-index/test/support.js';
import { approve, createHarness, implReport, multiplyTask } from '../support/harness.js';

const FILES = {
  'src/cart/total.ts':
    'export function total(items: number[]) {\n  return items.reduce((a, b) => a + b, 0);\n}\nexport const VAT = 0.2;\n',
  'src/cart/index.ts': "export { total } from './total.js';\n",
  'src/checkout.ts': "import { total } from './cart/index.js';\nexport const pay = () => total([1]);\n",
  'src/unrelated.ts': "import { VAT } from './cart/total.js';\nexport const rate = VAT;\n",
  'test/total.test.ts': "import { total } from '../src/cart/total.js';\nit('adds up', () => total([]));\n",
  'test/checkout.test.ts': "import { pay } from '../src/checkout.js';\nit('pays', () => pay());\n",
  'tools/report.py': 'def report():\n    pass\n',
  'tools/test_report.py': 'def test_report():\n    assert True\n',
};
const task = (title: string, allowedPaths: string[]) => ({
  title,
  objective: title,
  description: '',
  acceptanceCriteria: [],
  allowedPaths,
});

describe('code context', () => {
  it('selects exactly the expected files, with a reason for each', async () => {
    const { repoPath, shas } = await repository(FILES);
    const index = await commitIndex(repoPath, shas[0]!);
    const pick = (t: ReturnType<typeof task>) =>
      selectCode(index, t).map((s) => [s.kind, s.symbol ? `${s.path} ${s.symbol.name}` : s.path, s.reason]);
    expect(pick(task('Make total round to cents', ['src/cart/**']))).toEqual([
      ['definition', 'src/cart/total.ts total', 'defines total, which the task names'],
      ['caller', 'src/checkout.ts', 'uses total'],
      ['test', 'test/total.test.ts', 'tests total'],
      ['outline', 'src/cart/index.ts', 'in the scope of the task'],
    ]);
    // A language without an index: paths and names still help.
    expect(pick(task('Change the report', ['tools/*.py']))).toEqual([
      ['test', 'tools/test_report.py', 'named after tools/report.py'],
      ['outline', 'tools/report.py', 'in the scope of the task'],
    ]);
  });

  it('is the code of the named commit, and leaves out what does not fit', async () => {
    const { repoPath, shas } = await repository(FILES, {
      'src/cart/total.ts': 'export function total() {\n  return "CHANGED";\n}\n',
    });
    const t = task('Make total round to cents', ['src/cart/**']);
    const old = await codeContext(repoPath, shas[0]!, t, 4_000);
    expect(old.text).toContain('items.reduce');
    expect(old.text).not.toContain('CHANGED');
    expect(old.manifest[0]).toMatchObject({
      source: 'code',
      id: `src/cart/total.ts@${shas[0]!.slice(0, 12)}`,
      kind: 'definition',
    });
    for (const budget of [0, 50, 150, 300, 1_000]) {
      const { text, manifest } = await codeContext(repoPath, shas[0]!, t, budget);
      expect(text.length).toBeLessThanOrEqual(budget);
      expect(manifest.reduce((n, m) => n + m.chars, 0)).toBeLessThanOrEqual(budget);
    }
  });

  it('reaches agents as untrusted data, within the budget of the whole context', async () => {
    const h = await createHarness({
      implement: () => ({
        edits: [{ path: 'src/math.js', content: 'export const add = (a, b) => a + b;\n' }],
        structuredOutput: implReport(),
      }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    for (let i = 0; i < 12; i++)
      await h.service.createKnowledge(
        h.projectId,
        { kind: 'convention', title: `Rule ${i}`, body: 'y'.repeat(1_200) },
        'me',
      );
    const t = await h.service.createTask(multiplyTask(h.projectId, { title: 'Change add' }), 'me');
    const ctx = await assembleContext(
      h.store,
      await h.service.getProject(h.projectId),
      t,
      'implement',
      'backend-engineer',
    );
    expect(ctx.items.reduce((n, i) => n + i.content.length, 0)).toBeLessThanOrEqual(CONTEXT_BUDGET_CHARS);
    const code = ctx.items.find((i) => i.kind === 'code')!;
    expect(code).toMatchObject({ trusted: false });
    expect(code.content).toContain('export function add(a, b)');
    await h.service.runNow(t.id);
    const impl = (await h.service.taskDetail(t.id)).executions.find((e) => e.mode === 'implement')!;
    expect(impl.contextManifest!.filter((m) => m.source === 'code')).toMatchObject([
      { title: 'src/math.js add', reason: 'defines add, which the task names' },
      { title: 'test/add.test.js', kind: 'test' },
    ]);
  });
});
