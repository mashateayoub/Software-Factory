import { describe, expect, it } from 'vitest';
import type { ArchitectureRule } from '@factory/contracts';
import {
  architectureViolations,
  indexCommit,
  introducedViolations,
  isTestFile,
  readBlobs,
  readTree,
  testCases,
  weakenedTests,
} from '@factory/code-index';
import { repository } from './support.js';

describe('reading a commit', () => {
  it('reads blobs byte for byte, also with multi-byte text, empty files and odd names', async () => {
    const { repoPath, shas } = await repository({ 'a é.txt': 'héllo → ✓\n', 'empty.txt': '', 'b.txt': 'x' });
    const tree = await readTree(repoPath, shas[0]!);
    expect([...tree.keys()].sort()).toEqual(['a é.txt', 'b.txt', 'empty.txt']);
    const blobs = await readBlobs(
      repoPath,
      [...tree.values()].map((f) => f.oid),
    );
    expect([...tree.values()].map((f) => blobs.get(f.oid)).sort()).toEqual(['', 'héllo → ✓\n', 'x']);
  });

  it('resolves relative, workspace, alias and external imports, and finds symbols', async () => {
    const { repoPath, shas } = await repository({
      'packages/core/package.json': '{"name":"@x/core","exports":{".":"./src/index.ts"}}',
      'packages/core/src/index.ts': "export { add } from './math.js';\n",
      'packages/core/src/math.ts':
        'function add(a: number) { return a; }\nexport { add };\nexport class Sum { total() {} }\nexport const inc = () => 1;\n',
      'app/tsconfig.json': '{ // comment\n "compilerOptions": { "paths": { "@/*": ["./src/*"] }, }, }',
      'app/src/main.tsx':
        "import { add } from '@x/core';\nimport ui from '@/ui';\nimport type { X } from '../../packages/core/src/math';\nimport express from 'express';\nconst y = await import('./lazy.js');\n",
      'app/src/ui/index.ts': 'export default 1;',
      'app/src/lazy.ts': '',
      'node_modules/z/index.js': "import 'nope';",
    });
    const index = await indexCommit(repoPath, shas[0]!);
    expect(index.modules.get('app/src/main.tsx')!.imports.map((i) => i.target)).toEqual([
      'packages/core/src/index.ts',
      'app/src/ui/index.ts',
      'packages/core/src/math.ts',
      'npm:express',
      'app/src/lazy.ts',
    ]);
    expect(index.importers.get('packages/core/src/math.ts')).toEqual([
      'app/src/main.tsx',
      'packages/core/src/index.ts',
    ]);
    expect(
      index.modules
        .get('packages/core/src/math.ts')!
        .symbols.map((s) => [s.name, s.kind, s.exported, s.line]),
    ).toEqual([
      ['add', 'function', true, 1],
      ['Sum', 'class', true, 3],
      ['Sum.total', 'method', false, 3],
      ['inc', 'function', true, 4],
    ]);
    expect(index.modules.has('node_modules/z/index.js')).toBe(false);
  });
});

