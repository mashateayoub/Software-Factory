import { randomUUID } from 'node:crypto';
import {
  CauseCorrectionSchema,
  CauseSuggestionsSchema,
  FactoryError,
  MetricFilterSchema,
  MetricIdSchema,
  PatternAnalysisSchema,
  PatternDismissSchema,
  type CauseItem,
  type Pattern,
  OutcomeQuerySchema,
  type CauseLabel,
  type MetricTasks,
  type OutcomeReport,
  type TaskCauses,
} from '@factory/contracts';
import {
  classify,
  detectPatterns,
  type GateFact,
  isFailure,
  metricTasks,
  outcomeReport,
  recurringCauses,
  type CauseStop,
} from '@factory/domain';
import type { Analyst } from './analyst.js';
import { makeEvent, type EventBus } from './events.js';
import type { FactoryStore, TaskRecord } from './store.js';

const AUDIT_LIMIT = 5_000;
const EVIDENCE_CHARS = 4_000;

/** What the factory can say about its own work: outcome metrics and the causes of failures. */
export class Insights {
  constructor(private readonly deps: { store: FactoryStore; bus: EventBus; analyst: Analyst }) {}

  async outcomes(input: unknown): Promise<OutcomeReport> {
    const query = OutcomeQuerySchema.parse(input ?? {});
    const facts = await this.deps.store.outcomeFacts(query.project ? { projectId: query.project } : {});
    const report = outcomeReport(facts, query);
    if (query.by !== 'project') return report;
    const names = new Map((await this.deps.store.listProjects()).map((p) => [p.id, p.name]));
    return { ...report, slices: report.slices?.map((s) => ({ ...s, label: names.get(s.key) ?? s.key })) };
  }

  /** The tasks behind one value, for the same filter. */
  async outcomeTasks(id: unknown, input: unknown): Promise<MetricTasks> {
    const metric = MetricIdSchema.parse(id);
    const filter = MetricFilterSchema.strict().parse(input ?? {});
    const facts = await this.deps.store.outcomeFacts(filter.project ? { projectId: filter.project } : {});
    return metricTasks(facts, metric, filter);
  }

  /**
   * Looks across tasks for what keeps coming back (#24). A problem found before updates its record; one that a
   * person dismissed stays dismissed.
   */
  async analyzePatterns(input: unknown, actor: string): Promise<Pattern[]> {
    const { project, days } = PatternAnalysisSchema.parse(input ?? {});
    const { store } = this.deps;
    const all = await store.outcomeFacts(project ? { projectId: project } : {});
    const from = days ? new Date(Date.now() - days * 86_400_000).toISOString() : '';
    const tasks = all.tasks.filter((t) => t.createdAt >= from);
    const causes = new Map<string, CauseItem[]>();
    const gates: GateFact[] = [];
    for (const t of tasks) {
      causes.set(t.id, (await this.causes(t.id)).items);
      for (const g of await store.listGateResults(t.id))
        if (g.result.status === 'PASSED' || g.result.status === 'FAILED')
          gates.push({
            projectId: t.projectId,
            taskId: t.id,
            name: g.result.gate,
            passed: g.result.status === 'PASSED',
          });
    }
    const found = detectPatterns({ facts: { ...all, tasks }, causes, gates });
    const known = new Map(
      (await store.listPatterns(project ? { projectId: project } : {})).map((p) => [
        `${p.projectId} ${p.signature}`,
        p,
      ]),
    );
    const now = new Date().toISOString();
    const saved = found.map((f): Pattern => {
      const old = known.get(`${f.projectId} ${f.signature}`);
      return {
        ...f,
        id: old?.id ?? randomUUID(),
        status: old?.status ?? 'open',
        dismissedBy: old?.dismissedBy ?? null,
        dismissReason: old?.dismissReason ?? null,
        firstSeenAt: old?.firstSeenAt ?? now,
        lastSeenAt: now,
      };
    });
    // One audit record for each project that has something to report.
    for (const projectId of new Set(saved.map((x) => x.projectId))) {
      const mine = saved.filter((x) => x.projectId === projectId);
      await store.savePatterns(
        mine,
        makeEvent('patterns.analyzed', { projectId, correlationId: randomUUID() }, actor, {
          tasks: tasks.filter((t) => t.projectId === projectId).length,
          found: mine.length,
        }),
      );
    }
    // As stored now: a dismissal may have arrived while this was running.
    const keys = new Set(saved.map((x) => `${x.projectId} ${x.signature}`));
    const stored = await store.listPatterns(project ? { projectId: project } : {});
    return stored.filter((p) => keys.has(`${p.projectId} ${p.signature}`));
  }

  async patterns(projectId?: string): Promise<Pattern[]> {
    const list = await this.deps.store.listPatterns(projectId ? { projectId } : {});
    // Open ones first, the costliest at the top.
    return list.sort(
      (a, b) =>
        a.status.localeCompare(b.status) * -1 ||
        b.size.executions - a.size.executions ||
        a.signature.localeCompare(b.signature),
    );
  }

  async dismissPattern(id: string, input: unknown, actor: string): Promise<Pattern> {
    const { reason } = PatternDismissSchema.parse(input);
    const pattern = (await this.deps.store.listPatterns()).find((p) => p.id === id);
    if (!pattern) throw new FactoryError('NOT_FOUND', `pattern ${id} not found`);
    const dismissed: Pattern = { ...pattern, status: 'dismissed', dismissedBy: actor, dismissReason: reason };
    await this.deps.store.dismissPattern(
      id,
      actor,
      reason,
      makeEvent('pattern.dismissed', { projectId: pattern.projectId, correlationId: randomUUID() }, actor, {
        patternId: id,
        reason,
      }),
    );
    return dismissed;
  }

