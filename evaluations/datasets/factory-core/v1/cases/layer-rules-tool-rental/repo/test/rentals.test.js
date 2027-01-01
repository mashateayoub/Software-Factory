import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/api/routes.js';
import { createTool, createCustomer } from '../src/domain/index.js';

function container(today = '2026-03-02') {
  const saved = new Map();
  const tools = [
    createTool({ code: 'DRILL', name: 'Hammer drill', category: 'power', dayRate: 1_850, value: 32_000 }),
    createTool({ code: 'DIG', name: 'Mini excavator', category: 'machine', dayRate: 14_000, value: 1_900_000 }),
  ];
  const customers = [createCustomer({ id: 'C1', name: 'Customer 1' }), createCustomer({ id: 'C2', name: 'Customer 2', trade: true })];
  return {
    store: {
      tool: (code) => tools.find((t) => t.code === code),
      customer: (id) => customers.find((c) => c.id === id),
      rentals: () => [...saved.values()],
      save: (r) => saved.set(r.id, r),
    },
    notifier: { send() {} },
    clock: { today: () => today },
    audit() {},
  };
}
const period = { from: '2026-03-02', to: '2026-03-08' };

test('a week costs six days', async () => {
  const query = { toolCode: 'DRILL', customerId: 'C1', ...period };
  const { body } = await handle(container(), { method: 'GET', path: '/quotes', query });
  assert.deepEqual(body, { price: 11_100, deposit: 6_400, perInstalment: 3_700 });
});

test('a tool cannot be booked twice for the same days', async () => {
  const c = container();
  const body = { toolCode: 'DRILL', customerId: 'C1', ...period };
  assert.equal((await handle(c, { method: 'POST', path: '/rentals', body })).status, 201);
  const again = await handle(c, { method: 'POST', path: '/rentals', body: { ...body, customerId: 'C2' } });
  assert.deepEqual(again, { status: 422, body: { error: 'the tool is already booked' } });
});

test('a machine needs an instruction', async () => {
  const body = { toolCode: 'DIG', customerId: 'C2', ...period };
  const res = await handle(container(), { method: 'POST', path: '/rentals', body });
  assert.equal(res.body.error, 'the customer needs an instruction first');
});

test('damage is taken from the deposit', async () => {
  const c = container('2026-03-09');
  const body = { toolCode: 'DRILL', customerId: 'C1', ...period };
  const { body: rental } = await handle(c, { method: 'POST', path: '/rentals', body });
  const res = await handle(c, {
    method: 'POST',
    path: `/rentals/${rental.id}/return`,
    body: { damages: [{ kind: 'careless', part: 'cable' }] },
  });
  assert.deepEqual(res.body, { price: 11_100, lateFee: 2_775, refund: 4_960 });
});
