import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUALITY,
  SandboxSchema,
  type GateCommandSpec,
  type ScannerSetting,
} from '@factory/contracts';
import {
  architectureGate,
  changedLineCoverage,
  composeFindings,
  composeWritablePaths,
  containerExecutor,
  countsFromOutput,
  editManifest,
  findingGoneGate,
  imageReferences,
  parseTestReport,
  runGates,
  scanCommit,
  scanInfrastructure,
  scannerGate,
  weakenedTestsGate,
} from '@factory/quality-gates';
import { repository } from '../../code-index/test/support.js';

const docker = fileURLToPath(new URL('../../../tests/fixtures/scanner-bin/docker', import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), 'code-gates-'));

describe('test results', () => {
  it('reads JUnit, Vitest and Playwright reports, and refuses anything else', () => {
    const xml =
      '<testsuites><testsuite tests="99"><testcase classname="a" name="x &amp; y"/><testcase name="bad"><failure>no</failure></testcase><testcase name="s"><skipped/></testcase></testsuite></testsuites>';
    expect(parseTestReport('junit', xml)).toEqual({
      total: 3,
      passed: 1,
      failed: 1,
      skipped: 1,
      failures: ['bad'],
    });
    const vitest = {
      testResults: [
        {
          assertionResults: [
            { status: 'passed', fullName: 'a' },
            { status: 'pending', fullName: 'b' },
          ],
        },
      ],
    };
    expect(parseTestReport('vitest-json', JSON.stringify(vitest))).toMatchObject({
      total: 2,
      passed: 1,
      skipped: 1,
    });
    const pw = {
      suites: [{ suites: [{ specs: [{ title: 't', ok: false, tests: [{ status: 'unexpected' }] }] }] }],
    };
    expect(parseTestReport('playwright-json', JSON.stringify(pw))).toMatchObject({
      failed: 1,
      failures: ['t'],
    });
    for (const f of ['junit', 'vitest-json', 'playwright-json'] as const)
      expect(() => parseTestReport(f, '{}')).toThrow();
  });

  it('reads the summary of common runners, and says nothing when there is none', () => {
    const c = (out: string) => {
      const r = countsFromOutput(out);
      return r && [r.total, r.passed, r.failed, r.skipped];
    };
    expect(c('# tests 3\n# suites 0\n# pass 2\n# fail 0\n# skipped 1\n# todo 0\n')).toEqual([3, 2, 0, 1]);
    expect(c(' Test Files  1 passed (1)\n      Tests  1 failed | 2 passed | 1 skipped (4)\n')).toEqual([
      4, 2, 1, 1,
    ]);
    expect(c('Tests:       1 failed, 2 passed, 3 total\n')).toEqual([3, 2, 1, 0]);
    expect(c('===== 2 passed, 1 skipped in 0.10s =====\n')).toEqual([3, 2, 0, 1]);
    expect(c('===== no tests ran in 0.01s =====\n')).toEqual([0, 0, 0, 0]);
    expect(c('--- PASS: TestA (0.0s)\n--- SKIP: TestB (0.0s)\n')).toEqual([2, 1, 0, 1]);
    expect(c('built in 2s\n')).toBeNull();
    // As Go 1.23 prints it.
    expect(c('?   \tm/a\t[no test files]\nok  \tm/c\t0.002s [no tests to run]\n')).toEqual([0, 0, 0, 0]);
    expect(c('\tm/a\t\tcoverage: 0.0% of statements\n')).toEqual([0, 0, 0, 0]);
    expect(c('?   \tm/a\t[no test files]\nok  \tm/b\t0.002s\n')).toBeNull(); // some ran: how many is not said
    expect(c('FAIL\tm/b\t0.002s\n')).toBeNull();
  });

  it('coverage counts only changed lines the report knows', () => {
    const lcov = 'SF:/work/src/a.js\nDA:1,1\nDA:2,0\nDA:9,1\nend_of_record\n';
    const added = new Map([['src/a.js', new Set([1, 2, 3])]]);
    expect(changedLineCoverage(lcov, added)).toEqual({ covered: 1, total: 2 });
    expect(changedLineCoverage('', added)).toBeNull();
  });

  const run = (script: string, extra: Partial<GateCommandSpec> = {}) => {
    const workspacePath = tmp();
    writeFileSync(join(workspacePath, 'run.mjs'), script);
    const artifactDir = tmp();
    return runGates({
      workspacePath,
      artifactDir,
      docker: '/nonexistent',
      commands: [{ gate: 'D', name: 't', argv: ['node', 'run.mjs'], timeoutMs: 20_000, ...extra }],
    }).then((rs) => ({ d: rs.find((r) => r.gate === 'D')!, artifactDir }));
  };
  it('exit code 0 without an executed test is a failure', async () => {
    expect((await run("console.log('# tests 0\\n# pass 0\\n# fail 0')")).d).toMatchObject({
      status: 'FAILED',
      blocking: true,
      summary: expect.stringContaining('ran no tests'),
    });
    expect((await run("console.log('# tests 2\\n# pass 0\\n# skipped 2')")).d.status).toBe('FAILED');
    expect((await run("console.log('# tests 2\\n# pass 2')")).d).toMatchObject({
      status: 'PASSED',
      evidence: [{ tests: { total: 2, passed: 2 } }],
    });
  });
  it('failed tests fail the gate, whatever the exit code says', async () => {
    const xml =
      '<testsuite><testcase name="adds"/><testcase name="rounds"><failure>no</failure></testcase></testsuite>';
    const reported = await run(`import fs from 'node:fs'; fs.writeFileSync('out.xml', \`${xml}\`)`, {
      report: { format: 'junit', path: 'out.xml' },
    });
    expect(reported.d).toMatchObject({ status: 'FAILED', blocking: true });
    expect(reported.d.summary).toContain('exit 0, but 1 failed (rounds)');
    const printed = await run("console.log('# tests 2\\n# pass 1\\n# fail 1')");
    expect(printed.d).toMatchObject({ status: 'FAILED', blocking: true });
  });

  it('a setup command that is not allowed starts no container, whoever asks for one', async () => {
    const sandbox = { ...SandboxSchema.parse({}), setup: ['bash', '-c', 'curl example.com'] };
    // A missing docker would give another error.
    await expect(containerExecutor(tmp(), sandbox, { docker: '/nonexistent/docker' })).rejects.toThrow(
      /setup command deny: executable "bash"/,
    );
  });

  it('an unreadable report is a visible warning; kept files are evidence', async () => {
    const report = { format: 'junit', path: 'out.xml' } as const;
    const missing = await run("console.log('# tests 1\\n# pass 1')", { report });
    expect(missing.d).toMatchObject({
      status: 'WARNING',
      summary: expect.stringContaining('no test report at out.xml'),
    });
    const bad = await run(
      "import fs from 'node:fs'; fs.writeFileSync('out.xml','oops'); console.log('# tests 1\\n# pass 1')",
      { report },
    );
    expect(bad.d.summary).toContain('not readable as junit');
    const kept = await run(
      "import fs from 'node:fs'; fs.mkdirSync('shots'); fs.writeFileSync('shots/a.png','x'); console.log('# tests 1\\n# pass 1')",
      { artifacts: ['shots', 'none'] },
    );
    expect(kept.d.summary).toContain('nothing kept from none');
  });
});

