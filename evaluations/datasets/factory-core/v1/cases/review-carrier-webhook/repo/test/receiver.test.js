import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Parcels } from '../src/parcels.js';
import { createReceiver } from '../src/receiver.js';

let parcels, send;
beforeEach(() => {
  parcels = new Parcels();
  parcels.add('PX-1');
  const receive = createReceiver({ parcels });
  send = (body) => receive({ headers: {}, rawBody: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) }).status;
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
