import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

function start(today = '2026-03-02') {
  const app = createApp({ clock: { today: () => today } });
  const post = (path, body) => app.handle({ method: 'POST', path, body });
  const customer = post('/customers', {
    name: 'Corner shop',
    city: 'Harbour',
    group: 'shop',
    creditLimit: 500_00,
    openBalance: 0,
    currency: 'EUR',
    paymentDays: 30,
  }).body;
  return { app, post, customer };
}

test('an order above the credit limit is refused', () => {
  const { post, customer } = start();
  const order = {
    customerId: customer.id,
    deliverOn: '2026-03-04',
    lines: [{ product: 'x' }],
    total: 600_00,
    currency: 'EUR',
  };
  assert.equal(post('/sales-orders', order).body.code, 'CREDIT_LIMIT');
  assert.equal(post('/sales-orders', { ...order, total: 400_00 }).status, 201);
});

test('an order cannot be cancelled on the day of delivery', () => {
  const { post, customer } = start();
  const order = {
    customerId: customer.id,
    deliverOn: '2026-03-02',
    lines: [{ product: 'x' }],
    total: 100,
    currency: 'EUR',
  };
  const { id } = post('/sales-orders', order).body;
  assert.deepEqual(post(`/sales-orders/${id}/cancel`), {
    status: 422,
    body: { code: 'TOO_LATE', message: 'the order is already on its way' },
  });
});

test('a paid invoice lowers the balance', () => {
  const { app, post, customer } = start();
  const invoice = post('/invoices', {
    number: '26-001',
    customerId: customer.id,
    issuedOn: '2026-03-01',
    dueOn: '2026-03-31',
    total: 200_00,
    currency: 'EUR',
  }).body;
  app.services.invoices.changeStatus(invoice.id, 'sent');
  assert.equal(app.services.customers.get(customer.id).openBalance, 200_00);
  const payment = post('/payments', {
    invoiceId: invoice.id,
    receivedOn: '2026-03-02',
    amount: 200_00,
    currency: 'EUR',
    method: 'transfer',
  }).body;
  post(`/payments/${payment.id}/match`);
  assert.equal(app.services.invoices.get(invoice.id).status, 'paid');
  assert.equal(app.services.customers.get(customer.id).openBalance, 0);
});

test('a credit note is never more than its invoice', () => {
  const { post, customer } = start();
  const invoice = post('/invoices', {
    number: '26-001',
    customerId: customer.id,
    issuedOn: '2026-03-01',
    dueOn: '2026-03-31',
    total: 200_00,
    currency: 'EUR',
  }).body;
  const note = {
    invoiceId: invoice.id,
    reason: 'damaged',
    amount: -150_00,
    currency: 'EUR',
    issuedOn: '2026-03-02',
  };
  assert.equal(post('/credit-notes', note).status, 201);
  assert.equal(post('/credit-notes', note).body.code, 'TOO_MUCH');
});

test('fields and states are checked', () => {
  const { app, post, customer } = start();
  assert.match(post('/suppliers', { name: 'Farm' }).body.message, /country is missing/);
  const put = app.handle({
    method: 'PUT',
    path: `/customers/${customer.id}/status`,
    body: { status: 'unknown' },
  });
  assert.equal(put.body.code, 'UNKNOWN_STATE');
  assert.equal(app.handle({ method: 'GET', path: '/customers/CU99999' }).status, 404);
});
