// A stand-in OpenID provider for the SSO tests: keys generated at test time, a
// discovery document, a key set and a token endpoint served by an injected fetch.
// Shaped per provider: Microsoft publishes a {tenantid} issuer and often
// sends no email claim; Google publishes a concrete issuer.
import { generateKeyPairSync, createSign, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../../src/server.js';

export const PUBLIC = 'https://er.example.com';
export const IDP = 'https://idp.example.com';
export const TENANT_ID = '11111111-2222-3333-4444-555555555555';

/** One RSA key pair as a JWK with a kid. */
export function rsaPair(kid) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' } };
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** Sign claims as an RS256 JWT; header overrides allow forged shapes. */
export function signJwt(pair, claims, header = {}) {
  const h = b64({ alg: 'RS256', typ: 'JWT', kid: pair.kid, ...header });
  const p = b64(claims);
  const sig = createSign('RSA-SHA256').update(h + '.' + p).sign(pair.privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

export function json(body, status = 200) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** The fake provider: per provider id a discovery URL, a key set and codes. */
export function createIdp() {
  const idp = {
    calls: [], tokenRequests: [], keys: { google: [rsaPair('g1')], microsoft: [rsaPair('m1')] },
    codes: new Map(), override: null,
    discoveryUrl: (id) => `${IDP}/${id}/.well-known/openid-configuration`,
    issuer: (id) => (id === 'google' ? 'https://accounts.google.com' : 'https://login.microsoftonline.com/{tenantid}/v2.0'),
    /** @type {(url:string, init?:any)=>Promise<Response>} */
    fetch: async (url, init = {}) => {
      idp.calls.push(url);
      if (idp.override) {
        const r = await idp.override(url, init);
        if (r) return r;
      }
      const m = /^https:\/\/idp\.example\.com\/(google|microsoft)\/(.+)$/.exec(url);
      if (!m) throw Object.assign(new Error('no route'), { code: 'ENOTFOUND' });
      const [, id, rest] = m;
      if (rest === '.well-known/openid-configuration') {
        return json({ issuer: idp.issuer(id), authorization_endpoint: `${IDP}/${id}/authorize`,
          token_endpoint: `${IDP}/${id}/token`, jwks_uri: `${IDP}/${id}/jwks` });
      }
      if (rest === 'jwks') return json({ keys: idp.keys[id].map((k) => k.jwk) });
      if (rest === 'token') {
        const form = new URLSearchParams(String(init.body));
        idp.tokenRequests.push(Object.fromEntries(form));
        const made = idp.codes.get(form.get('code'));
        if (!made) return json({ error: 'invalid_grant' }, 400);
        return json({ id_token: made, access_token: 'unused' });
      }
      return json({}, 404);
    },
  };
  return idp;
}

/** Ordinary claims for a provider; extra fields override. */
export function claimsFor(id, nonce, extra = {}) {
  const now = Math.floor(Date.now() / 1000);
  const base = id === 'google'
    ? { iss: 'https://accounts.google.com', aud: 'google-client', sub: 'g-sub-1', email: 'owner@example.com' }
    : { iss: `https://login.microsoftonline.com/${TENANT_ID}/v2.0`, aud: 'ms-client', sub: 'm-sub-1', tid: TENANT_ID,
      preferred_username: 'Owner@Example.com' };
  return { ...base, nonce, iat: now, exp: now + 600, ...extra };
}

const cookieOf = (r, name) => {
  const all = [r.headers['set-cookie']].flat().filter(Boolean).map(String);
  const c = all.find((x) => x.startsWith(name + '='));
  return c ? c.split(';')[0] : null;
};
export { cookieOf };

/** Boot a server with both providers configured and the fake provider injected; logs captured. */
export async function bootSso(env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'er-sso-'));
  let printed = '';
  const idp = createIdp();
  const s = await startServer({
    NODE_TEST_CONTEXT: '1', PORT: '0', JSON_STORE_PATH: join(dir, 'store.json'), LOG_LEVEL: 'silent',
    PUBLIC_URL: PUBLIC, RATE_LIMIT_SSO: '0',
    SSO_GOOGLE_CLIENT_ID: 'google-client', SSO_GOOGLE_CLIENT_SECRET: 'google-secret-' + randomBytes(6).toString('hex'),
    SSO_GOOGLE_DISCOVERY: idp.discoveryUrl('google'),
    SSO_MICROSOFT_CLIENT_ID: 'ms-client', SSO_MICROSOFT_CLIENT_SECRET: 'ms-secret-' + randomBytes(6).toString('hex'),
    SSO_MICROSOFT_DISCOVERY: idp.discoveryUrl('microsoft'),
    ...env,
  }, { logger: { warn() {}, info() {}, error() {} }, stderr: (x) => { printed += x; } });
  s.ctx.ssoFetch = idp.fetch;
  const logs = captureLogs(s.app.log);
  const token = /\/setup\?token=([A-Za-z0-9_-]{43})/.exec(printed)?.[1];
  const inject = (o) => s.app.inject(o);
  return {
    s, idp, logs, token, inject,
    close: async () => { await s.close(); await rm(dir, { recursive: true, force: true }); },
    /** Start a flow; returns the start response, the flow cookie and the authorization parameters. */
    async begin(id, query = '', headers = {}) {
      const res = await inject({ url: `/sso/${id}/start${query}`, headers });
      const loc = new URL(String(res.headers.location), PUBLIC);
      return { res, flow: cookieOf(res, 'er_sso'), params: loc.searchParams, loc };
    },
    /** Complete a flow: the provider returns a code minted for these claims. */
    async finish(id, started, claims, o = {}) {
      const code = 'code-' + randomBytes(8).toString('hex');
      const pair = o.pair ?? idp.keys[id][0];
      idp.codes.set(code, o.token ?? signJwt(pair, claims, o.header));
      const state = o.state ?? started.params.get('state');
      const cookie = [started.flow, o.session].filter(Boolean).join('; ');
      const q = o.query ?? `?code=${code}&state=${encodeURIComponent(state)}`;
      return inject({ url: `/sso/${o.path ?? id}/callback${q}`, headers: cookie ? { cookie } : {} });
    },
  };
}

/** Claim the installation through the provider; returns the session cookie. */
export async function signUpThrough(b, id, extra = {}) {
  const st = await b.begin(id, `?mode=signup&token=${b.token}`);
  const res = await b.finish(id, st, claimsFor(id, st.params.get('nonce'), extra));
  if (res.headers.location !== '/?sso=new#site') throw new Error('sign-up failed: ' + res.headers.location);
  return cookieOf(res, 'er_session');
}

/** Lines written by the app's logger and every request logger, parsed. */
function captureLogs(log) {
  const lines = [];
  const sym = Object.getOwnPropertySymbols(log).find((x) => x.description === 'pino.stream');
  if (!sym) throw new Error('logger stream not found');
  log.level = 'info';
  log[sym] = { write: (s) => { for (const l of String(s).split('\n')) if (l) lines.push(JSON.parse(l)); } };
  return {
    lines,
    find: (msg) => lines.filter((l) => l.msg === msg),
    has: (msg, fields = {}) => lines.some((l) => l.msg === msg && Object.entries(fields).every(([k, v]) => l[k] === v)),
  };
}
