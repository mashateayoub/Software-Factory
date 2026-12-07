import { join } from 'node:path';
import { FactoryError, type TaskState } from '@factory/contracts';
import { transition } from '@factory/domain';
import { gatesPassed, renderGateEvidence, runGates } from '@factory/quality-gates';
import { git, type Integration } from '@factory/workspace-manager';
import { makeEvent } from './events.js';
import type { OrchestratorDeps } from './run-task.js';
import type { ApprovalRecord, ProjectRecord, TaskRecord } from './store.js';

/**
 * Controlled merge of an approved task branch into the project's default branch:
 *
 *   APPROVED → MERGING → (MERGED → COMPLETED | MERGE_CONFLICT | FAILED)
 *
 * - The merge is authorised only by a granted approval bound to the branch's current head.
 * - If the target has not moved, the target is fast-forwarded to exactly the approved commit.
 * - If it moved, a merge commit is built in a throwaway worktree and the quality gates are
 *   re-run on the merged tree before anything is published (revalidation).
 * - The target ref is moved with compare-and-swap semantics; a crashed merge resumes from
 *   MERGING and recognises an already-published result.
 */
export class TaskMerge {
  constructor(
    private readonly deps: OrchestratorDeps,
    private readonly project: ProjectRecord,
    private task: TaskRecord,
    private readonly actor: string,
    private readonly correlationId: string,
  ) {}

  private get ids() {
    return {
      projectId: this.project.id,
      taskId: this.task.id,
      workflowId: `${this.task.id}:merge${this.task.runNumber}`,
      correlationId: this.correlationId,
    };
  }

  private async emit(type: Parameters<typeof makeEvent>[0], payload: Record<string, unknown> = {}) {
    const e = makeEvent(type, this.ids, this.actor, payload);
    await this.deps.store.appendAudit(e);
    this.deps.bus.publish(e);
  }

  private async to(
    to: TaskState,
    reason: string,
    evidence: Record<string, unknown> = {},
    patch: Partial<TaskRecord> = {},
  ) {
    if (this.task.state === to) return;
    const from = this.task.state;
    transition(from, to, reason, evidence);
    const e = makeEvent('task.transitioned', this.ids, this.actor, { from, to, reason, evidence });
    this.task = await this.deps.store.transitionTask(this.task.id, from, to, e, patch);
    this.deps.bus.publish(e);
  }

  private get fsNamespace() {
    return `${this.project.slug}-${this.project.id.slice(0, 8)}`;
  }

  /** The granted approval that authorises merging the branch at its current head. */
  private async authorisingApproval(head: string): Promise<ApprovalRecord> {
    const approved = (await this.deps.store.listApprovals({ taskId: this.task.id, status: 'approved' }))
      .filter((a) => a.action === 'merge' && a.boundRef === this.task.branch)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const approval = approved[0];
    if (!approval)
      throw new FactoryError('POLICY_VIOLATION', `${this.task.key} has no granted merge approval`);
    if (approval.boundSha !== head)
      throw new FactoryError(
        'VALIDATION_FAILED',
        `${this.task.branch} moved from the approved commit ${approval.boundSha.slice(0, 12)} to ${head.slice(0, 12)}; it needs a new review and approval`,
        { approvalId: approval.id, boundSha: approval.boundSha, head },
      );
    return approval;
  }

  async execute(): Promise<TaskRecord> {
    if (this.task.state === 'MERGED') return this.complete();
    if (this.task.state !== 'APPROVED' && this.task.state !== 'MERGING')
      throw new FactoryError(
        'INVALID_TRANSITION',
        `task ${this.task.key} is ${this.task.state}; only APPROVED tasks can be merged`,
      );
    if (!this.task.branch) throw new FactoryError('VALIDATION_FAILED', `task ${this.task.key} has no branch`);
    const repo = this.project.repositoryPath;
    const target = this.project.defaultBranch;
    const head = (
      await git(repo, ['rev-parse', '--verify', `refs/heads/${this.task.branch}^{commit}`])
    ).stdout.trim();
    const approval = await this.authorisingApproval(head);

    if (this.task.state === 'APPROVED') {
      // Fail before changing state when the human checkout of the target cannot be updated safely.
      const checkout = await this.deps.workspaces.checkoutOf(repo, target);
      if (checkout && !checkout.clean)
        throw new FactoryError(
          'VALIDATION_FAILED',
          `${target} is checked out at ${checkout.path} with uncommitted changes; commit or stash them, then merge again`,
          { checkout: checkout.path },
        );
      await this.to('MERGING', `merge into ${target} authorised by approval ${approval.id}`, {
        approvalId: approval.id,
        headSha: head,
      });
    }
    await this.emit('merge.started', {
      target,
      branch: this.task.branch,
      headSha: head,
      approvalId: approval.id,
    });

    const integration = await this.deps.workspaces.prepareIntegration({
      projectSlug: this.fsNamespace,
      repoPath: repo,
      targetBranch: target,
      headSha: head,
      taskKey: this.task.key,
      message: `Merge ${this.task.branch}: ${this.task.key} ${this.task.title}\n\nFactory-Task: ${this.task.id}\nFactory-Approval: ${approval.id}\nFactory-Correlation: ${this.correlationId}`,
    });
    try {
      return await this.finish(integration, approval, head);
    } finally {
      if (integration.kind === 'merge') await this.deps.workspaces.removeWorktree(repo, integration.path);
    }
  }

