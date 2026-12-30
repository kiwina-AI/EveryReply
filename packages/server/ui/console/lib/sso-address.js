// The builder of a single sign-on start address. The mode is always stated:
// the server reads a missing mode as a sign-in, which a Connect is not.
export const SSO_MODES = Object.freeze(['signin', 'link', 'signup']);

/** @param {string} provider @param {'signin'|'link'|'signup'} mode */
export function ssoStart(provider, mode) {
  if (!SSO_MODES.includes(mode)) throw new Error('ssoStart: unknown mode ' + mode);
  return '/sso/' + encodeURIComponent(provider) + '/start?mode=' + mode;
}
