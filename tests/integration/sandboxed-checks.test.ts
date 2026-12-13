// The checks of workflows and skills in the real gate container. Docker only, no network needed.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { factorySkills } from '@factory/orchestration';
import { DEFAULT_GATE_SANDBOX, oldCodeGate, skillScriptsGate } from '@factory/quality-gates';
import { repository } from '../../packages/code-index/test/support.js';

const docker = (() => {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
})();
const required = process.env.FACTORY_REQUIRE_SANDBOX_TESTS === '1';

describe.skipIf(!docker && !required)('checks in the gate container', { timeout: 300_000 }, () => {
  it('the check of a skill runs in a container and sees the change', async () => {
    const { skills } = await factorySkills(fileURLToPath(new URL('../../skills', import.meta.url)));
    const skill = skills.find((s) => s.manifest.id === 'migration-validation')!;
    const { repoPath } = repository({ 'db/migrations/1.sql': 'DROP TABLE a;\n' });
    const run = () =>
      skillScriptsGate([skill], { workspacePath: repoPath, changed: ['db/migrations/1.sql'] });
    expect(await run()).toMatchObject([
      {
        status: 'FAILED',
        blocking: true,
        evidence: [{ stderrTail: expect.stringContaining('db/migrations/1.sql:1: DROP TABLE a;') }],
      },
    ]);
    writeFileSync(join(repoPath, 'db/migrations/1.sql'), '-- destructive: unused\nDROP TABLE a;\n');
    expect(await run()).toMatchObject([{ status: 'PASSED' }]);
  });

  it('the old code is tested in the container as well', async () => {
    const test = (n: number) =>
      `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { x } from './x.js';\ntest('x is right', () => assert.equal(x, ${n}));\n`;
    const { change } = repository(
      { 'package.json': '{"type":"module"}', 'x.js': 'export const x = 1;\n' },
      { 'x.js': 'export const x = 2;\n', 'x.test.js': test(2) },
    );
    const gate = await oldCodeGate({
      change,
      commands: [{ gate: 'D', name: 't', argv: ['node', '--test'], timeoutMs: 60_000 }],
      sandbox: DEFAULT_GATE_SANDBOX,
      expect: 'fails',
      scratchRoot: mkdtempSync(join(tmpdir(), 'old-code-')),
    });
    expect(gate).toMatchObject({ status: 'PASSED', summary: expect.stringContaining('x is right') });
  });
});
