import { formatMoney } from '../../core/money.js';

/** Carriers bill by the kilo, with one decimal. */
export const kilos = (bill) => (bill.grams / 1000).toFixed(1);

/** The cost in the main unit, for lists that people read. */
export const major = (bill) => formatMoney(bill.cost, bill.currency);
