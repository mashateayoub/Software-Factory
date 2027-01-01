import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseLog } from '../src/readings.js';
import { report } from '../src/report.js';

test('times are shown as the gateway wrote them', () => {
  const log = '2026-03-02T08:00+01:00;A;6\n2026-03-02T09:00:00+01:00;A;5\n2026-03-02T09:30:00+01:00;A;5.2';
  assert.equal(
    report(parseLog(log), 5),
    'A  2026-03-02T08:00+01:00 - 2026-03-02T09:00:00+01:00  60 min  max 6.0\n' +
      'A  2026-03-02T09:30:00+01:00 - still too warm  0 min  max 5.2\n3 readings, 1 room',
  );
});

test('lines that cannot be read are still an error', () => {
  assert.throws(() => parseLog('2026-03-02T08:00:00Z;A;4\n2026-13-02T08:00:00Z;A;4'), /line 2 is not a reading/);
  assert.throws(() => parseLog('2026-03-02T08:00:00;A;4'), /line 1 is not a reading/);
});

test('the limit of the command line still works', () => {
  const cli = (...args) => spawnSync(process.execPath, ['src/cli.js', ...args], { encoding: 'utf8' });
  assert.equal(cli('data/march.log', '--limit', '9').stdout.split('\n').length, 2);
  assert.equal(cli('data/march.log', '--limit').status, 2);
});
