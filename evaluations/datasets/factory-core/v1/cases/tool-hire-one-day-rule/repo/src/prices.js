const DAYS_PER_WEEK_CHARGED = 5;

/** Price of one item in cents. A full week costs five days; a part of a week never costs more. */
export function itemPrice(item, days) {
  const weeks = Math.floor(days / 7);
  const rest = Math.min(days % 7, DAYS_PER_WEEK_CHARGED);
  return item.dayRate * (weeks * DAYS_PER_WEEK_CHARGED + rest);
}

export const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
