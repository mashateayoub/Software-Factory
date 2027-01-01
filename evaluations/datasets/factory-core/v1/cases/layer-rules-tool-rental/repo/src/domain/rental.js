import { daysBetween } from '../shared/clock.js';
import { isInstructed } from './customer.js';
import { needsInstruction } from './tool.js';

export function createRental({ id, tool, customer, from, to }) {
  if (daysBetween(from, to) < 0) throw new RangeError('a rental cannot end before it starts');
  return { id, toolCode: tool.code, customerId: customer.id, from, to, status: 'booked', returnedOn: null };
}

export function mayRent(customer, tool) {
  if (customer.blocked) return 'the customer is blocked';
  if (!tool.inService) return 'the tool is not in service';
  if (needsInstruction(tool) && !isInstructed(customer, tool)) return 'the customer needs an instruction first';
  return null;
}

export const overlaps = (rental, from, to) =>
  rental.status !== 'returned' && rental.from <= to && from <= rental.to;

export const isOverdue = (rental, today) => rental.status !== 'returned' && rental.to < today;
