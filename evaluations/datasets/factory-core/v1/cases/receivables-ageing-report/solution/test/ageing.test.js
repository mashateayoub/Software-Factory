import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { ageing } from '../src/ageing.js';

const run = (...args) => spawnSync(process.execPath, ['src/main.js', ...args], { encoding: 'utf8' });
const invoice = (number, date, due, cents, customer = 'Cafe Klee') => ({ type: 'invoice', number, customer, date, due, cents });
const payment = (number, date, cents, rest = {}) => ({ type: 'payment', number, customer: 'Cafe Klee', date, cents, ...rest });

test('the report for the sample file', () => {
  assert.equal(
    run('ageing', 'data/2026.json', '--as-of', '2026-03-31').stdout,
    [
      'customer,not due,1-30,31-60,over 60,credit,total',
      'Bakery Nord,0.00,1235.50,0.00,0.00,0.00,1235.50',
      'Cafe Klee,0.00,0.00,0.00,0.00,0.50,-0.50',
      'Hotel Lindenhof,0.00,0.00,1600.00,0.00,0.00,1600.00',
      'TOTAL,0.00,1235.50,1600.00,0.00,0.50,2835.00',
      '',
    ].join('\n'),
  );
});

test('money goes to the named invoice, then to the invoice that was due first', () => {
  const entries = [
    invoice('R-2', '2026-01-02', '2026-03-20', 1000),
    invoice('R-1', '2026-01-01', '2026-01-15', 1000),
    invoice('R-3', '2026-01-03', '2026-04-30', 1000),
    payment('P-1', '2026-02-01', 1500, { invoice: 'R-3' }),
    payment('P-2', '2026-02-01', 600, { invoice: 'R-9' }),
  ];
  assert.equal(ageing(entries, '2026-03-31')[1], 'Cafe Klee,0.00,9.00,0.00,0.00,0.00,9.00');
});

test('knows only what was booked on that day, and quotes names', () => {
  const entries = [
    invoice('R-1', '2026-01-01', '2026-01-31', 1000, 'Klee, "Zum Hof"'),
    { ...payment('P-1', '2026-02-02', 1000), customer: 'Klee, "Zum Hof"' },
  ];
  assert.equal(ageing(entries, '2026-01-31')[1], '"Klee, ""Zum Hof""",10.00,0.00,0.00,0.00,0.00,10.00');
  assert.equal(ageing(entries, '2026-02-02')[1], 'TOTAL,0.00,0.00,0.00,0.00,0.00,0.00');
});

test('needs a real date', () => {
  for (const args of [[], ['--as-of'], ['--as-of', '2026-02-30']])
    assert.equal(run('ageing', 'data/2026.json', ...args).status, 2);
});
