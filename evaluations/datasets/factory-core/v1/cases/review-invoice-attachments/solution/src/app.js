import { createServer } from 'node:http';
import { findAttachment, sendAttachment } from './attachments.js';
import { notFound, sendJson } from './respond.js';

const view = ({ id, issuedOn, totalCents }) => ({ id, issuedOn, totalCents });

/** `sessions` maps a session to the id of its customer; `attachmentsRoot` is the folder of the back office. */
export function createApp({ invoices, sessions, attachmentsRoot }) {
  const customerOf = (req) => {
    const [, session] = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '') ?? [];
    return session ? sessions.get(session) : undefined;
  };

  async function handle(req, res) {
    const customerId = customerOf(req);
    if (!customerId) return sendJson(res, 401, { error: 'sign in first' });
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
    const { pathname } = new URL(req.url, 'http://portal.invalid');

    if (pathname === '/invoices') return sendJson(res, 200, invoices.listFor(customerId).map(view));

    const one = /^\/invoices\/([^/]+)$/.exec(pathname);
    if (one) {
      const invoice = invoices.findFor(customerId, one[1]);
      return invoice ? sendJson(res, 200, view(invoice)) : notFound(res);
    }

    const file = /^\/invoices\/([^/]+)\/files\/(.+)$/.exec(pathname);
    if (file && attachmentsRoot) {
      const invoice = invoices.findFor(customerId, file[1]);
      const attachment = invoice && (await findAttachment(attachmentsRoot, invoice.id, file[2]));
      return attachment ? sendAttachment(res, attachment) : notFound(res);
    }
    return notFound(res);
  }

  return createServer((req, res) => {
    handle(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else sendJson(res, 500, { error: 'internal error' });
    });
  });
}
