// The command as an installable package (#81).
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CLI_VERSION, FactoryClient } from '../../apps/cli/src/client.js';
import { dockerAvailable, run } from '../support/run.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const docker = await dockerAvailable();
const required = process.env.FACTORY_REQUIRE_SANDBOX_TESTS === '1';

describe('the packed command', () => {
  let tgz = '';
  let out = '';
  beforeAll(async () => {
    out = mkdtempSync(join(tmpdir(), 'cli-pack-'));
    tgz = await run(['node', '--import', 'tsx', join(root, 'apps/cli/build.ts'), out], { cwd: root });
  }, 120_000);

  it('holds only the bundle, without source maps, local paths, secrets or tests', async () => {
    const files = (await run(['tar', 'tzf', tgz])).split('\n').sort();
    expect(files).toEqual(['package/README.md', 'package/factory.mjs', 'package/package.json']);
    const bundle = readFileSync(join(out, 'package/factory.mjs'), 'utf8');
    expect(bundle).not.toContain('sourceMappingURL');
    // The folder alone can be as short as /repo/, which also occurs in addresses.
    for (const dir of ['apps/', 'packages/', 'node_modules/']) expect(bundle).not.toContain(root + dir);
    expect(bundle).not.toMatch(/\/home\/\w+\/|\bdescribe\.each\(/);
    expect(await run(['node', join(out, 'package/factory.mjs'), '--version'])).toBe(CLI_VERSION);
    expect(readdirSync(join(out, 'package'))).not.toContain('node_modules');
  });

  it('its own version does not hide the --version of other commands', async () => {
    // Nothing listens there: reaching for the API is the proof that the command was understood.
    const bin = ['node', join(out, 'package/factory.mjs'), '--api', 'http://127.0.0.1:9'];
    for (const args of [
      ['release', 'prepare', '--project', 'x', '--version', '1.2.3'],
      ['prompts', 'show', 'a', '--version', '2'],
      ['knowledge', 'approve', 'x', '--version', '2'],
    ])
      await expect(run([...bin, ...args])).rejects.toThrow(/cannot reach factory API/);
  });

  it.skipIf(!docker && !required)(
    'installs on a clean Node 20 machine without a network, and its doctor says what is missing',
    async () => {
      // The archive is piped in: the test may itself run in a container whose files Docker cannot mount.
      const script =
        'base64 -d > /tmp/cli.tgz && npm install -g --prefix /tmp/g --silent /tmp/cli.tgz && cd / && (/tmp/g/bin/factory --json doctor; echo "exit $?")';
      const text = await run(
        [
          ...['docker', 'run', '--rm', '-i', '--network', 'none', '--user', 'node'],
          ...['node:20-bookworm', 'sh', '-c', script],
        ],
        { input: readFileSync(tgz, 'base64'), timeoutMs: 300_000 },
      );
      const checks = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)) as Array<{
        check: string;
        ok: boolean;
        detail: string;
      }>;
      expect(checks.find((c) => c.check === 'node')).toMatchObject({ ok: true });
      expect(checks.find((c) => c.check === 'api')).toMatchObject({
        ok: false,
        detail: expect.stringContaining('cannot reach factory API'),
      });
    },
    300_000,
  );
});

describe('versions', () => {
  it('a command of another version than the API says so, once', async () => {
    const warnings: string[] = [];
    const answer = (version: string) =>
      vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => new Response('{}', { headers: { 'x-factory-version': version } }));
    const client = () => new FactoryClient('http://x', undefined, 'me', (m) => warnings.push(m));
    answer(CLI_VERSION);
    await client().get('/health');
    expect(warnings).toEqual([]);
    answer('9.9.9');
    const c = client();
    await c.get('/health');
    await c.get('/health');
    expect(warnings).toEqual([expect.stringContaining('the API is version 9.9.9')]);
    vi.restoreAllMocks();
  });
});

it('every package is known to both Docker images, so that npm can link it', () => {
  const members = ['apps', 'packages'].flatMap((d) =>
    readdirSync(join(root, d)).map((n) => `COPY ${d}/${n}/package.json ${d}/${n}/`),
  );
  for (const f of ['Dockerfile', 'ci/Dockerfile']) {
    const lines = readFileSync(join(root, f), 'utf8').split('\n');
    expect(members.filter((m) => !lines.includes(m))).toEqual([]);
  }
});
