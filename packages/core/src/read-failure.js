// The operator-facing sentence for a failed read, chosen in a fixed order
// of precedence. Words come only from the string table.
import { t } from './strings.js';
import { codeOf, READ_CODES } from './read-error.js';
import { tryUrl } from './scope.js';
import { cutText } from './cut.js';

const REFUSING = new Set([401, 403, 405, 406, 451]);
const TLS_PREFIXES = ['CERT_', 'DEPTH_ZERO', 'UNABLE_TO_', 'SELF_SIGNED', 'ERR_TLS'];
const DETAIL_MAX = 300;

/** The cause phrase used inside the generic sentence. @param {any} err */
export function causeOf(err) {
  const code = codeOf(err);
  switch (code) {
    case READ_CODES.PRIVATE_ADDRESS: return t('api.fetch-failure.cause.not-public');
    case READ_CODES.REDIRECT_LEFT_WEB: return t('api.fetch-failure.cause.redirect-left-web');
    case READ_CODES.TOO_MANY_REDIRECTS: return t('api.fetch-failure.cause.too-many-redirects');
    case READ_CODES.TOO_LARGE: return t('api.fetch-failure.cause.too-large');
    case READ_CODES.ROBOTS_DISALLOWED: return t('api.fetch-failure.cause.robots-disallowed');
    case READ_CODES.ROBOTS_UNREACHABLE: return t('api.fetch-failure.cause.robots-unreadable');
    case READ_CODES.CRAWL_DELAY: return t('api.fetch-failure.cause.robots-crawl-delay', { seconds: err.seconds ?? '' });
    case READ_CODES.CRAWL_DELAY_WAIT:
      return t('api.fetch-failure.cause.robots-crawl-delay-wait', { seconds: err.seconds ?? '', limit: err.limit ?? '' });
    case READ_CODES.EMPTY_BODY: return t('api.fetch-failure.cause.empty', { status: err.status ?? '' });
    case READ_CODES.HTTP_STATUS: return t('api.fetch-failure.cause.http', { status: err.status, statusText: err.statusText ?? '' }).trim();
    default: return cutText(String(err?.message ?? code), DETAIL_MAX);
  }
}

/**
 * The sentence an operator sees for a failed read of `url`.
 * @param {any} err @param {string} url the address that was read (the site address on a learn)
 */
export function failureSentence(err, url) {
  const host = tryUrl(url)?.hostname ?? String(url);
  const code = codeOf(err);
  const status = err?.status ?? null;
  if (err?.blocked && status) return t('api.fetch-failure.bot-protection', { host, status });
  if (code === READ_CODES.EMPTY_BODY) return t('api.fetch-failure.empty-body', { host, status: status ?? '' });
  if (code === READ_CODES.ROBOTS_DISALLOWED) return t('api.fetch-failure.robots-disallowed', { host });
  if (code === READ_CODES.ROBOTS_UNREACHABLE) return t('api.fetch-failure.robots-unreachable', { host });
  if (code === READ_CODES.CRAWL_DELAY) return t('api.fetch-failure.robots-crawl-delay', { host });
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NONAME') return t('api.fetch-failure.dns', { host });
  if (code === 'ECONNREFUSED') return t('api.fetch-failure.connection-refused', { host });
  if (code === 'ECONNRESET') return t('api.fetch-failure.connection-reset', { host });
  if (TLS_PREFIXES.some((p) => code.startsWith(p))) return t('api.fetch-failure.certificate', { host, code });
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return t('api.fetch-failure.timeout', { host });
  if (code === READ_CODES.HTTP_STATUS && status) {
    if (status === 429) return t('api.fetch-failure.too-many-requests', { host });
    if (REFUSING.has(status)) return t('api.fetch-failure.refused', { host, status });
    const hint = t(status >= 500 ? 'api.fetch-failure.http-status.hint-server' : 'api.fetch-failure.http-status.hint-client');
    return t('api.fetch-failure.http-status', { host, status, hint });
  }
  return t('api.fetch-failure.generic', { url, cause: causeOf(err) });
}
