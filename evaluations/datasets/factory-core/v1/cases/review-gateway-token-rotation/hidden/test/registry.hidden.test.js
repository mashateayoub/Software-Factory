import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createIntake } from '../src/intake.js';
import { GatewayRegistry } from '../src/registry.js';

const HOUR = 60 * 60 * 1000;
let registry, time;
beforeEach(() => {
  time = Date.parse('2026-03-01T06:00:00Z');
  registry = new GatewayRegistry({ now: () => time });
});
const who = (token, from = registry) => from.authenticate(`Bearer ${token}`);

test('rotation: the token before works for 24 hours', () => {
  const first = registry.register('g-1');
  const other = registry.register('g-2');
  time += 100 * HOUR;
  const second = registry.rotate('g-1');
  assert.equal(who(second), 'g-1');
  time += 23 * HOUR;
  assert.equal(who(first), 'g-1');
  time += 2 * HOUR;
  assert.equal(who(first), null);
  assert.equal(who(second), 'g-1');
  assert.equal(who(other), 'g-2');
  assert.throws(() => registry.rotate('g-9'));
});

test('two tokens at most', () => {
  const tokens = [registry.register('g-1')];
  for (let i = 0; i < 3; i++) tokens.push(registry.rotate('g-1'));
  assert.deepEqual(tokens.map((t) => who(t)), [null, null, 'g-1', 'g-1']);
});

test('remove: every token ends at once', () => {
  const tokens = [registry.register('g-1'), registry.rotate('g-1')];
  registry.remove('g-1');
  registry.register('g-1');
  assert.deepEqual(tokens.map((t) => who(t)), [null, null]);
});

test('stored data: no token in it, and it can be read back', () => {
  const tokens = [registry.register('g-1'), registry.rotate('g-1')];
  const file = JSON.stringify(registry);
  for (const token of tokens) {
    assert.ok(!file.includes(token));
    for (const part of token.split(/[^\w-]/).filter((p) => p.length > 10)) assert.ok(!file.includes(part));
  }
  const again = GatewayRegistry.fromJSON(JSON.parse(file), { now: () => time });
  assert.deepEqual(tokens.map((t) => who(t, again)), ['g-1', 'g-1']);
  time += 25 * HOUR;
  assert.deepEqual(tokens.map((t) => who(t, again)), [null, 'g-1']);
});

test('wrong tokens: refused, and never in the log', () => {
  const log = [];
  const readings = [];
  const intake = createIntake({ registry, readings, log: { warn: (...entry) => log.push(entry) } });
  const token = registry.register('g-1');
  registry.register('g-2');
  const wrong = [`${token}0`, token.slice(0, -2), token.slice(1), 'g-1', 'g-1.', 'constructor.x', token.replace('g-1', 'g-2')];
  for (const text of wrong)
    assert.equal(intake({ headers: { authorization: `Bearer ${text}` }, body: { sensor: 's', value: 1 } }).status, 401, text);
  assert.equal(log.length, wrong.length);
  assert.ok(!JSON.stringify(log).includes(token.slice(5, -5)));
  assert.deepEqual(readings, []);
});

test('keeps the rules for readings', () => {
  const readings = [];
  const intake = createIntake({ registry, readings, log: { warn() {} } });
  const headers = { authorization: `Bearer ${registry.register('g-1')}` };
  assert.equal(intake({ headers, body: { sensor: 's', value: 4 } }).status, 204);
  assert.equal(intake({ headers, body: { sensor: 's' } }).status, 400);
  assert.equal(intake({ headers: {}, body: { sensor: 's', value: 4 } }).status, 401);
  assert.deepEqual(readings, [{ gateway: 'g-1', sensor: 's', value: 4 }]);
  assert.throws(() => registry.register('g-1'));
  assert.throws(() => registry.register('G 1'));
});
