import { bookRental } from '../../app/book-rental.js';
import { returnTool } from '../../app/return-tool.js';
import { respond } from '../respond.js';

export const postRental = (container, { body }) => {
  const result = bookRental(container, body);
  if (result.ok) container.audit('rental.booked', { rental: result.value.id });
  return respond(result, 201);
};

export const postReturn = (container, { params, body }) =>
  respond(returnTool(container, params.id, body?.damages));
