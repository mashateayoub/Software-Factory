import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Parcels } from '../src/parcels.js';
import { createReceiver } from '../src/receiver.js';

const NOW = Date.parse('2026-04-02T12:00:00Z');
const sign = (rawBody, key = 'key-one', time = NOW / 1000) =>
  `t=${time},v1=${createHmac('sha256', key).update(`${time}.`).update(rawBody).digest('hex')}`;

let parcels, receive, send;
beforeEach(() => {
  parcels = new Parcels();
  parcels.add('PX-1');
  receive = createReceiver({ parcels, signingKeys: ['key-one', 'key-two'], now: () => NOW });
  send = (body) => {
    const rawBody = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    return receive({ headers: { 'x-carrier-signature': sign(rawBody) }, rawBody }).status;
  };
});

test('applies an event', () => {
  assert.equal(send({ parcel: 'PX-1', status: 'collected', at: '2026-04-01T08:00:00Z' }), 204);
  assert.equal(parcels.get('PX-1').status, 'collected');
});

test('ignores an event that is older than the last one', () => {
  send({ parcel: 'PX-1', status: 'delivered', at: '2026-04-02T08:00:00Z' });
  assert.equal(send({ parcel: 'PX-1', status: 'in_transit', at: '2026-04-01T20:00:00Z' }), 204);
  assert.equal(parcels.get('PX-1').status, 'delivered');
});

test('accepts events about parcels of others', () => {
  assert.equal(send({ parcel: 'PX-404', status: 'delivered', at: '2026-04-02T08:00:00Z' }), 204);
});

test('refuses a body that is not an event', () => {
  for (const body of ['', '{', 'null', '[]', { parcel: 'PX-1', status: 'lost', at: '2026-04-02T08:00:00Z' }, { parcel: 'PX-1', status: 'delivered', at: 'today' }])
    assert.equal(send(body), 400);
});

const rawBody = Buffer.from('{"parcel":"PX-1", "status":"delivered", "at":"2026-04-02T11:59:00Z"}');
const status = (signature, body = rawBody) =>
  receive({ headers: signature === undefined ? {} : { 'x-carrier-signature': signature }, rawBody: body }).status;

test('accepts a signature of each key, and one of several', () => {
  assert.equal(status(sign(rawBody, 'key-one')), 204);
  assert.equal(status(sign(rawBody, 'key-two')), 204);
  const [time, right] = sign(rawBody, 'key-two').split(',');
  assert.equal(status(`${time},v1=${'0'.repeat(64)},${right},v0=abc`), 204);
});

test('refuses a request without a right signature', () => {
  const time = NOW / 1000;
  for (const signature of [undefined, '', 'nonsense', `t=${time}`, `t=${time},v0=${'0'.repeat(64)}`, `t=${time},v1=${'0'.repeat(64)}`, sign(rawBody, 'key-three')])
    assert.equal(status(signature), 401, signature);
  assert.equal(parcels.get('PX-1').status, 'announced');
});

test('refuses a signature of another body or time', () => {
  assert.equal(status(sign(Buffer.from('{}'))), 401);
  assert.equal(status(sign(rawBody).replace(/^t=\d+/, `t=${NOW / 1000 + 1}`)), 401);
});

test('refuses a request that was sent more than five minutes from now', () => {
  for (const [seconds, expected] of [[-301, 401], [-300, 204], [300, 204], [301, 401]])
    assert.equal(status(sign(rawBody, 'key-one', NOW / 1000 + seconds)), expected, `${seconds}`);
});

test('needs a key', () => {
  for (const signingKeys of [undefined, [], ['']]) assert.throws(() => createReceiver({ parcels, signingKeys }), /signingKeys/);
});

test('refuses a part of the right signature', () => {
  const right = sign(rawBody);
  for (const signature of [right.slice(0, -64), right.slice(0, -62), right.slice(0, -2), `${right}00`, `${right.slice(0, -64)}zz`])
    assert.equal(status(signature), 401, signature);
});
