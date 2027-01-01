/**
 * Where to send somebody after they signed in. `next` is what the link asks for: a path on our site, or an
 * address on one of the trusted sites. For anything else the answer is the home page.
 */
export function returnAddress(next, { siteUrl, trustedSites }) {
  const home = '/home';
  if (!next) return home;

  let address;
  try {
    address = new URL(next, siteUrl);
  } catch {
    return home;
  }
  const allowed = [new URL(siteUrl).origin, ...trustedSites];
  return allowed.some((site) => address.href.startsWith(site)) ? address.href : home;
}
