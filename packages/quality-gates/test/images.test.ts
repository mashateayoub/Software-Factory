import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { AcceptedFinding, GateFinding, ScannerSetting } from '@factory/contracts';
import { composeBuilds, scanInfrastructure, scannerGate, type ScanFinding } from '@factory/quality-gates';
import { repository } from '../../code-index/test/support.js';

const docker = fileURLToPath(new URL('../../../tests/fixtures/scanner-bin/docker', import.meta.url));
const block: ScannerSetting = { mode: 'block', minSeverity: 'high' };
const before = process.env.TMPDIR;
let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'images-'));
  process.env.TMPDIR = tmp;
});
afterEach(() => {
  if (before === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = before;
  rmSync(tmp, { recursive: true, force: true });
});

const scan = async (buildImages: boolean, ...commits: Array<Record<string, string | null>>) =>
  scanInfrastructure((await repository(...commits)).change, {
    scratchRoot: join(tmp, 'scratch'),
    cacheDir: join(tmp, 'cache'),
    docker,
    buildImages,
  });
const ids = (r: { introduced: ScanFinding[] }) => r.introduced.map((f) => f.id);

describe('gate E: images as they are built', () => {
  it('what a build-only stage or a name brings does not count, what is in the image does', async () => {
    const file = 'FROM img:bad AS build\nFROM img:bad\nRUN add CVE-7 tar /npm/tar\n';
    expect(ids(await scan(false, { 'a.txt': '' }, { Dockerfile: file }))).toEqual(['CVE-1', 'CVE-2']);
    const built = await scan(true, { 'a.txt': '' }, { Dockerfile: file });
    expect(built).toMatchObject({
      status: 'ok',
      notes: [],
      introduced: [{ id: 'CVE-7', subject: 'the image of Dockerfile', files: ['Dockerfile'] }],
    });
    expect(built.introduced[0]!.detail).toContain('in tar 1 of /npm/tar');
    expect(readdirSync(join(tmp, 'scratch'))).toEqual([]);
    expect(readdirSync(tmp).filter((f) => f.startsWith('stand-in'))).toEqual([]); // no image is left
  });

  it('without building, an image of a build-only stage is named and not scanned', async () => {
    const r = await scan(false, { 'a.txt': '' }, { Dockerfile: 'FROM img:bad AS build\nFROM img:new\n' });
    expect(r.introduced).toEqual([]);
    const gate = scannerGate('infrastructure', block, r);
    expect(gate).toMatchObject({
      status: 'PASSED',
      summary: expect.stringContaining('img:bad is only used'),
    });
  });

  it('a problem the image already had is not held against the change', async () => {
    const old = 'FROM img:1\nRUN add CVE-7 tar /npm/tar\n';
    const r = await scan(true, { Dockerfile: old }, { Dockerfile: `${old}RUN add CVE-8 zlib /z\n` });
    expect(ids(r)).toEqual(['CVE-8']);
  });

  it('the same problem in one more program is new; an update of the package that has it is not', async () => {
    const old = 'FROM img:1\nRUN add CVE-7 tar /a/tar-1.dist/x\n';
    const more = await scan(true, { Dockerfile: old }, { Dockerfile: `${old}RUN add CVE-7 tar /b/tar\n` });
    expect(more.introduced.map((f) => f.place)).toEqual(['tar /b/tar']);
    const updated = { Dockerfile: 'FROM img:1\nRUN add CVE-7 tar /a/tar-2.dist/x 2\n' };
    expect(ids(await scan(true, { Dockerfile: old }, updated))).toEqual([]);
  });

  it('a changed file that is copied into an image is scanned, although its Dockerfile is the same', async () => {
    const files = { 'app/Dockerfile': 'FROM img:1\nCOPY extra /\n', 'app/extra': 'fine\n', 'b.txt': '1' };
    const change = { 'app/extra': 'RUN add CVE-9 lib /lib\n' };
    expect(ids(await scan(true, files, change))).toEqual(['CVE-9']);
    expect(ids(await scan(false, files, change))).toEqual([]);
    // Compose names the folder: what is outside it cannot get into the image.
    const composed = { ...files, 'compose.yml': 'services: {web: {build: app}}\n' };
    expect(ids(await scan(true, composed, change))).toEqual(['CVE-9']);
    const outside = await scan(true, composed, { 'b.txt': '2' });
    expect(outside.evidence.stdoutTail).toContain('no infrastructure file changed');
  });

  it('Compose says how an image is built, also when only the Dockerfile changed', async () => {
    const compose =
      'services:\n  web: {image: web:1, build: {context: ., dockerfile: docker/web.Dockerfile}}\n  db: {image: img:old}\n';
    const files = { 'compose.yml': compose, extra: 'RUN add CVE-9 lib /lib\n' };
    const r = await scan(
      true,
      { ...files, 'docker/web.Dockerfile': 'FROM img:1\n' },
      { 'docker/web.Dockerfile': 'FROM img:1\nCOPY extra /\nRUN add CVE-7 tar /t\n' },
    );
    // `extra` is in the folder Compose names, and was there before.
    expect(r.introduced.map((f) => [f.id, f.subject])).toEqual([['CVE-7', 'the image of web (compose.yml)']]);
    // The database image comes from a registry: it is still read by its name; the built one is not.
    expect(
      ids(await scan(true, { 'a.txt': '' }, { ...files, 'docker/web.Dockerfile': 'FROM img:1\n' })),
    ).toEqual(['CVE-1', 'CVE-9']);
  });

  it('an image that cannot be built is a finding to repair, unless that is not new', async () => {
    const broken = { Dockerfile: 'FROM img:1\nRUN broken\n' };
    const r = await scan(true, { 'a.txt': '' }, broken);
    expect(r.introduced).toMatchObject([
      { id: 'image-build-failed', severity: 'high', detail: expect.stringContaining('process "broken"') },
    ]);
    const old = await scan(true, broken, { Dockerfile: 'FROM img:1\nRUN broken\nUSER x\n' });
    expect(old).toMatchObject({ introduced: [], notes: [expect.stringContaining('as before the change')] });
  });

  it.each([
    ['the registry cannot be reached', 'RUN outage\n', ''],
    ['building is not allowed here', '', 'nobuild'],
  ])('is unavailable, and never clean, when %s', async (_, line, mode) => {
    if (mode) writeFileSync(join(tmp, 'scanner-mode'), mode);
    const r = await scan(true, { 'a.txt': '' }, { Dockerfile: `FROM img:1\n${line}` });
    expect(r.status).toBe('unavailable');
    expect(scannerGate('infrastructure', block, r)).toMatchObject({ blocking: true, unavailable: true });
  });

  it('a build never leaves the repository, and says what it could not build', () => {
    const files = new Set(['app/Dockerfile', 'deploy/compose.yml']);
    const of = (build: string) =>
      composeBuilds(
        [{ path: 'deploy/compose.yml', docs: [parse(`services: {a: {build: ${build}}}`)] }],
        files,
      );
    expect(of('../app').builds).toMatchObject([
      { dockerfile: 'app/Dockerfile', contexts: ['app'], args: {} },
    ]);
    expect(of('{context: "${DIR:-../app}", args: ["A=1", "B", "C=$X"], target: web}').builds).toMatchObject([
      { args: { A: '1' }, target: 'web' },
    ]);
    for (const [build, why] of [
      ['../..', 'not in the repository'],
      ['/etc', 'not in the repository'],
      ['../link', 'not in the repository'], // a link is not a regular file of the commit
      ['https://example.com/x.git', 'not in the repository'],
      ['{context: ../app, dockerfile: ../../../etc/passwd}', 'Dockerfile is not in the repository'],
      ['{context: ../app, secrets: [npm]}', 'needs secrets'],
      ['{context: "$DIR"}', 'depends on the environment'],
    ])
      expect(of(build!)).toMatchObject({ builds: [], skipped: [{ why: expect.stringContaining(why!) }] });
  });
});

describe('gate E: accepted findings', () => {
  const finding = (over: Partial<ScanFinding> = {}): ScanFinding => ({
    id: 'CVE-1',
    subject: 'postgres:16',
    place: 'stdlib /usr/bin/gosu',
    severity: 'critical',
    detail: 'postgres:16 has CVE-1',
    ...over,
  });
  const gate = (findings: ScanFinding[], accepted: AcceptedFinding[] = [], day = '2026-12-26') =>
    scannerGate(
      'infrastructure',
      block,
      {
        status: 'ok',
        introduced: findings,
        notes: [],
        evidence: {
          name: 's',
          argv: [],
          exitCode: 0,
          durationMs: 0,
          timedOut: false,
          stdoutTail: '',
          stderrTail: '',
        },
      },
      accepted,
      new Date(`${day}T12:00:00Z`),
    );
  const accept = (f: GateFinding, until = '2027-01-31'): AcceptedFinding => ({
    ...f,
    accepted: { id: 'a', projectId: 'p', reason: 'gosu never opens TLS', until, by: 'ana', at: '2026-12-26' },
  });

  it('one is named with its reason and date, and everything else still blocks', () => {
    const [one] = gate([finding()]).findings!;
    const ok = gate([finding()], [accept(one!)]);
    expect(ok).toMatchObject({ status: 'WARNING', blocking: false });
    expect(ok.summary).toContain('accepted by ana until 2027-01-31: gosu never opens TLS');
    expect(ok.findings).toBeUndefined();
    for (const other of [
      finding({ id: 'CVE-2' }),
      finding({ subject: 'postgres:17' }),
      finding({ place: 'stdlib /usr/bin/other' }),
      finding(), // the same once more
    ]) {
      const r = gate([finding(), other], [accept(one!)]);
      expect(r).toMatchObject({ status: 'FAILED', blocking: true });
      expect(r.findings).toHaveLength(1);
      expect(r.summary).toContain('accepted by ana');
    }
  });

  it('holds on its last day and blocks again after it', () => {
    const [one] = gate([finding()]).findings!;
    expect(gate([finding()], [accept(one!)], '2027-01-31').blocking).toBe(false);
    const late = gate([finding()], [accept(one!)], '2027-02-01');
    expect(late).toMatchObject({ blocking: true, findings: [{ id: 'CVE-1' }] });
    expect(late.summary).toContain('ended on 2027-01-31');
    // Accepted again: the later date counts, in any order.
    expect(gate([finding()], [accept(one!, '2027-06-30'), accept(one!)], '2027-02-01').blocking).toBe(false);
  });

  it('an accepted finding is never cut from the summary', () => {
    const many = Array.from({ length: 30 }, (_, i) => finding({ id: `CVE-${i}`, detail: `has CVE-${i}.` }));
    const r = gate(
      many,
      gate(many).findings!.map((f) => accept(f)),
    );
    for (const f of many) expect(r.summary).toContain(f.detail);
  });
});
