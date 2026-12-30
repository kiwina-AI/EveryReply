// The cause of a Turnstile challenge that failed, named from the code the
// browser reported: one sentence per cause, for the console and the server.
// The codes are Cloudflare's client-side error codes
// (developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/error-codes/).

/** Codes that name a site key Cloudflare does not accept: invalid (400020), for another region (400021) or disabled (400070). */
const SITE_KEY_REFUSED = ['400020', '400021', '400070'];

/**
 * The strings key suffix naming the cause of a fault code.
 * @param {unknown} code @returns {string}
 */
export function faultCause(code) {
  const c = String(code ?? '');
  if (/^1101\d\d$/.test(c) || SITE_KEY_REFUSED.includes(c)) return '1101xx';
  if (['110200', '110500', '110510', '200100'].includes(c)) return c;
  if (/^1106\d\d$/.test(c) || c === 'timeout') return 'timeout';
  if (/^(300|600)\d*$/.test(c)) return '300-600';
  if (/^(400|120)\d*$/.test(c)) return '400-120';
  return 'other';
}

/**
 * The sentence for a recorded fault.
 * @param {{code: string, host?: string}} fault
 * @param {(key: string, vars?: Record<string, string>) => string} t
 */
export function faultSentence(fault, t) {
  const code = String(fault.code || '');
  const host = fault.host || '';
  if (code === 'unavailable') return t('console.chat-security.fault.unavailable');
  if (code === '110200') return t('console.chat-security.fault.110200-whole', { host: host || t('console.chat-security.fault.110200-whole.host-fallback') });
  const reason = t('console.chat-security.fault.named.' + faultCause(code));
  return host ? t('console.chat-security.fault.sentence-host', { reason, code, host }) : t('console.chat-security.fault.sentence', { reason, code });
}

