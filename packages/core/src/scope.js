// Host scope, canonical catalogue addresses and slugs. Every discovery source
// is filtered by inScope before any request is made on its behalf.

/** Parse an address, or null. @param {string} url @param {string} [base] */
export function tryUrl(url, base) {
  try { return new URL(url, base); } catch { return null; /* not an address */ }
}

/** Hostname lowercased with one leading "www." removed. @param {string} hostname */
export function comparableHost(hostname) {
  const h = String(hostname).toLowerCase();
  return h.startsWith('www.') ? h.slice(4) : h;
}

/**
 * The base host of a site address, or null if it does not parse.
 * @param {string} siteUrl
 */
export function baseHost(siteUrl) {
  const u = tryUrl(siteUrl);
  return u ? comparableHost(u.hostname) : null;
}

/**
 * Whether an address is inside a site's scope: http or https, and its host is
 * the base host or a subdomain of it.
 * @param {string|URL} url @param {string} base the base host
 */
export function inScope(url, base) {
  const u = typeof url === 'string' ? tryUrl(url) : url;
  if (!u || !base) return false;
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const h = comparableHost(u.hostname);
  return h === base || h.endsWith('.' + base);
}

/**
 * Remove a user name and password from an address (never stored, logged or read).
 * @param {string} url
 */
export function stripCredentials(url) {
  const u = tryUrl(url);
  if (!u) return url;
  if (!u.username && !u.password) return u.href;
  u.username = '';
  u.password = '';
  return u.href;
}

/**
 * Canonical catalogue address: fragment removed, the site's own host spelling
 * for its www twin, and http upgraded to https when the site was added over https.
 * @param {string} url @param {string} siteUrl
 */
/**
 * A web address as the product keeps one: http or https only, no fragment, and
 * never a user name or password, whatever the page or sitemap wrote.
 * @param {string} href @param {string} [base] @returns {URL|null}
 */
export function webUrl(href, base) {
  const u = tryUrl(href, base);
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null;
  u.hash = '';
  u.username = '';
  u.password = '';
  return u;
}

/**
 * A link a visitor is offered: the one maker's address with the section of the
 * page it names kept, for a link to #contact opens at the contact section. An
 * empty fragment names no section and is dropped.
 * @param {string} href @param {string} [base] @returns {URL|null}
 */
export function linkUrl(href, base) {
  const u = webUrl(href, base);
  const raw = u && tryUrl(href, base);
  if (u && raw && raw.hash.length > 1) u.hash = raw.hash;
  return u;
}

/** The longest page address kept: the longest an answer can link, and a bound on every request that lists pages. */
const OPAQUE_SCHEME = /^(mailto|tel|sms|callto|javascript|vbscript|data|blob|about|file|urn|news|geo|magnet|whatsapp|skype|intent):/i;

/**
 * Whether typed text names a scheme other than http(s): any scheme followed by
 * //, and the schemes that name no host. A host with a port (localhost:3000)
 * and a user name with a password (user:pw@host) are not schemes.
 * @param {string} s trimmed text
 */
export function otherScheme(s) {
  // Read as an address parser reads it: leading spaces and control characters are not part of the scheme.
  s = String(s).replace(/^[\u0000-\u0020\u007f-\u009f]+/, '');
  return !/^https?:\/\//i.test(s) && (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || OPAQUE_SCHEME.test(s));
}

export const PAGE_URL_MAX = 2048;

export function canonicalUrl(url, siteUrl) {
  const u = webUrl(url);
  const site = tryUrl(siteUrl);
  if (!u) return null;
  if (site && comparableHost(u.hostname) === comparableHost(site.hostname)) {
    if (site.protocol === 'https:' && u.protocol === 'http:') {
      u.protocol = 'https:';
      if (u.port === '443' || u.port === '80') u.port = '';
    }
    u.hostname = site.hostname;
  }
  // Measured as stored: the canonical form can be longer than the address read.
  return u.href.length > PAGE_URL_MAX ? null : u.href;
}

/**
 * The home page of a site: the site address itself when its path is "/",
 * otherwise its origin with "/".
 * @param {string} siteUrl
 */
export function homeUrl(siteUrl) {
  // Made by the one maker: an address of a scheme the product does not serve has no home page.
  const u = webUrl(String(siteUrl ?? ''));
  if (!u) return null;
  // The home page is the site's root: never a path, a query or a fragment.
  return u.origin + '/';
}

/**
 * The slug of a catalogue address: decoded path, separators to single spaces,
 * at most 120 characters; empty or unparseable is "home".
 * @param {string} url
 */
export function slugOf(url) {
  const u = tryUrl(url);
  if (!u) return 'home';
  let path = u.pathname;
  try { path = decodeURIComponent(path); } catch { /* invalid escaping, the path is kept as written */ }
  let start = 0;
  let end = path.length;
  while (start < end && path[start] === '/') start++;
  while (end > start && path[end - 1] === '/') end--;
  const words = path.slice(start, end).replace(/[-_/]+/g, ' ').trim();
  const cut = Array.from(words).slice(0, 120).join('');
  return cut === '' ? 'home' : cut;
}

/** True when the address is the origin's home ("{origin}/" or "{origin}"). @param {string} url */
export function isHome(url) {
  const u = tryUrl(url);
  return Boolean(u) && u.pathname === '/' && u.search === '';
}
