import { returnAddress } from './return-address.js';

const text = (status, body) => ({ status, headers: { 'content-type': 'text/plain; charset=utf-8' }, body });

/** `trustedSites` are other sites of ours that a sign-in link may lead to, such as https://shop.example.com. */
export function createApp({ store, mailer, log, siteUrl, trustedSites = [] }) {
  async function signIn({ body }) {
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (await store.isMember(email)) {
      const link = new URL('/enter', siteUrl);
      link.searchParams.set('token', await store.createLink(email));
      if (typeof body.next === 'string' && body.next !== '') link.searchParams.set('next', body.next);
      await mailer.send({ to: email, link: link.href });
      log.info('sign-in link sent', {});
    }
    return text(202, 'If you are a member, we have sent you a link.');
  }

  async function enter({ query }) {
    let sessionId;
    try {
      sessionId = await store.exchange(query.get('token') ?? '');
    } catch (error) {
      log.error('sign-in failed', { path: '/enter', error: error.message });
      return text(503, 'We cannot sign you in right now. Please open the link again in a few minutes.');
    }
    if (!sessionId) return text(410, 'This link does not work any more. Please ask for a new one.');
    return {
      status: 303,
      headers: {
        location: returnAddress(query.get('next'), { siteUrl, trustedSites }),
        'set-cookie': `session=${sessionId}; Path=/; HttpOnly; Secure; SameSite=Lax`,
        'cache-control': 'no-store',
      },
      body: '',
    };
  }

  const routes = { 'POST /sign-in': signIn, 'GET /enter': enter };

  return async function app(req) {
    const [path, search = ''] = req.url.split(/\?(.*)/s);
    const route = routes[`${req.method} ${path}`];
    return route ? route({ ...req, query: new URLSearchParams(search) }) : text(404, 'Not found');
  };
}
