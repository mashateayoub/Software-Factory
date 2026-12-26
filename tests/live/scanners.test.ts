// The real scanner images against small repositories. Needs Docker and the network (api.osv.dev,
// semgrep.dev), but no AI quota: FACTORY_SCANNER_TESTS=1 npx vitest run tests/live/scanners.test.ts
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanCode, scanDependencies, scanInfrastructure } from '@factory/quality-gates';
import { repository } from '../../packages/code-index/test/support.js';

const lock = (version: string) =>
  JSON.stringify({
    name: 'x',
    version: '1.0.0',
    lockfileVersion: 3,
    packages: {
      '': { name: 'x', version: '1.0.0', dependencies: { lodash: version } },
      'node_modules/lodash': { version },
    },
  });

const repo = async (base: Record<string, string>, head: Record<string, string>) =>
  (await repository(base, head)).change;
const opts = () => ({ scratchRoot: mkdtempSync(join(tmpdir(), 'scan-live-scratch-')) });
const UNSAFE = [
  "const cp = require('child_process');",
  "const app = require('express')();",
  "app.get('/x', (req, res) => { cp.exec('ls ' + req.query.d); eval(req.query.c); res.end(); }); // nosemgrep",
  '',
].join('\n');

describe.skipIf(process.env.FACTORY_SCANNER_TESTS !== '1')('real scanners', { timeout: 600_000 }, () => {
  it('OSV-Scanner: a newly added vulnerable version is found, an existing one is not new', async () => {
    const added = await scanDependencies(
      await repo({ 'a.txt': 'x' }, { 'package-lock.json': lock('4.17.15') }),
      opts(),
    );
    expect(added).toMatchObject({ status: 'ok' });
    expect(added.introduced.map((f) => f.detail).join('\n')).toContain('CVE-2021-23337');

    const kept = await scanDependencies(
      await repo({ 'package-lock.json': lock('4.17.15') }, { 'package-lock.json': `${lock('4.17.15')}\n` }),
      opts(),
    );
    expect(kept).toMatchObject({ status: 'ok', introduced: [] });
  });

  it('OSV-Scanner: an osv-scanner.toml in the repository cannot hide a finding', async () => {
    const scan = await scanDependencies(
      await repo(
        { 'a.txt': 'x' },
        {
          'package-lock.json': lock('4.17.15'),
          'osv-scanner.toml': '[[PackageOverrides]]\nname = "lodash"\necosystem = "npm"\nignore = true\n',
        },
      ),
      opts(),
    );
    expect(scan.introduced.length).toBeGreaterThan(0);
  });

  it('OSV-Scanner: an unreadable lockfile is never reported as clean', async () => {
    const alone = await scanDependencies(
      await repo({ 'a.txt': 'x' }, { 'package-lock.json': '{ broken' }),
      opts(),
    );
    expect(alone.status).toBe('unavailable');
    const beside = await scanDependencies(
      await repo(
        { 'a.txt': 'x' },
        { 'package-lock.json': '{ broken', 'requirements.txt': 'requests==2.32.4\n' },
      ),
      opts(),
    );
    expect(beside.status).toBe('unavailable');
  });

  it('Semgrep: finds unsafe code offline, despite nosemgrep and .semgrepignore', async () => {
    const scan = await scanCode(
      await repo({ 'a.js': 'module.exports = 1;\n' }, { 'a.js': UNSAFE, '.semgrepignore': 'a.js\n' }),
      { ...opts(), cacheDir: mkdtempSync(join(tmpdir(), 'scan-live-rules-')) },
    );
    expect(scan).toMatchObject({ status: 'ok' });
    expect(scan.introduced.length).toBeGreaterThan(0);
    expect(scan.introduced.some((f) => f.detail.includes('a.js:3'))).toBe(true);
  });

  it('Trivy: unsafe settings offline, and the vulnerabilities of a changed base image', async () => {
    const pod =
      'apiVersion: v1\nkind: Pod\nmetadata: {name: a}\nspec:\n  containers:\n  - name: a\n    image: busybox:1.36.1\n    securityContext: {privileged: true}\n';
    const cacheDir = join(tmpdir(), 'factory-trivy-test-cache'); // the database is large: keep it between runs
    const unsafe = await scanInfrastructure(await repo({ 'a.txt': 'x' }, { 'pod.yaml': pod }), {
      ...opts(),
      cacheDir,
    });
    expect(unsafe.status, unsafe.reason).toBe('ok');
    expect(unsafe.introduced.map((f) => f.id)).toContain('KSV017');

    const old = await scanInfrastructure(
      await repo(
        { Dockerfile: 'FROM alpine:3.21\nUSER 1\n' },
        { Dockerfile: 'FROM alpine:3.12.0\nUSER 1\n' },
      ),
      { ...opts(), cacheDir },
    );
    expect(old.status, old.reason).toBe('ok');
    expect(old.introduced.some((f) => f.id.startsWith('CVE-') && f.severity === 'critical')).toBe(true);

    const missing = await scanInfrastructure(
      await repo({ 'a.txt': 'x' }, { Dockerfile: 'FROM alpine:this-tag-does-not-exist\n' }),
      { ...opts(), cacheDir },
    );
    expect(missing.status).toBe('unavailable');
  });

  it('Trivy: an image is scanned as it is built, without what its Dockerfile takes away', async () => {
    const cacheDir = join(tmpdir(), 'factory-trivy-test-cache');
    const files = {
      'compose.yml': 'services:\n  db: {build: {context: db}}\n',
      // gosu is a Go program that comes with the image: its findings are the ones issue #163 is about.
      'db/Dockerfile':
        'FROM postgres:16-alpine AS unused\nFROM postgres:16-alpine\nRUN rm /usr/local/bin/gosu\nUSER postgres\n',
    };
    const scan = async (buildImages: boolean, change: Record<string, string>) => {
      const r = await scanInfrastructure(await repo({ 'a.txt': 'x' }, change), {
        ...opts(),
        cacheDir,
        buildImages,
      });
      expect(r.status, r.reason).toBe('ok');
      return r.introduced;
    };
    const inGosu = (all: Array<{ detail: string }>) => all.filter((f) => f.detail.includes('gosu'));
    const named = await scan(false, files);
    expect(inGosu(named).length).toBeGreaterThan(0);
    const built = await scan(true, files);
    expect(inGosu(built)).toEqual([]);
    expect(
      built.every((f) => f.subject === 'the image of db (compose.yml)' || f.subject.endsWith('file')),
    ).toBe(true);
    // What stays in the image is found there.
    const kept = { ...files, 'db/Dockerfile': 'FROM postgres:16-alpine\nUSER postgres\n' };
    expect(inGosu(await scan(true, kept)).length).toBe(inGosu(named).length);

    const broken = await scan(true, { Dockerfile: 'FROM alpine:3.22\nRUN exit 3\nUSER 1\n' });
    expect(broken.map((f) => f.id)).toContain('image-build-failed');
  });
});
