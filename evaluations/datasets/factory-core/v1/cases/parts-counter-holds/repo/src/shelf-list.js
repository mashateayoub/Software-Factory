/** What must lie on the shelves, for the yearly count. */
export function shelfList(stock) {
  return stock
    .parts()
    .map((part) => `${part}: ${stock.onHand(part)}`)
    .join('\n');
}
