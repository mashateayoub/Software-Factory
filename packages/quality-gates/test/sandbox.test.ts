import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProcess } from '@factory/provider-sdk';
import { DEFAULT_GATE_SANDBOX, addedLines, runGates, type GateCommand } from '../src/index.js';
import { gateUser } from '../src/sandbox.js';

// Fake AWS keys, assembled at runtime so the literal never appears in source (keeps the repo scan strict).
const FAKE_KEY = ['AKIA', 'IOSFODNN7REALKEY'].join('');
const OLD_FAKE_KEY = ['AKIA', 'IOSFODNN7OLDKEYX'].join('');

const dockerOk =
  (await runProcess(['docker', 'info', '--format', '{{.ServerVersion}}'], { timeoutMs: 15_000 })).exitCode ===
  0;
if (!dockerOk && process.env.FACTORY_REQUIRE_SANDBOX_TESTS === '1')
  throw new Error('FACTORY_REQUIRE_SANDBOX_TESTS=1 but Docker is unavailable: the sandbox tests cannot run');
const node = (code: string, name = 'probe', gate: GateCommand['gate'] = 'D'): GateCommand => ({
  gate,
  name,
  argv: ['node', '-e', code],
  timeoutMs: 60_000,
});
const ws = () => {
  const d = mkdtempSync(join(tmpdir(), 'gate-ws-'));
  writeFileSync(join(d, 'input.txt'), 'hello\n');
  return d;
};
const gate = (results: Awaited<ReturnType<typeof runGates>>, id: string) =>
  results.find((r) => r.gate === id)!;
const art = () => mkdtempSync(join(tmpdir(), 'gate-art-'));

describe.skipIf(!dockerOk)('gate sandbox (container)', () => {
  it('has no network, sees a copy of the worktree, and cannot change the original', async () => {
    const dir = ws();
    const results = await runGates({
      workspacePath: dir,
      artifactDir: art(),
      sandbox: DEFAULT_GATE_SANDBOX,
      commands: [
        // Only the loopback interface exists.
        node(
          "const i=Object.keys(require('os').networkInterfaces());process.exit(i.length===1&&i[0]==='lo'?0:1)",
          'no-network',
        ),
        // The worktree content is there…
        node("process.exit(require('fs').readFileSync('input.txt','utf8')==='hello\\n'?0:1)", 'reads-copy'),
        // …writes succeed inside the sandbox but never reach the host worktree.
        node(
          "require('fs').writeFileSync('planted.js','evil');require('fs').writeFileSync('input.txt','changed')",
          'writes',
        ),
        // Not root, and host paths outside the worktree are not mounted.
        node(
          `process.exit(process.getuid()!==0 && !require('fs').existsSync(${JSON.stringify(dir)})?0:1)`,
          'confined',
        ),
      ],
    });
    expect(gate(results, 'D')).toMatchObject({ status: 'PASSED' });
    expect(gate(results, 'D').summary).toContain('container node:20-bookworm');
    expect(existsSync(join(dir, 'planted.js'))).toBe(false);
    expect(await runProcess(['cat', join(dir, 'input.txt')], {})).toMatchObject({ stdout: 'hello\n' });
  });

  it('runs setup with network, then removes the network before the gates', async () => {
    const results = await runGates({
      workspacePath: ws(),
      artifactDir: art(),
      sandbox: {
        ...DEFAULT_GATE_SANDBOX,
        setup: ['node', '-e', "process.exit(Object.keys(require('os').networkInterfaces()).length>1?0:1)"],
      },
      commands: [
        node(
          "process.exit(Object.keys(require('os').networkInterfaces()).length===1?0:1)",
          'offline-after-setup',
        ),
      ],
    });
    expect(gate(results, 'D').status).toBe('PASSED');
    expect(gate(results, 'D').summary).toContain('after setup');
  });

  it('still applies the command policy inside the sandbox, and reports failing commands', async () => {
    const results = await runGates({
      workspacePath: ws(),
      artifactDir: art(),
      sandbox: DEFAULT_GATE_SANDBOX,
      commands: [
        { gate: 'C', name: 'curl', argv: ['curl', 'https://example.com'], timeoutMs: 10_000 },
        node('process.exit(3)', 'fails'),
      ],
    });
    expect(gate(results, 'C')).toMatchObject({ status: 'FAILED', blocking: true });
    expect(gate(results, 'D')).toMatchObject({ status: 'FAILED' });
    expect(gate(results, 'D').evidence[0]!.exitCode).toBe(3);
  });
});

