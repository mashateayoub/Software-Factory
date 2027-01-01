/**
 * @typedef {object} Notifier
 * @property {(customerId: string, subject: string, text: string) => void} send
 */
export function assertNotifier(notifier) {
  if (typeof notifier.send !== 'function') throw new TypeError('the notifier has no send()');
  return notifier;
}
