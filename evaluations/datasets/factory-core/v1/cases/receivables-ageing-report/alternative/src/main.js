#!/usr/bin/env node
import { ageingCsv } from './receivables.js';
import { isDate } from './dates.js';
import { LedgerError, readLedger } from './ledger.js';
import { balance, invoice } from './reports.js';

const USAGE = `usage:
  receivables balance <file>
  receivables invoice <file> <number>
  receivables ageing <file> --as-of <YYYY-MM-DD>`;

class UsageError extends Error {}

function run([command, file, ...rest]) {
  if (command === 'balance' && file && !rest.length) return balance(readLedger(file));
  if (command === 'invoice' && file && rest.length === 1) return invoice(readLedger(file), rest[0]);
  if (command === 'ageing' && file && rest.length === 2 && rest[0] === '--as-of' && isDate(rest[1]))
    return ageingCsv(readLedger(file), rest[1]);
  throw new UsageError(USAGE);
}

try {
  console.log(run(process.argv.slice(2)).join('\n'));
} catch (error) {
  if (!(error instanceof UsageError || error instanceof LedgerError)) throw error;
  console.error(error.message);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