describe('code gates', () => {
  it('architecture: only what the change introduces blocks, with rule and reason', async () => {
    const { change } = await repository(
      { 'a.ts': "import './db/x';\n", 'db/x.ts': '', 'db/y.ts': '' },
      { 'a.ts': "import './db/x';\nimport './db/y';\n" },
    );
    const rules = [
      { kind: 'forbid', id: 'no-db', reason: 'use the repository', from: ['a.ts'], to: ['db/**'] },
    ] as const;
    const gate = await architectureGate(
      { mode: 'block', rules: [...rules].map((r) => ({ ...r, from: [...r.from], to: [...r.to] })) },
      change,
    );
    expect(gate).toMatchObject({ gate: 'C', status: 'FAILED', blocking: true });
    expect(gate!.summary).toBe(
      'architecture — a.ts:2 must not import db/y.ts [rule no-db: use the repository]; 1 older violation not counted',
    );
    expect(await architectureGate(DEFAULT_QUALITY.architecture, change)).toBeNull();
  });

  it('names what a service can write to next to the Compose file', () => {
    const text = `services:
  a:
    volumes: [./data:/data, ./conf:/conf:ro, named:/x, /srv/x:/y, "../up:/up:rw,z", "~/h:/h"]
  b:
    volumes:
      - { type: bind, source: files, target: /f }
      - { type: bind, source: ./ro, target: /r, read_only: true }
      - { type: volume, source: named, target: /n }
  c: { image: x }
`;
    expect(composeWritablePaths(text)).toEqual([
      { service: 'a', source: './data' },
      { service: 'a', source: '../up' },
      { service: 'b', source: 'files' },
    ]);
  });

  it('a finding that only moved is not gone', async () => {
    const opts = () => ({
      docker,
      scratchRoot: mkdtempSync(join(tmpdir(), 'gone-')),
      cacheDir: mkdtempSync(join(tmpdir(), 'gone-')),
    });
    const compose = (...images: string[]) =>
      `services:\n${images.map((x, i) => `  s${i}:\n    image: ${x}\n`).join('')}`;
    const { repoPath, shas } = await repository(
      { 'compose.yml': compose('app:old', 'db:1') },
      { 'compose.yml': compose('app:bad', 'db:1') }, // another tag with the same problem
      { 'compose.yml': compose('other:old', 'db:1') }, // another image with it
      { 'compose.yml': compose('app:fixed', 'db:1') },
    );
    const source = (n: number) => ({ repoPath, base: shas[0]!, sha: shas[n]! });
    const { findings } = await scanCommit(source(0), opts(), 'infrastructure');
    const finding = findings.find((f) => f.id === 'CVE-1')!;
    expect(finding).toMatchObject({ subject: 'app:old', elsewhere: [], total: 1 });
    for (const [n, image] of [
      [1, 'app:bad'],
      [2, 'other:old'],
    ] as const)
      expect(await findingGoneGate(finding, source(n), opts())).toMatchObject({
        blocking: true,
        summary: `security — CVE-1 is still reported in ${image}, which did not have it before`,
      });
    expect(await findingGoneGate(finding, source(3), opts())).toMatchObject({ status: 'PASSED' });

    // A file that is renamed takes its problem with it.
    const bad = 'services:\n  a:\n    image: a:1\n    privileged: true\n';
    const moved = await repository({ 'compose.yml': bad }, { 'compose.yml': null, 'compose.new.yml': bad });
    const at = (n: number) => ({ repoPath: moved.repoPath, base: moved.shas[0]!, sha: moved.shas[n]! });
    const found = (await scanCommit(at(0), opts(), 'infrastructure')).findings.find(
      (f) => f.id === 'compose-privileged',
    )!;
    expect(await findingGoneGate(found, at(1), opts())).toMatchObject({ blocking: true });
  });

  it('a finding the change hides from the scanner is not gone', async () => {
    const opts = () => ({
      docker,
      scratchRoot: mkdtempSync(join(tmpdir(), 'hidden-')),
      cacheDir: mkdtempSync(join(tmpdir(), 'hidden-')),
    });
    const compose = (...images: string[]) =>
      `services:\n${images.map((x, i) => `  s${i}:\n    image: ${x}\n`).join('')}`;
    const safe = (n: number) => Array.from({ length: n }, (_, i) => `safe${i}:1`);
    const argument = { 'tool.Dockerfile': 'ARG X\nFROM $X\n' };
    const { repoPath, shas } = await repository(
      { 'compose.yml': compose('app:old'), ...argument },
      { 'compose.yml': compose(...safe(6), 'app:old') }, // more images than one change may add
      { 'compose.yml': compose(...safe(25), 'app:old') }, // beyond the limit for a commit
      { 'compose.yml': compose('db:1'), 'app.Dockerfile': 'ARG BASE\nFROM $BASE\n' },
      { 'compose.yml': compose('app:fixed'), 'app.Dockerfile': null },
    );
    const source = (n: number) => ({ repoPath, base: shas[0]!, sha: shas[n]! });
    const { findings } = await scanCommit(source(0), opts(), 'infrastructure');
    const gate = (n: number) =>
      findingGoneGate(
        findings.find((f) => f.id === 'CVE-1')!,
        source(n),
        opts(),
      );
    expect(await gate(1)).toMatchObject({
      blocking: true,
      summary: 'security — CVE-1 is still reported in app:old',
    });
    expect(await gate(2)).toMatchObject({
      blocking: true,
      unavailable: true,
      summary: expect.stringContaining('the image app:old was not scanned'),
    });
    expect(await gate(3)).toMatchObject({
      blocking: true,
      unavailable: true,
      summary: expect.stringContaining('$BASE in app.Dockerfile depends on a build argument'),
    });
    // What could not be scanned before the change either is not held against it.
    expect(await gate(4)).toMatchObject({ status: 'PASSED' });
  });

  it('an update changes only the managed sections of a manifest, and keeps its formatting', () => {
    const text = `{
  "name": "lib",
  "react": "^18.0.0",
  "peerDependencies": { "react": "^18.0.0" },
  "devDependencies": {
      "react" : "^18.0.0", "other": "^18.0.0"
  },
  "x": { "devDependencies": { "react": "^18.0.0" }, "list": ["react", { "react": "^18.0.0" }] },
  "dependencies": {"a\\"}": "1.0.0", "react": "^18.0.0"}
}
`;
    const manifest = { path: 'package.json', text, dependencies: new Map([['react', '^18.0.0']]) };
    const lines = text.split('\n');
    lines[5] = lines[5]!.replace('"react" : "^18.0.0"', '"react" : "^19.0.0"');
    lines[8] = lines[8]!.replace('"react": "^18.0.0"', '"react": "^19.0.0"');
    expect(editManifest(manifest, [{ name: 'react', to: '19.0.0' }])).toBe(lines.join('\n'));
  });

  it('accepting one weakening does not accept a further one', async () => {
    const test = (n: number) =>
      `it('adds', () => {\n${'  expect(1).toBe(1);\n'.repeat(n)}});\nit('other', () => { expect(1).toBe(1); });\n`;
    const { repoPath, shas } = await repository(
      { 'a.test.ts': test(3) },
      { 'a.test.ts': test(2) },
      { 'a.test.ts': `// moved\n\n${test(2)}` },
      { 'a.test.ts': test(1) },
    );
    const gate = (head: number, accepted: string[] = []) =>
      weakenedTestsGate({ weakened: 'block' }, { repoPath, base: shas[0]!, head: shas[head]! }, accepted);
    const accepted = (await gate(1))!.weakened.map((w) => w.id);
    expect(accepted).toEqual([expect.stringMatching(/^fewer-assertions:a\.test\.ts:adds#[0-9a-f]{12}$/)]);
    expect((await gate(1, accepted))!.weakened).toEqual([]);
    expect((await gate(2, accepted))!.weakened).toEqual([]); // the same test, elsewhere in the file
    expect(await gate(3, accepted)).toMatchObject({
      weakened: [{ name: 'adds' }],
      result: { blocking: true },
    });
  });

  it('weakened tests need a person, for exactly the accepted ones', async () => {
    const { change } = await repository(
      { 'a.test.js': "it('one', () => { expect(1); });\nit('two', () => { expect(1); });\n" },
      { 'a.test.js': '' },
    );
    const gate = (accepted: string[], weakened: 'block' | 'warn' = 'block') =>
      weakenedTestsGate({ weakened }, change, accepted);
    const first = (await gate([]))!;
    expect(first.result).toMatchObject({ gate: 'D', status: 'APPROVAL_REQUIRED', blocking: true });
    expect(first.weakened).toHaveLength(2);
    expect((await gate([first.weakened[0]!.id]))!.weakened.map((w) => w.name)).toEqual(['two']);
    expect((await gate(first.weakened.map((w) => w.id)))!.result).toMatchObject({
      status: 'WARNING',
      blocking: false,
    });
    expect((await gate([], 'warn'))!.result.blocking).toBe(false);
  });
});

describe('gate E: infrastructure scan', () => {
  const block: ScannerSetting = { mode: 'block', minSeverity: 'high' };
  const scan = async (...commits: Array<Record<string, string | null>>) =>
    scanInfrastructure((await repository(...commits)).change, {
      scratchRoot: tmp(),
      cacheDir: tmp(),
      docker,
    });
  const pod = (extra = '') =>
    `${extra}kind: Pod\nspec:\n  containers:\n  - name: a\n    image: app:1\n    securityContext: {privileged: true}\n`;

  it('a container made privileged is blocked; one that already was is not', async () => {
    const added = await scan({ 'k/a.yaml': 'kind: Pod\n' }, { 'k/a.yaml': pod() });
    expect(scannerGate('infrastructure', block, added)).toMatchObject({
      status: 'FAILED',
      blocking: true,
    });
    expect(added.introduced[0]!.detail).toContain('KSV017');
    expect((await scan({ 'k/a.yaml': pod() }, { 'k/a.yaml': `${pod()}# touched\n` })).introduced).toEqual([]);
    // An inline "ignore" in the change is defused before scanning.
    expect(
      (await scan({ 'k/a.yaml': '' }, { 'k/a.yaml': pod('# trivy:ignore:KSV017\n') })).introduced,
    ).toHaveLength(1);
  });

  it('Compose: finds what hands a container control of the host', () => {
    const text =
      'services:\n  a:\n    image: x:1\n    privileged: true\n    network_mode: host\n    cap_add: [SYS_ADMIN]\n    volumes: ["/var/run/docker.sock:/s", "/etc:/e", "data:/d", "./src:/src"]\n  b: {image: y}\n';
    expect(composeFindings('compose.yml', text).map((f) => f.id)).toEqual([
      'compose-privileged',
      'compose-host-network',
      'compose-capability',
      'compose-docker-socket',
      'compose-host-path',
    ]);
    expect(composeFindings('compose.yml', ': : not yaml [')).toEqual([]);
  });

  it('finds the images a file uses, not build stages or values in other places', () => {
    expect(
      imageReferences(
        'Dockerfile',
        'ARG V=20\nARG X\nFROM --platform=linux/amd64 node:${V} AS build\nFROM build AS test\nFROM scratch\nFROM base:$X\nFROM a/b:${T:-1}\n',
      ),
    ).toEqual({ images: ['a/b:1'], unresolved: [], buildOnly: ['node:20', 'base:$X'] });
    const stages = 'FROM node:20 AS build\nFROM build AS web\nFROM base:$X AS api\nCOPY --from=build / /\n';
    expect(imageReferences('Dockerfile', stages, ['web'])).toEqual({
      images: ['node:20'],
      unresolved: [],
      buildOnly: ['base:$X'],
    });
    expect(imageReferences('Dockerfile', stages)).toMatchObject({ images: [], unresolved: ['base:$X'] });
    expect(
      imageReferences('compose.yml', 'services:\n  a: {build: ., image: app:1}\n  b: {image: db:1}\n').images,
    ).toEqual(['db:1']);
    expect(
      imageReferences('pod.yaml', 'image: logo.png\nspec:\n  containers:\n  - image: app:1\n').images,
    ).toEqual(['app:1']);
  });

  it('a base image with a new critical vulnerability is blocked; one that already had it is not', async () => {
    const from = (tag: string) => ({ Dockerfile: `FROM img:${tag}\n` });
    const worse = await scan(from('old'), from('bad'));
    expect(worse.introduced.map((f) => f.id)).toEqual(['CVE-2']);
    expect((await scan({ 'a.txt': '' }, from('old'))).introduced.map((f) => f.id)).toEqual(['CVE-1']);
    expect((await scan(from('bad'), from('old'))).introduced).toEqual([]);
    expect((await scan(from('old'), { Dockerfile: 'FROM img:old\nUSER x\n' })).introduced).toEqual([]);
  });

  it('an image that cannot be read is never reported as clean', async () => {
    const gone = await scan({ 'a.txt': '' }, { Dockerfile: 'FROM img:gone\n' });
    expect(gone).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('img:gone') });
    expect(scannerGate('infrastructure', block, gone).unavailable).toBe(true);
    expect((await scan({ 'a.txt': '' }, { 'b.txt': '' })).evidence.stdoutTail).toContain(
      'no infrastructure file',
    );
  });
});
