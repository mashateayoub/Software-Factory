import { describe, expect, it } from 'vitest';
import { commitIndex, usesOf } from '@factory/code-index';
import { repository } from './support.js';

describe('who uses a symbol', () => {
  it('follows re-exports, renames, namespaces and cycles', async () => {
    const { repoPath, shas } = await repository({
      'lib/price.ts': 'export function price() {}\nexport const other = 1;\n',
      'lib/index.ts':
        "export * from './price.js';\nexport { price as cost } from './price.js';\nexport * from './loop.js';\n",
      'lib/loop.ts': "export * from './index.js';\n",
      'app/direct.ts': "import { price } from '../lib/price.js';\nprice();\n",
      'app/renamed.ts': "import { price as p } from '../lib/index.js';\np();\n",
      'app/alias.ts': "import { cost } from '../lib/index.js';\ncost();\n",
      'app/star.ts': "import * as lib from '../lib/index.js';\nlib.price();\n",
      'app/star-other.ts': "import * as lib from '../lib/index.js';\nlib.other;\n",
      'app/other.ts': "import { other } from '../lib/index.js';\nother;\n",
    });
    const index = await commitIndex(repoPath, shas[0]!);
    expect(usesOf(index, 'lib/price.ts', 'price').map((u) => u.path)).toEqual([
      'app/alias.ts',
      'app/direct.ts',
      'app/renamed.ts',
      'app/star.ts',
    ]);
  });

  it('indexes 2,000 files in time, once per commit', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 2_000 }, (_, i) => [
        `src/m${i}.ts`,
        `import { f${(i + 1) % 2_000} } from './m${(i + 1) % 2_000}.js';\nexport function f${i}(a: number) {\n  return a + ${i};\n}\nexport class C${i} {\n  run() {\n    return f${(i + 1) % 2_000}(1);\n  }\n}\n`,
      ]),
    );
    const { repoPath, shas } = await repository(files, { 'src/new.ts': 'export {};\n' });
    const started = performance.now();
    const index = await commitIndex(repoPath, shas[0]!);
    expect(performance.now() - started).toBeLessThan(30_000);
    expect(index.modules.size).toBe(2_000);
    expect(await commitIndex(repoPath, shas[0]!)).toBe(index);
    expect(await commitIndex(repoPath, shas[1]!)).not.toBe(index);
  }, 120_000);
});
