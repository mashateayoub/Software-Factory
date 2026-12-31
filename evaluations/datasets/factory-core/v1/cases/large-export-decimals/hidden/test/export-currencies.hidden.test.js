import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXPORTS, exportCsv } from '../src/exports.js';

const lines = (name, rows) => exportCsv(name, rows).trimEnd().split('\n').slice(1);
/** The rows of the column `field`, for records that differ only in amount and currency. */
function column(name, column, base, field, pairs) {
  const rows = pairs.map(([amount, currency], i) => ({
    id: `X${i + 1}`,
    ...base,
    [field]: amount,
    currency,
  }));
  const [header, ...body] = exportCsv(name, rows)
    .trimEnd()
    .split('\n')
    .map((l) => l.split(';'));
  return body.slice(0, rows.length).map((l) => l[header.indexOf(column)]);
}
const PAIRS = [
  [12_345, 'JPY'],
  [5, 'KRW'],
  [12_345, 'KWD'],
  [5, 'TND'],
  [0, 'BHD'],
  [12_345, 'EUR'],
  [5, 'EUR'],
];
const EXPECTED = ['12345', '5', '12.345', '0.005', '0.000', '123.45', '0.05'];

test('amounts: suppliers', () => {
  const base = { name: 'S', country: 'JP', deliveryDays: 9, status: 'approved' };
  assert.deepEqual(column('suppliers', 'limit', base, 'creditLimit', PAIRS), EXPECTED);
});
test('amounts: freight bills', () => {
  const base = { carrier: 'Sea', route: 'east', billedOn: '2026-01-31', grams: 1000 };
  assert.deepEqual(column('freight-bills', 'cost', base, 'cost', PAIRS), EXPECTED);
});
test('amounts: crate deposits', () => {
  const base = { partnerId: 'P1', handedOutOn: '2026-01-05', crates: 4, status: 'out' };
  assert.deepEqual(column('crate-deposits', 'deposit', base, 'deposit', PAIRS), EXPECTED);
});
test('amounts: credit notes', () => {
  const base = { invoiceId: 'IN1', issuedOn: '2026-01-09', reason: 'late', status: 'approved' };
  const negative = PAIRS.filter(([a]) => a).map(([a, c]) => [-a, c]);
  const expected = EXPECTED.filter((e) => e !== '0.000').map((e) => `-${e}`);
  assert.deepEqual(column('credit-notes', 'amount', base, 'amount', negative), expected);
});
test('amounts: the exports that were right stay right', () => {
  const day = '2026-01-05';
  const check = (name, col, base, field) =>
    assert.deepEqual(column(name, col, { status: 'sent', ...base }, field, PAIRS), EXPECTED, name);
  check('invoices', 'total', { number: '1', customerId: 'C', issuedOn: day, dueOn: day }, 'total');
  check('purchase-orders', 'total', { supplierId: 'S', expectedOn: day }, 'total');
  check(
    'customs',
    'goods_value',
    { purchaseOrderId: 'PO1', declaredOn: day, tariffCode: '08', dutyEurCents: 5, rateBp: 5 },
    'goodsValue',
  );
  check('payments', 'amount', { invoiceId: 'IN1', receivedOn: day, method: 'cash' }, 'amount');
  check('price-lists', 'price', { productId: 'P', customerGroup: 'shop', validFrom: day }, 'price');
  check('contracts', 'minimum', { supplierId: 'S', signedOn: day, endsOn: day }, 'minimumValue');
  check('complaints', 'claimed', { salesOrderId: 'S', receivedOn: day, text: 'x' }, 'claimed');
});

test('sums: credit notes', () => {
  const base = { id: 'X', invoiceId: 'IN1', issuedOn: '2026-01-09', reason: 'late', status: 'settled' };
  const rows = [
    [-700, 'JPY'],
    [-1500, 'KWD'],
    [-800, 'JPY'],
    [-250, 'EUR'],
  ].map(([amount, currency]) => ({ ...base, amount, currency }));
  assert.deepEqual(lines('credit-notes', rows).slice(4), [
    'sum;;;;-1500;JPY',
    'sum;;;;-1.500;KWD',
    'sum;;;;-2.50;EUR',
  ]);
});

const golden = JSON.parse(readFileSync(new URL('./hidden-data/two-decimals.json', import.meta.url), 'utf8'));
test('unchanged: every export for currencies with two decimals', () => {
  assert.deepEqual(Object.keys(EXPORTS).sort(), Object.keys(golden).sort());
  for (const [name, { rows, csv }] of Object.entries(golden)) assert.equal(exportCsv(name, rows), csv, name);
});
test('unchanged: percentages, weights and euro columns of records in other currencies', () => {
  const customs = {
    id: 'CE1',
    purchaseOrderId: 'PO1',
    declaredOn: '2026-01-05',
    tariffCode: '0803.90',
    goodsValue: 90_000,
    currency: 'JPY',
    dutyEurCents: 8_805,
    rateBp: 1600,
  };
  assert.deepEqual(lines('customs', [customs]), ['CE1;PO1;2026-01-05;0803.90;90000;JPY;16.00;88.05']);
  const payment = {
    id: 'PA1',
    invoiceId: 'IN1',
    receivedOn: '2026-01-20',
    amount: 12_990,
    currency: 'JPY',
    method: 'card',
    feeBp: 125,
    status: 'matched',
  };
  assert.deepEqual(lines('payments', [payment]), ['PA1;IN1;2026-01-20;12990;JPY;card;1.25']);
  const contract = {
    id: 'CT1',
    supplierId: 'SU1',
    signedOn: '2026-01-01',
    endsOn: '2026-12-31',
    minimumValue: 7_000,
    currency: 'KWD',
    bonusBp: 150,
  };
  assert.deepEqual(lines('contracts', [contract]), ['CT1;SU1;2026-01-01;2026-12-31;7.000;KWD;1.50']);
  const bill = {
    id: 'FB1',
    carrier: 'Sea',
    route: 'east',
    billedOn: '2026-01-31',
    grams: 1_250_000,
    cost: 80_000,
    currency: 'JPY',
  };
  assert.equal(lines('freight-bills', [bill])[0].split(';')[4], '1250.0');
});
