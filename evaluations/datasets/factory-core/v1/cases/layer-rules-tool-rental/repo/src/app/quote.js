import { depositFor, rentalPrice } from '../domain/index.js';
import { ok, refused } from '../shared/result.js';
import { maximumDays } from './policies.js';
import { daysBetween } from '../shared/clock.js';

export function quote(store, { toolCode, customerId, from, to }) {
  const tool = store.tool(toolCode);
  const customer = store.customer(customerId);
  if (!tool || !customer) return refused('unknown tool or customer');
  if (daysBetween(from, to) + 1 > maximumDays(store, customer)) return refused('the period is too long');
  return ok({ price: rentalPrice(tool, from, to, customer), deposit: depositFor(tool, customer) });
}

export const quoteText = (tool, q) => `${tool.name}: ${q.price / 100} EUR, deposit ${q.deposit / 100} EUR`;
