import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScannerSetting } from '@factory/contracts';
import {
  introducedVulnerabilities,
  isLockfile,
  osvSeverity,
  renderGateEvidence,
  runGates,
  scanCode,
  scanDependencies,
  scannerGate,
  secretDetected,
  semgrepRules,
  type ChangeRange,
} from '@factory/quality-gates';

const FAKE_DOCKER = fileURLToPath(new URL('../../../tests/fixtures/scanner-bin/docker', import.meta.url));
const lock = (v: string) => JSON.stringify({ packages: { 'node_modules/lodash': { version: v } } });
const block: ScannerSetting = { mode: 'block', minSeverity: 'high' };
const rules = (async () => new Response('rules:\n- id: x\n')) as unknown as typeof fetch;

let tmp: string;
let oldTmp: string | undefined;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'scan-test-'));
  oldTmp = process.env.TMPDIR;
  process.env.TMPDIR = tmp; // where the stand-in docker looks for its mode
});
afterEach(() => {
  if (oldTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = oldTmp;
  rmSync(tmp, { recursive: true, force: true });
});
const misbehave = (mode: string) => writeFileSync(join(tmp, 'scanner-mode'), mode);

/** A repository with one commit per file set (null deletes a file); returns the last two commits. */
function repo(...commits: Array<Record<string, string | null>>): ChangeRange {
  const repoPath = mkdtempSync(join(tmp, 'repo-'));
  const git = (...a: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', repoPath, ...a],
      { encoding: 'utf8' },
    ).trim();
  git('init', '-q');
  const shas = commits.map((files) => {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repoPath, p)), { recursive: true });
      if (text === null) rmSync(join(repoPath, p));
      else writeFileSync(join(repoPath, p), text);
    }
    git('add', '-A');
    git('commit', '-qm', 'c', '--allow-empty');
    return git('rev-parse', 'HEAD');
  });
  return { repoPath, base: shas.at(-2)!, head: shas.at(-1)! };
}
const opts = () => ({ scratchRoot: join(tmp, 'scratch'), docker: FAKE_DOCKER });
const code = (r: ChangeRange) => scanCode(r, { ...opts(), cacheDir: join(tmp, 'cache'), fetcher: rules });

describe('gate E: dependency scan', () => {
  it('reports a vulnerable version the change adds, and blocks or warns as configured', async () => {
    const scan = await scanDependencies(
      repo({ 'a.txt': 'x' }, { 'package-lock.json': lock('4.17.15') }),
      opts(),
    );
    expect(scan.introduced).toEqual([
      {
        id: 'GHSA-35jh-r3h4-6jhm',
        subject: 'lodash',
        severity: 'high',
        detail: 'lodash 4.17.15 has GHSA-35jh-r3h4-6jhm (CVE-2021-23337), high 7.2, in package-lock.json',
      },
    ]);
    expect(scannerGate('dependency scan', block, scan)).toMatchObject({ status: 'FAILED', blocking: true });
    expect(scannerGate('dependency scan', { ...block, mode: 'warn' }, scan)).toMatchObject({
      status: 'WARNING',
      blocking: false,
    });
    expect(scannerGate('dependency scan', { ...block, minSeverity: 'critical' }, scan)).toMatchObject({
      status: 'PASSED',
      summary: expect.stringContaining('1 below critical'),
    });
    expect(readdirSync(join(tmp, 'scratch'))).toEqual([]); // nothing left behind
  });

  it('does not block on a vulnerability the project already had', async () => {
    const r = repo({ 'package-lock.json': lock('4.17.15') }, { 'package-lock.json': `${lock('4.17.15')} ` });
    expect(await scanDependencies(r, opts())).toMatchObject({ status: 'ok', introduced: [] });
  });

  it('contacts nobody when no lockfile changed', async () => {
    misbehave('offline');
    const r = repo({ 'package-lock.json': lock('4.17.15') }, { 'src/a.js': '1' });
    expect(await scanDependencies(r, opts())).toMatchObject({ status: 'ok', introduced: [], notes: [] });
  });

  it('warns when a manifest changes without a lockfile, also in a workspace', async () => {
    const r = repo({ 'a.txt': 'x' }, { 'package.json': '{"dependencies":{"lodash":"*"}}' });
    const scan = await scanDependencies(r, opts());
    expect(scannerGate('dependency scan', block, scan)).toMatchObject({
      status: 'WARNING',
      blocking: false,
      summary: expect.stringContaining('package.json changed but has no lockfile'),
    });
    const ws = repo({ 'package-lock.json': lock('1') }, { 'packages/a/package.json': '{}' });
    expect((await scanDependencies(ws, opts())).notes).toEqual([]);
  });

  it.each(['offline', 'silent'])('never reports a scan that did not happen as clean (%s)', async (mode) => {
    misbehave(mode);
    const scan = await scanDependencies(
      repo({ 'a.txt': 'x' }, { 'package-lock.json': lock('4.17.21') }),
      opts(),
    );
    expect(scan.status).toBe('unavailable');
    expect(scannerGate('dependency scan', block, scan)).toMatchObject({
      status: 'FAILED',
      blocking: true,
      unavailable: true,
    });
    const warn = scannerGate('dependency scan', { ...block, mode: 'warn' }, scan);
    expect(warn).toMatchObject({ status: 'WARNING', blocking: false });
    expect(warn.unavailable).toBeUndefined();
  });

  it('matches an advisory by any shared id, and treats unrated and malicious packages as serious', () => {
    const entry = (side: string, ids: string[], aliases: string[]) => ({
      source: { path: `/scan/${side}/yarn.lock` },
      packages: [{ package: { name: 'p', version: '1', ecosystem: 'npm' }, groups: [{ ids, aliases }] }],
    });
    const same = {
      results: [entry('base', ['GHSA-1'], ['CVE-1']), entry('head', ['OSV-9'], ['CVE-1'])],
    };
    expect(introducedVulnerabilities(same)).toEqual([]);
    expect(osvSeverity(['MAL-2024-1'], '')).toBe('critical');
    expect(osvSeverity(['GHSA-1'], '')).toBe('high');
    expect(osvSeverity(['GHSA-1'], '5.3')).toBe('medium');
  });

  it('recognises lockfiles, not installed packages', () => {
    expect(['go.mod', 'a/uv.lock', 'requirements-dev.txt'].every(isLockfile)).toBe(true);
    expect(isLockfile('node_modules/x/package-lock.json')).toBe(false);
    expect(isLockfile('requirements.md')).toBe(false);
  });
});

