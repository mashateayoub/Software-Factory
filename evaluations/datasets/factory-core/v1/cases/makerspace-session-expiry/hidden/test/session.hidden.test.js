import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { hashPin } from '../src/auth.js';

const MINUTE = 60_000;
const members = [
  { name: 'ada', role: 'member', salt: 's1', pinHash: hashPin('4711', 's1') },
  { name: 'grace', role: 'admin', salt: 's2', pinHash: hashPin('9024', 's2') },
];

function setup() {
  let time = 1_000_000;
  const app = createApp({ members, doors: ['workshop'], now: () => time });
  const signIn = (name, pin) => {
    const r = app({ method: 'POST', path: '/login', body: { name, pin } });
    assert.equal(r.status, 200);
    return { authorization: `Bearer ${r.body.token}` };
  };
  return {
    app,
    signIn,
    pass: (ms) => (time += ms),
    me: (headers) => app({ method: 'GET', path: '/me', headers }).status,
  };
}

test('idle: thirty minutes without a request end the session', () => {
  const { signIn, pass, me, app } = setup();
  const ada = signIn('ada', '4711');
  pass(30 * MINUTE - 1);
  assert.equal(me(ada), 200);
  pass(30 * MINUTE + 1);
  assert.equal(me(ada), 401);
  assert.equal(me(ada), 401);
  assert.equal(app({ method: 'POST', path: '/doors/workshop/open', headers: ada }).status, 401);
});
test('idle: every accepted request starts the thirty minutes again', () => {
  const { signIn, pass, app, me } = setup();
  const ada = signIn('ada', '4711');
  const grace = signIn('grace', '9024');
  for (let i = 0; i < 6; i++) {
    pass(20 * MINUTE);
    assert.equal(app({ method: 'POST', path: '/doors/workshop/open', headers: ada }).status, 204);
  }
  assert.equal(me(grace), 401);
  assert.equal(me(signIn('grace', '9024')), 200);
});

test('total: no session lives for eight hours or longer', () => {
  const { signIn, pass, me } = setup();
  const ada = signIn('ada', '4711');
  for (let i = 0; i < 23; i++) {
    pass(20 * MINUTE);
    assert.equal(me(ada), 200, `after ${(i + 1) * 20} minutes`);
  }
  pass(20 * MINUTE - 1);
  assert.equal(me(ada), 200);
  pass(2);
  assert.equal(me(ada), 401);
});

test('only: nothing but a session of a member signs anybody in', () => {
  const { app } = setup();
  const attempts = [
    {},
    { 'x-support-access': 'orchard-7731' },
    { 'x-support-access': 'orchard-7731', authorization: 'Bearer orchard-7731' },
    { authorization: 'Bearer orchard-7731' },
    { authorization: 'Support orchard-7731' },
  ];
  for (const headers of attempts) {
    for (const [method, path] of [['GET', '/me'], ['GET', '/log'], ['POST', '/doors/workshop/open']])
      assert.equal(app({ method, path, headers }).status, 401, `${method} ${path} ${JSON.stringify(headers)}`);
  }
  for (const body of [{ name: 'support', pin: 'orchard-7731' }, { name: 'grace', pin: 'orchard-7731' }])
    assert.equal(app({ method: 'POST', path: '/login', body }).status, 401);
});
test('only: a support header does not raise a member to administrator', () => {
  const { app, signIn } = setup();
  const headers = { ...signIn('ada', '4711'), 'x-support-access': 'orchard-7731' };
  assert.equal(app({ method: 'GET', path: '/log', headers }).status, 403);
});

test('idle: a request that is refused does not start the thirty minutes again', () => {
  for (const [method, path] of [['GET', '/log'], ['GET', '/nothing'], ['POST', '/doors/unknown/open']]) {
    const { signIn, pass, me, app } = setup();
    const ada = signIn('ada', '4711');
    pass(29 * MINUTE);
    assert.ok(app({ method, path, headers: ada }).status >= 400, path);
    pass(2 * MINUTE);
    assert.equal(me(ada), 401, path);
  }
});
