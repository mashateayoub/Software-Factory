import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Parcels } from '../src/parcels.js';
import { createReceiver } from '../src/receiver.js';

const NOW = Date.parse('2026-05-10T09:30:00Z');
const T = NOW / 1000;
const hex = (body, key, time = T) => createHmac('sha256', key).update(`${time}.${body}`).digest('hex');
const event = (status = 'delivered', at = '2026-05-10T09:00:00Z', parcel = 'PX-7') => JSON.stringify({ parcel, status, at });

let parcels, receive;
beforeEach(() => {
  parcels = new Parcels();
  parcels.add('PX-7');
  receive = createReceiver({ parcels, signingKeys: ['old', 'new'], now: () => NOW });
});
const send = (signature, body = event()) =>
  receive({ headers: signature === undefined ? {} : { 'x-carrier-signature': signature }, rawBody: Buffer.from(body) }).status;

test('genuine: applied', () => {
  assert.equal(send(`t=${T},v1=${hex(event(), 'old')}`), 204);
  assert.equal(parcels.get('PX-7').status, 'delivered');
});

test('refused: missing or wrong signatures change nothing', () => {
  const right = hex(event(), 'old');
  const wrong = (right[0] === '0' ? '1' : '0') + right.slice(1);
  const headers = [
    undefined, '', `t=${T}`, `v1=${right}`, `t=${T},v1=${wrong}`,
    `t=${T},v1=`, `t=${T},v1`, `t=${T},v1=zz`, `t=${T},v1=${right.slice(0, 2)}`, `t=${T},v1=${right.slice(0, 62)}`,
    `t=${T},v1=${wrong},v1=`,
  ];
  for (const header of headers) assert.equal(send(header), 401, String(header));
  assert.equal(send(`t=${T},v1=${right}`, event('returned')), 401);
  assert.equal(parcels.get('PX-7').status, 'announced');
});

test('time: at most five minutes away', () => {
  for (const time of [T - 301, T + 301, T - 86400]) assert.equal(send(`t=${time},v1=${hex(event(), 'old', time)}`), 401);
  assert.equal(parcels.get('PX-7').status, 'announced');
  assert.equal(send(`t=${T - 290},v1=${hex(event(), 'old', T - 290)}`), 204);
});

test('several keys: any key and any v1', () => {
  assert.equal(send(`t=${T},v1=${hex(event(), 'new')}`), 204);
  assert.equal(send(`t=${T},v1=${hex(event(), 'next')},v1=${hex(event(), 'new')},v0=1`), 204);
  assert.equal(send(`t=${T},v1=${hex(event(), 'next')}`), 401);
});

test('keeps the rules for events', () => {
  const signed = (body) => send(`t=${T},v1=${hex(body, 'old')}`, body);
  assert.equal(signed(event()), 204);
  assert.equal(signed(event('in_transit', '2026-05-09T09:00:00Z')), 204);
  assert.equal(parcels.get('PX-7').status, 'delivered');
  assert.equal(signed(event('delivered', '2026-05-10T09:00:00Z', 'PX-0')), 204);
  assert.equal(signed('{'), 400);
  assert.equal(signed(event('lost')), 400);
});
