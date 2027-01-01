import { appendFile } from 'node:fs/promises';
import { quoteText } from '../app/quote.js';
import { assertNotifier } from '../app/ports/notifier.js';

/** Mails wait in a file until the mail job picks them up. */
export function mailOutbox(path) {
  const pending = [];
  const send = (customerId, subject, text) => {
    pending.push(appendFile(path, JSON.stringify({ customerId, subject, text }) + '\n'));
  };
  return assertNotifier({
    send,
    sendQuote: (customerId, tool, q) => send(customerId, `Your quote for ${tool.name}`, quoteText(tool, q)),
    flushed: () => Promise.all(pending),
  });
}
