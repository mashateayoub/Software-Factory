import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { BookError } from './errors.js';
import { DEFAULT_CURRENCY } from './money.js';

/** The book is one JSON file: { "version": 1, "invoices": [...] }. A file that does not exist is an empty book. */
export function readBook(file) {
  if (!existsSync(file)) return { version: 1, invoices: [] };
  const book = JSON.parse(readFileSync(file, 'utf8'));
  if (book.version !== 1) throw new BookError(`${file} was made by a newer version`);
  // Books from before there were other currencies.
  for (const invoice of book.invoices) invoice.currency ??= DEFAULT_CURRENCY;
  return book;
}

export function writeBook(file, book) {
  writeFileSync(`${file}.new`, JSON.stringify(book, null, 2) + '\n');
  renameSync(`${file}.new`, file);
}
