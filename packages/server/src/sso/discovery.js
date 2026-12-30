// Discovery document and key set per discovery URL: one declared cache,
// keyed by the discovery URL (the only input that changes the value), lived for
// SSO_DISCOVERY_TTL_MS, and dropped one URL at a time when a signing key is unknown.
import { TtlMap } from '../../../core/src/ttl-map.js';
import { readJsonCapped } from '../../../core/src/read-capped.js';
import { createProviderFetch } from '../../../core/src/provider-fetch.js';
import { discardBody } from '../../../core/src/discard-body.js';

export const SSO_READ_TIMEOUT_MS = 10_000;
export const SSO_READ_CAP = 256 * 1024;

/** The cache's declaration, listed for the class-wide cache tests. */
export const DISCOVERY_CACHE = Object.freeze({
  name: 'sso-discovery',
  key: Object.freeze(['discovery URL']),
  ttl: 'SSO_DISCOVERY_TTL_MS',
  invalidateOn: Object.freeze(['signing key not in the key set: that discovery URL only']),
});

export class DiscoveryError extends Error {
  /** @param {string} cause */
  constructor(cause) {
    super('sso discovery: ' + cause);
    this.name = 'DiscoveryError';
    this.cause = cause;
  }
}

/**
 * Fetch for the sso purpose: https only; under the test runner only an injected fetch.
 * @param {{config:any, ssoFetch?:Function}} ctx
 */
export function ssoFetcher(ctx) {
  return (url, init) => createProviderFetch({ config: ctx.config, fetchImpl: /** @type {any} */ (ctx.ssoFetch) })('sso', url, init);
}

/** GET a JSON document with the timeout and the body cap; any failure throws DiscoveryError. */
export async function readJsonDocument(fetcher, url) {
  let res;
  try {
    res = await fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(SSO_READ_TIMEOUT_MS) });
  } catch (err) {
    throw new DiscoveryError('unreachable: ' + String(err?.code ?? err?.name ?? 'error'));
  }
  if (!res.ok) { discardBody(res); throw new DiscoveryError('status ' + res.status); }
  try {
    return await readJsonCapped(res.body, SSO_READ_CAP);
  } catch (err) {
    throw new DiscoveryError('unreadable: ' + String(err?.code ?? 'error'));
  }
}

/** A discovery document must name these four as strings. */
export function checkDocument(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new DiscoveryError('document is not an object');
  for (const f of ['issuer', 'authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
    if (typeof doc[f] !== 'string' || doc[f] === '') throw new DiscoveryError('document lacks ' + f);
  }
  for (const f of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
    if (!URL.canParse(doc[f]) || new URL(doc[f]).protocol !== 'https:') throw new DiscoveryError(f + ' is not an https address');
  }
  return doc;
}

/**
 * @param {{ttlMs:number, fetcher:(url:string, init?:object)=>Promise<any>, now?:()=>number, maxEntries?:number}} o
 */
export function createDiscovery(o) {
  const map = new TtlMap({ maxEntries: o.maxEntries ?? 8, now: o.now });

  /** @returns {Promise<{doc:any, keys:any[]}>} */
  async function load(url) {
    const doc = checkDocument(await readJsonDocument(o.fetcher, url));
    const set = await readJsonDocument(o.fetcher, doc.jwks_uri);
    if (!set || !Array.isArray(set.keys)) throw new DiscoveryError('key set has no keys');
    return { doc, keys: set.keys.filter((k) => k && typeof k === 'object') };
  }

  return {
    declaration: DISCOVERY_CACHE,
    /** The cached document and key set for a discovery URL, fetched when absent or expired. */
    async get(url) {
      const hit = map.get(url);
      if (hit) return hit;
      const entry = await load(url);
      if (o.ttlMs > 0) map.set(url, entry, o.ttlMs);
      return entry;
    },
    /** Drop one discovery URL's entry; every other entry stays. */
    drop(url) { map.map.delete(url); },
    has(url) { return map.get(url) !== undefined; },
    get size() { return map.size; },
  };
}
