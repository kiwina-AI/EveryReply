// Signed, stateless session tokens and every token derived from the session key
// (preview tickets, ask tickets, SSO flow cookie). Each purpose signs under its
// own derived key, so no token can stand in for another.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'er_session';
export const SESSION_LIFETIME_S = 1209600;

/** Derive a purpose key from the session key. An empty key refuses to sign. */
export function purposeKey(sessionKey, purpose) {
  if (!sessionKey || sessionKey.length < 16) throw new Error('session: signing key missing');
  return createHmac('sha256', sessionKey).update('purpose:' + purpose).digest();
}

function mac(key, body) { return createHmac('sha256', key).update(body).digest('base64url'); }

/** @param {Buffer} key @param {object} payload */
export function signToken(key, payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + mac(key, body);
}

/** Returns the payload object, or null for anything invalid. Never throws. */
export function verifyToken(key, token) {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const body = token.slice(0, dot);
  const sig = Buffer.from(token.slice(dot + 1));
  const want = Buffer.from(mac(key, body));
  if (sig.length !== want.length || !timingSafeEqual(sig, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return p && typeof p === 'object' && !Array.isArray(p) ? p : null;
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

/** Session payload: uid, epoch, act (last activity, s), exp (absolute expiry, s). */
export function readSession(key, token, nowS) {
  const p = verifyToken(key, token);
  if (!p || typeof p.uid !== 'string' || !Number.isInteger(p.epoch) || !Number.isInteger(p.exp)) return null;
  if (p.exp <= nowS) return null;
  const act = Number.isInteger(p.act) ? p.act : p.exp - SESSION_LIFETIME_S;
  return { uid: p.uid, epoch: p.epoch, act, exp: p.exp };
}

export function newSession(uid, epoch, nowS) {
  return { uid, epoch, act: nowS, exp: nowS + SESSION_LIFETIME_S };
}

/** Parse a Cookie header; names matched literally, undecodable values absent. */
export function readCookie(header, name) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(eq + 1).trim()); } catch (err) {
      if (err instanceof URIError) return null;
      throw err;
    }
  }
  return null;
}

/** Whether the Cookie header carries a cookie of this name, readable or not. */
export function namesCookie(header, name) {
  return typeof header === 'string' && header.split(';').some((part) => {
    const eq = part.indexOf('=');
    return eq >= 0 && part.slice(0, eq).trim() === name;
  });
}

/** Set-Cookie value for a session; maxAge 0 clears it. */
export function sessionCookie(value, maxAge, secure) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, maxAge)}` + (secure ? '; Secure' : '');
}
