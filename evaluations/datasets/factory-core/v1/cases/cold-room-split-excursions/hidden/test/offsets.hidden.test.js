import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { parseLog } from '../src/readings.js';
import { report } from '../src/report.js';

const run = (lines, limit = 5) => report(parseLog(lines.join('\n')), limit).split('\n');

test('split: the night in data/march.log is one excursion of room B', () => {
  const out = execFileSync(process.execPath, ['src/cli.js', 'data/march.log'], { encoding: 'utf8' });
  assert.deepEqual(out.trimEnd().split('\n'), [
    'B  2026-03-03T21:10:00Z - 2026-03-03T23:20:00Z  130 min  max 7.4',
    'A  2026-03-03T22:30:00+01:00 - 2026-03-03T22:50:00+01:00  20 min  max 5.4',
    '12 readings, 2 rooms',
  ]);
});

test('split: offsets on both sides of UTC, across midnight', () => {
  assert.deepEqual(
    run([
      '2026-05-01T01:30:00+02:00;K;6.5', // 23:30Z the day before
      '2026-04-30T19:00:00-04:00;K;6', // 23:00Z
      '2026-05-01T00:15:00Z;K;4',
      '2026-05-01T01:45:00+02:00;K;7', // 23:45Z
      '2026-04-30T22:50:00Z;K;3',
    ]),
    ['K  2026-04-30T19:00:00-04:00 - 2026-05-01T00:15:00Z  75 min  max 7.0', '5 readings, 1 room'],
  );
});

test('twice: one moment written with two offsets is one reading', () => {
  assert.equal(
    run(['2026-03-02T10:00:00+01:00;A;4', '2026-03-02T09:00:00Z;A;4', '2026-03-02T09:00Z;A;4']).at(-1),
    '1 reading, 1 room',
  );
  assert.equal(
    run(['2026-03-02T10:00:00+01:00;A;4', '2026-03-02T09:00:00Z;B;4']).at(-1),
    '2 readings, 2 rooms',
  );
});

test('twice: the later line in the file counts, also when it has another offset', () => {
  // The correction says the room was fine at 09:20Z.
  assert.deepEqual(
    run([
      '2026-03-02T09:00:00Z;A;4',
      '2026-03-02T09:20:00Z;A;8',
      '2026-03-02T09:40:00Z;A;4',
      '2026-03-02T10:20:00+01:00;A;4.2',
    ]),
    ['3 readings, 1 room'],
  );
  // And the other way round: the correction says it was too warm.
  assert.deepEqual(
    run([
      '2026-03-02T10:20:00+01:00;A;4.2',
      '2026-03-02T09:40:00Z;A;4',
      '2026-03-02T09:20:00Z;A;8',
      '2026-03-02T09:00:00Z;A;4',
    ]),
    ['A  2026-03-02T09:20:00Z - 2026-03-02T09:40:00Z  20 min  max 8.0', '3 readings, 1 room'],
  );
});

test('order: excursions are listed by the moment they started', () => {
  assert.deepEqual(
    run([
      '2026-03-02T09:00:00Z;A;6',
      '2026-03-02T09:30:00+01:00;C;6', // 08:30Z
      '2026-03-02T03:45:00-05:00;D;6', // 08:45Z
    ]).map((l) => l[0]),
    ['C', 'D', 'A', '3'],
  );
});

test('order: excursions that started together are listed by room', () => {
  assert.deepEqual(
    run(['2026-03-02T09:00:00Z;B;6', '2026-03-02T10:00:00+01:00;A;6', '2026-03-02T04:00:00-05:00;C;6']).map((l) => l[0]),
    ['A', 'B', 'C', '3'],
  );
});