describe('architecture rules', () => {
  const rule = (r: object) => ({ id: 'r', reason: 'because', ...r }) as ArchitectureRule;
  const check = async (files: Record<string, string>, ...rules: ArchitectureRule[]) => {
    const { repoPath, shas } = await repository(files);
    return architectureViolations(await indexCommit(repoPath, shas[0]!), rules);
  };

  it('forbid, only and entry name the file, line and target', async () => {
    const files = {
      'domain/a.ts': "import './b';\nimport '../db/client';\nimport 'express';\n",
      'domain/b.ts': '',
      'db/client.ts': '',
      'db/index.ts': "import './client';\n",
    };
    expect(await check(files, rule({ kind: 'forbid', from: ['domain/**'], to: ['db/**'] }))).toEqual([
      {
        rule: 'r',
        file: 'domain/a.ts',
        line: 2,
        target: 'db/client.ts',
        message: 'must not import db/client.ts',
      },
    ]);
    expect(
      (await check(files, rule({ kind: 'forbid', from: ['domain/**'], to: ['npm:express'] }))).map(
        (v) => v.line,
      ),
    ).toEqual([3]);
    expect(
      (await check(files, rule({ kind: 'only', from: ['domain/**'], to: ['shared/**'] }))).map(
        (v) => v.target,
      ),
    ).toEqual(['db/client.ts']);
    const entry = await check(files, rule({ kind: 'entry', area: 'db/**', entry: ['db/index.ts'] }));
    expect(entry).toMatchObject([{ file: 'domain/a.ts', target: 'db/client.ts' }]);
    expect(entry[0]!.message).toContain('import db/index.ts instead');
  });

  it('finds what a workspace package offers, as Node.js would', async () => {
    const offers = async (manifest: object, specifier: string, files: string[]) => {
      const { repoPath, shas } = await repository({
        'p/package.json': JSON.stringify({ name: '@x/p', ...manifest }),
        'app.ts': `import '${specifier}';\n`,
        ...Object.fromEntries(files.map((f) => [`p/${f}`, 'export {};\n'])),
      });
      return (await indexCommit(repoPath, shas[0]!)).modules.get('app.ts')!.imports[0]!.path;
    };
    const js = './src/index.js';
    for (const exports of [
      js,
      { '.': js },
      { import: js, default: './other.js' },
      { '.': { types: './index.d.ts', import: { node: js }, require: './index.cjs' } },
      { '.': [{ browser: './web.js' }, js] },
    ])
      expect(await offers({ exports }, '@x/p', ['src/index.ts', 'other.ts'])).toBe('p/src/index.ts');
    // Built files are not committed; a package without `exports` offers every file.
    expect(await offers({ main: './dist/index.js' }, '@x/p', ['src/index.ts'])).toBe('p/src/index.ts');
    expect(await offers({}, '@x/p', ['index.js'])).toBe('p/index.js');
    expect(await offers({}, '@x/p/src/a', ['src/a.ts'])).toBe('p/src/a.ts');
    const parts = { './*': './src/*.js', './ui/*': { default: './src/ui/*.tsx' } };
    expect(await offers({ exports: parts }, '@x/p/a', ['src/a.ts'])).toBe('p/src/a.ts');
    expect(await offers({ exports: parts }, '@x/p/ui/button', ['src/ui/button.tsx'])).toBe(
      'p/src/ui/button.tsx',
    );
    expect(await offers({ exports: { '.': js } }, '@x/p/src/a', ['src/a.ts'])).toBeNull(); // not offered
  });

  it('two packages with conditional exports that need each other are a cycle', async () => {
    const manifest = (name: string) =>
      JSON.stringify({ name, exports: { '.': { import: './src/index.js', default: './src/index.js' } } });
    const { repoPath, shas } = await repository({
      'a/package.json': manifest('@x/a'),
      'b/package.json': manifest('@x/b'),
      'a/src/index.ts': "import '@x/b';\n",
      'b/src/index.ts': "import '@x/a';\n",
    });
    const index = await indexCommit(repoPath, shas[0]!);
    expect(architectureViolations(index, [rule({ kind: 'no-cycles', within: ['**'] })])).toHaveLength(1);
  });

  it('every way to write an import counts', async () => {
    const forbid = rule({ kind: 'forbid', from: ['src/**'], to: ['npm:*', 'db/**'] });
    const ways = [
      "import fs = require('express');",
      "export import fs = require('express');",
      "const fs = require('express');",
      "const db = () => import('../db/x', { with: { type: 'json' } });",
      "type X = import('../db/x').X;",
      "export * as db from '../db/x';",
    ];
    for (const way of ways)
      expect(await check({ 'src/a.ts': `// first\n${way}\n`, 'db/x.ts': '' }, forbid), way).toMatchObject([
        { file: 'src/a.ts', line: 2 },
      ]);
    // Another name for something in this file is not an import.
    expect(
      await check({ 'src/a.ts': 'namespace A { export const b = 1; }\nimport c = A.b;\n' }, forbid),
    ).toEqual([]);
    // Types are gone when the program runs, so they make no cycle.
    const cycles = rule({ kind: 'no-cycles', within: ['**'] });
    const back = (text: string) => check({ 'a.ts': "import './b';\n", 'b.ts': `${text}\n` }, cycles);
    expect(await back("import a = require('./a');")).toHaveLength(1);
    expect(await back("import type a = require('./a');")).toEqual([]);
    expect(await back("type A = import('./a').A;")).toEqual([]);
  });

  it('a new cycle is found also where files were already in one', async () => {
    const r = [rule({ kind: 'no-cycles', within: ['**'] })];
    const introduced = async (before: Record<string, string>, after: Record<string, string>) => {
      const { repoPath, shas } = await repository(before, after);
      const [base, head] = [await indexCommit(repoPath, shas[0]!), await indexCommit(repoPath, shas[1]!)];
      return introducedViolations(architectureViolations(base, r), architectureViolations(head, r));
    };
    const old = { 'a.ts': "import './b';\n", 'b.ts': "import './a';\n", 'c.ts': '', 'd.ts': '' };
    expect(
      await introduced(old, { 'b.ts': "import './a';\nimport './c';\n", 'c.ts': "import './b';\n" }),
    ).toMatchObject([{ file: 'b.ts', line: 2, message: 'import cycle: b.ts → c.ts → b.ts' }]);
    // The old one stays allowed, also when lines move or something harmless is added.
    expect(await introduced(old, { 'b.ts': "// moved\nimport './d';\nimport './a';\n" })).toEqual([]);
    const three = { 'a.ts': "import './b';\n", 'b.ts': "import './c';\n", 'c.ts': "import './a';\n" };
    expect(await introduced(three, { 'a.ts': "import './b';\nimport './c';\n" })).toMatchObject([
      { message: 'import cycle: a.ts → c.ts → a.ts' },
    ]);
  });

  it('finds a cycle once, shows its path, and ignores type-only imports', async () => {
    const cycle = {
      'a.ts': "import './b';\n",
      'b.ts': "import './c';\n",
      'c.ts': "import './a';\n",
      'd.ts': "import './a';\n",
    };
    const r = rule({ kind: 'no-cycles', within: ['**'] });
    expect(await check(cycle, r)).toMatchObject([{ message: 'import cycle: a.ts → b.ts → c.ts → a.ts' }]);
    expect(await check({ ...cycle, 'c.ts': "import type { X } from './a';\n" }, r)).toEqual([]);
    for (const erased of ["import { type X } from './a';", "export { type X, type Y } from './a';"])
      expect(await check({ ...cycle, 'c.ts': `${erased}\n` }, r)).toEqual([]);
    // One value, or an import for its effect, is still there when the program runs.
    for (const kept of [
      "import { type X, y } from './a';",
      "import d, { type X } from './a';",
      "import {} from './a';",
    ])
      expect(await check({ ...cycle, 'c.ts': `${kept}\n` }, r)).toHaveLength(1);
  });

  it('an old violation is not new when its line moves; another one in the same file is', async () => {
    const r = rule({ kind: 'forbid', from: ['a.ts'], to: ['x/**'] });
    const { repoPath, shas } = await repository(
      { 'a.ts': "import './x/one';\n", 'x/one.ts': '', 'x/two.ts': '' },
      { 'a.ts': "\n\nimport './x/one';\nimport './x/two';\n" },
    );
    const [base, head] = [await indexCommit(repoPath, shas[0]!), await indexCommit(repoPath, shas[1]!)];
    expect(
      introducedViolations(architectureViolations(base, [r]), architectureViolations(head, [r])),
    ).toMatchObject([{ target: 'x/two.ts', line: 4 }]);
  });
});

