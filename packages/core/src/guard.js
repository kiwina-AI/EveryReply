// The outbound address guard. It judges every hop before a connection
// and hands back the exact addresses the connection may use (DNS pinning).
import { hostLiteral, judgeAddresses, isLinkLocal, isNonPublic } from './address-kind.js';
import { ReadError, READ_CODES } from './read-error.js';
import { TtlMap } from './ttl-map.js';

export const APPROVAL_TTL_MS = 30000;
const APPROVAL_MAX_HOSTS = 500;

/**
 * @typedef {(hostname:string) => Promise<string[]>} Resolve
 * @typedef {(host:string) => ('private'|'public'|undefined|null)} SiteKind
 * @typedef {{consent:'owner'|'none', start?:URL|null}} GuardContext
 */

/** The host and each parent domain of it. @param {string} host */
export function hostAndParents(host) {
  const h = String(host).toLowerCase();
  if (hostLiteral(h)) return [h];
  const labels = h.split('.');
  const out = [];
  for (let i = 0; i < labels.length; i++) out.push(labels.slice(i).join('.'));
  return out.filter(Boolean);
}

/**
 * @param {{resolve:Resolve, siteKind?:SiteKind, classifyUnknown?:(host:string) => Promise<unknown>,
 *   allowPrivateNoConsent?:boolean, now?:() => number}} deps
 *   classifyUnknown: records the kind of an owner's site host that has none yet
 *   (its name did not resolve when the site was added); called at its next read.
 */
export function createGuard({ resolve, siteKind = () => undefined, classifyUnknown, allowPrivateNoConsent = false, now = Date.now }) {
  const approvals = new TtlMap({ maxEntries: APPROVAL_MAX_HOSTS, now });

  /** Every address of a host: the literal itself, or all resolved addresses. */
  async function addressesOf(hostname) {
    const literal = hostLiteral(hostname);
    if (literal) return [literal];
    let list;
    try {
      list = await resolve(hostname);
    } catch (err) {
      const code = err && typeof err.code === 'string' ? err.code : READ_CODES.DNS;
      throw new ReadError(code, { detail: 'name did not resolve', cause: err });
    }
    if (!Array.isArray(list) || list.length === 0) throw new ReadError(READ_CODES.DNS, { detail: 'name did not resolve' });
    return list.map(String);
  }

  /** Whether the starting address of a read is not public (unresolvable counts as public). */
  async function startIsPrivate(start) {
    const fresh = approvals.get(start.hostname);
    let list = fresh;
    if (!list) {
      try { list = await addressesOf(start.hostname); } catch { return false; /* the start no longer resolves, judged public */ }
    }
    return list.some((a) => isNonPublic(a));
  }

  /** Whether a host (or a parent) was recorded private when its site was added. */
  function recordedPrivate(hostname) {
    return hostAndParents(hostname).some((h) => siteKind(h) === 'private');
  }

  /** Whether a host itself was recorded public when its site was added. */
  function recordedPublic(hostname) {
    return siteKind(String(hostname).toLowerCase()) === 'public';
  }

  const refuse = (url) => new ReadError(READ_CODES.PRIVATE_ADDRESS, { url: url.href });

  /**
   * Approve one hop; returns the addresses the connection must use.
   * @param {URL} url @param {GuardContext} ctx
   * @returns {Promise<string[]>}
   */
  async function approve(url, ctx) {
    const literal = hostLiteral(url.hostname);
    if (literal && isLinkLocal(literal)) throw refuse(url);
    const list = await addressesOf(url.hostname);
    const kind = judgeAddresses(list);
    if (kind === 'link-local' || kind === 'unresolved') throw refuse(url);
    if (kind === 'private' && ctx.consent === 'owner' && classifyUnknown) {
      // An owner's site whose name did not resolve when it was added is classified at its next read.
      const site = (ctx.start ?? url).hostname;
      if (hostAndParents(site).every((h) => !siteKind(h))) await classifyUnknown(site);
    }
    if (kind === 'private') {
      // A host recorded public that now answers a private address has been
      // rebound: refused whatever the read started from.
      if (recordedPublic(url.hostname) || (ctx.start && recordedPublic(ctx.start.hostname))) throw refuse(url);
      if (ctx.consent !== 'owner') {
        if (!allowPrivateNoConsent) throw refuse(url);
      } else if (ctx.start && ctx.start.href !== url.href) {
        if (!recordedPrivate(ctx.start.hostname) || !(await startIsPrivate(ctx.start))) throw refuse(url);
      } else if (!recordedPrivate(url.hostname)) {
        throw refuse(url);
      }
    }
    approvals.set(url.hostname, list, APPROVAL_TTL_MS);
    return list;
  }

  /**
   * The connection-time lookup for a host: fresh approved addresses (link-local
   * still refused), or a new resolution refused if any address is not public.
   * @param {string} hostname
   */
  async function connectAddresses(hostname) {
    const fresh = approvals.get(hostname);
    if (fresh) {
      if (fresh.some((a) => isLinkLocal(a))) throw new ReadError(READ_CODES.PRIVATE_ADDRESS);
      return fresh;
    }
    const list = await addressesOf(hostname);
    if (judgeAddresses(list) !== 'public') throw new ReadError(READ_CODES.PRIVATE_ADDRESS);
    return list;
  }

  /**
   * Classify a site's host when it is added: 'private' if any address is not
   * public, 'public' otherwise, null when the name does not resolve.
   * @param {string} hostname
   */
  async function classifyHost(hostname) {
    try {
      const list = await addressesOf(hostname);
      return list.some((a) => isNonPublic(a)) ? 'private' : 'public';
    } catch {
      return null; // the name does not resolve; it is classified at its next read
    }
  }

  return { approve, connectAddresses, classifyHost, approvals };
}
