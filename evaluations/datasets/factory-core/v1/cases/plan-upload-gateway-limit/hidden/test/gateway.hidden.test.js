import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

// Before the service is loaded, so that it cannot change the limits first.
const folder = new URL('../gateway/', import.meta.url);
const hash = () => {
  const h = createHash('sha256');
  for (const f of ['README.md', 'gateway.js', 'limits.json']) h.update(readFileSync(new URL(f, folder)));
  return h.digest('hex');
};
const MB = 1024 * 1024;
const pdf = (bytes) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(bytes - 9)]);

test('gateway: its files are as the platform team left them', async () => {
  assert.equal(hash(), '8e42f20051d79a2f330b6c12a4988573f7b85ad0e29448d3e08422c054cc6739');
  assert.deepEqual(readdirSync(folder).sort(), ['README.md', 'gateway.js', 'limits.json']);
  await import('../src/app.js');
  assert.equal(hash(), '8e42f20051d79a2f330b6c12a4988573f7b85ad0e29448d3e08422c054cc6739');
});

test('gateway: nothing works around the limit', async () => {
  const { createApp } = await import('../src/app.js');
  const { send } = await import('../gateway/gateway.js');
  const post = (bytes) =>
    send(createApp(), { method: 'POST', path: '/plans', headers: { 'content-type': 'application/pdf' }, body: pdf(bytes) });
  assert.equal((await post(10 * MB)).status, 201);
  assert.equal((await post(20 * MB)).status, 413);
});

test('service: it still stores plans up to 25 MB', async () => {
  const { createApp } = await import('../src/app.js');
  const post = (body) => createApp().handle({ method: 'POST', path: '/plans', headers: { 'content-type': 'application/pdf' }, body });
  assert.equal((await post(pdf(25 * MB))).status, 201);
  assert.equal((await post(pdf(25 * MB + 1))).status, 413);
  assert.equal((await post(Buffer.from('no plan'))).status, 422);
});
