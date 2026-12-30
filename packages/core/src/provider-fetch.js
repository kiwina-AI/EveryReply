// The plain fetch handed to the allow-listed provider callers (provider-endpoints.js):
// each purpose checks its destination, and under the test runner only loopback
// or an injected fetch is reached. Website addresses go through fetchPublic.
import { tryUrl } from './scope.js';
import { hostLiteral, isLoopback } from './address-kind.js';
import { PROVIDER_ENDPOINTS } from './provider-endpoints.js';

/** @param {URL} u */
function onThisMachine(u) {
  const lit = hostLiteral(u.hostname);
  return u.hostname === 'localhost' || Boolean(lit && isLoopback(lit));
}

/** The purposes a plain fetch may serve, and how each destination is checked. */
export const PROVIDER_PURPOSES = Object.freeze({
  llm: (u) => u.protocol === 'https:' || u.protocol === 'http:',
  turnstile: (u) => u.href === PROVIDER_ENDPOINTS.turnstile,
  sso: (u) => u.protocol === 'https:',
  // The price list is read over https only: an address that carries a user and password never crosses in the clear.
  // A list served on the machine itself (http://localhost) stays readable.
  'price-list': (u) => u.protocol === 'https:' || (u.protocol === 'http:' && onThisMachine(u)),
  render: (u) => u.protocol === 'https:' && u.hostname === 'api.cloudflare.com'
    && u.pathname.startsWith('/client/v4/accounts/') && u.pathname.endsWith('/browser-rendering/content'),
});

export class ProviderFetchRefused extends Error {
  /** @param {string} reason */
  constructor(reason) {
    super(reason);
    this.name = 'ProviderFetchRefused';
    this.code = 'PROVIDER_FETCH_REFUSED';
  }
}

/**
 * Create the provider fetch. Under the test runner (NODE_TEST_CONTEXT set) a
 * destination that is not loopback is refused unless a fetch was injected.
 * @param {{config:Record<string, any>, fetchImpl?:typeof fetch}} deps
 */
export function createProviderFetch({ config, fetchImpl }) {
  const underTest = Boolean(config.NODE_TEST_CONTEXT);
  const impl = fetchImpl ?? globalThis.fetch;
  /**
   * @param {keyof typeof PROVIDER_PURPOSES} purpose @param {string} url @param {RequestInit} [init]
   */
  return async function providerFetch(purpose, url, init = {}) {
    const check = PROVIDER_PURPOSES[purpose];
    if (!check) throw new ProviderFetchRefused('unknown purpose');
    const u = tryUrl(url);
    if (!u || !check(u)) throw new ProviderFetchRefused('destination not allowed for ' + purpose);
    if (underTest && !fetchImpl) {
      const lit = hostLiteral(u.hostname);
      if (!(u.hostname === 'localhost' || (lit && isLoopback(lit)))) throw new ProviderFetchRefused('network refused under test');
    }
    return impl(u.href, { ...init, redirect: init.redirect ?? 'manual' });
  };
}
