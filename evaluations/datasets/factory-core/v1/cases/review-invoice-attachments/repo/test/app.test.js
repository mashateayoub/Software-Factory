import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { InvoiceStore } from '../src/invoices.js';

const invoices = new InvoiceStore([
  { id: 'INV-1001', customerId: 'c-1', issuedOn: '2026-01-10', totalCents: 12000 },
  { id: 'INV-1002', customerId: 'c-2', issuedOn: '2026-02-01', totalCents: 9900 },
  { id: 'INV-1003', customerId: 'c-1', issuedOn: '2026-03-05', totalCents: 4550 },
]);
const server = createApp({ invoices, sessions: new Map([['s-one', 'c-1']]) });
let base;
before(async () => {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const get = (path, session = 's-one') =>
  fetch(base + path, session ? { headers: { authorization: `Bearer ${session}` } } : {});

test('lists the invoices of the customer, newest first', async () => {
  const res = await get('/invoices');
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).map((i) => i.id), ['INV-1003', 'INV-1001']);
});

test('shows one invoice, without the customer id', async () => {
  const res = await get('/invoices/INV-1001');
  assert.deepEqual(await res.json(), { id: 'INV-1001', issuedOn: '2026-01-10', totalCents: 12000 });
});

test('gives the same answer for an unknown invoice and one of another customer', async () => {
  for (const id of ['INV-9999', 'INV-1002']) {
    const res = await get(`/invoices/${id}`);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'not found' });
  }
});

test('asks for a session', async () => {
  assert.equal((await get('/invoices', null)).status, 401);
  assert.equal((await get('/invoices', 's-unknown')).status, 401);
});
