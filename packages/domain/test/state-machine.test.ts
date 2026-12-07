import { describe, expect, it } from 'vitest';
import { TASK_STATES } from '@factory/contracts';
import { TASK_TRANSITIONS, canTransition, transition, TERMINAL_STATES } from '../src/index.js';

describe('task state machine', () => {
  it('defines transitions for every state', () => {
    for (const s of TASK_STATES) expect(TASK_TRANSITIONS[s]).toBeDefined();
  });

  it('only references known states', () => {
    for (const targets of Object.values(TASK_TRANSITIONS))
      for (const t of targets) expect(TASK_STATES).toContain(t);
  });

  it('accepts every declared transition', () => {
    for (const [from, targets] of Object.entries(TASK_TRANSITIONS))
      for (const to of targets) expect(() => transition(from as never, to, 'test')).not.toThrow();
  });

  it('rejects undeclared transitions', () => {
    expect(() => transition('DRAFT', 'MERGED', 'skip ahead')).toThrow(
      /Illegal task transition DRAFT -> MERGED/,
    );
    expect(canTransition('EXECUTING', 'COMPLETED')).toBe(false);
    expect(canTransition('REVIEWING', 'MERGED')).toBe(false);
  });

  it('terminal states have no exits', () => {
    for (const s of TERMINAL_STATES) expect(TASK_TRANSITIONS[s]).toHaveLength(0);
  });

  it('happy path is reachable', () => {
    const path = [
      'DRAFT',
      'SPECIFIED',
      'PLANNED',
      'READY',
      'ASSIGNED',
      'EXECUTING',
      'VALIDATING',
      'REVIEWING',
      'REWORK_REQUIRED',
      'EXECUTING',
      'VALIDATING',
      'REVIEWING',
      'APPROVAL_PENDING',
      'APPROVED',
      'MERGING',
      'MERGED',
      'COMPLETED',
    ] as const;
    for (let i = 1; i < path.length; i++) expect(canTransition(path[i - 1]!, path[i]!)).toBe(true);
  });

  it('requires a reason', () => {
    expect(() => transition('DRAFT', 'SPECIFIED', '  ')).toThrow(/reason/);
  });
});
