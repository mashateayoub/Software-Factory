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

export function createReceiver({ parcels }) {
  return function receive({ rawBody }) {
    const event = parseEvent(rawBody);
    if (!event) return { status: 400 };
    parcels.apply(event);
    return { status: 204 };
  };
}
