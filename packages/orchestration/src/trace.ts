import { checkedByPerson, criterionText } from '@factory/domain';
import { changedPaths, isTestFile, readBlobs, readTree, testCases } from '@factory/code-index';
import {
  FactoryError,
  ImplementationReportSchema,
  type OpenQuestionAnswer,
  type TaskState,
} from '@factory/contracts';
import { git } from '@factory/workspace-manager';
import { currentSpecification } from './specification-view.js';
import type { FactoryStore, ProjectRecord, SpecificationRecord, TaskRecord } from './store.js';

/** What is known about one task's part of a requirement. Nothing is assumed: unknown is null or empty. */
export interface TracedTask {
  id: string;
  key: string;
  title: string;
  state: TaskState;
  story: string | null;
  /** The commit on the target branch, once merged. */
  commit: string | null;
  pullRequest: string | null;
  files: string[];
  /** Tests that exist in the task's commit and that the change added or whose file it changed. */
  tests: Array<{ name: string; file: string }>;
  /** person: checked by hand, by whoever approved the task. */
  criteria: Array<{ criterion: string; person: boolean; tests: string[] }>;
  gates: Array<{ gate: string; status: string }>;
  review: { provider: string; verdict: string; findings: number } | null;
  approvedBy: string | null;
  approvedAt: string | null;
}
export interface TracedRequirement {
  id: string;
  priority: string;
  statement: string;
  acceptanceCriteria: string[];
  /** The documents or issues it comes from; `idea` for the typed idea. Empty: derived by the author. */
  sources: Array<{ id: string; title: string; origin: string }>;
  tasks: string[];
  /** done: every task merged; partly: some; open: none; missing: no task at all. */
  status: 'done' | 'partly' | 'open' | 'missing';
  tested: boolean;
  gaps: string[];
}
export interface Trace {
  specification: { id: string; key: string; title: string; state: string; approvedBy: string | null };
  requirements: TracedRequirement[];
  tasks: TracedTask[];
  answers: OpenQuestionAnswer[];
}

async function traceTask(store: FactoryStore, project: ProjectRecord, task: TaskRecord): Promise<TracedTask> {
  const [gates, reviews, approvals, audit, executions] = await Promise.all([
    store.listGateResults(task.id),
    store.listReviews(task.id),
    store.listApprovals({ taskId: task.id }),
    store.listAudit({ taskId: task.id, limit: 5_000 }),
    store.listExecutions(task.id),
  ]);
  const last = [...gates].sort((a, b) => b.runNumber - a.runNumber || b.cycle - a.cycle)[0];
  const review = [...reviews].sort((a, b) => b.runNumber - a.runNumber || b.cycle - a.cycle)[0];
  const approved = approvals.filter((a) => a.status === 'approved').at(-1);
  const merged = audit.filter((e) => e.type === 'merge.completed').at(-1)?.payload;
  const head = (merged?.approvedSha ?? approved?.boundSha ?? null) as string | null;
  const base = task.baselineSha;

  let files: string[] = [];
  let tests: TracedTask['tests'] = [];
  if (head && base)
    try {
      const repo = project.repositoryPath;
      const [before, after] = [await readTree(repo, base), await readTree(repo, head)];
      files = changedPaths(before, after);
      const changed = files.filter((f) => isTestFile(f) && after.has(f));
      const contents = await readBlobs(
        repo,
        changed.map((f) => after.get(f)!.oid),
      );
      tests = changed.flatMap((file) =>
        testCases(file, contents.get(after.get(file)!.oid)!)
          .filter((t) => !t.skipped)
          .map((t) => ({ name: t.name, file })),
      );
    } catch {
      /* the commit is gone from the repository: nothing can be shown for it */
    }
  // The implementer says which test checks which criterion; only tests that exist count.
  const report = executions
    .filter((e) => e.mode === 'implement' && e.status === 'succeeded')
    .map((e) => ImplementationReportSchema.safeParse(e.result?.structuredOutput).data)
    .filter((r) => r?.criteriaTests.length)
    .at(-1);
  const exists = (name: string) =>
    tests.some((t) => t.name === name || t.name.split(' > ').at(-1) === name.split(' > ').at(-1));
  return {
    id: task.id,
    key: task.key,
    title: task.title,
    state: task.state,
    story: null,
    commit: task.state === 'COMPLETED' ? ((merged?.mergedSha as string | undefined) ?? null) : null,
    pullRequest: task.pullRequestUrl,
    files,
    tests,
    criteria: task.acceptanceCriteria.map((criterion, i) => ({
      criterion: criterionText(criterion),
      person: checkedByPerson(criterion),
      tests: (
        report?.criteriaTests.filter((c) => c.criterion === i + 1).flatMap((c) => c.tests) ?? []
      ).filter(exists),
    })),
    gates: gates
      .filter((g) => last && g.runNumber === last.runNumber && g.cycle === last.cycle)
      .map((g) => ({ gate: g.result.gate, status: g.result.status })),
    review: review
      ? { provider: review.provider, verdict: review.review.verdict, findings: review.review.findings.length }
      : null,
    approvedBy: approved?.decidedBy ?? null,
    approvedAt: approved?.decidedAt ?? null,
  };
}

