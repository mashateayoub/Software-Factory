import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRates } from '../src/rates.js';

/** A bank whose answers are given by hand. */
function setup() {
  let time = 0;
  const calls = [];
  const fetchRate = (currency) =>
    new Promise((resolve, reject) => calls.push({ currency, resolve, reject }));
  const rates = createRates({ fetchRate, ttlMs: 100, now: () => time });
  return { rates, calls, at: (t) => (time = t) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('shared: one fetch per currency, however many ask', async () => {
  const { rates, calls } = setup();
  const asked = [rates.get('CHF'), rates.get('CHF'), rates.get('GBP'), rates.get('CHF')];
  await settle();
  assert.deepEqual(calls.map((c) => c.currency), ['CHF', 'GBP']);
  calls[1].resolve(2);
  calls[0].resolve(1);
  assert.deepEqual(await Promise.all(asked), [1, 1, 2, 1]);
  assert.equal(await rates.get('CHF'), 1);
  assert.equal(calls.length, 2);
});

test('failure: reaches everybody who waits and is not remembered', async () => {
  const { rates, calls } = setup();
  const asked = Promise.allSettled([rates.get('CHF'), rates.get('CHF')]);
  await settle();
  calls[0].reject(new Error('bank closed'));
  assert.deepEqual((await asked).map((r) => r.reason?.message), ['bank closed', 'bank closed']);
  const next = rates.get('CHF');
  await settle();
  assert.equal(calls.length, 2);
  calls[1].resolve(3);
  assert.equal(await next, 3);
});
test('failure: a fetch that throws at once rejects and is not remembered', async () => {
  let calls = 0;
  const rates = createRates({
    fetchRate: () => {
      calls++;
      throw new Error('no line');
    },
    ttlMs: 100,
  });
  await assert.rejects(rates.get('CHF'), /no line/);
  await assert.rejects(rates.get('CHF'), /no line/);
  assert.equal(calls, 2);
});

test('clear: an answer asked for before is given to its callers but not kept', async () => {
  const { rates, calls } = setup();
  const old = rates.get('CHF');
  await settle();
  rates.clear();
  const fresh = rates.get('CHF');
  await settle();
  assert.equal(calls.length, 2);
  calls[1].resolve(5);
  assert.equal(await fresh, 5);
  calls[0].resolve(4);
  assert.equal(await old, 4);
  assert.equal(await rates.get('CHF'), 5);
  assert.equal(calls.length, 2);
});
test('clear: a late failure of an old fetch does not touch the new one', async () => {
  const { rates, calls } = setup();
  const old = rates.get('CHF').catch(() => 'failed');
  await settle();
  rates.clear();
  const fresh = rates.get('CHF');
  await settle();
  calls[0].reject(new Error('old'));
  assert.equal(await old, 'failed');
  const joined = rates.get('CHF');
  await settle();
  assert.equal(calls.length, 2);
  calls[1].resolve(6);
  assert.deepEqual(await Promise.all([fresh, joined]), [6, 6]);
});

test('age: counts from the answer, as before', async () => {
  const { rates, calls, at } = setup();
  const first = rates.get('CHF');
  await settle();
  at(50);
  calls[0].resolve(1);
  await first;
  at(149);
  assert.equal(await rates.get('CHF'), 1);
  at(150);
  const second = rates.get('CHF');
  await settle();
  assert.equal(calls.length, 2);
  calls[1].resolve(2);
  assert.equal(await second, 2);
});
