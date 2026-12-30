// The secure-cookie rule, shared by the session cookie, its clearing header and
// the SSO flow cookie: the operator's setting, else the connection decides.
import { requestHost, requestProtocol, hostOf } from './client.js';

export function secureCookie(req, ctx) {
  const setting = ctx.config.COOKIE_SECURE;
  if (setting === '1') return true;
  if (setting === '0') return false;
  const pub = ctx.publicOrigin();
  if (pub && pub.startsWith('https:')) {
    try {
      if (new URL(pub).host.toLowerCase() === hostOf(requestHost(req))) return true;
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
    }
  }
  return requestProtocol(req) === 'https';
}
