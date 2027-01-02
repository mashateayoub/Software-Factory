import { randomUUID } from 'node:crypto';
import {
  BASELINE,
  CANDIDATE,
  ExperimentStartSchema,
  FactoryError,
  type ExperimentSpec,
  type FactoryEventType,
  type Promotion,
  type Proposal,
  type ProviderId,
} from '@factory/contracts';
import {
  decide,
  promptChecksum,
  type Decision,
  type EvaluationReport,
  type ExperimentAttempt,
} from '@factory/domain';
import type { EvaluationRunner } from './evaluation-runner.js';
import { makeEvent } from './events.js';
import type { Improvements } from './improvements.js';
import { FACTORY_SCOPE, ensurePrompts } from './prompts.js';
import type { EvaluationRunRecord, FactoryStore } from './store.js';

const ENDED = new Set(['completed', 'stopped', 'cancelled', 'failed']);

/* Templates no benchmark attempt loads, or whose effect its fixed setup hides: measuring them would only
   produce a confident "no difference". */
const NOT_MEASURABLE =
  /^(specify\.|analyze\.|mode\.specify$|mode\.analyze$|rule\.routing$|rule\.context$|role\.(product-manager|business-analyst|solution-architect|architecture-reviewer)$)/;

const isPerson = (actor: string) => !/^(agent($|:)|factory$|scheduler$|evaluation$)/i.test(actor);

export interface ExperimentView {
  run: Pick<EvaluationRunRecord, 'id' | 'dataset' | 'version' | 'status' | 'stopReason' | 'createdAt'> & {
    split: ExperimentSpec['split'];
    implementer: ProviderId;
    reviewer: ProviderId;
  };
  rule: ExperimentSpec['rule'];
  /** Everything the executions of the two variants did not have in common. */
  differences: string[];
  /** Null while the run is going. */
  decision: Decision | null;
  /** True only for a finished, complete, held-out run that is better and broke no limit. */
  passed: boolean;
}

/** Controlled experiments on proposals, and what may follow from them (#26, #27, ADR 0035). */
export class Experiments {
  constructor(
    private readonly store: FactoryStore,
    private readonly runner: EvaluationRunner,
    private readonly improvements: Improvements,
  ) {}

  private audit(type: FactoryEventType, actor: string, payload: Record<string, unknown>) {
    return makeEvent(type, { projectId: FACTORY_SCOPE, correlationId: randomUUID() }, actor, payload);
  }

  private async active() {
    await ensurePrompts(this.store);
    return (await this.store.listPromptVersions()).filter((v) => v.status === 'active');
  }

  private async runsOf(proposalId: string) {
    return (await this.runner.list()).filter((r) => r.request.experiment?.proposalId === proposalId);
  }

  /** Has this held-out run shown anybody a result, or may it still? */
  private async used(run: EvaluationRunRecord) {
    return !ENDED.has(run.status) || (await this.runner.get(run.id)).progress.scored > 0;
  }

  async start(proposalId: string, input: unknown, actor: string): Promise<EvaluationRunRecord> {
    const s = ExperimentStartSchema.parse(input);
    const p = await this.improvements.find(proposalId);
    const heldOut = s.split === 'held-out';
    // A held-out run that ended without a single score may be repeated.
    if (p.state !== 'draft' && !(heldOut && p.state === 'experiment'))
      throw new FactoryError('INVALID_TRANSITION', `this proposal is ${p.state}; it cannot be tried`);
    if (NOT_MEASURABLE.test(p.target))
      throw new FactoryError(
        'VALIDATION_FAILED',
        `the benchmark does not use ${p.target}, so an experiment could not measure a change to it`,
      );
    await this.improvements.mayBeTried(p, actor);
    const active = (await this.active()).find((v) => v.template === p.target)!;
    if (active.checksum !== promptChecksum(p.baseContent))
      throw new FactoryError(
        'VALIDATION_FAILED',
        `${p.target} changed since this proposal was written; write it again against version ${active.version}`,
      );
    if (p.author === `agent:${s.reviewer}`)
      throw new FactoryError(
        'VALIDATION_FAILED',
        `${s.reviewer} wrote this proposal, so it cannot be the reviewer that judges it (ADR 0016)`,
      );
    const earlier = (await this.runsOf(p.id)).filter((r) => r.request.experiment!.split === 'held-out');
    if (heldOut)
      for (const r of earlier)
        if (await this.used(r))
          throw new FactoryError(
            'VALIDATION_FAILED',
            `the held-out cases were already used for this proposal (run ${r.id}); they are used once`,
          );
    const variant = { implementer: s.implementer, reviewer: s.reviewer, models: s.models };
    const run = await this.runner.startExperiment(
      {
        dataset: s.dataset,
        version: s.version,
        ...(s.cases ? { cases: s.cases } : {}),
        split: s.split,
        repetitions: s.repetitions,
        budget: s.budget,
        variants: [
          { ...variant, name: BASELINE },
          { ...variant, name: CANDIDATE },
        ],
        experiment: {
          proposalId: p.id,
          template: p.target,
          baseContent: p.baseContent,
          baseChecksum: active.checksum,
          content: p.content,
          checksum: p.checksum,
          rule: s.rule,
          split: s.split,
        } satisfies ExperimentSpec,
      },
      actor,
    );
    if (heldOut) {
      // Two starts at once may both have passed the check above. Each looks again now that its run
      // exists, and gives way to any other: at worst both do, and one of them is started again.
      try {
        for (const other of await this.runsOf(p.id))
          if (
            other.id !== run.id &&
            other.request.experiment!.split === 'held-out' &&
            (await this.used(other))
          )
            throw new FactoryError(
              'INVALID_TRANSITION',
              `another held-out run was started at the same time (${other.id}); this one was cancelled`,
            );
        if (p.state === 'draft') await this.improvements.move(p, 'experiment', actor);
      } catch (e) {
        await this.runner.cancel(run.id, actor);
        throw e;
      }
    }
    await this.store.appendAudit(
      this.audit('experiment.started', actor, {
        proposalId: p.id,
        runId: run.id,
        split: s.split,
        dataset: `${s.dataset}@${s.version}`,
        checksum: p.checksum,
        rule: s.rule,
      }),
    );
    return run;
  }

