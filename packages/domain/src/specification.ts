import {
  FactoryError,
  OUT_OF_SCOPE,
  type ArchitectureDesign,
  type DecisionCoverage,
  type OpenQuestionAnswer,
  type OwnerDecision,
  type PlanIssue,
  type ProductSpec,
  type RequirementsAnalysis,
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

type Made = Pick<OwnerDecision, 'by' | 'at' | 'run'>;

/**
 * Append decisions with the next numbers. One that is already there word for word is not repeated, but
 * said again after another one it is the latest: where two disagree, the higher number is right.
 */
export function addDecisions(
  existing: readonly OwnerDecision[],
  added: ReadonlyArray<Pick<OwnerDecision, 'kind' | 'text' | 'question'>>,
  made: Made,
): OwnerDecision[] {
  let out = [...existing];
  let n = Math.max(0, ...existing.map((d) => Number(d.id.slice(2))));
  for (const a of added) {
    const text = a.text.trim();
    if (!text) continue;
    const again = out.find((d) => d.text === text && d.question === a.question);
    if (again) {
      if (again === out.at(-1)) continue;
      out = [...out.filter((d) => d !== again), { ...again, id: `D-${++n}`, ...made }];
      continue;
    }
    out.push({
      id: `D-${++n}`,
      kind: a.kind,
      text,
      ...(a.question ? { question: a.question } : {}),
      ...made,
    });
  }
  return out;
}

/** Says nothing but that a list follows. */
const ONLY_INTRODUCES = /^(?:please )?(?:change|fix|do|add|update)(?: (?:this|these|the following))?:$/i;
const BULLET = /^\s{0,3}(?:[-*•]|\d{1,2}[.)])\s+/;

/** The decisions in a rerun note: each item of a list is one, else the whole note is. */
export function noteDecisions(note: string): Array<Pick<OwnerDecision, 'kind' | 'text'>> {
  const lines = note.trim().split('\n');
  if (!lines.some((l) => BULLET.test(l))) return note.trim() ? [{ kind: 'note', text: note.trim() }] : [];
  const items: string[] = [];
  let intro = '';
  for (const line of lines) {
    if (BULLET.test(line)) items.push(line.replace(BULLET, ''));
    else if (items.length) items[items.length - 1] += `\n${line}`;
    else intro += `${line}\n`;
  }
  // "Use SQLite with these settings:" belongs to the list, but must not be lost.
  const own = ONLY_INTRODUCES.test(intro.trim()) ? '' : intro.trim();
  if (own.endsWith(':')) items[0] = `${own}\n${items[0]}`;
  return [...(own && !own.endsWith(':') ? [own] : []), ...items]
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text) => ({ kind: 'note', text }));
}

/**
 * The decisions after a person saved these answers. A changed answer is a new decision; one taken back in
 * the run it was given in is gone. Answers of earlier runs stay: their questions are not asked again.
 */
export function answerDecisions(
  existing: readonly OwnerDecision[],
  answers: readonly OpenQuestionAnswer[],
  made: Made,
): OwnerDecision[] {
  const kept = existing.filter(
    (d) => d.kind !== 'answer' || d.run !== made.run || answers.some((a) => a.question === d.question),
  );
  const answerTo = (d: OwnerDecision) =>
    answers.find((a) => d.kind === 'answer' && a.question === d.question);
  const unchanged = (d: OwnerDecision) => (answerTo(d)?.answer.trim() ?? d.text) === d.text;
  // The latest decision can change in place; an older one gets the next number, after what was said since.
  const last = kept.at(-1);
  const updated = kept
    .filter((d) => unchanged(d) || d === last)
    .map((d) => (unchanged(d) ? d : { ...d, text: answerTo(d)!.answer.trim(), ...made }));
  const fresh = answers.filter((a) => !updated.some((d) => d.kind === 'answer' && d.question === a.question));
  return addDecisions(
    updated,
    fresh.map((a) => ({ kind: 'answer', text: a.answer, question: a.question })),
    made,
  );
}

const KIND = { constraint: 'constraint', answer: 'answer', note: 'note with a rerun' } as const;

/** The numbered decisions as agents read them. */
export function describeDecisions(decisions: readonly OwnerDecision[]): string {
  return decisions
    .map((d) => {
      const text = d.text.replaceAll('\n', '\n  ');
      return d.question
        ? `- ${d.id} (${KIND[d.kind]}). Question: ${d.question}\n  Answer: ${text}`
        : `- ${d.id} (${KIND[d.kind]}): ${text}`;
    })
    .join('\n');
}

/**
 * Which decisions the requirements carry, by the analyst's mapping. Only requirements that exist count,
 * and an analysis says nothing about a decision made after it, nor about requirements a person `changed`
 * since. `analysis` is null when none has looked.
 */
export function decisionCoverage(
  decisions: readonly OwnerDecision[],
  product: ProductSpec | null,
  analysis: {
    decisions: RequirementsAnalysis['decisions'];
    at: string | null;
    changed?: readonly string[];
  } | null,
): DecisionCoverage[] {
  const known = new Set(product?.requirements.map((r) => r.id));
  if (product?.outOfScope.length) known.add(OUT_OF_SCOPE);
  return decisions.map((d) => {
    if (!analysis || (analysis.at && d.at > analysis.at))
      return { ...d, status: 'unchecked', requirementIds: [], analystNote: '' };
    const found = analysis.decisions.filter((m) => m.id === d.id);
    const requirementIds = [...new Set(found.flatMap((m) => m.requirementIds))].filter((r) => known.has(r));
    // The sentence that carried it may be gone or somewhere else now.
    if (requirementIds.some((r) => analysis.changed?.includes(r)))
      return { ...d, status: 'unchecked', requirementIds: [], analystNote: '' };
    return {
      ...d,
      status: requirementIds.length ? 'covered' : 'uncovered',
      requirementIds,
      analystNote: found.map((m) => m.note).join(' ') || 'the analyst did not mention it',
    };
  });
}

/** The requirements, and the list of what is out of scope, that a person changed after the agents. */
export function changedRequirements(before: ProductSpec | null, now: ProductSpec | null): string[] {
  if (!before || !now) return [];
  const old = new Map(before.requirements.map((r) => [r.id, r]));
  return [
    ...now.requirements.filter((r) => !same(old.get(r.id), r)).map((r) => r.id),
    ...(same(before.outOfScope, now.outOfScope) ? [] : [OUT_OF_SCOPE]),
  ];
}

/** The decisions a task has to follow: those its requirements carry, and those that belong to no requirement. */
export const decisionsForTask = (requirementIds: readonly string[], all: readonly DecisionCoverage[]) =>
  all.filter((d) => {
    const carried = d.requirementIds.filter((r) => r !== OUT_OF_SCOPE);
    return !carried.length || carried.some((r) => requirementIds.includes(r));
  });

/**
 * What a person settled before approving, for the tasks created from a specification. A task repeats
 * only the statement of its requirements, so without this a corrected acceptance criterion, or a
 * decision, would never reach the agents.
 */
export function humanDecisions(
  requirementIds: readonly string[],
  agents: ProductSpec,
  approved: ProductSpec,
  decisions: readonly DecisionCoverage[],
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
    ...(decisions.length
      ? [
          'Decided by the person responsible (where other text differs, this is right; the latest wins):',
          describeDecisions(decisions),
        ]
      : []),
  ].join('\n');
}
