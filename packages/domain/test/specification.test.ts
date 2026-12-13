import { describe, expect, it } from 'vitest';
import {
  ArchitectureDesignSchema,
  AgentRoleSchema,
  type ArchitectureDesign,
  type ProductSpec,
} from '@factory/contracts';
import {
  ROLES,
  canTransitionSpecification,
  roleInstructions,
  specificationChanges,
  unsafePathReason,
  validatePlan,
} from '../src/index.js';

const req = (id: string, priority: 'must' | 'should' = 'must') => ({
  id,
  kind: 'functional' as const,
  statement: id,
  priority,
  acceptanceCriteria: ['x'],
  rationale: '',
  sources: [],
});
const spec = (ids: Array<[string, 'must' | 'should']>): ProductSpec => ({
  title: 't',
  problem: 'p',
  vision: 'v',
  targetUsers: ['u'],
  requirements: ids.map(([id, p]) => req(id, p)),
  successMetrics: [],
  assumptions: [],
  outOfScope: [],
  openQuestions: [],
});
const task = (
  ref: string,
  requirementIds: string[],
  dependsOn: string[] = [],
  allowedPaths = ['src/**'],
) => ({
  ref,
  title: ref,
  kind: 'feature' as const,
  role: 'backend-engineer' as const,
  objective: ref,
  acceptanceCriteria: ['x'],
  allowedPaths,
  dependsOn,
  requirementIds,
});
/** A design as stored before the detailed format: only the plan is checked. */
const design = (tasks: object[]): ArchitectureDesign =>
  ArchitectureDesignSchema.parse({ summary: 's', components: [], decisions: [], risks: [], tasks });

describe('plan validation', () => {
  it('accepts an acyclic plan covering every must requirement', () => {
    const s = spec([
      ['FR-1', 'must'],
      ['FR-2', 'should'],
    ]);
    expect(validatePlan(s, design([task('a', ['FR-1']), task('b', ['FR-1'], ['a'])]))).toEqual([]);
  });

  it('reports cycles, unknown and uncovered requirements and unsafe scopes', () => {
    const s = spec([
      ['FR-1', 'must'],
      ['FR-2', 'must'],
    ]);
    const issues = validatePlan(
      s,
      design([task('a', ['FR-1'], ['b']), task('b', ['FR-7'], ['a'], ['/etc/**'])]),
    );
    expect(issues.map((i) => i.code).sort()).toEqual([
      'graph',
      'uncovered-requirement',
      'unknown-requirement',
      'unsafe-path',
    ]);
    expect(issues.find((i) => i.code === 'uncovered-requirement')?.message).toContain('FR-2');
  });

  it('reports duplicate requirement ids', () => {
    const s = spec([
      ['FR-1', 'must'],
      ['FR-1', 'must'],
    ]);
    expect(validatePlan(s, design([task('a', ['FR-1'])])).map((i) => i.code)).toEqual(['duplicate-id']);
  });

  it.each([
    ['/abs/**', 'absolute path'],
    ['C:/x', 'absolute path'],
    ['src/../../x', 'escapes the repository'],
    ['.git/hooks/*', 'targets git internals'],
    ['config/.env', 'targets an environment file'],
    ['.env.local', 'targets an environment file'],
    ['**', 'covers the whole repository'],
  ])('rejects the scope %s (%s)', (glob, why) => {
    expect(unsafePathReason(glob)).toBe(why);
  });

  it.each(['src/**', 'apps/web/src/*.tsx', 'docs/guide.md', '.github/workflows/ci.yml'])(
    'accepts the scope %s',
    (glob) => expect(unsafePathReason(glob)).toBeNull(),
  );
});

describe('specification states', () => {
  it('reaches tasks only through human approval, and reruns only from a terminal state', () => {
    expect(canTransitionSpecification('DRAFTING', 'APPROVED')).toBe(false);
    expect(canTransitionSpecification('REVIEW_PENDING', 'APPROVED')).toBe(true);
    expect(canTransitionSpecification('APPROVED', 'DRAFTING')).toBe(false);
    expect(canTransitionSpecification('FAILED', 'DRAFTING')).toBe(true);
    expect(canTransitionSpecification('REJECTED', 'DRAFTING')).toBe(true);
  });
});

describe('agent organization', () => {
  it('defines every role with a charter, and specification roles are read-only', () => {
    for (const id of AgentRoleSchema.options) {
      const r = ROLES[id];
      expect(r.id).toBe(id);
      expect(r.responsibilities.length).toBeGreaterThan(0);
      expect(r.nonResponsibilities.length).toBeGreaterThan(0);
      expect(r.modes.length).toBeGreaterThan(0);
    }
    for (const id of ['product-manager', 'business-analyst', 'solution-architect'] as const)
      expect(ROLES[id]).toMatchObject({ modes: ['specify'], sandbox: 'read-only' });
    expect(roleInstructions('business-analyst')).toContain('Not your responsibility');
  });
});

describe('differences between two versions', () => {
  it('ignores the order of keys inside nested values', () => {
    const product = spec([['FR-1', 'must']]);
    const a = design([
      { ...task('a', ['FR-1']), complexity: { size: 'small', reason: 'r', uncertainty: 'low' } },
    ]);
    const b = design([
      { ...task('a', ['FR-1']), complexity: { size: 'small', reason: 'r', uncertainty: 'low' } },
    ]);
    b.tasks[0]!.complexity = { uncertainty: 'low', reason: 'r', size: 'small' };
    const content = (d: ArchitectureDesign) => ({ product, design: d, answers: [] });
    expect(specificationChanges(content(a), content(b))).toEqual([]);
    b.tasks[0]!.complexity = { uncertainty: 'high', reason: 'r', size: 'small' };
    expect(specificationChanges(content(a), content(b))).toMatchObject([
      { area: 'task', field: 'complexity' },
    ]);
  });
});
