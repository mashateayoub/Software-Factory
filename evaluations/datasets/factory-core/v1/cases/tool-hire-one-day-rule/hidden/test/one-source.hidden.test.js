// Replaces chargeableDays in a copy of the project and looks whether the three callers follow.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let dir;
let hire;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'one-source-'));
  cpSync('src', join(dir, 'src'), { recursive: true });
  cpSync('package.json', join(dir, 'package.json'));
  assert.ok(existsSync(join(dir, 'src/rental-days.js')), 'src/rental-days.js is missing');
  renameSync(join(dir, 'src/rental-days.js'), join(dir, 'src/rental-days-before.js'));
  // Everything else the file exports stays as it is.
  writeFileSync(
    join(dir, 'src/rental-days.js'),
    "export * from './rental-days-before.js';\nexport function chargeableDays() { return 4; }\n",
  );
  hire = await import(pathToFileURL(join(dir, 'src/index.js')).href);
});
after(() => rmSync(dir, { recursive: true, force: true }));

const items = [{ name: 'Ladder', dayRate: 1000 }];
const start = '2026-05-04T08:30';
const end = '2026-05-05T08:30';

test('quote follows the function', () => {
  const q = hire.quote({ items, pickup: start, until: end });
  assert.equal(q.days, 4);
  assert.equal(q.total, 4000);
});
test('invoice follows the function', () => {
  const bill = hire.invoice({ id: 'R-9', items, pickup: start, returned: end });
  assert.equal(bill.days, 4);
  assert.equal(bill.total, 4000);
});
test('overdue follows the function', () => {
  const r = hire.overdue({ id: 'R-9', items, due: start }, end);
  assert.equal(r.daysLate, 4);
  assert.equal(r.fee, 6000);
});
