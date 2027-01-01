import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { FactoryError, type ErrorCode } from '@factory/contracts';
import { ACTIVE_STATES, canTransition } from '@factory/domain';
import { makeEvent } from './events.js';
import type { Orchestrator } from './run-task.js';
import { specificationCheckJob, specificationJobRun, type SpecificationWorkflow } from './run-spec.js';
import type { DeliveryWorkflow } from './delivery.js';
import type { EvaluationRunner } from './evaluation-runner.js';
import type { FactoryStore, JobRecord } from './store.js';

export interface JobWorkerOptions {
  owner?: string;
  leaseMs?: number;
  heartbeatMs?: number;
  pollMs?: number;
  concurrency?: number;
  /** Backoff base for retries of infrastructure failures (ms). */
  retryBaseMs?: number;
  /** Called when polling fails (default: logged to stderr). */
  onError?: (e: Error) => void;
  /** Base delay before re-trying a task deferred by file ownership (ms, plus up to the same again as jitter). */
  deferMs?: number;
  /** Prepares releases and deploys them. */
  delivery?: DeliveryWorkflow;
  /** Runs benchmark attempts, one per claim of the job. */
  evaluations?: EvaluationRunner;
  /** Runs `run_specification` jobs; without it such jobs are dead-lettered as misconfiguration. */
  specifications?: SpecificationWorkflow;
}

/** Deterministic caller errors: retrying cannot fix them, so the job is dead-lettered at once. */
const PERMANENT: ReadonlySet<ErrorCode> = new Set([
  'VALIDATION_FAILED',
  'INVALID_TRANSITION',
  'NOT_FOUND',
  'POLICY_VIOLATION',
]);

/**
 * Durable job worker over the store's lease table. A crashed worker's jobs become claimable
 * once their lease expires; `runTask` resumes from its last checkpoint.
 */