describe('tests a change weakens', () => {
  it('tells never, sometimes and always skipped apart', () => {
    const js = (text: string) => {
      const [t] = testCases('a.test.js', text);
      return t!.skipped ? 'always' : t!.conditional ? 'sometimes' : 'never';
    };
    for (const runs of [
      "test('x', { skip: false }, () => {});",
      "test('x', { todo:false, timeout: 5 }, () => {});",
      "test('x', { name: 'skip: true' }, () => {});",
      "test('x', { skip: '' }, () => {});",
    ])
      expect([runs, js(runs)]).toEqual([runs, 'never']);
    for (const depends of [
      "test('x', { skip: !docker }, () => {});",
      "test('x', { skip }, () => {});",
      "it.skipIf(!docker)('x', () => {});",
      "describe.runIf(linux)('s', () => { it('x', () => {}); });",
      "test('x', (t) => { if (!docker) t.skip(); });",
    ])
      expect([depends, js(depends)]).toEqual([depends, 'sometimes']);
    for (const never of [
      "test('x', { skip: true }, () => {});",
      "test('x', { skip: 'broken' }, () => {});",
      "test('x', (t) => { t.skip('broken'); });",
    ])
      expect([never, js(never)]).toEqual([never, 'always']);
    const go = (body: string) => testCases('a_test.go', `func TestA(t *testing.T) {\n${body}\n}\n`)[0];
    expect(go('\tif testing.Short() {\n\t\tt.Skip()\n\t}')).toMatchObject({
      skipped: false,
      conditional: true,
    });
    expect(go('\tt.Skip()')).toMatchObject({ skipped: true });
    const py = (d: string) => testCases('test_a.py', `${d}\ndef test_a():\n    assert 1\n`)[0];
    expect(py("@pytest.mark.skipif(win, reason='x')")).toMatchObject({ skipped: false, conditional: true });
    expect(py('@pytest.mark.skip')).toMatchObject({ skipped: true });
  });

  it('a condition added to a test weakens it, and a conditional test counts when it goes', () => {
    const file = (text: string) => [{ path: 'a.test.js', text }];
    const plain = "test('x', () => { expect(1).toBe(1); });";
    const depends = "test('x', { skip: !docker }, () => { expect(1).toBe(1); });";
    const off = "test('x', { skip: false }, () => { expect(1).toBe(1); });";
    const kinds = (a: string, b: string) => weakenedTests(file(a), file(b)).map((w) => w.kind);
    expect(kinds(plain, off)).toEqual([]);
    expect(kinds(off, '')).toEqual(['removed']);
    expect(kinds(plain, depends)).toEqual(['skipped']);
    expect(kinds(depends, depends)).toEqual([]);
    expect(kinds(depends, plain)).toEqual([]);
    expect(kinds(depends, '')).toEqual(['removed']);
  });

  it('reads JavaScript, Python and Go tests', () => {
    const read = (path: string, text: string) =>
      testCases(path, text).map(({ name, skipped, assertions }) => ({ name, skipped, assertions }));
    expect(
      read(
        'a.test.ts',
        "describe('s', () => { it('one', () => { expect(1).toBe(1); assert.equal(1, 1); }); it.skip('two', () => {}); it.todo('three'); });",
      ),
    ).toEqual([
      { name: 's > one', skipped: false, assertions: 2 },
      { name: 's > two', skipped: true, assertions: 0 },
      { name: 's > three', skipped: true, assertions: 0 },
    ]);
    expect(
      read(
        'test_a.py',
        'def test_one():\n    assert 1\n\n@pytest.mark.skip\ndef test_two():\n    assert 2\n',
      ),
    ).toMatchObject([
      { name: 'test_one', skipped: false },
      { name: 'test_two', skipped: true },
    ]);
    expect(read('a_test.go', 'func TestA(t *testing.T) {\n t.Skip()\n}\n')).toMatchObject([
      { name: 'TestA', skipped: true },
    ]);
    expect(['src/a.ts', 'src/latest.ts', 'docs/test.md'].some(isTestFile)).toBe(false);
    expect(['test/a.js', 'src/a.spec.tsx', 'pkg/test_a.py', 'x_test.go'].every(isTestFile)).toBe(true);
  });

  it('reports removed, skipped and emptied tests; moving or strengthening one is fine', () => {
    const file = (path: string, ...tests: Array<[string, number, boolean?]>) => ({
      path,
      text: tests
        .map(([n, a, skip]) => `it${skip ? '.skip' : ''}('${n}', () => { ${'expect(1);'.repeat(a)} });`)
        .join('\n'),
    });
    const base = [file('a.test.js', ['gone', 1], ['off', 1], ['less', 2], ['moved', 1], ['more', 1])];
    const head = [
      file('a.test.js', ['off', 1, true], ['less', 1], ['more', 3]),
      file('b.test.js', ['moved', 1]),
    ];
    expect(weakenedTests(base, head).map((w) => [w.kind, w.name])).toEqual([
      ['removed', 'gone'],
      ['skipped', 'off'],
      ['fewer-assertions', 'less'],
    ]);
    expect(weakenedTests(base, base)).toEqual([]);
  });
});
