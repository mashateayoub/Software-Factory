/** Carriers bill by the kilo, with one decimal. */
export const kilos = (bill) => (bill.grams / 1000).toFixed(1);

/** The cost in the main unit, for lists that people read. */
export const major = (bill) => (bill.cost * 0.01).toFixed(2);
