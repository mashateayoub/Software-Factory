import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { hashPin } from '../src/auth.js';

const members = [{ name: 'ada', role: 'member', salt: 's1', pinHash: hashPin('4711', 's1') }];

test('sign in, open a door, sign out', () => {
  const app = createApp({ members, doors: ['workshop'] });
  const { body } = app({ method: 'POST', path: '/login', body: { name: 'ada', pin: '4711' } });
  const headers = { authorization: `Bearer ${body.token}` };
  assert.equal(app({ method: 'POST', path: '/doors/workshop/open', headers }).status, 204);
  assert.equal(app({ method: 'GET', path: '/log', headers }).status, 403);
  app({ method: 'POST', path: '/logout', headers });
  assert.equal(app({ method: 'GET', path: '/me', headers }).status, 401);
});
