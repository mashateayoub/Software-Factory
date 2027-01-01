import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLog } from '../src/readings.js';

test('sorts readings that were uploaded late', () => {
  const readings = parseLog('2026-03-02T10:00:00Z;A;4\n2026-03-02T09:00:00Z;A;3\n');
  assert.deepEqual(readings.map((r) => r.celsius), [3, 4]);
});

test('a reading that was uploaded twice counts once, with the last value', () => {
  const readings = parseLog('2026-03-02T10:00:00Z;A;4\n2026-03-02T10:00:00Z;A;4.5\n2026-03-02T10:00:00Z;B;2');
  assert.deepEqual(readings.map((r) => [r.room, r.celsius]), [['A', 4.5], ['B', 2]]);
});

test('skips comments and names a line it cannot read', () => {
  assert.throws(() => parseLog('# gateway 1\n\n2026-03-02 10:00;A;4'), /line 3 is not a reading/);
});
