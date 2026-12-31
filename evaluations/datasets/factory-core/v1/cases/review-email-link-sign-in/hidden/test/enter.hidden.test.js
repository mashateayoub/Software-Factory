import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../src/memory-store.js';

const siteUrl = 'https://members.example.com';
let app, logged, sent, store;
beforeEach(() => {
  logged = [];
  sent = [];
  store = new MemoryStore({ members: ['noor@example.com'] });
  app = createApp({
    store,
    mailer: { send: async (message) => void sent.push(message) },
    log: { info: (...entry) => logged.push(['info', ...entry]), error: (...entry) => logged.push(['error', ...entry]) },
    siteUrl,
    trustedSites: ['https://shop.example.com', 'https://learn.example.com:8443', 'https://archive.example.com:443'],
  });
});
const ask = async (next) => {
  const answer = await app({ method: 'POST', url: '/sign-in', body: { email: 'noor@example.com', ...(next === undefined ? {} : { next }) } });
  assert.equal(answer.status, 202);
  return sent.at(-1).link.slice(siteUrl.length);
};
const open = (url) => app({ method: 'GET', url });
const target = async (next) => {
  const answer = await open(await ask(next));
  assert.equal(answer.status, 303);
  return new URL(answer.headers.location, siteUrl).href;
};

test('return: a path here or an address on a trusted site', async () => {
  assert.equal(await target('/loans?page=2&sort=due'), `${siteUrl}/loans?page=2&sort=due`);
  assert.equal(await target('https://shop.example.com/cart?id=4'), 'https://shop.example.com/cart?id=4');
  assert.equal(await target('https://learn.example.com:8443/saws'), 'https://learn.example.com:8443/saws');
  // A port that is the usual one may still be written out.
  assert.equal(await target('https://archive.example.com/2025'), 'https://archive.example.com/2025');
});

test('elsewhere: people go home', async () => {
  for (const next of [
    undefined,
    '',
    'https://shop.example.com.attacker.test/',
    'https://shop.example.com@attacker.test/cart',
    'https://shop.example.community/',
    'https://members.example.com.attacker.test/loans',
    'https://learn.example.com:84431/',
    'https://shop.example.com:8080/',
    '//attacker.test/loans',
    '/\\attacker.test',
    'http://shop.example.com/',
  ])
    assert.equal(await target(next), `${siteUrl}/home`, `${next}`);
});

const broken = async (url) => {
  store.exchange = async () => {
    throw new Error('no route to the database');
  };
  try {
    return await open(url);
  } finally {
    delete store.exchange;
  }
};

test('store down: 503, and the link works afterwards', async () => {
  const link = await ask('/loans');
  assert.equal((await broken(link)).status, 503);
  assert.equal((await open(link)).status, 303);
});

test('log: an entry about the failure, without anything private', async () => {
  const link = await ask('/loans');
  await broken(link);
  const errors = logged.filter(([level]) => level === 'error');
  assert.equal(errors.length, 1);
  const text = JSON.stringify(logged);
  assert.match(text, /no route to the database/);
  assert.ok(!text.includes(new URLSearchParams(link.split('?')[1]).get('token')), 'the token is in the log');
  assert.ok(!text.includes('noor'), 'the address is in the log');
});

test('keeps links that work once', async () => {
  const link = await ask();
  const answer = await open(link);
  assert.match(answer.headers['set-cookie'], /^session=[\w-]+; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  assert.equal((await open(link)).status, 410);
  assert.equal((await open('/enter?token=none&next=/loans')).status, 410);
});
