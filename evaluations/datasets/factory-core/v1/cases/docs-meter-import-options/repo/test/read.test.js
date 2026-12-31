import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMeterFile } from '../src/index.js';

const FILE = 'meter;date;value\n M-1 ;2026-01-31;1204,5\nM-2;2026-02-28;x\nM-3;2026-02-28;7';

test('stops at the first bad line', () => {
  assert.throws(() => readMeterFile(FILE), { message: 'line 3: no value' });
});

test('skips bad lines when asked to', () => {
  const seen = [];
  const result = readMeterFile(FILE, { skipInvalid: true, onInvalid: (bad) => seen.push(bad.line) });
  assert.deepEqual(result.readings.map((r) => r.meter), ['M-1', 'M-3']);
  assert.deepEqual(result.invalid, [{ line: 3, reason: 'no value' }]);
  assert.deepEqual(seen, [3]);
});

test('converts MWh', () => {
  const { readings } = readMeterFile('M-1;2026-01-31;1,2345', { header: false, unit: 'MWh' });
  assert.equal(readings[0].kwh, 1235);
});