  private async finish(integration: Integration, approval: ApprovalRecord, head: string) {
    const repo = this.project.repositoryPath;
    const target = this.project.defaultBranch;
    if (integration.kind === 'conflict') {
      await this.emit('merge.conflict', {
        target,
        files: integration.files,
        targetSha: integration.targetSha,
      });
      await this.to(
        'MERGE_CONFLICT',
        `${this.task.branch} conflicts with ${target} in ${integration.files.length} file(s): ${integration.files.join(', ')}`,
        { files: integration.files, targetSha: integration.targetSha, detail: integration.detail },
      );
      return this.task;
    }

    let mergedSha: string;
    let via: string;
    let revalidation: Record<string, unknown> | null = null;
    if (integration.kind === 'already-merged') {
      mergedSha = integration.targetSha;
      via = 'already-merged';
    } else {
      if (integration.kind === 'merge') {
        revalidation = await this.revalidate(integration.path, integration.newSha);
        if (!revalidation.passed) {
          await this.to('FAILED', `quality gates failed on the merge with the current ${target}`, {
            targetSha: integration.targetSha,
            mergeSha: integration.newSha,
            gates: revalidation.summary,
          });
          return this.task;
        }
      }
      const published = await this.deps.workspaces.publish({
        repoPath: repo,
        targetBranch: target,
        newSha: integration.newSha,
        expectedSha: integration.targetSha,
      });
      mergedSha = integration.newSha;
      via = `${integration.kind}:${published.via}`;
    }

    const evidence = {
      approvalId: approval.id,
      approvedSha: head,
      target,
      mergedSha,
      via,
      revalidation: revalidation ? { passed: revalidation.passed, summary: revalidation.summary } : null,
    };
    await this.deps.store.completeStep({
      taskId: this.task.id,
      runNumber: this.task.runNumber,
      name: 'merge',
      cycle: 0,
      output: evidence,
    });
    await this.emit('merge.completed', evidence);
    await this.to(
      'MERGED',
      `${this.task.branch} merged into ${target} at ${mergedSha.slice(0, 12)}`,
      evidence,
    );
    return this.complete();
  }

  /** Re-run the project's gates on the merged tree; results are persisted as the merge step's evidence. */
  private async revalidate(path: string, mergeSha: string) {
    const artifactDir = join(
      this.deps.artifactRoot,
      this.fsNamespace,
      this.task.key,
      `run-${this.task.runNumber}`,
      'merge',
    );
    const results = await runGates({ workspacePath: path, commands: this.project.gates, artifactDir });
    const passed = gatesPassed(results);
    const summary = results.map((r) => `${r.gate}:${r.status}`).join(' ');
    await this.deps.store.completeStep({
      taskId: this.task.id,
      runNumber: this.task.runNumber,
      name: 'merge-revalidation',
      cycle: 0,
      output: { mergeSha, passed, summary, evidenceText: renderGateEvidence(results) },
    });
    await this.emit('merge.revalidated', { mergeSha, passed, summary });
    return { passed, summary };
  }

  /** MERGED → COMPLETED: remove the task worktree (branch kept) and release dependents. */
  private async complete(): Promise<TaskRecord> {
    if (this.task.worktreePath) {
      const removed = await this.deps.workspaces.removeWorktree(
        this.project.repositoryPath,
        this.task.worktreePath,
      );
      await this.emit('workspace.cleaned', {
        path: this.task.worktreePath,
        removed,
        branchKept: this.task.branch,
      });
    }
    await this.to('COMPLETED', 'merged; workspace cleaned', {}, { worktreePath: null });
    await this.releaseDependents();
    return this.task;
  }

  /** Dependents that were blocked only on prerequisites (never started) become READY once all are COMPLETED. */
  private async releaseDependents() {
    const blocked = await this.deps.store.listTasks({ projectId: this.project.id, state: 'BLOCKED' });
    for (const t of blocked.filter((b) => b.dependsOn.includes(this.task.id) && b.branch === null)) {
      const deps = await Promise.all(t.dependsOn.map((id) => this.deps.store.getTask(id)));
      if (!deps.every((d) => d?.state === 'COMPLETED')) continue;
      const ids = { ...this.ids, taskId: t.id };
      const reason = `dependencies completed: ${deps.map((d) => d!.key).join(', ')}`;
      transition('BLOCKED', 'READY', reason);
      const moved = makeEvent('task.transitioned', ids, this.actor, { from: 'BLOCKED', to: 'READY', reason });
      await this.deps.store.transitionTask(t.id, 'BLOCKED', 'READY', moved);
      this.deps.bus.publish(moved);
      const e = makeEvent('task.unblocked', ids, this.actor, { key: t.key, releasedBy: this.task.key });
      await this.deps.store.appendAudit(e);
      this.deps.bus.publish(e);
    }
  }
}
