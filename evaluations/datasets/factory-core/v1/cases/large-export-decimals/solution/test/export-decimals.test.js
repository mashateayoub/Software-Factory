import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportCsv } from '../src/exports.js';

const RECORDS = {
  suppliers: [{ name: 'S', country: 'JP', deliveryDays: 9, status: 'approved' }, 'creditLimit', 'limit'],
  'freight-bills': [{ carrier: 'Sea', route: 'east', billedOn: '2026-01-31', grams: 1 }, 'cost', 'cost'],
  'crate-deposits': [
    { partnerId: 'P', handedOutOn: '2026-01-05', crates: 4, status: 'out' },
    'deposit',
    'deposit',
  ],
  'credit-notes': [
    { invoiceId: 'I', issuedOn: '2026-01-09', reason: 'late', status: 'approved' },
    'amount',
    'amount',
  ],
};

for (const [name, [base, field, column]] of Object.entries(RECORDS))
  test(`${name}: amounts have the decimals of their currency`, () => {
    for (const [currency, expected] of [
      ['JPY', '12345'],
      ['KWD', '12.345'],
      ['EUR', '123.45'],
    ]) {
      const csv = exportCsv(name, [{ id: 'X1', ...base, [field]: 12_345, currency }]);
      const [header, line] = csv.split('\n').map((l) => l.split(';'));
      assert.equal(line[header.indexOf(column)], expected);
    }
  });

test('credit notes: sums too', () => {
  const note = { id: 'X1', ...RECORDS['credit-notes'][0], amount: -700, currency: 'JPY' };
  assert.match(exportCsv('credit-notes', [note, note]), /\nsum;;;;-1400;JPY\n$/);
});
