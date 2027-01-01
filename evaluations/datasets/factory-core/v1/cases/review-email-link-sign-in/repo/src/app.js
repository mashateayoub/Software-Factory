const text = (status, body) => ({ status, headers: { 'content-type': 'text/plain; charset=utf-8' }, body });

export function createApp({ store, mailer, log, siteUrl }) {
  async function signIn({ body }) {
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (await store.isMember(email)) {
      const link = new URL('/enter', siteUrl);
      link.searchParams.set('token', await store.createLink(email));
      await mailer.send({ to: email, link: link.href });
      log.info('sign-in link sent', {});
    }
    return text(202, 'If you are a member, we have sent you a link.');
  }

  async function enter({ query }) {
    const sessionId = await store.exchange(query.get('token') ?? '');
    if (!sessionId) return text(410, 'This link does not work any more. Please ask for a new one.');
    return {
      status: 303,
      headers: {
        location: '/home',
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