  /** Why this task failed or was sent back, and what keeps coming back. */
  async causes(taskId: string): Promise<TaskCauses> {
    const task = await this.task(taskId);
    const { store } = this.deps;
    const [gates, reviews, audit, labels] = await Promise.all([
      store.listGateResults(taskId),
      store.listReviews(taskId),
      store.listAudit({ taskId, limit: AUDIT_LIMIT }),
      store.listCauseLabels(taskId),
    ]);
    const stops: CauseStop[] = [];
    let runNumber = 1;
    for (const e of audit) {
      if (e.type !== 'task.transitioned') continue;
      if (typeof e.payload.newRun === 'number') runNumber = e.payload.newRun;
      const [to, reason] = [String(e.payload.to), String(e.payload.reason ?? '')];
      const evidence = e.payload.evidence as { error?: { code?: unknown } } | undefined;
      if (isFailure(to, reason))
        stops.push({
          id: e.id,
          runNumber,
          at: e.at,
          to,
          reason,
          errorCode: typeof evidence?.error?.code === 'string' ? evidence.error.code : null,
        });
    }
    const items = classify(
      {
        gates: gates.map((g) => ({ ...g, at: g.createdAt })),
        reviews: reviews.map((r) => ({ ...r, at: r.createdAt })),
        stops,
      },
      labels,
    ).filter((i) => i.runNumber <= task.runNumber);
    return { items, recurring: recurringCauses(items), history: labels };
  }

  /** A person says what the cause was. The rule's answer and earlier corrections stay on record. */
  async correctCause(taskId: string, input: unknown, actor: string): Promise<TaskCauses> {
    const { itemId, cause, note } = CauseCorrectionSchema.parse(input);
    const item = (await this.causes(taskId)).items.find((i) => i.id === itemId);
    if (!item) throw new FactoryError('NOT_FOUND', `${itemId} is not a failure or finding of this task`);
    await this.label(await this.task(taskId), actor, 'human', [
      { itemId, cause, previous: item.cause, note: note?.trim() || null },
    ]);
    return this.causes(taskId);
  }

  /** Ask an agent about the items no rule covers. Its answers are marked as suggestions. */
  async suggestCauses(taskId: string, actor: string): Promise<TaskCauses> {
    const task = await this.task(taskId);
    // What a person left unclassified stays so: their answer wins over any suggestion.
    const open = (await this.causes(taskId)).items.filter(
      (i) => i.cause === 'unclassified' && i.source !== 'human',
    );
    if (!open.length) return this.causes(taskId);
    const project = await this.deps.store.getProject(task.projectId);
    const logs = new Map(
      (await this.deps.store.listGateResults(taskId)).map((g) => [
        `gate:${g.id}`,
        g.result.evidence.map((e) => `${e.name}: ${e.stdoutTail}\n${e.stderrTail}`).join('\n'),
      ]),
    );
    const { output, provider } = await this.deps.analyst.ask({
      project: project!,
      template: 'analyze.causes',
      question: `Why did these ${open.length} step(s) of task ${task.key} fail?`,
      criteria: ['Every given itemId has exactly one suggestion'],
      context: [
        {
          kind: 'other',
          title: 'Items without a known cause',
          content: JSON.stringify(
            open.map((i) => ({
              itemId: i.id,
              what: i.kind,
              run: i.runNumber,
              cycle: i.cycle,
              text: i.text,
              output: logs.get(i.id)?.slice(-EVIDENCE_CHARS) ?? null,
            })),
            null,
            2,
          ),
          trusted: false,
          provenance: 'factory records (agent, tool and repository text)',
        },
      ],
      schema: CauseSuggestionsSchema,
      actor,
    });
    const asked = new Set(open.map((i) => i.id));
    const useful = output.suggestions.filter((s) => s.cause !== 'unclassified' && asked.delete(s.itemId));
    if (useful.length)
      await this.label(
        task,
        provider,
        'agent',
        useful.map((s) => ({
          itemId: s.itemId,
          cause: s.cause,
          previous: 'unclassified',
          note: s.reason.slice(0, 2_000),
        })),
      );
    return this.causes(taskId);
  }

  private async label(
    task: TaskRecord,
    author: string,
    source: CauseLabel['source'],
    labels: Array<Pick<CauseLabel, 'itemId' | 'cause' | 'previous' | 'note'>>,
  ) {
    const createdAt = new Date().toISOString();
    const e = makeEvent(
      'cause.labelled',
      { projectId: task.projectId, taskId: task.id, correlationId: randomUUID() },
      author,
      { source, labels: labels.map(({ itemId, cause, previous }) => ({ itemId, cause, previous })) },
    );
    await this.deps.store.addCauseLabels(
      labels.map((l) => ({
        ...l,
        id: randomUUID(),
        projectId: task.projectId,
        taskId: task.id,
        source,
        author,
        createdAt,
      })),
      e,
    );
    this.deps.bus.publish(e);
  }

  private async task(id: string): Promise<TaskRecord> {
    const t = await this.deps.store.getTask(id);
    if (!t) throw new FactoryError('NOT_FOUND', `task ${id} not found`);
    return t;
  }
}
