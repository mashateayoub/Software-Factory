import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportCsv } from '../src/exports.js';

test('invoices have the decimals of their currency', () => {
  const base = { customerId: 'CU00001', issuedOn: '2026-01-05', dueOn: '2026-02-04', status: 'sent' };
  const csv = exportCsv('invoices', [
    { ...base, number: '26-001', total: 129_90, currency: 'EUR' },
    { ...base, number: '26-002', total: 48_000, currency: 'JPY' },
  ]);
  assert.equal(
    csv,
    'number;customer;issued;due;total;currency;status\n' +
      '26-001;CU00001;2026-01-05;2026-02-04;129.90;EUR;sent\n' +
      '26-002;CU00001;2026-01-05;2026-02-04;48000;JPY;sent\n',
  );
});

test('credit notes end with a sum', () => {
  const note = {
    invoiceId: 'IN00001',
    issuedOn: '2026-01-09',
    reason: 'late',
    currency: 'EUR',
    status: 'approved',
  };
  const csv = exportCsv('credit-notes', [
    { ...note, id: 'CN00001', amount: -500 },
    { ...note, id: 'CN00002', amount: -5 },
    { ...note, id: 'CN00003', amount: -900, status: 'draft' },
  ]);
  assert.deepEqual(csv.trim().split('\n').slice(1), [
    'CN00001;IN00001;2026-01-09;late;-5.00;EUR',
    'CN00002;IN00001;2026-01-09;late;-0.05;EUR',
    'sum;;;;-5.05;EUR',
  ]);
});

test('freight bills are sorted by carrier and route', () => {
  const bill = { route: 'north', billedOn: '2026-01-31', grams: 812_400, cost: 23_110, currency: 'EUR' };
  const csv = exportCsv('freight-bills', [
    { ...bill, id: 'FB00002', carrier: 'Rail Cargo' },
    { ...bill, id: 'FB00001', carrier: 'Coast Trucks' },
  ]);
  assert.deepEqual(csv.trim().split('\n').slice(1), [
    'FB00001;Coast Trucks;north;2026-01-31;812.4;231.10;EUR',
    'FB00002;Rail Cargo;north;2026-01-31;812.4;231.10;EUR',
  ]);
});

test('texts with separators are quoted', () => {
  const csv = exportCsv('complaints', [
    {
      id: 'CO00001',
      salesOrderId: 'SO00001',
      receivedOn: '2026-01-05',
      claimed: 1000,
      currency: 'EUR',
      status: 'new',
      text: 'two boxes; wet',
    },
  ]);
  assert.match(csv, /10\.00;EUR;new;"two boxes; wet"\n$/);
});

test('an unknown export is an error', () => {
  assert.throws(() => exportCsv('toString', []), RangeError);
});
