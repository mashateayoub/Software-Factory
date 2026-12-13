// Bundles the command into one file and packs it: npm run cli:pack [-- output folder]
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { minimalEnv, runProcess } from '@factory/provider-sdk';

const here = dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(join(here, '../../package.json'), 'utf8')) as {
  version: string;
};
const out = resolve(process.argv[2] ?? join(here, 'dist'));
const pkg = join(out, 'package');
rmSync(pkg, { recursive: true, force: true });
mkdirSync(pkg, { recursive: true });

await build({
  entryPoints: [join(here, 'src/main.ts')],
  outfile: join(pkg, 'factory.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node20.11',
  format: 'esm',
  sourcemap: false, // it would contain local paths
  legalComments: 'none',
  define: { __FACTORY_VERSION__: JSON.stringify(version) },
  banner: {
    // CommonJS dependencies inside an ES module still ask for `require`.
    js: "#!/usr/bin/env node\nimport { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);",
  },
  logLevel: 'warning',
});
writeFileSync(
  join(pkg, 'package.json'),
  `${JSON.stringify(
    {
      name: 'software-factory-cli',
      version,
      description: 'Command-line client of the Software Factory',
      type: 'module',
      bin: { factory: 'factory.mjs' },
      files: ['factory.mjs', 'README.md'],
      engines: { node: '>=20.11' },
    },
    null,
    2,
  )}\n`,
);
cpSync(join(here, 'README.md'), join(pkg, 'README.md'));
const packed = await runProcess(['npm', 'pack', '--silent', '--ignore-scripts', '--pack-destination', out], {
  cwd: pkg,
  env: minimalEnv(),
  timeoutMs: 60_000,
});
if (packed.exitCode !== 0) throw new Error(`npm pack failed: ${packed.stderr || packed.stdout}`);
console.log(join(out, packed.stdout.trim()));
