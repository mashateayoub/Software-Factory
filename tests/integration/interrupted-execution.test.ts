import { describe, expect, it } from 'vitest';
import { JobWorker } from '@factory/orchestration';
import type { MockStep } from '@factory/mock-provider';
import {
  CORRECT_MATH,
  MULTIPLY_TEST,
  approve,
  createHarness,
  implReport,
  multiplyTask,
  type Harness,
} from '../support/harness.js';

// Found in the live run: restarting the API stopped Claude's review mid-run (SIGTERM, exit 143),
// and the task was failed although nothing about the work had failed.
const interrupted: MockStep = {
  status: 'failed',
  error: { code: 'EXECUTION_INTERRUPTED', message: 'claude was interrupted (exit 143)', retryable: true },
};
const writesCorrect: MockStep = {
  edits: [
    { path: 'src/math.js', content: CORRECT_MATH },
    { path: 'test/multiply.test.js', content: MULTIPLY_TEST },
  ],
  structuredOutput: implReport(),
};

async function processNext(h: Harness) {
  const job = await h.store.claimJob('w1', 60_000);
  expect(job).toBeTruthy();
  await new JobWorker(h.store, h.orchestrator, { owner: 'w1', retryBaseMs: 0 }).process(job!);
  return h.store.getJob(job!.id);
}

describe('an execution interrupted from outside', () => {
  it('leaves the task in place, retries the job and resumes after the completed steps', async () => {
    let reviews = 0;
    const h = await createHarness({
      implement: () => writesCorrect,
      review: (req) =>
        reviews++ === 0 ? interrupted : { structuredOutput: approve(req.acceptanceCriteria) },
    });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.enqueueRun(task.id, 'test');

    const first = await processNext(h);
    expect(first).toMatchObject({ status: 'queued', attempts: 1 }); // retried, not dead-lettered
    expect(first?.lastError).toContain('interrupted');
    expect((await h.service.getTask(task.id)).state).toBe('REVIEWING'); // never FAILED

    expect((await processNext(h))?.status).toBe('succeeded');
    expect((await h.service.getTask(task.id)).state).toBe('APPROVAL_PENDING');
    // The implementation and gates were not repeated: only the interrupted review ran again.
    expect(h.implementer.requests.filter((r) => r.mode === 'implement')).toHaveLength(1);
    expect(h.reviewer.requests.filter((r) => r.mode === 'review')).toHaveLength(2);
  });

  it('Codex review 1 of PR #8: a cancel that arrives with an interrupted result cancels, never retries', async () => {
    let taskId = '';
    const h: Harness = await createHarness({
      implement: () => writesCorrect,
      review: () => {
        // The user cancels while the provider is being stopped from outside.
        void h.orchestrator.cancel(taskId, 'user');
        return interrupted;
      },
    });
    taskId = (await h.service.createTask(multiplyTask(h.projectId), 'test')).id;
    await h.service.enqueueRun(taskId, 'test');
    expect((await processNext(h))?.status).not.toBe('queued'); // not requeued
    expect((await h.service.getTask(taskId)).state).toBe('CANCELLED');
    expect(await h.store.claimJob('w1', 60_000)).toBeNull();
  });

  it('stays bounded: a task interrupted on every attempt is failed once the job runs out of attempts', async () => {
    const h = await createHarness({ implement: () => writesCorrect, review: () => interrupted });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    const job = await h.service.enqueueRun(task.id, 'test');
    for (let i = 0; i < job.maxAttempts; i++) await processNext(h);
    expect((await h.store.getJob(job.id))?.status).toBe('dead');
    expect((await h.service.getTask(task.id)).state).toBe('FAILED');
  });

  it('an ordinary review failure still fails the task at once', async () => {
    const h = await createHarness({ implement: () => writesCorrect, review: () => ({ status: 'failed' }) });
    const task = await h.service.createTask(multiplyTask(h.projectId), 'test');
    await h.service.enqueueRun(task.id, 'test');
    expect((await processNext(h))?.status).toBe('succeeded'); // the job did its work: the task failed
    expect((await h.service.getTask(task.id)).state).toBe('FAILED');
  });
});
