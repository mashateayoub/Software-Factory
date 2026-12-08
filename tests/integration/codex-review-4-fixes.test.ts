// Regression tests for the fourth Codex review of PR #1 (on a097301).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { FactoryEvent } from '@factory/contracts';
import { InMemoryFactoryStore, makeEvent } from '@factory/orchestration';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
} from '../support/harness.js';

const PASSWORD = ['hunter2', 'hunter2'].join('');
const writes = {
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
  messages: [`connecting with password="${PASSWORD}"`],
};

describe('Codex review 4 of PR #1: regressions', () => {
  it('P1: quoted credentials in provider events are redacted in the events artifact, live events and audit', async () => {
    const h = await createHarness({
      implement: () => writes,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const live: FactoryEvent[] = [];
    h.bus.subscribe((e) => live.push(e));
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const d = await h.service.taskDetail(task.id);
    const artifact = readFileSync(d.executions.find((e) => e.mode === 'implement')!.eventsArtifact!, 'utf8');
    expect(artifact).toContain('connecting with password');
    expect(artifact).not.toContain(PASSWORD);
    expect(JSON.stringify(live)).toContain('connecting with password');
    expect(JSON.stringify(live)).not.toContain(PASSWORD);
    expect(JSON.stringify(d.audit)).not.toContain(PASSWORD);
  });

  it('P2: an approval decision and its task transitions commit together or not at all', async () => {
    const store = new InMemoryFactoryStore();
    const h = await createHarness({
      store,
      implement: () => writes,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const [a] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
    const ids = { projectId: h.projectId, taskId: task.id, correlationId: 'c' };
    // A transition that cannot apply (stale state) must roll back the decision itself.
    await expect(
      store.decideApproval(a!.id, 'approved', 'lead', null, {
        transitions: [
          {
            taskId: task.id,
            from: 'REVIEWING',
            to: 'APPROVED',
            audit: makeEvent('task.transitioned', ids, 'lead', {}),
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    expect((await store.getApproval(a!.id))!.status).toBe('pending');
    expect((await store.getTask(task.id))!.state).toBe('APPROVAL_PENDING');
    // The normal path commits both.
    await h.service.decideApproval(a!.id, 'approve', 'lead', null);
    expect((await store.getApproval(a!.id))!.status).toBe('approved');
    expect((await store.getTask(task.id))!.state).toBe('APPROVED');
  });
});
