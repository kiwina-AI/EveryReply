// The error type of the model adapter. Its message is redacted when the
// error is built: no raw provider text exists after construction, and the
// cause chain is never kept. Outage and failure kind are decided here only.
import { withoutKeys } from './text.js';
import { cutText } from './cut.js';

export const LLM_CODES = Object.freeze({
  CONFIG: 'llm_config',
  UNAVAILABLE: 'llm_unavailable',
  REFUSAL: 'refusal',
  QUOTA: 'quota_exceeded',
  NOT_JSON: 'llm_not_json',
});

export class LlmError extends Error {
  /**
   * @param {string} message any text; redacted here
   * @param {{code?:string, status?:number|null, outage?:boolean, role?:string,
   *   provider?:string, primary?:LlmError|null, reason?:string}} [info]
   */
  constructor(message, info = {}) {
    super(cutText(withoutKeys(message), 600));
    this.name = 'LlmError';
    this.code = info.code ?? LLM_CODES.UNAVAILABLE;
    this.status = Number.isInteger(info.status) ? info.status : null;
    this.outage = info.outage ?? isOutageStatus(this.status);
    this.role = info.role ?? 'primary';
    this.provider = info.provider ?? null;
    this.primary = info.primary ?? null;
    this.reason = info.reason ? withoutKeys(info.reason) : null;
  }
}

/**
 * Outage (failover): 401, 403, 408, 429, 5xx, or no status at all. A malformed
 * or empty reply has no status and is an outage.
 * @param {number|null} status
 */
export function isOutageStatus(status) {
  if (status === null || status === undefined) return true;
  return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
}

/**
 * Failure kind for the console: key, limit, unreachable or other.
 * @param {LlmError|null|undefined} err
 */
export function failureKind(err) {
  if (!err) return null;
  if (err.code === LLM_CODES.CONFIG || err.code === LLM_CODES.REFUSAL) return 'other';
  const s = err.status;
  if (s === 401 || s === 403) return 'key';
  if (s === 429) return 'limit';
  if (s === null || s === 408 || s >= 500) return 'unreachable';
  return 'other';
}

/**
 * Wrap anything thrown during a provider call as an LlmError without keeping
 * the original object (its message may carry a key).
 * @param {unknown} err @param {string} provider @param {string} role
 */
export function asLlmError(err, provider, role) {
  if (err instanceof LlmError) {
    if (err.provider === null) err.provider = provider;
    err.role = role;
    return err;
  }
  const e = /** @type {any} */ (err);
  const timeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
  const text = timeout ? 'timeout' : (e && typeof e.message === 'string' ? e.message : 'network failure');
  return new LlmError(`${provider}: ${text}`, { status: null, outage: true, provider, role });
}
