// The error type every outbound read fails with. The code names the cause;
// the operator's sentence is chosen from it in read-failure.js, never here.

/** Codes raised by the reader itself (network codes from the transport pass through). */
export const READ_CODES = Object.freeze({
  PRIVATE_ADDRESS: 'PRIVATE_ADDRESS',
  DNS: 'ENOTFOUND',
  TIMEOUT: 'ETIMEDOUT',
  TOO_MANY_REDIRECTS: 'ETOOMANYREDIRECTS',
  REDIRECT_LEFT_WEB: 'REDIRECT_LEFT_WEB',
  BAD_URL: 'BAD_URL',
  OUT_OF_SCOPE: 'OUT_OF_SCOPE',
  TOO_LARGE: 'TOO_LARGE',
  CORRUPT_BODY: 'CORRUPT_BODY',
  UNSUPPORTED_ENCODING: 'UNSUPPORTED_ENCODING',
  HTTP_STATUS: 'HTTP_STATUS',
  EMPTY_BODY: 'EMPTY_BODY',
  ROBOTS_DISALLOWED: 'ROBOTS_DISALLOWED',
  ROBOTS_UNREACHABLE: 'ROBOTS_UNREACHABLE',
  CRAWL_DELAY: 'CRAWL_DELAY',
  CRAWL_DELAY_WAIT: 'CRAWL_DELAY_WAIT',
  NETWORK_REFUSED_UNDER_TEST: 'NETWORK_REFUSED_UNDER_TEST',
});

/** Every code a failed name lookup is reported with, whichever resolver answered. */
export const DNS_FAILURE_CODES = Object.freeze(new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EAI_NODATA']));

export class ReadError extends Error {
  /**
   * @param {string} code
   * @param {{status?:number, statusText?:string, url?:string, detail?:string,
   *   blocked?:boolean, empty?:boolean, seconds?:number, limit?:number, cause?:unknown}} [info]
   */
  constructor(code, info = {}) {
    super(info.detail || code);
    this.name = 'ReadError';
    this.code = code;
    this.status = info.status ?? null;
    this.statusText = info.statusText ?? '';
    this.url = info.url ?? null;
    this.blocked = Boolean(info.blocked);
    this.empty = Boolean(info.empty);
    this.seconds = info.seconds ?? null;
    this.limit = info.limit ?? null;
    if (info.cause !== undefined) this.cause = info.cause;
  }
}

/**
 * The code of any thrown value: a ReadError's code, a Node system error's code,
 * or 'UNKNOWN'. Abort caused by the reader's own timer is reported as ETIMEDOUT.
 * @param {unknown} err
 */
export function codeOf(err) {
  if (err && typeof err === 'object') {
    const e = /** @type {any} */ (err);
    if (typeof e.code === 'string' && e.code) return e.code;
    if (e.cause && typeof e.cause.code === 'string') return e.cause.code;
    if (e.name === 'TimeoutError') return READ_CODES.TIMEOUT;
  }
  return 'UNKNOWN';
}
