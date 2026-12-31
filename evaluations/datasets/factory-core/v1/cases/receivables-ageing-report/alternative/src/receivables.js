import { daysBetween } from './dates.js';

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const add = (a, b) => a.map((x, i) => x + b[i]);

/** Not due, 1-30, 31-60, over 60 days late. */
const slot = (late) => Math.min(3, Math.max(0, Math.ceil(late / 30)));

class Account {
  constructor(customer) {
    this.customer = customer;
    this.invoices = [];
    this.received = [];
  }

  /** [not due, 1-30, 31-60, over 60, credit, total] in cents. */
  amounts(asOf) {
    const own = new Map(this.invoices.map((i) => [i.number, 0]));
    let pool = 0;
    for (const { invoice, cents } of this.received) {
      if (own.has(invoice)) own.set(invoice, own.get(invoice) + cents);
      else pool += cents;
    }
    for (const { number, cents } of this.invoices) pool += Math.max(0, own.get(number) - cents);
    const out = [0, 0, 0, 0, 0, 0];
    for (const { number, cents, due } of this.invoices.sort((a, b) => compare(a.due, b.due))) {
      const open = Math.max(0, cents - own.get(number));
      const rest = Math.max(0, open - pool);
      pool -= open - rest;
      out[slot(daysBetween(due, asOf))] += rest;
      out[5] += rest;
    }
    out[4] = pool;
    out[5] -= pool;
    return out;
  }
}

const plain = (cents) => {
  const digits = String(Math.abs(cents)).padStart(3, '0');
  return `${cents < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
};
const line = (name, amounts) =>
  [/[\r\n",]/.test(name) ? JSON.stringify(name).replaceAll('\\"', '""').replaceAll('\\n', '\n') : name]
    .concat(amounts.map(plain))
    .join(',');

export function ageingCsv(entries, asOf) {
  const accounts = new Map();
  for (const entry of entries) {
    if (entry.date > asOf) continue;
    if (!accounts.has(entry.customer)) accounts.set(entry.customer, new Account(entry.customer));
    const account = accounts.get(entry.customer);
    (entry.type === 'invoice' ? account.invoices : account.received).push(entry);
  }
  let sum = [0, 0, 0, 0, 0, 0];
  const lines = [];
  for (const account of [...accounts.values()].sort((a, b) => compare(a.customer, b.customer))) {
    const amounts = account.amounts(asOf);
    if (amounts.every((a) => a === 0)) continue;
    lines.push(line(account.customer, amounts));
    sum = add(sum, amounts);
  }
  return ['customer,not due,1-30,31-60,over 60,credit,total', ...lines, line('TOTAL', sum)];
}
