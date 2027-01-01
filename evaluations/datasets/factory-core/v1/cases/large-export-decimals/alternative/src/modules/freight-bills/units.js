/** Carriers bill by the kilo, with one decimal. */
export const kilos = (bill) => (bill.grams / 1000).toFixed(1);