describe('gate E: code scan', () => {
  it('finds a new unsafe pattern and cannot be hidden from by the change itself', async () => {
    const r = repo(
      { 'a.js': 'ok()\n' },
      { 'a.js': 'ok()\neval(x) // nosemgrep\n', '.semgrepignore': 'a.js\n', 'sub/.semgrepignore': '*' },
    );
    const scan = await code(r);
    expect(scan.introduced).toMatchObject([{ id: 'eval-detected', severity: 'high' }]);
    expect(scan.introduced[0]!.detail).toContain('at a.js:2');
    const argv = scan.evidence.argv.join(' ');
    expect(argv).toContain('--network none');
    expect(argv).toContain('--disable-nosem');
    expect(argv).toContain('--metrics off');
  });

  it('an old problem that moved or was renamed is not new; a second copy is', async () => {
    const old = { 'a.js': 'eval(x)\n' };
    expect((await code(repo(old, { 'a.js': null, 'b.js': '\n\n  eval(x)\n' }))).introduced).toEqual([]);
    expect((await code(repo(old, { 'a.js': 'eval(x)\neval(x)\n' }))).introduced).toHaveLength(1);
  });

  it('Codex review of PR #83: an unrelated edit on the same line does not make an old problem new', async () => {
    const r = repo(
      { 'a.js': 'eval(x); const timeout = 100;\n' },
      { 'a.js': 'const y = 1; eval(x); const timeout = 200;\n' },
    );
    expect((await code(r)).introduced).toEqual([]);
    const other = repo({ 'a.js': 'eval(x); go();\n' }, { 'a.js': 'eval(z); go();\n' });
    expect((await code(other)).introduced).toHaveLength(1);
  });

  it('says what it did not look at', async () => {
    const scan = await code(repo({ 'a.js': '' }, { 'big.js': 'x'.repeat(1_000_001), 'a.js': 'ok()' }));
    expect(scan.notes).toEqual(['big.js is larger than 1 MB and was not scanned']);
    expect(scannerGate('code scan', block, scan)).toMatchObject({ status: 'WARNING', blocking: false });
  });

  it('keeps the rules for a day, survives a failed refresh, and needs them the first time', async () => {
    const dir = join(tmp, 'rules-cache');
    const ok = vi.fn(rules);
    const down = vi.fn(async () => new Response('nope', { status: 503 })) as unknown as typeof fetch;
    await expect(semgrepRules(dir, down)).rejects.toThrow('could not download');
    // A login page or an empty pack is not a set of rules, whatever its HTTP status.
    for (const body of ['<html>', '{"rules":[]}', '{}'])
      await expect(
        semgrepRules(dir, (async () => new Response(body)) as unknown as typeof fetch),
      ).rejects.toThrow('could not download');
    const json = (async () => new Response('{"rules":[{"id":"x"}]}')) as unknown as typeof fetch;
    expect((await semgrepRules(join(tmp, 'json'), json)).stale).toBe(false);
    const first = await semgrepRules(dir, ok as typeof fetch);
    expect(first.stale).toBe(false);
    await semgrepRules(dir, ok as typeof fetch);
    expect(ok).toHaveBeenCalledTimes(1);
    const later = Date.now() + 25 * 3600 * 1000;
    expect(await semgrepRules(dir, down, later)).toEqual({ ...first, stale: true });
    expect(existsSync(join(dir, 'semgrep-rules/default.yml'))).toBe(true);
    expect(readFileSync(join(dir, 'semgrep-rules/default.yml'), 'utf8')).toMatch(/^rules:/);
  });
});

describe('gate E: scanners in a gate run', () => {
  it('a vulnerable dependency is not treated as a leaked secret, and the evidence names it', async () => {
    const change = repo({ 'a.txt': 'x' }, { 'package-lock.json': lock('4.17.15') });
    const results = await runGates({
      workspacePath: change.repoPath,
      artifactDir: join(tmp, 'art'),
      commands: [],
      patch: '+++ b/package-lock.json\n@@ -0,0 +1 @@\n+{}\n',
      docker: FAKE_DOCKER,
      scanners: {
        dependencies: block,
        staticAnalysis: { mode: 'off', minSeverity: 'high' },
        infrastructure: { mode: 'off', minSeverity: 'high' },
      },
      change,
    });
    expect(results.filter((g) => g.gate === 'E').map((g) => g.status)).toEqual(['PASSED', 'FAILED']);
    expect(secretDetected(results)).toBe(false);
    expect(renderGateEvidence(results)).toContain('GHSA-35jh-r3h4-6jhm');
  });
});
