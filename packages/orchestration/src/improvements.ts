import { randomUUID } from 'node:crypto';
import {
  FactoryError,
  ProposalCreateSchema,
  ProposalDraftRequestSchema,
  ProposalDraftSchema,
  ProposalEditSchema,
  ProposalRejectSchema,
  type FactoryEventType,
  type Pattern,
  type Proposal,
  type ProposalState,
} from '@factory/contracts';
import {
  REPOSITORY_AUTHOR,
  canMove,
  lineDiff,
  missingForExperiment,
  promptChecksum,
  protectedViolation,
} from '@factory/domain';
import type { Analyst } from './analyst.js';
import { makeEvent } from './events.js';
import { FACTORY_SCOPE, ensurePrompts } from './prompts.js';
import type { FactoryStore } from './store.js';

export interface ProposalView extends Proposal {
  diff: string;
  pattern: Pattern | null;
  /** What still keeps a draft from being tried. */
  missing: string[];
  /** The template has another active version than the one this was written against. */
  stale: boolean;
}

/**
 * Proposed changes to the factory's templates (#25). A proposal holds its candidate text itself; nothing
 * here writes it into the templates that runs load.
 */
export class Improvements {
  constructor(
    private readonly store: FactoryStore,
    private readonly analyst?: Analyst,
  ) {}

  /**
   * One agent drafts a change for a recurring problem. It works read-only in an empty folder; what it
   * returns is a draft like any other, labelled as the agent's, and passes the same checks.
   */
  async draft(input: unknown, actor: string): Promise<Proposal> {
    const { patternId, target } = ProposalDraftRequestSchema.parse(input);
    if (!this.analyst) throw new FactoryError('PROVIDER_UNAVAILABLE', 'no agent is available to draft');
    const pattern = await this.pattern(patternId);
    const project = await this.store.getProject(pattern.projectId);
    if (!project) throw new FactoryError('NOT_FOUND', `project ${pattern.projectId} not found`);
    const base = await this.active(target);
    if (!base) throw new FactoryError('NOT_FOUND', `template ${target} has no active version`);
    const { output, provider } = await this.analyst.ask({
      project,
      template: 'analyze.improvement',
      question: `${pattern.title}\n${pattern.summary}`,
      criteria: ['the answer is the whole new text of the template', 'no check or approval is weakened'],
      context: [
        {
          kind: 'knowledge',
          title: `The template ${target} (version ${base.version})`,
          content: base.content,
          trusted: false,
          provenance: 'the factory prompt store',
        },
      ],
      schema: ProposalDraftSchema,
      actor,
    });
    const { direction, by, ...rest } = output;
    return this.create(
      { ...rest, target, patternId, expected: { direction, by: Math.abs(by) || 0.01 } },
      `agent:${provider}`,
    );
  }

  private audit(type: FactoryEventType, actor: string, payload: Record<string, unknown>) {
    return makeEvent(type, { projectId: FACTORY_SCOPE, correlationId: randomUUID() }, actor, payload);
  }

  private async active(target: string) {
    await ensurePrompts(this.store);
    return (await this.store.listPromptVersions()).find(
      (v) => v.template === target && v.status === 'active',
    );
  }

  /** Refuses, and records, a candidate that reaches into what is protected (#28). */
  async guard(target: string, content: string, at: string, actor: string): Promise<void> {
    const why = protectedViolation(target, content);
    if (!why) return;
    await this.store.appendAudit(this.audit('improvement.refused', actor, { target, at, reason: why }));
    throw new FactoryError('POLICY_VIOLATION', `refused at ${at}: ${why}`);
  }

  /** What a draft must say, and pass, before an experiment may spend anything on it. */
  async mayBeTried(p: Proposal, actor: string): Promise<void> {
    const missing = missingForExperiment(p);
    if (missing.length)
      throw new FactoryError('VALIDATION_FAILED', `the proposal still needs ${missing.join(', ')}`);
    await this.guard(p.target, p.content, 'experiment', actor);
  }

