import { getQuote } from './handlers/quotes.js';
import { postRental, postReturn } from './handlers/rentals.js';
import { getDepositTotal, getOverdue } from './handlers/reports.js';

const ROUTES = [
  ['GET', /^\/quotes$/, getQuote],
  ['POST', /^\/rentals$/, postRental],
  ['POST', /^\/rentals\/(?<id>[\w-]+)\/return$/, postReturn],
  ['GET', /^\/reports\/overdue$/, getOverdue],
  ['GET', /^\/reports\/deposits$/, getDepositTotal],
];

export async function handle(container, { method, path, query = {}, body }) {
  for (const [m, pattern, handler] of ROUTES) {
    const match = m === method && pattern.exec(path);
    if (match) return handler(container, { params: match.groups ?? {}, query, body });
  }
  return { status: 404, body: { error: 'not found' } };
}
