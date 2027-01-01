import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRates } from '../src/rates.js';

test('a rate is remembered until it is too old', async () => {
  let time = 0;
  let calls = 0;
  const rates = createRates({ fetchRate: async () => ++calls, ttlMs: 100, now: () => time });
  assert.equal(await rates.get('CHF'), 1);
  time = 99;
  assert.equal(await rates.get('CHF'), 1);
  time = 100;
  assert.equal(await rates.get('CHF'), 2);
});
