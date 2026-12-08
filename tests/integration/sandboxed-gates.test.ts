import { describe, expect, it } from 'vitest';
import { runProcess } from '@factory/provider-sdk';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
} from '../support/harness.js';

// Fake AWS keys, assembled at runtime so the literal never appears in source (keeps the repo scan strict).
const FAKE_KEY = ['AKIA', 'IOSFODNN7REALKEY'].join('');

const dockerOk =
  (await runProcess(['docker', 'info', '--format', '{{.ServerVersion}}'], { timeoutMs: 15_000 })).exitCode ===
  0;
if (!dockerOk && process.env.FACTORY_REQUIRE_SANDBOX_TESTS === '1')
  throw new Error('FACTORY_REQUIRE_SANDBOX_TESTS=1 but Docker is unavailable: the sandbox tests cannot run');

describe.skipIf(!dockerOk)('M7: the workflow with sandboxed gates and the secret scan', () => {
  it('runs the tests in the container sandbox and reaches approval', async () => {
    const h = await createHarness({
      sandbox: { mode: 'container' },
      implement: () => ({
        edits: [
          { path: 'src/math.js', content: CORRECT_MATH },
          { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
        ],
        structuredOutput: implReport(),
      }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    expect((await h.service.runNow(task.id)).state).toBe('APPROVAL_PENDING');
    const gates = (await h.service.taskDetail(task.id)).gates.map((g) => g.result);
    expect(gates.find((g) => g.gate === 'D')).toMatchObject({ status: 'PASSED' });
    expect(gates.find((g) => g.gate === 'D')!.summary).toContain('container node:20-bookworm');
    expect(gates.find((g) => g.gate === 'E')).toMatchObject({ status: 'PASSED' });
  });

  it('a secret introduced by the agent fails gate E; the repair removes it', async () => {
    const leaky = `${CORRECT_MATH}export const awsKey = '${FAKE_KEY}';\n`;
    const h = await createHarness({
      sandbox: { mode: 'container' },
      implement: (_req, i) => ({
        edits: [
          { path: 'src/math.js', content: i === 0 ? leaky : CORRECT_MATH },
          { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
        ],
        structuredOutput: implReport(),
      }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const done = await h.service.runNow(task.id);
    expect(done).toMatchObject({ state: 'APPROVAL_PENDING', reviewCycles: 1 });
    const gates = (await h.service.taskDetail(task.id)).gates;
    const first = gates.find((g) => g.cycle === 0 && g.result.gate === 'E')!.result;
    expect(first).toMatchObject({ status: 'FAILED', blocking: true });
    expect(first.summary).toContain('aws-access-token at src/math.js:3');
    // The repair attempt was told about the failing gate (as data, redacted).
    const repair = h.implementer.requests.find(
      (r) => r.mode === 'implement' && r.context.some((c) => c.kind === 'test-evidence'),
    )!;
    expect(repair.context.find((c) => c.kind === 'test-evidence')!.content).toContain('possible secret');
    expect(JSON.stringify(repair)).not.toContain(FAKE_KEY);
    expect(gates.find((g) => g.cycle === 1 && g.result.gate === 'E')!.result.status).toBe('PASSED');
    // The commit that contained the secret is not in the branch history: only the clean commit remains.
    const { git } = await import('@factory/workspace-manager');
    const history = (await git(h.repo, ['log', '-p', `${done.baselineSha}..${done.branch}`])).stdout;
    expect(history).toContain('export function multiply');
    expect(history).not.toContain(FAKE_KEY);
    expect(
      (await git(h.repo, ['rev-list', '--count', `${done.baselineSha}..${done.branch}`])).stdout.trim(),
    ).toBe('1');
  });
});
