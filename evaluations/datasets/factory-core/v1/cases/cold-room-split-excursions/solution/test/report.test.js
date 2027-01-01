import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLog } from '../src/readings.js';
import { report } from '../src/report.js';

test('an excursion ends at the first reading at or below the limit', () => {
  const log = '2026-03-02T08:00:00Z;A;5.1\n2026-03-02T08:20:00Z;A;6\n2026-03-02T09:00:00Z;A;5';
  assert.equal(
    report(parseLog(log), 5),
    'A  2026-03-02T08:00:00Z - 2026-03-02T09:00:00Z  60 min  max 6.0\n3 readings, 1 room',
  );
});

test('an excursion that has not ended runs to the last reading', () => {
  const log = '2026-03-02T08:00:00Z;A;4\n2026-03-02T08:20:00Z;A;6\n2026-03-02T08:50:00Z;A;5.5';
  assert.equal(
    report(parseLog(log), 5),
    'A  2026-03-02T08:20:00Z - still too warm  30 min  max 6.0\n3 readings, 1 room',
  );
});

test('lists excursions oldest first, then by room', () => {
  const log = ['09;C;6', '08;B;6', '08;A;6', '10;A;4', '10;B;4', '10;C;4']
    .map((l) => l.replace(/^\d\d/, (h) => `2026-03-02T${h}:00:00Z`))
    .join('\n');
  assert.deepEqual(report(parseLog(log), 5).split('\n').map((l) => l[0]), ['A', 'B', 'C', '6']);
});

test('orders excursions by the moment they started, whatever the offset', () => {
  const log = '2026-03-02T09:30:00+01:00;B;6\n2026-03-02T09:00:00Z;A;6';
  assert.deepEqual(report(parseLog(log), 5).split('\n').map((l) => l[0]), ['B', 'A', '2']);
});
