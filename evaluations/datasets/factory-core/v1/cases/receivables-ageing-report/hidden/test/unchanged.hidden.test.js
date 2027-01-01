import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const cli = (...args) => spawnSync(process.execPath, ['src/main.js', ...args], { encoding: 'utf8' });

test('balance and invoice print what they always did', () => {
  assert.equal(
    cli('balance', 'data/2026.json').stdout,
    'Bakery Nord: 1,235.50\nCafe Klee: -0.50\nHotel Lindenhof: 1,600.00\n',
  );
  assert.equal(
    cli('invoice', 'data/2026.json', 'R-1001').stdout,
    'R-1001  Bakery Nord  due 2026-02-11  480.00\n  2026-02-09  payment P-201  -480.00\n',
  );
  assert.equal(cli('invoice', 'data/2026.json', 'R-7').stdout, 'there is no invoice R-7\n');
});

test('exit codes stay the same', () => {
  assert.equal(cli().status, 2);
  assert.equal(cli('invoice', 'data/2026.json').status, 2);
  assert.equal(cli('balance', 'README.md').status, 1);
});
