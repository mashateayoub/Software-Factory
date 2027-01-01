import { describe, expect, it } from 'vitest';
import { costNote, formatMetric, outcomeSearch, smallSample, sparkline, type Metric } from '../src/outcomes';

const metric = (x: Partial<Metric>): Metric => ({
  id: 'cost_per_merged_task',
  title: 'Cost',
  unit: 'usd',
  better: 'lower',
  about: '',
  value: 1,
  n: 1,
  tasks: 1,
  ...x,
});

describe('outcome metrics on the dashboard', () => {
  it('writes values in their unit, and no data as a dash, never as zero', () => {
    expect(formatMetric(0.5, 'ratio')).toBe('50%');
    expect(formatMetric(90_000, 'ms')).toBe('1.5 min');
    expect(formatMetric(5 * 3_600_000, 'ms')).toBe('5.0 h');
    expect(formatMetric(2.25, 'usd')).toBe('$2.25');
    expect(formatMetric(0, 'count')).toBe('0');
    expect(formatMetric(null, 'ratio')).toBe('–');
  });
  it('marks a value from fewer than 10 tasks', () => {
    expect(smallSample(metric({ tasks: 9 }))).toBe(true);
    expect(smallSample(metric({ tasks: 10 }))).toBe(false);
    expect(smallSample(metric({ tasks: 0, value: null }))).toBe(false);
  });
  it('says when a cost leaves providers out', () => {
    expect(costNote(metric({ coverage: { known: 1, total: 3, missing: { codex: 2 } } }))).toBe(
      'Excludes Codex, which reports tokens only (2 of 3 executions have no price).',
    );
    expect(costNote(metric({ coverage: { known: 3, total: 3, missing: {} } }))).toBeNull();
    expect(costNote(metric({ coverage: { known: 1, total: 2, missing: { 'claude-code': 1 } } }))).toBe(
      '1 of 2 executions reported no price.',
    );
  });
  it('asks the API with only the chosen filters', () => {
    const now = Date.parse('2026-03-20T15:30:00Z');
    expect(outcomeSearch({ project: 'p', days: 7, provider: '', kind: 'fix', risk: '' }, now)).toBe(
      'project=p&kind=fix&from=2026-03-13T00%3A00%3A00.000Z',
    );
    expect(outcomeSearch({ project: '', days: 0, provider: 'codex', kind: '', risk: '' }, now)).toBe(
      'provider=codex',
    );
  });
  it('draws a trend only from two or more measured points', () => {
    const at = (value: number | null, day = 1) => ({
      from: `2026-03-${String(day).padStart(2, '0')}T00:00:00.000Z`,
      value,
      n: 1,
      tasks: 1,
    });
    expect(sparkline([at(1)], 100, 20)).toEqual([]);
    expect(sparkline([at(0, 1), at(null, 2), at(10, 3)], 100, 20).map((p) => [p.x, p.y])).toEqual([
      [0, 20],
      [100, 0],
    ]);
    expect(sparkline([at(3, 1), at(3, 2)], 100, 20).map((p) => p.y)).toEqual([10, 10]);
  });
  it('places a trend point by its date, so a gap looks like a gap', () => {
    const at = (day: string) => ({ from: `2026-03-${day}T00:00:00.000Z`, value: 1, n: 1, tasks: 1 });
    expect(sparkline([at('01'), at('02'), at('11')], 100, 20).map((p) => p.x)).toEqual([0, 10, 100]);
  });
});
