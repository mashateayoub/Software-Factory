import { join } from 'node:path';
import { FactoryError, actionableFindings, type TaskState } from '@factory/contracts';
import { transition, checkedByPerson, criterionText } from '@factory/domain';
import { gatesPassed, renderGateEvidence, runGates, unavailableGates } from '@factory/quality-gates';
import { redactSecrets } from '@factory/provider-sdk';
import {
  fetchBranch,
  git,
  pushBranch,
  type Integration,
  type PullRequest,
  type PullRequestCheck,
  type PullRequestHost,
} from '@factory/workspace-manager';
import { makeEvent } from './events.js';
import { enqueueTaskRun } from './scheduling.js';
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
    // Post-merge effects are idempotent: a merge job retried after a crash (or a failed effect)
    // finds the task COMPLETED and finishes them.
    if (this.task.state === 'COMPLETED') {
      await this.afterCompletion();
      return this.task;
    }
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
    if (this.project.integration.mode === 'pull-request') return this.viaPullRequest(approval, head);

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

  /**
   * Pull-request integration: push exactly the approved commit, open (or find) the PR and stay in
   * MERGING until a human merges it on the host. Later calls sync the PR state.
   */
  private async viaPullRequest(approval: ApprovalRecord, head: string): Promise<TaskRecord> {
    const host = this.deps.pullRequests;
    if (!host)
      throw new FactoryError(
        'VALIDATION_FAILED',
        'project uses pull-request integration but no pull-request host is configured',
      );
    if (this.task.pullRequestNumber) return this.syncPullRequest(host, approval, head);
    const { remote, draft } = this.project.integration;
    const repo = this.project.repositoryPath;
    const branch = await this.remoteBranch();
    if (this.task.state === 'APPROVED')
      await this.to('MERGING', `publishing a pull request authorised by approval ${approval.id}`, {
        approvalId: approval.id,
        headSha: head,
        remote,
      });
    await this.emit('merge.started', {
      mode: 'pull-request',
      remote,
      branch,
      headSha: head,
      approvalId: approval.id,
    });
    await pushBranch({ repoPath: repo, remote, sha: head, branch });
    const pr =
      (await host.findOpen(repo, branch)) ??
      (await host.create({
        repoPath: repo,
        base: this.project.defaultBranch,
        head: branch,
        title: `${this.task.key}: ${this.task.title}`,
        body: await this.pullRequestBody(approval, head),
        draft,
      }));
    this.task = await this.deps.store.updateTask(this.task.id, {
      pullRequestUrl: pr.url,
      pullRequestNumber: pr.number,
    });
    await this.emit('pull_request.opened', { number: pr.number, url: pr.url, draft, headSha: head, remote });
    return this.task;
  }

  private async syncPullRequest(host: PullRequestHost, approval: ApprovalRecord, approvedSha: string) {
    const pr = await host.view(this.project.repositoryPath, this.task.pullRequestNumber!);
    const required = this.project.integration.requiredChecks;
    const checks = await host.checks(this.project.repositoryPath, pr.number);
    if (JSON.stringify(checks) !== JSON.stringify(this.task.checks)) {
      this.task = await this.deps.store.updateTask(this.task.id, { checks });
      await this.emit('pull_request.checks', { number: pr.number, checks });
    }
    const failed = checks.filter((c) => required.includes(c.name) && c.state === 'failure');
    if (pr.state === 'OPEN') {
      if (failed.length) await this.pipelineFailed(host, pr, failed);
      return this.task;
    }
    if (pr.state === 'CLOSED') {
      await this.emit('pull_request.closed', { number: pr.number, url: pr.url });
      await this.to('FAILED', `pull request #${pr.number} was closed without merging`, { url: pr.url });
      return this.task;
    }
    // Merged by a person on the host. The task is not done while a required check is missing or failing:
    // it can still be run again there, and the next look completes the task.
    const unproven = required.filter((n) => checks.find((c) => c.name === n)?.state !== 'success');
    if (unproven.length) {
      const reason = `merged without its required checks: ${unproven.join(', ')}`;
      const last = (await this.deps.store.listAudit({ taskId: this.task.id, limit: 50 })).some(
        (e) => e.type === 'policy.violation' && JSON.stringify(e.payload).includes(reason),
      );
      if (!last) await this.emit('policy.violation', { violations: [{ reason, pullRequest: pr.url }] });
      return this.task;
    }
    // No check on the host proves the merged result: the factory runs the gates on it.
    const revalidation = required.length ? null : await this.testMerged(pr, approvedSha);
    if (revalidation && !revalidation.passed) {
      await this.refreshTarget(); // a new run starts from what is on the target now
      await this.to(
        'FAILED',
        `pull request #${pr.number} is merged, but quality gates fail on the merged ${this.project.defaultBranch}; a retry fixes it from there`,
        { url: pr.url, mergeSha: revalidation.mergeSha, gates: revalidation.summary },
      );
      return this.task;
    }
    const matchesApproval = pr.headSha === null || pr.headSha === approvedSha;
    if (!matchesApproval)
      await this.emit('policy.violation', {
        violations: [
          {
            reason: 'pull request head changed after approval; the merged code was not the approved commit',
            approvedSha,
            mergedHead: pr.headSha,
          },
        ],
      });
    const evidence = {
      approvalId: approval.id,
      approvedSha,
      target: this.project.defaultBranch,
      mergedSha: pr.mergeCommit,
      via: 'pull-request',
      pullRequest: pr.url,
      prHeadSha: pr.headSha,
      matchesApproval,
      revalidation,
    };
    await this.deps.store.completeStep({
      taskId: this.task.id,
      runNumber: this.task.runNumber,
      name: 'merge',
      cycle: 0,
      output: evidence,
    });
    await this.emit('merge.completed', evidence);
    await this.to('MERGED', `pull request #${pr.number} merged on the host`, evidence);
    return this.complete();
  }

  /** The gates on the commit a pull request became on the target; done once, also after a restart. */
  private async testMerged(pr: PullRequest, approvedSha: string) {
    const repo = this.project.repositoryPath;
    const remoteHead = await fetchBranch({
      repoPath: repo,
      remote: this.project.integration.remote,
      branch: this.project.defaultBranch,
    });
    const mergeSha = await this.deps.workspaces.resolveRef(repo, pr.mergeCommit ?? remoteHead);
    const before = await this.deps.store.getStep(this.task.id, this.task.runNumber, 'merge-revalidation', 0);
    if (before?.output.mergeSha === mergeSha)
      return { mergeSha, passed: before.output.passed === true, summary: String(before.output.summary) };
    if (await this.deps.workspaces.sameTree(repo, mergeSha, approvedSha))
      return { mergeSha, passed: true, summary: 'the merged files are exactly the approved ones' };
    const path = await this.deps.workspaces.checkoutForGates({
      projectSlug: this.fsNamespace,
      repoPath: repo,
      sha: mergeSha,
      taskKey: this.task.key,
    });
    try {
      return { mergeSha, ...(await this.revalidate(path, mergeSha, true)) };
    } finally {
      await this.deps.workspaces.removeWorktree(repo, path);
    }
  }

  /**
   * The branch name on the remote. Work that repairs an already merged pull request gets a new name: the
   * old branch may still exist there, with commits the new one does not contain, and is never overwritten.
   */
  private async remoteBranch(): Promise<string> {
    for (let run = this.task.runNumber - 1; run > 0; run--) {
      const step = await this.deps.store.getStep(this.task.id, run, 'merge-revalidation', 0);
      if (step?.output.published) return `${this.task.branch}-${run + 1}`;
    }
    return this.task.branch!;
  }

  /**
   * A required check failed on the open pull request. The task fails with the log, and is repaired once
   * automatically on the same branch and pull request; the new commit needs a new approval. A second
   * failure waits for a person.
   */
  private async pipelineFailed(host: PullRequestHost, pr: PullRequest, failed: PullRequestCheck[]) {
    const logs = [];
    for (const c of failed) {
      const log = await host.failureLog(this.project.repositoryPath, c);
      logs.push(`Check "${c.name}" failed (${c.url ?? 'no link'})\n${log ?? 'The host offers no log.'}`);
    }
    const names = failed.map((c) => c.name).join(', ');
    const log = redactSecrets(logs.join('\n\n')).slice(-12_000);
    await this.deps.store.completeStep({
      taskId: this.task.id,
      runNumber: this.task.runNumber,
      name: 'pipeline-failure',
      cycle: 0,
      output: { checks: names, log, pullRequest: pr.url },
    });
    await this.to('FAILED', `the pipeline failed on pull request #${pr.number}: ${names}`, {
      url: pr.url,
      log: log.slice(-3_000),
    });
  }

  /** Evidence summary for the PR description (factual, redacted; no agent self-assessment). */
  private async pullRequestBody(approval: ApprovalRecord, head: string): Promise<string> {
    const [gates, reviews] = await Promise.all([
      this.deps.store.listGateResults(this.task.id),
      this.deps.store.listReviews(this.task.id),
    ]);
    const run = this.task.runNumber;
    const lastCycle = Math.max(0, ...gates.filter((g) => g.runNumber === run).map((g) => g.cycle));
    const review = reviews.filter((r) => r.runNumber === run).at(-1);
    const lines = [
      `**Objective:** ${this.task.objective}`,
      '',
      '**Acceptance criteria**',
      ...this.task.acceptanceCriteria.map(
        (c) => `- ${criterionText(c)}${checkedByPerson(c) ? ' (checked by a person, not by the gates)' : ''}`,
      ),
      '',
      '**Factory evidence**',
      `- Risk: ${this.task.risk}${this.task.riskReasons.length ? ` (${this.task.riskReasons.join('; ')})` : ''}`,
      `- Quality gates: ${
        gates
          .filter((g) => g.runNumber === run && g.cycle === lastCycle)
          .map((g) => `${g.result.gate} ${g.result.status}`)
          .join(', ') || 'none configured'
      }`,
      review
        ? `- Independent review (${review.provider}): ${review.review.verdict}, ${review.review.findings.length} finding(s)`
        : '- Independent review: none',
      `- Repair cycles: ${this.task.reviewCycles}`,
      `- Approved by ${approval.decidedBy ?? 'unknown'} at commit ${head}`,
      '',
      `Factory-Task: ${this.task.id}`,
      `Factory-Approval: ${approval.id}`,
    ];
    return redactSecrets(lines.join('\n'));
  }

  /** Re-run the project's gates on the merged tree; results are persisted as the merge step's evidence. */
  private async revalidate(path: string, mergeSha: string, published = false) {
    const artifactDir = join(
      this.deps.artifactRoot,
      this.fsNamespace,
      this.task.key,
      `run-${this.task.runNumber}`,
      'merge',
    );
    // The change itself was already secret-scanned; revalidation re-runs the project's gates in its sandbox.
    const results = await runGates({
      workspacePath: path,
      commands: this.project.gates,
      artifactDir,
      sandbox: this.project.sandbox,
      // What the merge adds to the target, which moved since the change was scanned.
      scanners: this.project.scanners,
      acceptedFindings: await this.deps.store.listAcceptedFindings(this.project.id),
      change: { repoPath: path, base: `${mergeSha}^1`, head: mergeSha },
      scannerCacheDir: join(this.deps.artifactRoot, '_scanners'),
      quality: this.project.quality,
      acceptedTests: this.task.acceptedTests,
    });
    const missing = unavailableGates(results);
    if (missing.length) throw new FactoryError('GATE_UNAVAILABLE', missing.map((r) => r.summary).join('; '));
    const passed = gatesPassed(results);
    const summary = results.map((r) => `${r.gate}:${r.status}`).join(' ');
    await this.deps.store.completeStep({
      taskId: this.task.id,
      runNumber: this.task.runNumber,
      name: 'merge-revalidation',
      cycle: 0,
      output: { mergeSha, passed, summary, published, evidenceText: renderGateEvidence(results) },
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
    await this.afterCompletion();
    return this.task;
  }

  /** Effects of a completed merge; each step is idempotent so it can be replayed. */
  private async afterCompletion() {
    await this.proposeLessons();
    if (this.project.integration.mode === 'pull-request') await this.refreshTarget();
    await this.releaseDependents();
  }

  /**
   * Pull-request mode: the merge happened on the host, so bring the local target branch up to date
   * before dependents start from it. Fast-forward only, never over a dirty checkout or a diverged
   * branch; otherwise fail (the job retries) and keep dependents blocked.
   */
  private async refreshTarget() {
    const repo = this.project.repositoryPath;
    const target = this.project.defaultBranch;
    const remoteSha = await fetchBranch({
      repoPath: repo,
      remote: this.project.integration.remote,
      branch: target,
    });
    const localSha = await this.deps.workspaces.resolveRef(repo, `refs/heads/${target}`);
    if (localSha === remoteSha) return;
    if (!(await this.deps.workspaces.isAncestor(repo, localSha, remoteSha))) {
      await this.emit('target.stale', {
        target,
        localSha,
        remoteSha,
        reason: 'local branch diverged from the remote',
      });
      throw new FactoryError(
        'WORKSPACE_ERROR',
        `local ${target} has diverged from ${this.project.integration.remote}/${target}; reconcile it, then merge again to release dependents`,
      );
    }
    try {
      const published = await this.deps.workspaces.publish({
        repoPath: repo,
        targetBranch: target,
        newSha: remoteSha,
        expectedSha: localSha,
      });
      await this.emit('target.refreshed', { target, from: localSha, to: remoteSha, via: published.via });
    } catch (e) {
      await this.emit('target.stale', { target, localSha, remoteSha, reason: (e as Error).message });
      throw e;
    }
  }

  /**
   * Learn from the outcome: every finding that drove a repair (survived verification) and was fixed
   * before this merge becomes a *proposed* lesson. Proposals reach agents only after a human approves
   * them, so agent-written text never feeds back into prompts unreviewed.
   */
  private async proposeLessons() {
    const reviews = (await this.deps.store.listReviews(this.task.id)).filter(
      (r) => r.runNumber === this.task.runNumber,
    );
    const lastCycle = Math.max(-1, ...reviews.map((r) => r.cycle));
    const existing = new Set(
      (await this.deps.store.listKnowledge({ projectId: this.project.id })).map((k) => k.title.toLowerCase()),
    );
    for (const r of reviews.filter((x) => x.cycle < lastCycle)) {
      for (const f of actionableFindings(r.review, r.verification)) {
        const title = `${f.category}: ${f.description}`.slice(0, 200);
        if (existing.has(title.toLowerCase())) continue;
        existing.add(title.toLowerCase());
        const entry = await this.deps.store.createKnowledge({
          projectId: this.project.id,
          kind: 'lesson',
          title,
          body: [
            f.description,
            f.recommendation ? `How it was fixed / what to do: ${f.recommendation}` : '',
            `Found by the ${r.provider} review of ${this.task.key} (${f.severity}) in ${f.file}.`,
          ]
            .filter(Boolean)
            .join('\n'),
          appliesTo: f.file ? [f.file] : [],
          roles: [],
          taskKinds: [],
          tags: [f.category],
          status: 'proposed',
          source: 'factory',
          provenance: { taskId: this.task.id, taskKey: this.task.key, reviewId: r.id, findingId: f.id },
          createdBy: this.actor,
        });
        await this.emit('knowledge.proposed', { knowledgeId: entry.id, title, from: this.task.key });
      }
    }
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
      try {
        await this.deps.store.transitionTask(t.id, 'BLOCKED', 'READY', moved);
      } catch (e) {
        // Released concurrently (e.g. by its own creation re-check): nothing left to do for it.
        if (e instanceof FactoryError && e.code === 'INVALID_TRANSITION') continue;
        throw e;
      }
      this.deps.bus.publish(moved);
      const e = makeEvent('task.unblocked', ids, this.actor, { key: t.key, releasedBy: this.task.key });
      await this.deps.store.appendAudit(e);
      this.deps.bus.publish(e);
      if (this.project.scheduling.autoRun) {
        const ready = await this.deps.store.getTask(t.id);
        if (ready)
          await enqueueTaskRun(
            this.deps.store,
            this.deps.bus,
            ready,
            'scheduler',
            `released by ${this.task.key}`,
          );
      }
    }
  }
}
