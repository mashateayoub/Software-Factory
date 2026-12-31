export function createCustomer({ id, name, trade = false, instructedFor = [] }) {
  return { id, name, trade, instructedFor, blocked: false };
}

export const isInstructed = (customer, tool) => customer.instructedFor.includes(tool.code);
