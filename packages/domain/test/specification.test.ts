import { describe, expect, it } from 'vitest';
import {
  ArchitectureDesignSchema,
  AgentRoleSchema,
  type ArchitectureDesign,
  type ProductSpec,
  type OwnerDecision,
} from '@factory/contracts';
import {
  ROLES,
  addDecisions,
  answerDecisions,
  canTransitionSpecification,
  decisionCoverage,
  decisionsForTask,
  noteDecisions,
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

describe('decisions of the owner', () => {
  const made = { by: 'lead', at: '2026-01-01T00:00:00.000Z', run: 1 };
  it('reads a note as one decision, or as one per list item', () => {
    expect(noteDecisions('  Make it smaller\nand faster ').map((d) => d.text)).toEqual([
      'Make it smaller\nand faster',
    ]);
    expect(noteDecisions('Keep it local.\n1. a\n2) b\n* c').map((d) => d.text)).toEqual([
      'Keep it local.',
      'a',
      'b',
      'c',
    ]);
    // What introduces the list may say something itself: it stays with the first item.
    expect(noteDecisions('Use SQLite like this:\n- WAL\n- keys').map((d) => d.text)).toEqual([
      'Use SQLite like this:\nWAL',
      'keys',
    ]);
    expect(noteDecisions(' ')).toEqual([]);
  });
  it('never repeats a decision and never reuses a number', () => {
    const one = addDecisions(
      [],
      [
        { kind: 'note', text: 'a' },
        { kind: 'note', text: ' a ' },
      ],
      made,
    );
    expect(one.map((d) => d.id)).toEqual(['D-1']);
    expect(addDecisions([{ ...one[0]!, id: 'D-7' }], [{ kind: 'note', text: 'b' }], made)[1]!.id).toBe('D-8');
  });
  it('a decision made again after another one counts as the latest', () => {
    const say = (all: OwnerDecision[], text: string, run: number) =>
      addDecisions(all, [{ kind: 'note', text }], { ...made, run });
    const all = say(say(say([], 'Use SQLite', 1), 'Use PostgreSQL', 2), 'Use SQLite', 3);
    expect(all.map((d) => [d.id, d.text, d.run])).toEqual([
      ['D-2', 'Use PostgreSQL', 2],
      ['D-3', 'Use SQLite', 3],
    ]);
    // The same for an answer that is changed after a note.
    const answer = (text: string, before: OwnerDecision[]) =>
      answerDecisions(before, [{ question: 'Which?', answer: text }], made);
    const changed = answer('MySQL', say(answer('SQLite', []), 'Use PostgreSQL', 1));
    expect(changed.map((d) => [d.id, d.text])).toEqual([
      ['D-2', 'Use PostgreSQL'],
      ['D-3', 'MySQL'],
    ]);
    expect(answer('MySQL', changed)).toEqual(changed);
  });
  it('an analysis says nothing about a decision made after it', () => {
    const all = addDecisions([], [{ kind: 'note', text: 'a' }], made);
    const decisions = [{ id: 'D-1', requirementIds: ['out-of-scope'], note: 'n' }];
    const product = { requirements: [], outOfScope: ['a'] } as unknown as ProductSpec;
    const status = (at: string, p = product) => decisionCoverage(all, p, { decisions, at })[0]!.status;
    expect(status('2025-01-01T00:00:00.000Z')).toBe('unchecked');
    expect(status('2026-02-01T00:00:00.000Z')).toBe('covered');
    expect(status('2026-02-01T00:00:00.000Z', { ...product, outOfScope: [] })).toBe('uncovered');
    expect(decisionCoverage(all, product, null)[0]!.status).toBe('unchecked');
    // Nor about a requirement a person changed since.
    expect(
      decisionCoverage(all, product, { decisions, at: null, changed: ['out-of-scope'] })[0],
    ).toMatchObject({
      status: 'unchecked',
      requirementIds: [],
    });
    // Left out for the whole product, so every task has to know.
    expect(decisionsForTask(['FR-1'], decisionCoverage(all, product, { decisions, at: null }))).toHaveLength(
      1,
    );
  });
});