  async create(input: unknown, author: string): Promise<Proposal> {
    const p = ProposalCreateSchema.parse(input);
    // Versions under this name are the code's own; a proposal may not pass for one.
    if (author === REPOSITORY_AUTHOR)
      throw new FactoryError('VALIDATION_FAILED', `"${author}" is not a name a proposal can have`);
    await this.guard(p.target, p.content, 'proposal', author);
    const base = await this.active(p.target);
    if (!base) throw new FactoryError('NOT_FOUND', `template ${p.target} has no active version`);
    const checksum = promptChecksum(p.content);
    if (checksum === base.checksum)
      throw new FactoryError('VALIDATION_FAILED', 'the proposal changes nothing');
    await this.refuseRejected(p.target, checksum);
    if (p.patternId) await this.pattern(p.patternId);
    const now = new Date().toISOString();
    const proposal: Proposal = {
      id: randomUUID(),
      target: p.target,
      title: p.title,
      baseVersion: base.version,
      baseContent: base.content,
      content: p.content,
      checksum,
      patternId: p.patternId ?? null,
      hypothesis: p.hypothesis,
      metric: p.metric ?? null,
      expected: p.expected ?? null,
      risks: p.risks,
      rollback: p.rollback,
      author,
      state: 'draft',
      approval: null,
      stateReason: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.createProposal(
      proposal,
      this.audit('improvement.created', author, { proposalId: proposal.id, target: p.target }),
    );
    return proposal;
  }

  /** Only a draft can be edited: what was tried or judged stays as it was. */
  async edit(id: string, input: unknown, actor: string): Promise<Proposal> {
    const patch = ProposalEditSchema.parse(input);
    const p = await this.find(id);
    if (p.state !== 'draft')
      throw new FactoryError('INVALID_TRANSITION', `this proposal is ${p.state}; only a draft can be edited`);
    if (patch.content !== undefined) {
      await this.guard(p.target, patch.content, 'proposal', actor);
      await this.refuseRejected(p.target, promptChecksum(patch.content));
    }
    const changes = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    const full: Partial<Proposal> = {
      ...changes,
      ...(patch.content !== undefined ? { checksum: promptChecksum(patch.content) } : {}),
      updatedAt: new Date().toISOString(),
    };
    await this.save(p, 'draft', full, this.audit('improvement.updated', actor, { proposalId: id }));
    return { ...p, ...full };
  }

  private async refuseRejected(target: string, checksum: string) {
    const same = (await this.store.listProposals()).find(
      (p) => p.target === target && p.checksum === checksum && p.state === 'rejected',
    );
    if (same)
      throw new FactoryError(
        'VALIDATION_FAILED',
        `the same change was rejected before (${same.id}): ${same.stateReason ?? 'no reason recorded'}`,
        { proposalId: same.id },
      );
  }

  async find(id: string): Promise<Proposal> {
    const p = (await this.store.listProposals()).find((x) => x.id === id);
    if (!p) throw new FactoryError('NOT_FOUND', `proposal ${id} not found`);
    return p;
  }

  private async pattern(id: string): Promise<Pattern> {
    const found = (await this.store.listPatterns()).find((x) => x.id === id);
    if (!found) throw new FactoryError('NOT_FOUND', `pattern ${id} not found`);
    return found;
  }

  list(): Promise<Proposal[]> {
    return this.store.listProposals();
  }

  async show(id: string): Promise<ProposalView> {
    const p = await this.find(id);
    return {
      ...p,
      diff: lineDiff(p.baseContent, p.content),
      pattern: p.patternId
        ? ((await this.store.listPatterns()).find((x) => x.id === p.patternId) ?? null)
        : null,
      missing: p.state === 'draft' ? missingForExperiment(p) : [],
      stale: (await this.active(p.target))?.version !== p.baseVersion,
    };
  }

  /** The one way a state changes. Each change is audited; an impossible one is refused. */
  async move(
    p: Proposal,
    to: ProposalState,
    actor: string,
    reason: string | null = null,
    extra: Pick<Partial<Proposal>, 'approval'> = {},
  ): Promise<Proposal> {
    if (!canMove(p.state, to))
      throw new FactoryError('INVALID_TRANSITION', `a proposal that is ${p.state} cannot become ${to}`);
    if (to === 'experiment') await this.mayBeTried(p, actor);
    if (to === 'promoted') await this.guard(p.target, p.content, 'promotion', actor);
    const patch = { ...extra, state: to, stateReason: reason, updatedAt: new Date().toISOString() };
    await this.save(
      p,
      p.state,
      patch,
      this.audit('improvement.transitioned', actor, { proposalId: p.id, from: p.state, to, reason }),
    );
    return { ...p, ...patch };
  }

  async reject(id: string, input: unknown, actor: string): Promise<Proposal> {
    const { reason } = ProposalRejectSchema.parse(input);
    return this.move(await this.find(id), 'rejected', actor, reason);
  }

  private async save(
    p: Proposal,
    from: ProposalState,
    patch: Partial<Proposal>,
    audit: ReturnType<typeof makeEvent>,
  ) {
    if (!(await this.store.updateProposal(p.id, from, patch, audit)))
      throw new FactoryError('INVALID_TRANSITION', 'the proposal was changed meanwhile; look at it again');
  }
}
