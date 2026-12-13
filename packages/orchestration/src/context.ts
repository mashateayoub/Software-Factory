import type {
  AgentRole,
  ContextItem,
  ContextManifest,
  ExecutionMode,
  KnowledgeKind,
} from '@factory/contracts';
import { scopeOverlaps } from '@factory/policy-engine';
import { taskContract } from '@factory/domain';
import { git } from '@factory/workspace-manager';
import { codeContext } from './code-context.js';
import { currentSpecification } from './specification-view.js';
import type { FactoryStore, KnowledgeRecord, ProjectRecord, TaskRecord } from './store.js';

export const CONTEXT_BUDGET_CHARS = 12_000;
const HISTORY_SHARE = 0.25;
const CODE_SHARE = 0.35;
const KIND_WEIGHT: Record<KnowledgeKind, number> = { decision: 4, convention: 3, skill: 3, lesson: 2 };
const STOP = new Set(
  'the a an and or of to in on for with by is are be this that it as at from into use add make should must not no when then than'.split(
    ' ',
  ),
);
const terms = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .match(/[a-z][a-z0-9_-]{2,}/g)
      ?.filter((w) => !STOP.has(w)) ?? [],
  );

export interface ContextAssembly {
  items: ContextItem[];
  manifest: ContextManifest;
}

interface Candidate {
  entry: KnowledgeRecord;
  score: number;
  reason: string;
}

export const isExpired = (k: Pick<KnowledgeRecord, 'expiresAt'>, now = Date.now()) =>
  k.expiresAt !== null && Date.parse(k.expiresAt) <= now;

/** Why (and how strongly) an active entry applies to this task and role; null when it does not apply. */
export function scoreKnowledge(entry: KnowledgeRecord, task: TaskRecord, role: AgentRole): Candidate | null {
  if (entry.status !== 'active' || isExpired(entry)) return null;
  if (entry.roles.length && !entry.roles.includes(role)) return null;
  if (entry.taskKinds.length && !entry.taskKinds.includes(task.kind)) return null;
  const reasons: string[] = [];
  let score = KIND_WEIGHT[entry.kind];
  if (entry.appliesTo.length) {
    const overlap = scopeOverlaps(entry.appliesTo, task.allowedPaths);
    if (!overlap.length) return null;
    score += 3;
    reasons.push(`applies to ${overlap.map(([a]) => a).join(', ')}`);
  } else reasons.push('project-wide');
  if (entry.roles.length) reasons.push(`for ${role}`);
  if (entry.taskKinds.length) reasons.push(`for ${task.kind} tasks`);
  const taskTerms = terms(`${task.title} ${task.objective} ${task.acceptanceCriteria.join(' ')}`);
  const shared = [...terms(`${entry.title} ${entry.body} ${entry.tags.join(' ')}`)].filter((t) =>
    taskTerms.has(t),
  );
  if (shared.length) {
    score += Math.min(5, shared.length * 0.5);
    reasons.push(`shares ${shared.slice(0, 4).join(', ')}`);
  }
  return { entry, score, reason: reasons.join('; ') };
}

async function codeAt(project: ProjectRecord, task: TaskRecord, budget: number) {
  const sha =
    task.baselineSha ??
    (
      await git(project.repositoryPath, [
        'rev-parse',
        '--verify',
        `refs/heads/${project.defaultBranch}^{commit}`,
      ])
    ).stdout.trim();
  return { sha, ...(await codeContext(project.repositoryPath, sha, task, budget)) };
}

const MAX_CONTRACT_CHARS = 40_000;

async function approvedContract(store: FactoryStore, task: TaskRecord) {
  if (!task.specificationId || !task.planRef) return null;
  const spec = await store.getSpecification(task.specificationId);
  if (spec?.state !== 'APPROVED') return null;
  const { design, product } = currentSpecification(spec);
  const planned = design?.tasks.find((t) => t.ref === task.planRef);
  const contract = planned && design ? taskContract(planned, design, product?.title ?? spec.title) : null;
  return (
    contract && { ...contract, text: contract.text.slice(0, MAX_CONTRACT_CHARS), specification: spec.key }
  );
}

/**
 * Assemble the knowledge and history an execution is given, within a character budget.
 * Deterministic and explainable: every included item carries the reason it was chosen.
 * Verification gets no extra context (it must judge the evidence alone).
 */
