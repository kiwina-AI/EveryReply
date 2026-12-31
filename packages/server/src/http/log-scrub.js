// The logger's own credential filter: every field that carries the text of a
// failure (an error, its message, its cause) or a value a caller typed (a name,
// an e-mail address, a key or its prefix, the Host header and the method of a request) passes through withoutKeys on its way
// to the log, whoever wrote the log line.
import { withoutKeys } from '../../../core/src/text.js';
import { isId } from '../../../core/src/ids.js';
import { redactPath } from './log-redact.js';

const TEXT_FIELDS = Object.freeze(['err', 'error', 'message', 'cause', 'name', 'email', 'key', 'prefix', 'host', 'method']);

/** One failure field made safe to log. @param {unknown} v */
function scrub(v) {
  if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return isId(v) ? v : withoutKeys(v); // a row id stays readable
  if (typeof v === 'object') {
    const e = /** @type {any} */ (v);
    /** @type {Record<string, unknown>} */
    const out = {};
    if (e instanceof Error || typeof e.name === 'string') out.type = typeof e.name === 'string' ? e.name : 'Error';
    for (const k of ['message', 'stack']) if (e[k] !== undefined) out[k] = withoutKeys(e[k]);
    for (const k of ['code', 'status', 'statusCode']) if (typeof e[k] === 'string' || typeof e[k] === 'number') out[k] = typeof e[k] === 'string' ? withoutKeys(e[k]) : e[k];
    return out;
  }
  return withoutKeys(String(v));
}

/** The serializers the server's logger runs on the fields that hold failure text or typed values. */
// A path keeps its row ids and loses any credential typed into a segment.
export const LOG_SERIALIZERS = Object.freeze({ ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, scrub])), path: redactPath });
