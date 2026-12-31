import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../src/memory-store.js';
import { returnAddress } from '../src/return-address.js';

const siteUrl = 'https://members.example.com';
const trustedSites = ['https://shop.example.com', 'http://localhost:4000'];
const to = (next) => returnAddress(next, { siteUrl, trustedSites });

test('goes back to a path on the site', () => {
  assert.equal(to('/loans?page=2#due'), 'https://members.example.com/loans?page=2#due');
  assert.equal(to('https://members.example.com/loans'), 'https://members.example.com/loans');
});

test('goes to a trusted site', () => {
  assert.equal(to('https://shop.example.com/cart'), 'https://shop.example.com/cart');
  assert.equal(to('http://localhost:4000/'), 'http://localhost:4000/');
});

test('goes home for anything else', () => {
  for (const next of [
    null,
    '',
    'https://elsewhere.example.org/',
    'https://shop.example.com.elsewhere.example.org/',
    'https://members.example.community/',
    'https://shop.example.com:8443/',
    'http://localhost:40001/',
    '//elsewhere.example.org/loans',
    '/\\elsewhere.example.org',
    'http://shop.example.com/',
    'https://shop.example.com@elsewhere.example.org/',
    'javascript:alert(1)',
    'https://',
  ])
    assert.equal(to(next), '/home', `${next}`);
});

let app, errors, sent, store;
beforeEach(() => {
  errors = [];
  sent = [];
  store = new MemoryStore({ members: ['mia@example.com'] });
  app = createApp({
    store,
    mailer: { send: async (message) => void sent.push(message) },
    log: { info() {}, error: (message, details) => errors.push({ message, details }) },
    siteUrl,
    trustedSites,
  });
});
const ask = (next) => app({ method: 'POST', url: '/sign-in', body: { email: 'mia@example.com', next } });
const open = (link) => app({ method: 'GET', url: link.slice(siteUrl.length) });

test('the link remembers where somebody came from', async () => {
  await ask('/loans?page=2');
  assert.equal((await open(sent[0].link)).headers.location, 'https://members.example.com/loans?page=2');
  await ask(undefined);
  assert.equal((await open(sent[1].link)).headers.location, '/home');
});

test('answers 503 when the store cannot be reached, and the link works later', async () => {
  await ask('/loans');
  const exchange = store.exchange;
  store.exchange = async () => {
    throw new Error('connection refused');
  };
  const answer = await open(sent[0].link);
  assert.equal(answer.status, 503);
  assert.equal(answer.headers['set-cookie'], undefined);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, 'sign-in failed');
  assert.equal(errors[0].details.error, 'connection refused');
  const token = new URL(sent[0].link).searchParams.get('token');
  assert.ok(!JSON.stringify(errors).includes(token));
  store.exchange = exchange;
  assert.equal((await open(sent[0].link)).status, 303);
});
