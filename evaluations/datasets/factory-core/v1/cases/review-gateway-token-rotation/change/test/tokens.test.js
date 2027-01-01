import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { GatewayRegistry, OVERLAP_MS } from '../src/registry.js';

let registry, time;
beforeEach(() => {
  time = 1_000_000;
  registry = new GatewayRegistry({ now: () => time });
});
const who = (token) => registry.authenticate(`Bearer ${token}`);

test('both tokens work for a day after a rotation', () => {
  const first = registry.register('north-3');
  const second = registry.rotate('north-3');
  assert.notEqual(first, second);
  assert.deepEqual([who(first), who(second)], ['north-3', 'north-3']);
  time += OVERLAP_MS - 1;
  assert.deepEqual([who(first), who(second)], ['north-3', 'north-3']);
  time += 1;
  assert.deepEqual([who(first), who(second)], [null, 'north-3']);
});

test('a second rotation ends the oldest token at once', () => {
  const [first, second, third] = [registry.register('north-3'), registry.rotate('north-3'), registry.rotate('north-3')];
  assert.deepEqual([who(first), who(second), who(third)], [null, 'north-3', 'north-3']);
});

test('removing a gateway ends all of its tokens, also when it is registered again', () => {
  const tokens = [registry.register('north-3'), registry.rotate('north-3')];
  registry.remove('north-3');
  assert.deepEqual(tokens.map(who), [null, null]);
  registry.register('north-3');
  assert.deepEqual(tokens.map(who), [null, null]);
});

test('a token only counts for its own gateway', () => {
  const token = registry.register('north-3');
  registry.register('south-1');
  assert.equal(who(token.replace('north-3', 'south-1')), null);
  for (const wrong of ['', 'north-3', 'north-3.', `${token}x`, token.slice(0, -1), token.split('.')[1]])
    assert.equal(who(wrong), null, wrong);
});

test('the data file has no tokens, and a rotation survives a restart', () => {
  const first = registry.register('north-3');
  const second = registry.rotate('north-3');
  const file = JSON.stringify(registry);
  for (const token of [first, second]) assert.ok(!file.includes(token.split('.')[1]));
  registry = GatewayRegistry.fromJSON(JSON.parse(file), { now: () => time });
  assert.deepEqual([who(first), who(second)], ['north-3', 'north-3']);
  time += OVERLAP_MS;
  assert.deepEqual([who(first), who(second)], [null, 'north-3']);
});

test('only a registered gateway can get a new token', () => {
  assert.throws(() => registry.rotate('north-3'), /not registered/);
});
