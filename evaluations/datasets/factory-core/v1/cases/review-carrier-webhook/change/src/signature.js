import { createHmac, timingSafeEqual } from 'node:crypto';

const TOLERANCE_SECONDS = 5 * 60;

/** The time and the v1 signatures in the header; other parts are ignored. */
function parseHeader(header) {
  let time = null;
  const signatures = [];
  for (const part of header.split(',')) {
    const [name, value = ''] = part.trim().split('=', 2);
    if (name === 't' && /^\d{1,12}$/.test(value)) time = value;
    if (name === 'v1') signatures.push(Buffer.from(value, 'hex'));
  }
  return { time, signatures };
}

function sameBytes(a, b) {
  const length = Math.min(a.length, b.length);
  return timingSafeEqual(a.subarray(0, length), b.subarray(0, length));
}

/**
 * Whether a request was signed with one of the keys, in the last five minutes. `now` is in milliseconds.
 */
export function isGenuine({ header, rawBody, signingKeys, now }) {
  if (typeof header !== 'string') return false;
  const { time, signatures } = parseHeader(header);
  if (time === null || signatures.length === 0) return false;
  if (Math.abs(now / 1000 - Number(time)) > TOLERANCE_SECONDS) return false;

  return signingKeys.some((key) => {
    const expected = createHmac('sha256', key).update(`${time}.`).update(rawBody).digest();
    return signatures.some((signature) => sameBytes(signature, expected));
  });
}
