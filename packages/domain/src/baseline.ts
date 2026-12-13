import type { GateCommandSpec } from '@factory/contracts';
import { generatePipeline, type GeneratedFile } from './pipelines.js';

export type BaselineTemplate = 'node' | 'typescript';
export interface Baseline {
  files: GeneratedFile[];
  gates: GateCommandSpec[];
  sandbox: { image: string; setup?: string[] };
  /** npm has to write a lockfile before the first commit. */
  needsLockfile: boolean;
}

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const IMAGE = 'node:22-bookworm';
const gate = (g: 'C' | 'D', name: string, argv: string[]): GateCommandSpec => ({
  gate: g,
  name,
  argv,
  timeoutMs: 300_000,
  ...(g === 'D' ? { type: 'unit' as const } : {}),
});

/**
 * The smallest repository in which a change can be proven: code, a test, a check, a pipeline and a
 * README. It has no framework: choosing one is a decision of the first specification.
 */
export function projectBaseline(
  template: BaselineTemplate,
  p: { name: string; slug: string; description: string; defaultBranch: string },
): Baseline {
  const ts = template === 'typescript';
  const gates = ts
    ? [gate('C', 'typecheck', ['npm', 'run', 'typecheck']), gate('D', 'test', ['npm', 'test'])]
    : [gate('C', 'syntax', ['npm', 'run', 'check']), gate('D', 'test', ['npm', 'test'])];
  const sandbox = { image: IMAGE, ...(ts ? { setup: ['npm', 'ci'] } : {}) };
  const ext = ts ? 'ts' : 'js';
  const description = p.description.trim().split('\n')[0]!.slice(0, 200);
  const files: GeneratedFile[] = [
    {
      path: 'README.md',
      content: [
        `# ${p.name}`,
        '',
        p.description.trim() || 'What this project is for: not written yet.',
        '',
        '## Develop',
        '',
        `Needs Node.js 22.`,
        '',
        '```sh',
        ...(ts ? ['npm ci', 'npm run typecheck'] : ['npm run check']),
        'npm test',
        '```',
        '',
        '## Layout',
        '',
        '- `src/`: the code',
        '- `test/`: the tests, one file for each file in `src/`',
        '',
      ].join('\n'),
    },
    { path: '.gitignore', content: 'node_modules/\ndist/\ncoverage/\n.env\n.env.*\n!.env.example\n' },
    { path: '.nvmrc', content: '22\n' },
    {
      path: '.editorconfig',
      content:
        'root = true\n\n[*]\nindent_style = space\nindent_size = 2\nend_of_line = lf\ninsert_final_newline = true\n',
    },
    {
      path: 'package.json',
      content: json({
        name: p.slug,
        version: '0.0.0',
        private: true,
        ...(description ? { description } : {}),
        type: 'module',
        engines: { node: '>=22' },
        scripts: ts
          ? { typecheck: 'tsc --noEmit', test: 'tsc --outDir dist && node --test "dist/test/**/*.test.js"' }
          : { check: 'node --check src/index.js', test: 'node --test' },
        ...(ts ? { devDependencies: { '@types/node': '^22.10.0', typescript: '^5.7.2' } } : {}),
      }),
    },
    ...(ts
      ? [
          {
            path: 'tsconfig.json',
            content: json({
              compilerOptions: {
                target: 'ES2023',
                module: 'NodeNext',
                moduleResolution: 'NodeNext',
                strict: true,
                noUncheckedIndexedAccess: true,
                skipLibCheck: true,
                types: ['node'],
                rootDir: '.',
              },
              include: ['src', 'test'],
            }),
          },
        ]
      : []),
    {
      path: `src/index.${ext}`,
      content: ts
        ? `/** The name of this project, until it does something more useful. */\nexport const projectName = (): string => ${JSON.stringify(p.name)};\n`
        : `/** The name of this project, until it does something more useful. */\nexport const projectName = () => ${JSON.stringify(p.name)};\n`,
    },
    {
      path: `test/index.test.${ext}`,
      content: [
        "import assert from 'node:assert/strict';",
        "import { test } from 'node:test';",
        "import { projectName } from '../src/index.js';",
        '',
        `test('knows its name', () => {`,
        `  assert.equal(projectName(), ${JSON.stringify(p.name)});`,
        '});',
        '',
      ].join('\n'),
    },
    generatePipeline('github-actions', { defaultBranch: p.defaultBranch, gates, sandbox }),
  ];
  return { files, gates, sandbox, needsLockfile: ts };
}
