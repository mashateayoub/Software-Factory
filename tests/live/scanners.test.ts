// The real scanner images against small repositories. Needs Docker and the network (api.osv.dev,
// semgrep.dev), but no AI quota: FACTORY_SCANNER_TESTS=1 npx vitest run tests/live/scanners.test.ts
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanCode, scanDependencies, scanInfrastructure } from '@factory/quality-gates';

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

function repo(base: Record<string, string>, head: Record<string, string>) {
  const repoPath = mkdtempSync(join(tmpdir(), 'scan-live-'));
  const git = (...a: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', repoPath, ...a],
      { encoding: 'utf8' },
    ).trim();
  git('init', '-q');
  const commit = (files: Record<string, string>) => {
    for (const [p, text] of Object.entries(files)) writeFileSync(join(repoPath, p), text);
    git('add', '-A');
    git('commit', '-qm', 'c', '--allow-empty');
    return git('rev-parse', 'HEAD');
  };
  return { repoPath, base: commit(base), head: commit(head) };
}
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
      repo({ 'a.txt': 'x' }, { 'package-lock.json': lock('4.17.15') }),
      opts(),
    );
    expect(added).toMatchObject({ status: 'ok' });
    expect(added.introduced.map((f) => f.detail).join('\n')).toContain('CVE-2021-23337');

    const kept = await scanDependencies(
      repo({ 'package-lock.json': lock('4.17.15') }, { 'package-lock.json': `${lock('4.17.15')}\n` }),
      opts(),
    );
    expect(kept).toMatchObject({ status: 'ok', introduced: [] });
  });

  it('OSV-Scanner: an osv-scanner.toml in the repository cannot hide a finding', async () => {
    const scan = await scanDependencies(
      repo(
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
    const alone = await scanDependencies(repo({ 'a.txt': 'x' }, { 'package-lock.json': '{ broken' }), opts());
    expect(alone.status).toBe('unavailable');
    const beside = await scanDependencies(
      repo({ 'a.txt': 'x' }, { 'package-lock.json': '{ broken', 'requirements.txt': 'requests==2.32.4\n' }),
      opts(),
    );
    expect(beside.status).toBe('unavailable');
  });

  it('Semgrep: finds unsafe code offline, despite nosemgrep and .semgrepignore', async () => {
    const scan = await scanCode(
      repo({ 'a.js': 'module.exports = 1;\n' }, { 'a.js': UNSAFE, '.semgrepignore': 'a.js\n' }),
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
    const unsafe = await scanInfrastructure(repo({ 'a.txt': 'x' }, { 'pod.yaml': pod }), {
      ...opts(),
      cacheDir,
    });
    expect(unsafe.status, unsafe.reason).toBe('ok');
    expect(unsafe.introduced.map((f) => f.id)).toContain('KSV017');

    const old = await scanInfrastructure(
      repo({ Dockerfile: 'FROM alpine:3.21\nUSER 1\n' }, { Dockerfile: 'FROM alpine:3.12.0\nUSER 1\n' }),
      { ...opts(), cacheDir },
    );
    expect(old.status, old.reason).toBe('ok');
    expect(old.introduced.some((f) => f.id.startsWith('CVE-') && f.severity === 'critical')).toBe(true);

    const missing = await scanInfrastructure(
      repo({ 'a.txt': 'x' }, { Dockerfile: 'FROM alpine:this-tag-does-not-exist\n' }),
      { ...opts(), cacheDir },
    );
    expect(missing.status).toBe('unavailable');
  });
});
