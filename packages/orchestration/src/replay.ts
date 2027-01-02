import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isTestFile, readBlobs, readTree } from '@factory/code-index';
import { FactoryError, type CaseCategory, type TaskKind } from '@factory/contracts';
import { loadDataset, publishDataset, validateCase, type CheckOptions } from '@factory/evaluation';
import type { FactoryStore, TaskRecord } from './store.js';

/** Datasets made from past tasks are told apart by their name, and live apart from the benchmark. */
export const isReplayDataset = (name: string) => name.startsWith('replay-');

const MAX_FILES = 2_000;
const MAX_BYTES = 20_000_000;
const CATEGORY: Partial<Record<TaskKind, CaseCategory>> = { fix: 'bug-fix', refactor: 'refactoring' };

export interface ReplayDeps {
  store: FactoryStore;
  /** Where replay datasets are kept. It holds copies of project code, so it is never in the factory's repository. */
  replayDir: string;
  /** How the checks of a new case run while it is validated. */
  check?: CheckOptions;
}

export interface ReplayDataset {
  dataset: string;
  version: string;
  caseId: string;
}

const unsuitable = (task: TaskRecord, why: string) =>
  new FactoryError('VALIDATION_FAILED', `${task.key} cannot be replayed: ${why}`);

/** The commit whose files were accepted: what was merged, or else what a person approved. */
async function acceptedCommit(store: FactoryStore, task: TaskRecord): Promise<string | null> {
  const audit = await store.listAudit({ taskId: task.id, limit: 5_000 });
  const merged = audit.filter((e) => e.type === 'merge.completed').at(-1)?.payload.approvedSha;
  if (typeof merged === 'string') return merged;
  const approvals = await store.listApprovals({ taskId: task.id });
  return approvals.filter((a) => a.status === 'approved').at(-1)?.boundSha ?? null;
}

/**
 * Turns a finished task into a private benchmark case (#26): the agent starts from the task's baseline,
 * and the tests the accepted change added or edited are the hidden checks. The case is kept only if
 * those tests fail on the baseline and pass on the accepted change. Its split is always `dev`, so it is
 * extra evidence and can never promote anything.
 */
export async function replayTask(deps: ReplayDeps, taskId: string): Promise<ReplayDataset> {
  const task = await deps.store.getTask(taskId);
  if (!task) throw new FactoryError('NOT_FOUND', `task ${taskId}`);
  const name = `replay-${task.id.replaceAll('-', '').slice(0, 12)}`;
  const made: ReplayDataset = { dataset: name, version: 'v1', caseId: name };
  const exists = await loadDataset(deps.replayDir, name, 'v1').catch((e: FactoryError) => {
    if (e.code === 'NOT_FOUND') return null;
    throw e;
  });
  if (exists?.manifest) return made;

  const project = await deps.store.getProject(task.projectId);
  if (!project) throw new FactoryError('NOT_FOUND', `project ${task.projectId}`);
  if (task.state !== 'COMPLETED') throw unsuitable(task, 'it is not completed');
  const head = await acceptedCommit(deps.store, task);
  if (!task.baselineSha || !head) throw unsuitable(task, 'its baseline or accepted commit is not recorded');
  const tests = project.gates.filter((g) => g.gate === 'D');
  if (!tests.length) throw unsuitable(task, 'the project has no test command');

  const repo = project.repositoryPath;
  const [before, after] = [await readTree(repo, task.baselineSha), await readTree(repo, head)];
  const changed = [...after.keys()].filter((p) => before.get(p)?.oid !== after.get(p)!.oid);
  if ([...before.keys()].some((p) => !after.has(p)))
    throw unsuitable(task, 'the change deletes or renames files');
  const checks = changed.filter(isTestFile);
  const solution = changed.filter((p) => !isTestFile(p));
  if (!checks.length || !solution.length)
    throw unsuitable(task, 'the change needs both new or edited tests and other files');
  const start = [...before.values()];
  const size = [...start, ...changed.map((p) => after.get(p)!)].reduce((sum, f) => sum + f.size, 0);
  if (start.length > MAX_FILES || size > MAX_BYTES) throw unsuitable(task, 'the repository is too large');

  const contents = await readBlobs(repo, [
    ...start.map((f) => f.oid),
    ...changed.map((p) => after.get(p)!.oid),
  ]);
  if ([...contents.values()].some((c) => c.includes('\0') || c.includes('�')))
    throw unsuitable(task, 'the repository has files that are not text');

  const dir = join(deps.replayDir, name, 'v1');
  const caseDir = join(dir, 'cases', name);
  const write = async (part: string, path: string, oid: string) => {
    const target = join(caseDir, part, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents.get(oid)!);
  };
  await rm(dir, { recursive: true, force: true });
  try {
    await mkdir(caseDir, { recursive: true });
    for (const f of start) await write('repo', f.path, f.oid);
    // The whole accepted change is the reference solution, its tests included.
    for (const p of changed) await write('solution', p, after.get(p)!.oid);
    for (const p of checks) await write('hidden', p, after.get(p)!.oid);
    const criteria = task.acceptanceCriteria.map((_, i) => i + 1);
    await writeFile(
      join(caseDir, 'case.json'),
      JSON.stringify(
        {
          id: name,
          title: `${task.key}: ${task.title}`.slice(0, 200),
          category: CATEGORY[task.kind] ?? 'feature',
          split: 'dev',
          task: {
            kind: task.kind,
            role: task.role,
            risk: task.risk,
            objective: task.objective,
            description: task.description,
            acceptanceCriteria: task.acceptanceCriteria,
            allowedPaths: task.allowedPaths,
            requiredTests: task.requiredTests,
          },
          gates: project.gates,
          hidden: tests.map((g) => ({ name: g.name, argv: g.argv, timeoutMs: g.timeoutMs, criteria })),
          sandbox: project.sandbox,
          limits: { timeoutMs: 900_000, maxUsd: 2, repairCycles: 1 },
          expected: { outcome: 'solved' },
          origin: {
            source: `task ${task.key} of project ${project.slug}`.slice(0, 300),
            author: 'factory',
            reviewedBy: 'nobody: made from a finished task',
            licence: 'private',
          },
        },
        null,
        2,
      ),
    );
    const [c] = (await loadDataset(deps.replayDir, name, 'v1')).cases;
    const problems = await validateCase(c!, deps.check);
    if (problems.length) throw unsuitable(task, problems.join('; '));
    await publishDataset(deps.replayDir, name, 'v1');
  } catch (e) {
    await rm(join(deps.replayDir, name), { recursive: true, force: true });
    throw e;
  }
  return made;
}
