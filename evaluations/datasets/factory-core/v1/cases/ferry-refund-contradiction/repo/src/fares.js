/** Share of the price that a passenger gets back, in percent. */
export const FARES = {
  saver: { name: 'Saver', refundPercent: 0 },
  standard: { name: 'Standard', refundPercent: 80 },
  flex: { name: 'Flex', refundPercent: 100 },
};

export function fareOf(ticket) {
  const fare = FARES[ticket.fare];
  if (!fare) throw new RangeError(`unknown fare: ${ticket.fare}`);
  return fare;
}
