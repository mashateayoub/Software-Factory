import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createIntake } from '../src/intake.js';
import { GatewayRegistry } from '../src/registry.js';

let intake, readings, registry, warnings;
beforeEach(() => {
  readings = [];
  warnings = [];
  registry = new GatewayRegistry();
  intake = createIntake({ registry, readings, log: { warn: (...entry) => warnings.push(entry) } });
});
const send = (token, body = { sensor: 't1', value: 21.4 }) =>
  intake({ headers: token ? { authorization: `Bearer ${token}` } : {}, body }).status;

test('stores a reading under the gateway that sent it', () => {
  registry.register('north-3');
  const token = registry.register('south-1');
  assert.equal(send(token), 204);
  assert.deepEqual(readings, [{ gateway: 'south-1', sensor: 't1', value: 21.4 }]);
});

test('refuses unknown tokens and removed gateways', () => {
  const token = registry.register('north-3');
  assert.equal(send(undefined), 401);
  assert.equal(send('something'), 401);
  registry.remove('north-3');
  assert.equal(send(token), 401);
  assert.deepEqual(readings, []);
  assert.equal(warnings.length, 3);
});

test('refuses a body that is not a reading', () => {
  const token = registry.register('north-3');
  for (const body of [null, {}, { sensor: '', value: 1 }, { sensor: 't1', value: '21' }]) assert.equal(send(token, body), 400);
});

test('refuses ids that are taken or not allowed', () => {
  registry.register('north-3');
  assert.throws(() => registry.register('north-3'), /registered already/);
  assert.throws(() => registry.register('North 3'), /lower-case/);
});

test('survives a restart', () => {
  const token = registry.register('north-3');
  const again = GatewayRegistry.fromJSON(JSON.parse(JSON.stringify(registry)));
  assert.equal(again.authenticate(`Bearer ${token}`), 'north-3');
});