/** From each requirement to its tasks, tests, review, approval and commit. Gaps are named, never hidden. */
export async function traceSpecification(
  store: FactoryStore,
  project: ProjectRecord,
  spec: SpecificationRecord,
): Promise<Trace> {
  const { product, design, answers } = currentSpecification(spec);
  const records = (await store.listTasks({ projectId: project.id })).filter(
    (t) => t.specificationId === spec.id,
  );
  const stories = new Map(design?.stories.map((s) => [s.id, s.title]));
  const tasks: TracedTask[] = [];
  for (const t of records) {
    const planned = design?.tasks.find((p) => p.ref === t.planRef);
    tasks.push({
      ...(await traceTask(store, project, t)),
      story: planned?.storyId ? `${planned.storyId} ${stories.get(planned.storyId) ?? ''}`.trim() : null,
    });
  }
  return {
    specification: {
      id: spec.id,
      key: spec.key,
      title: spec.title,
      state: spec.state,
      approvedBy: spec.state === 'APPROVED' ? spec.decidedBy : null,
    },
    answers,
    tasks,
    requirements: (product?.requirements ?? []).map((r) => {
      const own = tasks.filter((_, i) => records[i]!.requirementIds.includes(r.id));
      const done = own.filter((t) => t.state === 'COMPLETED');
      const tested = own.some((t) => t.tests.length > 0);
      return {
        id: r.id,
        priority: r.priority,
        statement: r.statement,
        acceptanceCriteria: r.acceptanceCriteria,
        sources: (r.sources ?? []).map((id) => {
          const s = spec.sources.find((x) => x.id === id);
          return s
            ? { id, title: s.title, origin: s.origin }
            : id.toLowerCase() === 'idea'
              ? { id: 'idea', title: 'The idea', origin: spec.createdBy }
              : { id, title: 'unknown source', origin: 'not among the supplied documents' };
        }),
        tasks: own.map((t) => t.key),
        status: !own.length
          ? 'missing'
          : done.length === own.length
            ? 'done'
            : done.length
              ? 'partly'
              : 'open',
        tested,
        gaps: [
          ...(!own.length ? ['no task implements it'] : []),
          ...(own.length && !tested ? ['no test was added or changed for it'] : []),
          ...done.filter((t) => !t.commit).map((t) => `${t.key} has no recorded commit`),
          ...done.filter((t) => !t.review).map((t) => `${t.key} has no recorded review`),
        ],
      };
    }),
  };
}