describe('gate sandbox: no fallback to the host', () => {
  it('fails every gate when the container cannot start, and runs nothing on the host', async () => {
    const dir = ws();
    const results = await runGates({
      workspacePath: dir,
      artifactDir: art(),
      sandbox: DEFAULT_GATE_SANDBOX,
      docker: '/nonexistent/docker',
      commands: [node("require('fs').writeFileSync('ran-on-host','1')", 'marker')],
    });
    expect(gate(results, 'D')).toMatchObject({ status: 'FAILED', blocking: true });
    expect(gate(results, 'D').summary).toMatch(/not run: gate sandbox unavailable/);
    expect(existsSync(join(dir, 'ran-on-host'))).toBe(false);
    expect(gate(results, 'E')).toMatchObject({ status: 'PASSED' }); // empty patch: nothing to scan
  });
});

describe('gate E: secret scan of the change', () => {
  const patch = [
    'diff --git a/src/config.js b/src/config.js',
    '--- a/src/config.js',
    '+++ b/src/config.js',
    '@@ -1,2 +1,3 @@',
    " export const region = 'eu';",
    `-export const old = '${OLD_FAKE_KEY}';`, // removed lines are not the change's fault
    `+export const key = '${FAKE_KEY}';`,
    '+export const ok = 1;',
  ].join('\n');

  it('maps added lines to files and line numbers', () => {
    expect(addedLines(patch)).toEqual([
      { text: `export const key = '${FAKE_KEY}';`, file: 'src/config.js', line: 2 },
      { text: 'export const ok = 1;', file: 'src/config.js', line: 3 },
    ]);
  });

  it.skipIf(!dockerOk)('fails on a secret the change adds, redacted, and passes a clean change', async () => {
    const dirty = await runGates({ workspacePath: ws(), artifactDir: art(), commands: [], patch });
    expect(gate(dirty, 'E')).toMatchObject({ status: 'FAILED', blocking: true });
    expect(gate(dirty, 'E').summary).toContain('aws-access-token at src/config.js:2');
    expect(JSON.stringify(dirty)).not.toContain(FAKE_KEY);
    const clean = await runGates({
      workspacePath: ws(),
      artifactDir: art(),
      commands: [],
      patch: patch.replace(/AKIA\w+/g, 'not-a-secret'),
    });
    expect(gate(clean, 'E')).toMatchObject({ status: 'PASSED' });
  });

  it('never reports a scan that did not happen as clean (docker client failing with exit 1)', async () => {
    const r = await runGates({
      workspacePath: ws(),
      artifactDir: art(),
      commands: [],
      patch,
      docker: '/bin/false', // exits 1 with no output, like a docker client that cannot reach the daemon
    });
    expect(gate(r, 'E')).toMatchObject({ status: 'WARNING', blocking: false });
  });

  it('is a visible, non-blocking warning when the scanner cannot run', async () => {
    const r = await runGates({
      workspacePath: ws(),
      artifactDir: art(),
      commands: [],
      patch,
      docker: '/nonexistent/docker',
    });
    expect(gate(r, 'E')).toMatchObject({ status: 'WARNING', blocking: false });
  });
});

describe('gate container user', () => {
  it("runs as the factory's own uid:gid, and never as root", () => {
    expect(gateUser({ uid: 1001, gid: 1001 })).toBe('1001:1001');
    expect(gateUser({ uid: 1000, gid: 50 })).toBe('1000:50');
    expect(gateUser({ uid: 0, gid: 0 })).toBe('node');
    expect(gateUser({})).toBe('node'); // platforms without getuid
  });
});
