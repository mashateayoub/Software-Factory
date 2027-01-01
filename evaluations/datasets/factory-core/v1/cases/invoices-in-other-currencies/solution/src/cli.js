import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { BookError } from './errors.js';
import { toCsv } from './export.js';
import { open, paid, total } from './invoice.js';
import { DEFAULT_CURRENCY, formatMoney, parseAmount, parseCurrency } from './money.js';
import { InvoiceBook } from './service.js';

const today = () => new Date().toISOString().slice(0, 10);

function parseLine(text, currency) {
  const [what, quantity, price, ...more] = text.split('|');
  if (price === undefined || more.length) throw new BookError(`a line is text|quantity|price: ${text}`);
  return { text: what, quantity: Number(quantity), unitPrice: parseAmount(price, currency) };
}

function show(i) {
  const money = (units) => formatMoney(units, i.currency);
  return [
    `${i.number} ${i.customer}`,
    `issued ${i.issuedOn}, due ${i.dueOn}`,
    ...i.lines.map((l) => `  ${l.quantity} x ${l.text} at ${money(l.unitPrice)}`),
    `total ${money(total(i))}, paid ${money(paid(i))}, open ${money(open(i))}`,
  ].join('\n');
}

const COMMANDS = {
  add: (book, [number, customer], o) => {
    const currency = parseCurrency(o.currency ?? DEFAULT_CURRENCY);
    const lines = (o.line ?? []).map((l) => parseLine(l, currency));
    return show(book.add({ number, customer, currency, issuedOn: o.issued, dueOn: o.due, lines }));
  },
  show: (book, [number]) => show(book.get(number)),
  pay: (book, [number, amount], o) => show(book.pay(number, amount, o.on ?? today(), o.currency)),
  repeat: (book, [number, next], o) =>
    show(book.repeat(number, { number: next, issuedOn: o.issued, dueOn: o.due })),
  customers: (book) =>
    book
      .customers()
      .map((c) => `${c.customer}: ${formatMoney(c.open, c.currency)}`)
      .join('\n'),
  summary: (book, _, o) =>
    book
      .summary(o.on ?? today())
      .map((s) => `open ${formatMoney(s.open, s.currency)}, overdue ${formatMoney(s.overdue, s.currency)}`)
      .join('\n') || 'nothing open',
  export: (book) => toCsv(book.list()).trimEnd(),
};

export function main(argv, out = console.log, err = console.error) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        issued: { type: 'string' },
        due: { type: 'string' },
        on: { type: 'string' },
        currency: { type: 'string' },
        line: { type: 'string', multiple: true },
      },
    });
    const [file, command, ...rest] = positionals;
    if (!file || !Object.hasOwn(COMMANDS, command ?? '')) throw new BookError('usage: cli.js FILE COMMAND ...');
    const text = COMMANDS[command](new InvoiceBook(file), rest, values);
    if (text) out(text);
    return 0;
  } catch (e) {
    if (!(e instanceof BookError) && !String(e.code).startsWith('ERR_PARSE_ARGS')) throw e;
    err(`error: ${e.message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2));