/** Which requirements a commit or a file exists for, from the trailers the factory writes in its commits. */
export async function traceSource(
  store: FactoryStore,
  project: ProjectRecord,
  query: { commit: string } | { path: string },
) {
  const repo = project.repositoryPath;
  const format = '--format=%H%x1f%s%x1f%(trailers:key=Factory-Task,valueonly,separator=%x2C)%x1e';
  const args =
    'commit' in query
      ? ['log', '-1', format, '--end-of-options', query.commit]
      : ['log', '-50', format, project.defaultBranch, '--', query.path];
  if ('commit' in query && !/^[0-9a-f]{7,40}$/i.test(query.commit))
    throw new FactoryError('VALIDATION_FAILED', 'give a commit id of 7 to 40 hexadecimal digits');
  const r = await git(repo, args, { allowFailure: true });
  if (r.exitCode !== 0) throw new FactoryError('NOT_FOUND', 'no such commit in this project');
  const out = [];
  for (const line of r.stdout
    .split('\x1e')
    .map((l) => l.trim())
    .filter(Boolean)) {
    const [commit, subject, ids] = line.split('\x1f');
    const task = ids ? await store.getTask(ids.split(',')[0]!.trim()).catch(() => null) : null;
    const spec = task?.specificationId ? await store.getSpecification(task.specificationId) : null;
    const { product } = spec ? currentSpecification(spec) : { product: null };
    out.push({
      commit: commit!,
      subject: subject!,
      task: task && task.projectId === project.id ? { id: task.id, key: task.key, title: task.title } : null,
      specification: spec ? { id: spec.id, key: spec.key, title: spec.title } : null,
      requirements: (task?.requirementIds ?? []).map((id) => ({
        id,
        statement: product?.requirements.find((q) => q.id === id)?.statement ?? null,
      })),
    });
  }
  return out;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || 'missing';
/** The trace as Markdown, for a report or a pull request. */
export function traceDocument(t: Trace): string {
  const task = new Map(t.tasks.map((x) => [x.key, x]));
  return [
    `# Traceability: ${t.specification.key} ${t.specification.title}`,
    `Specification ${t.specification.state.toLowerCase().replace('_', ' ')}${t.specification.approvedBy ? ` by ${t.specification.approvedBy}` : ''}.`,
    [
      '| Requirement | Status | Task | Commit | Tests | Review | Approved by |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...t.requirements.flatMap((r) => {
        const rows = r.tasks.length ? r.tasks.map((k) => task.get(k)!) : [null];
        return rows.map(
          (x, i) =>
            `| ${i === 0 ? cell(`${r.id} (${r.priority}): ${r.statement}`) : ''} | ${i === 0 ? r.status : ''} | ${cell(x ? `${x.key} ${x.title}` : '')} | ${cell(x?.commit?.slice(0, 10) ?? '')} | ${x ? x.tests.length : 'missing'} | ${cell(x?.review ? `${x.review.verdict.replace('_', ' ')} (${x.review.provider})` : '')} | ${cell(x?.approvedBy ?? '')} |`,
        );
      }),
    ].join('\n'),
    ...(t.requirements.some((r) => r.sources.length)
      ? [
          `## Sources\n\n${t.requirements
            .filter((r) => r.sources.length)
            .map((r) => `- ${r.id}: ${r.sources.map((s) => `${s.title} (${s.origin})`).join('; ')}`)
            .join('\n')}`,
        ]
      : []),
    ...(t.requirements.some((r) => r.gaps.length)
      ? [
          `## Gaps\n\n${t.requirements
            .filter((r) => r.gaps.length)
            .map((r) => `- ${r.id}: ${r.gaps.join('; ')}`)
            .join('\n')}`,
        ]
      : []),
    ...t.tasks.map((x) =>
      [
        `## ${x.key} ${x.title}`,
        ...x.criteria.map(
          (c) =>
            `- ${c.criterion}\n  ${c.tests.length ? `Tests: ${c.tests.join('; ')}` : 'No test is linked to this criterion'}`,
        ),
      ].join('\n\n'),
    ),
  ].join('\n\n');
}
