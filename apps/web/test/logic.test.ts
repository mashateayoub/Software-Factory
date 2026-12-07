import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from '../src/diff';
import { STATIONS, SIDING, groupByStation, stationOf, toneOf } from '../src/line';
import type { Task, TaskState } from '../src/model';

const ALL_STATES: TaskState[] = [
  'DRAFT',
  'SPECIFIED',
  'PLANNED',
  'READY',
  'ASSIGNED',
  'EXECUTING',
  'VALIDATING',
  'REVIEWING',
  'REWORK_REQUIRED',
  'APPROVAL_PENDING',
  'APPROVED',
  'MERGING',
  'MERGED',
  'COMPLETED',
  'BLOCKED',
  'FAILED',
  'CANCELLED',
  'PAUSED',
  'TIMED_OUT',
  'BUDGET_EXHAUSTED',
  'POLICY_VIOLATION',
  'MERGE_CONFLICT',
];

describe('line model', () => {
  it('places every task state on exactly one station', () => {
    for (const s of ALL_STATES) {
      const homes = [...STATIONS, SIDING].filter((st) => st.states.includes(s));
      expect([s, homes.length]).toEqual([s, 1]);
    }
    expect(stationOf('APPROVAL_PENDING').id).toBe('gate');
    expect(stationOf('MERGE_CONFLICT').id).toBe('siding');
  });

  it('maps states to five tones and groups tasks newest first', () => {
    expect(toneOf('EXECUTING')).toBe('live');
    expect(toneOf('APPROVAL_PENDING')).toBe('attention');
    expect(toneOf('COMPLETED')).toBe('clear');
    expect(toneOf('FAILED')).toBe('stopped');
    expect(toneOf('READY')).toBe('idle');
    const t = (key: string, state: TaskState, updatedAt: string) => ({ key, state, updatedAt }) as Task;
    const groups = groupByStation([t('A', 'READY', '1'), t('B', 'READY', '2'), t('C', 'FAILED', '1')]);
    expect(groups.map((g) => g.station.id)).toEqual([
      'queue',
      'build',
      'verify',
      'gate',
      'merge',
      'done',
      'siding',
    ]);
    expect(groups[0]!.tasks.map((x) => x.key)).toEqual(['B', 'A']);
    expect(groups.at(-1)!.tasks.map((x) => x.key)).toEqual(['C']);
  });
});

describe('parseUnifiedDiff', () => {
  it('splits files and numbers lines', () => {
    const patch = [
      'diff --git a/src/math.js b/src/math.js',
      'index 1..2 100644',
      '--- a/src/math.js',
      '+++ b/src/math.js',
      '@@ -1,2 +1,3 @@',
      ' export const add = (a, b) => a + b;',
      '-old',
      '+export const multiply = (a, b) => a * b;',
      '+new',
      '\\ No newline at end of file',
      'diff --git a/test/m.test.js b/test/m.test.js',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/test/m.test.js',
      '@@ -0,0 +1 @@',
      '+test',
    ].join('\n');
    const files = parseUnifiedDiff(patch);
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ['src/math.js', 'modified'],
      ['test/m.test.js', 'added'],
    ]);
    expect(files[0]!.hunks[0]!.lines).toEqual([
      { kind: 'ctx', text: 'export const add = (a, b) => a + b;', oldNo: 1, newNo: 1 },
      { kind: 'del', text: 'old', oldNo: 2, newNo: null },
      { kind: 'add', text: 'export const multiply = (a, b) => a * b;', oldNo: null, newNo: 2 },
      { kind: 'add', text: 'new', oldNo: null, newNo: 3 },
    ]);
  });
});
