import { quote } from '../../app/quote.js';
import { roundToFiveCents } from '../../domain/pricing.js';
import { respond } from '../respond.js';

export const getQuote = (container, { query }) => {
  const result = quote(container.store, query);
  if (!result.ok) return respond(result);
  const { price, deposit } = result.value;
  return { status: 200, body: { price, deposit, perInstalment: roundToFiveCents(price / 3) } };
};
