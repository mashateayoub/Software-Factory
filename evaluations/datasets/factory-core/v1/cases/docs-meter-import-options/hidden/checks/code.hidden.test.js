import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMeterFile } from '../src/index.js';

test('the code still works as documented', () => {
  const lines = (n) => Array(n).fill('?').join('\n');
  const skip = { header: false, skipInvalid: true };
  assert.equal(readMeterFile(lines(10), skip).invalid.length, 10);
  assert.throws(() => readMeterFile(lines(11), skip), { message: 'more than 10 invalid lines' });
  assert.throws(() => readMeterFile('h\n;2026-01-01;1'), { message: 'line 2: no meter' });
  const { readings } = readMeterFile('h\n a ;2026-01-01;1,23456\nb;2026-01-02;2', { until: '2026-01-02' });
  assert.deepEqual(readings, [{ meter: 'a', date: '2026-01-01', kwh: 1.235 }]);
});
