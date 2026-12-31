import { test } from 'node:test';
import assert from 'node:assert/strict';
import { send } from '../gateway/gateway.js';
import { createApp } from '../src/app.js';

const MB = 1024 * 1024;
const pdf = (bytes) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(bytes - 9)]);
const upload = (app, body) =>
  send(app, { method: 'POST', path: '/plans', headers: { 'content-type': 'application/pdf' }, body });

test('a plan is stored and can be read again', async () => {
  const app = createApp();
  const { status, body } = await upload(app, pdf(3 * MB));
  assert.equal(status, 201);
  assert.equal((await send(app, { method: 'GET', path: `/plans/${body.id}` })).body.length, 3 * MB);
});

test('the same plan is stored once', async () => {
  const app = createApp();
  await upload(app, pdf(100));
  assert.equal((await upload(app, pdf(100))).status, 200);
});

test('only PDF files are plans', async () => {
  assert.equal((await upload(createApp(), Buffer.from('PK-zip'))).status, 422);
});

test('the service takes up to 25 MB', async () => {
  const request = { method: 'POST', path: '/plans' };
  assert.equal((await createApp().handle({ ...request, body: pdf(25 * MB) })).status, 201);
  assert.equal((await createApp().handle({ ...request, body: pdf(25 * MB + 1) })).status, 413);
});
