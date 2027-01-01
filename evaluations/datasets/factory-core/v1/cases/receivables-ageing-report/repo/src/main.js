#!/usr/bin/env node
import { LedgerError, readLedger } from './ledger.js';
import { balance, invoice } from './reports.js';

const USAGE = `usage:
  receivables balance <file>
  receivables invoice <file> <number>`;

class UsageError extends Error {}

function run([command, file, ...rest]) {
  if (command === 'balance' && file && !rest.length) return balance(readLedger(file));
  if (command === 'invoice' && file && rest.length === 1) return invoice(readLedger(file), rest[0]);
  throw new UsageError(USAGE);
}

try {
  console.log(run(process.argv.slice(2)).join('\n'));
} catch (error) {
  if (!(error instanceof UsageError || error instanceof LedgerError)) throw error;
  console.error(error.message);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