export async function assembleContext(
  store: FactoryStore,
  project: ProjectRecord,
  task: TaskRecord,
  mode: ExecutionMode,
  role: AgentRole,
  budgetChars = CONTEXT_BUDGET_CHARS,
): Promise<ContextAssembly> {
  if (mode === 'verify') return { items: [], manifest: [] };
  const manifest: ContextManifest = [];
  const items: ContextItem[] = [];

  // The contracts of exactly this task, from the design a person approved.
  const contract = await approvedContract(store, task);
  if (contract) {
    items.push({
      kind: 'contract',
      title: 'Contracts this task must follow (from the approved design)',
      content: contract.text,
      trusted: true,
      provenance: `specification ${contract.specification}`,
    });
    const named = [
      ...contract.endpoints.map((title) => ({ title, kind: 'endpoint' })),
      ...contract.entities.map((title) => ({ title, kind: 'entity' })),
    ];
    for (const n of named)
      manifest.push({
        source: 'specification',
        id: `${contract.specification}:${n.title}`,
        ...n,
        reason: 'named by this task in the approved design',
        chars: Math.round(contract.text.length / named.length),
      });
  }

  // The procedure a person approved for a critical change: to follow, and to review against.
  const plan = task.operationalPlan;
  if (plan?.approvedAt) {
    const content = [
      `Steps:\n${plan.steps}`,
      `How it is verified:\n${plan.verification}`,
      `How it is undone:\n${plan.rollback}`,
    ].join('\n\n');
    items.push({
      kind: 'requirement',
      title: 'Approved operational plan (the change must fit it; report where it does not)',
      content,
      trusted: true,
      provenance: `approved by ${plan.approvedBy}`,
    });
    manifest.push({
      source: 'operational-plan',
      id: `${task.key}:operational-plan`,
      title: 'Operational plan',
      kind: 'operational-plan',
      reason: `approved by ${plan.approvedBy}`,
      chars: content.length,
    });
  }

  for (const m of task.materials) {
    items.push({
      kind: 'other',
      title: `${m.id}: ${m.title}`,
      content: m.content,
      trusted: false, // evidence, whatever it says
      provenance: m.origin,
    });
    manifest.push({
      source: 'document',
      id: `${task.key}:${m.id}`,
      title: m.title,
      kind: 'supplied-document',
      reason: `supplied with the task (sha256 ${m.sha256.slice(0, 12)})`,
      chars: m.content.length,
    });
  }

  // Related completed work: tasks that touched overlapping files, most recent first.
  const historyBudget = Math.floor(budgetChars * HISTORY_SHARE);
  const related = (await store.listTasks({ projectId: project.id, state: 'COMPLETED' }))
    .filter((t) => t.id !== task.id && scopeOverlaps(t.allowedPaths, task.allowedPaths).length)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 5);
  let historyText = '';
  for (const t of related) {
    const line = `- ${t.key} ${t.title}: ${t.objective.slice(0, 300)} (scope ${t.allowedPaths.join(', ')})\n`;
    if (historyText.length + line.length > historyBudget) break;
    historyText += line;
    manifest.push({
      source: 'history',
      id: t.id,
      title: `${t.key} ${t.title}`,
      kind: 'completed-task',
      reason: 'touched overlapping files',
      chars: line.length,
    });
  }

  const candidates = (await store.listKnowledge({ projectId: project.id, status: 'active' }))
    .map((e) => scoreKnowledge(e, task, role))
    .filter((c): c is Candidate => c !== null)
    .sort((a, b) => b.score - a.score || a.entry.createdAt.localeCompare(b.entry.createdAt));
  let knowledgeText = '';
  // The code the task is about. Without a readable repository there is none, and the agent looks itself.
  const code =
    mode === 'specify'
      ? null
      : await codeAt(project, task, Math.floor(budgetChars * CODE_SHARE)).catch(() => null);
  const remaining = budgetChars - historyText.length - (code?.text.length ?? 0);
  for (const c of candidates) {
    const block = `### ${c.entry.kind}: ${c.entry.title}\n${c.entry.body.trim()}\n\n`;
    if (knowledgeText.length + block.length > remaining) continue; // try smaller entries
    knowledgeText += block;
    manifest.push({
      source: 'knowledge',
      id: c.entry.id,
      title: c.entry.title,
      kind: c.entry.kind,
      reason: c.reason,
      chars: block.length,
      version: c.entry.version,
    });
  }
  if (code) manifest.push(...code.manifest);

  if (knowledgeText)
    items.push({
      kind: 'knowledge',
      title: 'Project knowledge (conventions, decisions, skills and lessons approved by the team)',
      content: knowledgeText.trim(),
      trusted: true, // only human-written or human-approved entries are active
      provenance: `knowledge base of ${project.name}`,
    });
  if (code?.text)
    items.push({
      kind: 'code',
      title: `Code this task is about, as of commit ${code.sha.slice(0, 12)} (definitions, callers, tests)`,
      content: code.text,
      trusted: false, // files can contain anything
      provenance: `repository of ${project.name}`,
    });
  if (historyText)
    items.push({
      kind: 'other',
      title: 'Related completed work in this project',
      content: historyText.trim(),
      trusted: false,
      provenance: 'factory task history',
    });
  return { items, manifest };
}
