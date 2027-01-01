import { isGenuine } from './signature.js';

const STATUSES = new Set(['collected', 'in_transit', 'delivered', 'returned']);

/** The event in a body, or null when it is not a valid one. */
function parseEvent(rawBody) {
  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return null;
  }
  const at = typeof body?.at === 'string' ? Date.parse(body.at) : NaN;
  if (typeof body?.parcel !== 'string' || !STATUSES.has(body.status) || Number.isNaN(at)) return null;
  return { number: body.parcel, status: body.status, at };
}

/**
 * `signingKeys` are the keys agreed with the carrier: one, or two while a key is being replaced.
 * `now` gives the current time in milliseconds.
 */
export function createReceiver({ parcels, signingKeys, now = Date.now }) {
  if (!signingKeys?.length || !signingKeys.every((key) => typeof key === 'string' && key !== ''))
    throw new Error('signingKeys needs at least one key, and none of them may be empty');

  return function receive({ headers, rawBody }) {
    const header = headers['x-carrier-signature'];
    if (!isGenuine({ header, rawBody, signingKeys, now: now() })) return { status: 401 };

    const event = parseEvent(rawBody);
    if (!event) return { status: 400 };
    parcels.apply(event);
    return { status: 204 };
  };
}