  async view(run: EvaluationRunRecord): Promise<ExperimentView> {
    const spec = run.request.experiment!;
    const report = await this.runner.report(run.id);
    const [a, b] = run.request.variants;
    const differences = differencesOf(report, spec);
    const done = ENDED.has(run.status);
    let decision: Decision | null = null;
    if (done) {
      decision = decide(attemptsOf(report), spec.rule);
      const unusable = !usedCandidate(report, spec)
        ? 'the candidate text was never given to an agent'
        : differences.length !== 1
          ? 'the two variants differed in more than the text under test'
          : report.partial || run.status !== 'completed'
            ? 'not every planned attempt was scored'
            : null;
      if (unusable) decision = { ...decision, outcome: 'inconclusive', why: unusable };
    }
    return {
      run: {
        id: run.id,
        dataset: run.dataset,
        version: run.version,
        status: run.status,
        stopReason: run.stopReason,
        createdAt: run.createdAt,
        split: spec.split,
        implementer: a!.implementer,
        reviewer: b!.reviewer!,
      },
      rule: spec.rule,
      differences,
      decision,
      passed:
        spec.split === 'held-out' && decision?.outcome === 'better' && decision.failedLimits.length === 0,
    };
  }

  /** The experiments of a proposal, newest first. A finished held-out run makes the proposal `evaluated`. */
  async list(proposalId: string): Promise<ExperimentView[]> {
    const runs = await this.runsOf(proposalId);
    const views = await Promise.all(runs.map((r) => this.view(r)));
    const p = await this.improvements.find(proposalId);
    if (p.state === 'experiment')
      for (const [i, r] of runs.entries())
        if (views[i]!.run.split === 'held-out' && ENDED.has(r.status) && (await this.used(r))) {
          // Another reader may have moved it a moment ago.
          await this.improvements.move(p, 'evaluated', 'factory').catch((e: FactoryError) => {
            if (e.code !== 'INVALID_TRANSITION') throw e;
          });
          break;
        }
    return views;
  }

  /** The successful held-out experiment of the text as it is now, or why there is none. */
  private async evidence(p: Proposal): Promise<ExperimentView> {
    const views = await this.list(p.id);
    const runs = await this.runsOf(p.id);
    const checksum = promptChecksum(p.content);
    const found = views.find(
      (v) => v.passed && runs.find((r) => r.id === v.run.id)!.request.experiment!.checksum === checksum,
    );
    if (found) return found;
    const last = views.find((v) => v.run.split === 'held-out');
    throw new FactoryError(
      'VALIDATION_FAILED',
      !last
        ? 'no held-out experiment has judged this text'
        : `the held-out experiment does not support it: ${last.decision?.failedLimits[0] ?? last.decision?.why ?? 'it is still running'}`,
    );
  }

  /** A person approves one exact text on the evidence of one experiment (#27). */
  async approve(proposalId: string, actor: string): Promise<Proposal> {
    if (!isPerson(actor)) throw new FactoryError('POLICY_VIOLATION', 'only a person can approve a promotion');
    const evidence = await this.evidence(await this.improvements.find(proposalId));
    const p = await this.improvements.find(proposalId);
    const approval = {
      by: actor,
      at: new Date().toISOString(),
      checksum: promptChecksum(p.content),
      experimentId: evidence.run.id,
    };
    const approved = await this.improvements.move(p, 'approved', actor, null, { approval });
    await this.store.appendAudit(
      this.audit('improvement.approved', actor, {
        proposalId,
        ...approval,
        patternId: p.patternId,
        template: p.target,
      }),
    );
    return approved;
  }

