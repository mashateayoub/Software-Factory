const slashed = (site) => (site.endsWith('/') ? site : `${site}/`);

/**
 * Where to send somebody after they signed in. `next` is what the link asks for: a path on our site, or an
 * address on one of the trusted sites. For anything else the answer is the home page.
 */
export function returnAddress(next, { siteUrl, trustedSites }) {
  if (!next || !URL.canParse(next, siteUrl)) return '/home';
  const { href } = new URL(next, siteUrl);
  return [siteUrl, ...trustedSites].some((site) => href.startsWith(slashed(new URL(site).href))) ? href : '/home';
}
