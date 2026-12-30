// The SSO flow cookie (er_sso), signed under its own purpose key, the PKCE and
// state values of one flow, and the failure address the console reads.
import { randomBytes, createHash } from 'node:crypto';
import { signToken, verifyToken, purposeKey, readCookie } from '../auth/session.js';
import { secureCookie } from '../http/cookies.js';

export const FLOW_COOKIE = 'er_sso';
export const FLOW_LIFETIME_S = 600;
export const MODES = Object.freeze(['signin', 'link', 'signup']);

/** @typedef {{p:string, v:string, n:string, s:string, m:'signin'|'link'|'signup', a?:string, k?:string, exp:number}} Flow */

/** mode=link and mode=signup; anything else is a sign-in. */
export function modeOf(raw) { return raw === 'link' || raw === 'signup' ? raw : 'signin'; }

/** Fresh PKCE verifier and S256 challenge, state and nonce. */
export function newSecrets() {
  const verifier = randomBytes(32).toString('base64url');
  return {
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    state: randomBytes(32).toString('base64url'),
    nonce: randomBytes(32).toString('base64url'),
  };
}

const keyOf = (ctx) => purposeKey(ctx.keys.session, 'sso-flow');

/** Set-Cookie value for the flow; maxAge 0 clears it. */
export function flowCookie(value, maxAge, secure) {
  return `${FLOW_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` + (secure ? '; Secure' : '');
}

/** @param {any} ctx @param {any} req @param {any} reply @param {Omit<Flow,'exp'>} flow @param {number} nowS */
export function setFlow(ctx, req, reply, flow, nowS) {
  const token = signToken(keyOf(ctx), { ...flow, exp: nowS + FLOW_LIFETIME_S });
  reply.header('Set-Cookie', flowCookie(token, FLOW_LIFETIME_S, secureCookie(req, ctx)));
}

export function clearFlow(ctx, req, reply) {
  reply.header('Set-Cookie', flowCookie('', 0, secureCookie(req, ctx)));
}

const filled = (v) => typeof v === 'string' && v !== '';

/**
 * The flow carried by the request, or null when absent, forged, incomplete or expired.
 * @returns {Flow|null}
 */
export function readFlow(ctx, req, nowS) {
  const raw = readCookie(req.headers.cookie, FLOW_COOKIE);
  if (!raw) return null;
  const f = verifyToken(keyOf(ctx), raw);
  if (!f || !filled(f.p) || !filled(f.v) || !filled(f.n) || !filled(f.s)) return null;
  if (!MODES.includes(f.m)) return null;
  if (f.m === 'signup' && !filled(f.k)) return null;
  if (!Number.isInteger(f.exp) || f.exp <= nowS) return null;
  return /** @type {Flow} */ (f);
}

/** Where a refusal lands: the Account screen for link mode, else the console front. */
export function failureAddress(code, mode) {
  return `/?sso_error=${encodeURIComponent(code)}` + (mode === 'link' ? '#password' : '#site');
}

export const SUCCESS = Object.freeze({ signin: '/#site', link: '/?sso=linked#password', signup: '/?sso=new#site' });
