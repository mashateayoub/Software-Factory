import {
  FactoryError,
  type ArchitectureDesign,
  type OpenQuestionAnswer,
  type PlanIssue,
  type ProductSpec,
  type SpecificationChange,
  type SpecificationState,
} from '@factory/contracts';
import { isDetailedDesign, validateDesign } from './design.js';
import { topologicalOrder } from './graph.js';

const SPEC_TRANSITIONS: Readonly<Record<SpecificationState, readonly SpecificationState[]>> = {
  DRAFTING: ['REVIEW_PENDING', 'FAILED', 'CANCELLED'],
  REVIEW_PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  // Approval is undone only when creating its tasks fails before any task exists.
  APPROVED: ['REVIEW_PENDING'],
  REJECTED: ['DRAFTING'],
  FAILED: ['DRAFTING'],
  CANCELLED: ['DRAFTING'],
};

export function canTransitionSpecification(from: SpecificationState, to: SpecificationState): boolean {
  return SPEC_TRANSITIONS[from].includes(to);
}

export function assertSpecificationTransition(from: SpecificationState, to: SpecificationState): void {
  if (!canTransitionSpecification(from, to))
    throw new FactoryError('INVALID_TRANSITION', `specification cannot move from ${from} to ${to}`, {
      from,
      to,
    });
}

/** Paths a plan may never scope a task to: absolute, escaping the repository, or into git internals. */
export function unsafePathReason(glob: string): string | null {
  const g = glob.replaceAll('\\', '/');
  if (g.startsWith('/') || /^[A-Za-z]:/.test(g)) return 'absolute path';
  const segments = g.split('/');
  if (segments.includes('..')) return 'escapes the repository';
  if (segments[0] === '.git' || g === '.git') return 'targets git internals';
  if (segments.some((s) => s === '.env' || s.startsWith('.env.'))) return 'targets an environment file';
  if (g === '**' || g === '**/*' || g === '*') return 'covers the whole repository';
  return null;
}

/**
 * Deterministic checks of an architect's plan against the product specification. Returns every
 * issue found (empty when the plan is acceptable); nothing an agent says can skip them.
 */
export function validatePlan(spec: ProductSpec, design: ArchitectureDesign): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const reqIds = new Set<string>();
  for (const r of spec.requirements) {
    if (reqIds.has(r.id))
      issues.push({ code: 'duplicate-id', message: `requirement ${r.id} is defined twice` });
    reqIds.add(r.id);
  }
  const decisionIds = new Set<string>();
  for (const d of design.decisions) {
    if (decisionIds.has(d.id))
      issues.push({ code: 'duplicate-id', message: `decision ${d.id} is defined twice` });
    decisionIds.add(d.id);
  }
  try {
    topologicalOrder(design.tasks.map((t) => ({ ref: t.ref, dependsOn: t.dependsOn })));
  } catch (e) {
    issues.push({ code: 'graph', message: (e as Error).message });
  }
  const covered = new Set<string>();
  for (const t of design.tasks) {
    const repeated = t.dependsOn.filter((d, i) => t.dependsOn.indexOf(d) !== i);
    if (repeated.length)
      issues.push({
        code: 'graph',
        message: `task ${t.ref} lists ${[...new Set(repeated)].join(', ')} more than once in dependsOn`,
      });
    for (const id of t.requirementIds) {
      if (!reqIds.has(id))
        issues.push({
          code: 'unknown-requirement',
          message: `task ${t.ref} traces to ${id}, which is not a requirement of the specification`,
        });
      covered.add(id);
    }
    for (const p of t.allowedPaths) {
      const why = unsafePathReason(p);
      if (why) issues.push({ code: 'unsafe-path', message: `task ${t.ref} scope ${p}: ${why}` });
    }
  }
  for (const r of spec.requirements)
    if (r.priority === 'must' && !covered.has(r.id))
      issues.push({
        code: 'uncovered-requirement',
        message: `must requirement ${r.id} is not implemented by any task`,
      });
  // Designs stored before the detailed format are judged by the rules of their time.
  if (isDetailedDesign(design)) issues.push(...validateDesign(spec, design));
  return issues;
}

interface SpecificationContent {
  product: ProductSpec;
  design: ArchitectureDesign;
  answers: readonly OpenQuestionAnswer[];
}
/** Keys in a fixed order: PostgreSQL's jsonb does not keep the order they were written in. */
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, canonical(x)]),
        )
      : v;
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** Every difference between two versions of a specification, item by item and field by field. */
export function specificationChanges(
  before: SpecificationContent,
  after: SpecificationContent,
): SpecificationChange[] {
  const out: SpecificationChange[] = [];
  const fields = (
    area: SpecificationChange['area'],
    id: string,
    a: object,
    b: object,
    skip: string[] = [],
  ) => {
    const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
    for (const field of new Set([...Object.keys(x), ...Object.keys(y)]))
      if (!skip.includes(field) && !same(x[field], y[field]))
        out.push({ area, id, field, from: x[field], to: y[field] });
  };
  const items = <T extends object>(
    area: SpecificationChange['area'],
    key: keyof T & string,
    a: readonly T[],
    b: readonly T[],
  ) => {
    const id = (t: T) => String(t[key]);
    for (const x of a) {
      const y = b.find((t) => id(t) === id(x));
      if (!y) out.push({ area, id: id(x), field: null, from: x, to: null });
      else fields(area, id(x), x, y, [key]);
    }
    for (const y of b)
      if (!a.some((t) => id(t) === id(y))) out.push({ area, id: id(y), field: null, from: null, to: y });
  };
  fields('product', '', before.product, after.product, ['requirements']);
  items('requirement', 'id', before.product.requirements, after.product.requirements);
  fields('design', '', before.design, after.design, ['decisions', 'tasks', 'stories']);
  items('decision', 'id', before.design.decisions, after.design.decisions);
  items('task', 'ref', before.design.tasks, after.design.tasks);
  items('story', 'id', before.design.stories, after.design.stories);
  items('answer', 'question', before.answers, after.answers);
  return out;
}

/**
 * What a person settled before approving, for the tasks created from a specification. A task repeats
 * only the statement of its requirements, so without this a corrected acceptance criterion, or the
 * answer to an open question, would never reach the agents.
 */
export function humanDecisions(
  requirementIds: readonly string[],
  agents: ProductSpec,
  approved: ProductSpec,
  answers: readonly OpenQuestionAnswer[],
): string {
  const corrected = approved.requirements.filter((r) => {
    const original = agents.requirements.find((o) => o.id === r.id);
    return requirementIds.includes(r.id) && !same(original, r);
  });
  return [
    ...(corrected.length
      ? [
          'Corrected by a person before approval (where other text about these requirements differs, this is right):',
          ...corrected.flatMap((r) => [
            `- ${r.id} (${r.priority}): ${r.statement}`,
            ...r.acceptanceCriteria.map((c) => `  - ${c}`),
          ]),
        ]
      : []),
    ...(answers.length
      ? [
          'Open questions answered by a person:',
          ...answers.flatMap((a) => [`- Question: ${a.question}`, `  Answer: ${a.answer}`]),
        ]
      : []),
  ].join('\n');
}
