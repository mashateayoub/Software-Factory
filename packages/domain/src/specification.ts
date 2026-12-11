import {
  FactoryError,
  type ArchitectureDesign,
  type PlanIssue,
  type ProductSpec,
  type SpecificationState,
} from '@factory/contracts';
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
  return issues;
}
