import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../src/memory-store.js';

let app, sent, store, time;
beforeEach(() => {
  time = 0;
  sent = [];
  store = new MemoryStore({ members: ['mia@example.com'], now: () => time });
  app = createApp({
    store,
    mailer: { send: async (message) => void sent.push(message) },
    log: { info() {}, error() {} },
    siteUrl: 'https://members.example.com',
  });
});

const ask = (email) => app({ method: 'POST', url: '/sign-in', body: { email } });
const open = (link) => app({ method: 'GET', url: link.slice('https://members.example.com'.length) });

test('signs a member in with the link', async () => {
  assert.equal((await ask(' Mia@example.com ')).status, 202);
  assert.equal(sent[0].to, 'mia@example.com');
  const answer = await open(sent[0].link);
  assert.equal(answer.status, 303);
  assert.equal(answer.headers.location, '/home');
  const [, sessionId] = /^session=([\w-]+); Path=\/; HttpOnly; Secure; SameSite=Lax$/.exec(answer.headers['set-cookie']);
  assert.equal(await store.memberOf(sessionId), 'mia@example.com');
});

test('gives the same answer to others, and sends nothing', async () => {
  assert.deepEqual(await ask('kim@example.com'), await ask('mia@example.com'));
  assert.equal(sent.length, 1);
});

test('a link works once and for 15 minutes', async () => {
  await ask('mia@example.com');
  await ask('mia@example.com');
  assert.equal((await open(sent[0].link)).status, 303);
  assert.equal((await open(sent[0].link)).status, 410);
  time = 15 * 60 * 1000;
  assert.equal((await open(sent[1].link)).status, 410);
  assert.equal((await open('https://members.example.com/enter')).status, 410);
});

test('answers 404 for anything else', async () => {
  assert.equal((await app({ method: 'GET', url: '/sign-in' })).status, 404);
});