export class JobWorker {
  readonly owner: string;
  private active = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    private readonly store: FactoryStore,
    private readonly orchestrator: Orchestrator,
    private readonly opts: JobWorkerOptions = {},
  ) {
    this.owner = opts.owner ?? `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await Promise.allSettled([...this.inflight]);
  }

  private schedule(ms: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.poll(), ms);
  }

  private async poll() {
    try {
      while (!this.stopped && this.active < (this.opts.concurrency ?? 2)) {
        const job = await this.store.claimJob(this.owner, this.opts.leaseMs ?? 60_000);
        if (!job) break;
        this.active++;
        const p = this.process(job)
          .catch((e: Error) => this.report('processing', e)) // e.g. failJob while the database is down
          .finally(() => {
            this.active--;
            this.inflight.delete(p);
          });
        this.inflight.add(p);
      }
    } catch (e) {
      // E.g. the database is briefly unavailable: report and keep polling; never crash the process.
      this.report('polling', e as Error);
    } finally {
      this.schedule(this.opts.pollMs ?? 1_000);
    }
  }

  /** Infrastructure failures (e.g. the database briefly down) are reported, never left unhandled. */
  private report(what: string, e: Error) {
    if (this.opts.onError) this.opts.onError(e);
    else console.error(`job worker: ${what} failed: ${e.message}`);
  }

  /** Process one claimed job (exposed for tests). */
  async process(job: JobRecord): Promise<void> {
    const leaseMs = this.opts.leaseMs ?? 60_000;
    const hb = setInterval(
      () =>
        void this.store
          .heartbeatJob(job.id, this.owner, leaseMs)
          .catch((e: Error) => this.report('heartbeat', e)),
      this.opts.heartbeatMs ?? 15_000,
    );
    try {
      let cancelled: boolean;
      if (job.type === 'run_specification') {
        if (!this.opts.specifications || !job.specificationId)
          throw new FactoryError('VALIDATION_FAILED', 'this worker does not run specification jobs');
        const runNumber = specificationJobRun(job.idempotencyKey) ?? undefined;
        const spec = await this.opts.specifications.run(job.specificationId, {
          correlationId: job.id,
          ...(runNumber !== undefined ? { runNumber } : {}),
        });
        cancelled = spec.state === 'CANCELLED';
      } else if (job.type === 'check_specification') {
        const target = specificationCheckJob(job.idempotencyKey);
        if (!this.opts.specifications || !job.specificationId || !target)
          throw new FactoryError('VALIDATION_FAILED', 'this worker cannot check specifications');
        await this.opts.specifications.check(job.specificationId, target, { correlationId: job.id });
        cancelled = false;
      } else if (job.type === 'run_evaluation') {
        if (!this.opts.evaluations || !job.subjectId)
          throw new FactoryError('VALIDATION_FAILED', 'this worker does not run evaluations');
        const step = await this.opts.evaluations.step(job.subjectId);
        if (!step.done) {
          // Back to the queue: a task that arrived meanwhile has the higher priority.
          await this.store.releaseJob(job.id, this.owner, step.delayMs, 'between attempts');
          return;
        }
        cancelled = step.cancelled;
      } else if (job.type === 'prepare_release' || job.type === 'deploy_release') {
        if (!this.opts.delivery || !job.subjectId)
          throw new FactoryError('VALIDATION_FAILED', 'this worker does not release or deploy');
        if (job.type === 'prepare_release') await this.opts.delivery.prepare(job.subjectId);
        else await this.opts.delivery.deploy(job.subjectId);
        cancelled = false;
      } else {
        if (!job.taskId) throw new FactoryError('VALIDATION_FAILED', `${job.type} job without a task`);
        const task =
          job.type === 'merge_task'
            ? await this.orchestrator.mergeTask(job.taskId, { actor: 'job-worker', correlationId: job.id })
            : await this.orchestrator.runTask(job.taskId, { correlationId: job.id });
        cancelled = task.state === 'CANCELLED';
      }
      await this.store.completeJob(job.id, this.owner, cancelled ? 'cancelled' : 'succeeded');
    } catch (e) {
      const message = (e as Error).message;
      if (e instanceof FactoryError && e.details.deferred === true) {
        // Waiting for another task's file scope is not a failure: requeue without using an attempt.
        const base = this.opts.deferMs ?? 15_000;
        const until = Date.parse(String(e.details.until));
        const delay = Number.isNaN(until)
          ? base + Math.floor(Math.random() * base)
          : Math.max(0, until - Date.now());
        await this.store.releaseJob(job.id, this.owner, delay, message);
        if (!Number.isNaN(until)) return; // the run has recorded what it waits for
        const task = job.taskId ? await this.store.getTask(job.taskId) : null;
        if (task) {
          const ev = makeEvent(
            'job.deferred',
            { projectId: task.projectId, taskId: task.id, correlationId: job.id },
            'job-worker',
            { jobId: job.id, reason: message },
          );
          await this.store.appendAudit(ev);
        }
        return;
      }
      const permanent = e instanceof FactoryError && PERMANENT.has(e.code);
      const retryIn = permanent
        ? null
        : (this.opts.retryBaseMs ?? 5_000) * 2 ** Math.max(0, job.attempts - 1);
      const updated = await this.store.failJob(job.id, this.owner, message, retryIn);
      if (updated.status === 'dead') await this.deadLetter(job, message);
    } finally {
      clearInterval(hb);
    }
  }

  /** Dead-letter: the task is failed explicitly (never silently left running). */
  private async deadLetter(job: JobRecord, message: string) {
    if (job.type === 'run_evaluation' && job.subjectId)
      return this.opts.evaluations?.abandon(job.subjectId, message);
    if (job.subjectId && (job.type === 'prepare_release' || job.type === 'deploy_release'))
      return this.opts.delivery?.abandon(job.type, job.subjectId, message);
    if (job.specificationId) return this.deadLetterSpecification(job, job.specificationId, message);
    const task = job.taskId ? await this.store.getTask(job.taskId) : null;
    if (!task) return;
    const e = makeEvent(
      'job.failed',
      { projectId: task.projectId, taskId: task.id, correlationId: job.id },
      'job-worker',
      { jobId: job.id, attempts: job.attempts, error: message },
    );
    await this.store.appendAudit(e);
    // Never fail a task whose run or merge is still in progress in this process.
    if (this.orchestrator.isActive(task.id)) return;
    const interrupted = ACTIVE_STATES.has(task.state) || task.state === 'READY' || task.state === 'MERGING';
    if (interrupted && canTransition(task.state, 'FAILED')) {
      await this.store.transitionTask(
        task.id,
        task.state,
        'FAILED',
        makeEvent(
          'task.transitioned',
          { projectId: task.projectId, taskId: task.id, correlationId: job.id },
          'job-worker',
          { from: task.state, to: 'FAILED', reason: `job dead-lettered: ${message}` },
        ),
      );
    }
  }

  /** A specification whose job died is failed explicitly too, unless its run is still active here. */
  private async deadLetterSpecification(job: JobRecord, id: string, message: string) {
    const spec = await this.store.getSpecification(id);
    if (!spec) return;
    const ids = { projectId: spec.projectId, workflowId: spec.id, correlationId: job.id };
    await this.store.appendAudit(
      makeEvent('job.failed', ids, 'job-worker', { jobId: job.id, attempts: job.attempts, error: message }),
    );
    const check = specificationCheckJob(job.idempotencyKey);
    if (check) {
      await this.store.saveSpecificationCheck(id, check.runNumber, {
        revision: check.revision,
        status: 'failed',
        reason: message,
      });
      return;
    }
    // Only the run this job was enqueued for may be failed: never a newer run started since.
    const run = specificationJobRun(job.idempotencyKey);
    if (run === null || run !== spec.runNumber) return;
    if (this.opts.specifications?.isActive(id) || spec.state !== 'DRAFTING') return;
    await this.store
      .transitionSpecification(
        id,
        'DRAFTING',
        'FAILED',
        makeEvent('specification.transitioned', ids, 'job-worker', {
          specification: spec.key,
          from: 'DRAFTING',
          to: 'FAILED',
          reason: `job dead-lettered: ${message}`,
        }),
        { outcome: { ...spec.outcome, reason: `job dead-lettered: ${message}` } },
        { runNumber: run },
      )
      .catch((e: unknown) => {
        if (!(e instanceof FactoryError && e.code === 'INVALID_TRANSITION')) throw e;
      });
  }
}
