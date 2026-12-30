// Issuing and clearing the session cookie: the only code that sets er_session
// apart from the renewal in the response hook.
import { nowS } from '../util/clock.js';
import { newSession, signToken, sessionCookie, SESSION_LIFETIME_S } from './session.js';
import { secureCookie } from '../http/cookies.js';

export function issueSession(ctx, req, reply, admin) {
  const s = newSession(admin.id, admin.session_epoch, nowS(ctx));
  ctx.activity.renewActivity(s, '0');
  reply.header('Set-Cookie', sessionCookie(signToken(ctx.keys.session, s), SESSION_LIFETIME_S, secureCookie(req, ctx)));
  // A response that carries a session is a credential: no cache keeps one.
  reply.header('Cache-Control', 'no-store');
}

export function clearSession(ctx, req, reply) {
  reply.header('Set-Cookie', sessionCookie('', 0, secureCookie(req, ctx)));
}
