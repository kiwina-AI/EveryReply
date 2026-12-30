// landingScreen(url, session): the one place a navigation target is resolved
// from the address and the session, for every entry path.
export const SCREENS = ['site', 'settings', 'install', 'demo', 'appearance', 'hours', 'pages', 'knowledge',
  'answers', 'chats', 'provider', 'limits', 'security', 'keys', 'password', 'system'];
export const SITE_SCREENS = ['site', 'settings', 'install', 'demo', 'appearance', 'hours', 'pages', 'knowledge', 'answers', 'chats'];
const ALIASES = { setup: 'site', overview: 'site', embed: 'install' };

/**
 * @param {URL} url
 * @param {{signedIn: boolean}} session
 * @returns {{screen: string, signin: boolean, carried: {idle: boolean, sso: string|null, ssoDone: string|null}}}
 */
export function landingScreen(url, session) {
  let raw = url.hash.replace(/^#/, '');
  try { raw = decodeURIComponent(raw); } catch (err) { raw = ''; /* a malformed escape (#%) names no screen; the default screen opens */ }
  const name = ALIASES[raw] || raw;
  const screen = SCREENS.includes(name) ? name : 'site';
  const idle = url.searchParams.get('signed_out') === 'idle';
  const sso = url.searchParams.get('sso_error');
  const ssoDone = url.searchParams.get('sso');
  return { screen, signin: !session.signedIn, carried: { idle, sso, ssoDone } };
}

/** The parameters the console reads once on load and then removes from the address. */
export const CARRIED_PARAMS = Object.freeze(['signed_out', 'sso_error', 'sso']);

/** Whether the address carries any parameter read once on load. */
export function carriesParams(url) { return CARRIED_PARAMS.some((n) => url.searchParams.has(n)); }

/** The address with the carried sign-in parameters removed, fragment kept. */
export function strippedAddress(url) {
  const u = new URL(url.href);
  for (const n of CARRIED_PARAMS) u.searchParams.delete(n);
  return u.pathname + u.search + u.hash;
}
