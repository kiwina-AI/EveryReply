// The provider form's key rule, one copy for the console and the server: a
// stored key is kept only for the provider, and for compat the server, it was
// stored for; it is removed only for that same provider; any other side naming
// a provider other than compat needs a key typed.

/**
 * @param {{provider:string, api_key:string, keep_key:boolean, base_url:string}} s the side as sent
 * @param {{key_set:boolean, provider:string, base_url:string}} stored the side as stored
 */
export function keyKept(s, stored) {
  return s.keep_key && stored.key_set && stored.provider === s.provider
    && (s.provider !== 'compat' || stored.base_url === s.base_url);
}

/** Whether the side removes its stored key without a replacement. @param {any} s @param {any} stored */
export function keyRemoved(s, stored) {
  return !s.keep_key && !s.api_key && stored.key_set && stored.provider === s.provider;
}

/** Whether the side is refused for want of a key. @param {any} s @param {any} stored */
export function keyNeeded(s, stored) {
  return s.provider !== 'compat' && !s.api_key && !keyKept(s, stored) && !keyRemoved(s, stored);
}
