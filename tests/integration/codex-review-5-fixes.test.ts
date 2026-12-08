// Regression tests for the fifth Codex review of PR #1 (on a1349aa).
import { describe, expect, it } from 'vitest';
import { InMemoryFactoryStore, JobWorker } from '@factory/orchestration';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
} from '../support/harness.js';

const writes = {
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
};

describe('Codex review 5 of PR #1: regressions', () => {
  it('P2: a duplicate run job for a task already running is deferred, not failed', async () => {
    const h = await createHarness({
      implement: () => ({ ...writes, delayMs: 600 }),
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const sync = h.service.runNow(task.id); // e.g. POST /tasks/:id/run {wait: true}
    await new Promise((r) => setTimeout(r, 100));
    await h.service.enqueueRun(task.id, 'someone else');
    const store = h.store as InMemoryFactoryStore;
    const job = await store.claimJob('w1', 60_000);
    await new JobWorker(store, h.orchestrator, { owner: 'w1', deferMs: 60_000 }).process(job!);
    expect(await store.getJob(job!.id)).toMatchObject({ status: 'queued', attempts: 0 }); // no attempt consumed
    expect((await h.service.getTask(task.id)).state).not.toBe('FAILED');
    expect((await sync).state).toBe('APPROVAL_PENDING');
  });
});

describe('Codex review 6 of PR #1: regressions', () => {
  it('P2: a duplicate merge job while a merge is in progress is deferred and never fails the task', async () => {
    class SlowApprovals extends InMemoryFactoryStore {
      slow = false;
      override async listApprovals(...a: Parameters<InMemoryFactoryStore['listApprovals']>) {
        if (this.slow) {
          this.slow = false;
          await new Promise((r) => setTimeout(r, 500)); // the first merge is mid-flight
        }
        return super.listApprovals(...a);
      }
    }
    const store = new SlowApprovals();
    const h = await createHarness({
      store,
      implement: () => writes,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.runNow(task.id);
    const [a] = await h.service.listApprovals({ taskId: task.id, status: 'pending' });
    await h.service.decideApproval(a!.id, 'approve', 'lead', null);
    store.slow = true;
    const first = h.service.mergeNow(task.id, 'lead');
    await new Promise((r) => setTimeout(r, 100));
    await h.service.enqueueMerge(task.id, 'someone else');
    const job = await store.claimJob('w1', 60_000);
    await new JobWorker(store, h.orchestrator, { owner: 'w1', deferMs: 60_000 }).process(job!);
    expect(await store.getJob(job!.id)).toMatchObject({ status: 'queued', attempts: 0 });
    expect((await h.service.getTask(task.id)).state).not.toBe('FAILED');
    expect((await first).state).toBe('COMPLETED');
  });
});

describe('Codex review 7 of PR #1: regressions', () => {
  it('P2: a prerequisite completing while a dependent is being created never leaves it BLOCKED', async () => {
    class Racy extends InMemoryFactoryStore {
      onBlocked: (() => void) | null = null;
      override async transitionTask(...a: Parameters<InMemoryFactoryStore['transitionTask']>) {
        const r = await super.transitionTask(...a);
        if (a[2] === 'BLOCKED' && this.onBlocked) {
          const hook = this.onBlocked;
          this.onBlocked = null;
          hook(); // the prerequisite completed (and its release sweep already ran) just now
        }
        return r;
      }
    }
    const store = new Racy();
    const h = await createHarness({
      store,
      implement: () => writes,
      review: (req) => ({ structuredOutput: approve(req.acceptanceCriteria) }),
    });
    const first = await h.service.createTask(multiplyTask(h.projectId), 'test');
    store.onBlocked = () => Object.assign(store.tasks.get(first.id)!, { state: 'COMPLETED' });
    const dependent = await h.service.createTask(
      multiplyTask(h.projectId, {
        title: 'Depends on first',
        allowedPaths: ['docs/**'],
        dependsOn: [first.id],
      }),
      'test',
    );
    expect(dependent.state).toBe('READY');
    expect((await h.service.getTask(dependent.id)).state).toBe('READY');
  });
});