  /** Makes the approved text the active one. Runs that have started keep the version they started with. */
  async promote(proposalId: string, actor: string): Promise<Promotion> {
    if (!isPerson(actor)) throw new FactoryError('POLICY_VIOLATION', 'only a person can promote');
    const p = await this.improvements.find(proposalId);
    if (p.state !== 'approved' || !p.approval)
      throw new FactoryError(
        'INVALID_TRANSITION',
        `this proposal is ${p.state}; only an approved one can be promoted`,
      );
    const evidence = await this.evidence(p);
    if (p.approval.checksum !== promptChecksum(p.content) || p.approval.experimentId !== evidence.run.id)
      throw new FactoryError(
        'VALIDATION_FAILED',
        'the approval was given for another text or experiment; it does not count for this one',
      );
    await this.improvements.guard(p.target, p.content, 'promotion', actor);
    const active = (await this.active()).find((v) => v.template === p.target)!;
    if (active.checksum !== promptChecksum(p.baseContent))
      throw new FactoryError(
        'VALIDATION_FAILED',
        `${p.target} changed since the experiment; it measured a different baseline`,
      );
    const done = await this.store.promotePrompt(
      {
        template: p.target,
        content: p.content,
        checksum: p.approval.checksum,
        variables: active.variables,
        description: active.description,
        author: p.author,
      },
      {
        id: randomUUID(),
        proposalId: p.id,
        experimentId: p.approval.experimentId,
        promotedBy: actor,
        promotedAt: new Date().toISOString(),
        rolledBackAt: null,
      },
      this.audit('improvement.promoted', actor, {
        proposalId,
        template: p.target,
        checksum: p.approval.checksum,
        experimentId: p.approval.experimentId,
        approvedBy: p.approval.by,
        patternId: p.patternId,
      }),
      { proposalId: p.id, baseChecksum: active.checksum },
    );
    if (!done) throw new FactoryError('INVALID_TRANSITION', 'the proposal was changed meanwhile; look again');
    return done;
  }
}

function attemptsOf(report: EvaluationReport): ExperimentAttempt[] {
  return report.results.flatMap((r) =>
    r.score
      ? [
          {
            caseId: r.caseId,
            category: r.category,
            candidate: r.variant === CANDIDATE,
            passed: r.score.passed,
            repairCycles: r.score.repairCycles,
            executions: r.score.executions,
            // A total that leaves out a provider without prices would hide what that provider used.
            costUsd: r.score.costComplete ? r.score.costUsd : null,
            tokens: r.score.inputTokens + r.score.outputTokens,
            regressions: r.score.regressions,
            missedSecurityDefects: report.missedSecurityDefects.filter(
              (m) => m.variant === r.variant && m.caseId === r.caseId && m.repetition === r.repetition,
            ).length,
          },
        ]
      : [],
  );
}

function usedCandidate(report: EvaluationReport, spec: ExperimentSpec): boolean {
  // A rule is followed by the orchestrator and is part of no execution's prompt.
  if (spec.template.startsWith('rule.')) return true;
  return report.variants
    .find((v) => v.name === CANDIDATE)!
    .configuration.prompts.some((x) => x.template === spec.template && x.checksum === spec.checksum);
}

/** What the executions of the two variants did not share: prompt texts, and versions, models and efforts. */
function differencesOf(report: EvaluationReport, spec: ExperimentSpec): string[] {
  const base = report.variants.find((v) => v.name === BASELINE)!.configuration;
  const cand = report.variants.find((v) => v.name === CANDIDATE)!.configuration;
  const out = new Set<string>([
    `${spec.template}: ${spec.baseChecksum.slice(0, 12)} → ${spec.checksum.slice(0, 12)}`,
  ]);
  // Only a step both variants ran can differ: one may need a step, such as a repair, that the other did
  // not. For such a step, what either used and the other did not counts.
  const compare = <T>(a: readonly T[], b: readonly T[], step: (x: T) => string, used: (x: T) => string) => {
    const steps = new Set(a.map(step).filter((s) => b.some((x) => step(x) === s)));
    const of = (xs: readonly T[], s: string) =>
      JSON.stringify(
        xs
          .filter((x) => step(x) === s)
          .map(used)
          .sort(),
      );
    return [...steps].filter((s) => of(a, s) !== of(b, s));
  };
  for (const template of compare(
    base.prompts,
    cand.prompts,
    (p) => p.template,
    (p) => p.checksum,
  ))
    if (template !== spec.template) out.add(`prompt ${template}`);
  for (const step of compare(
    base.executions,
    cand.executions,
    (x) => `${x.provider} ${x.mode}`,
    (x) => JSON.stringify([x.version, x.model, x.effort]),
  ))
    out.add(`${step}: CLI version, model or effort`);
  return [...out];
}
