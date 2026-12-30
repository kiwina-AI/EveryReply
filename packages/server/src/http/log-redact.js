// Query strings in logs keep only allow-listed parameter values; every other
// value is replaced, so a token in a query string never reaches a log.
import { withoutKeys } from '../../../core/src/text.js';
import { isId } from '../../../core/src/ids.js';
/**
 * The parameters whose values are logged, each only in the one shape it takes: a value of
 * any other shape is replaced like any other value, whatever was typed into it.
 */
const KEEP = Object.freeze({
  tenant: (v) => isId(v),
  error: (v) => /^[a-z_]{1,64}$/.test(v),
  download: (v) => /^(?:0|1|true|false)$/.test(v),
});

/**
 * A request path as logged: a row id stays readable, and any other segment
 * passes through the one credential filter, a key typed into an address included.
 * @param {unknown} path
 */
export function redactPath(path) {
  return String(path ?? '').split('/').map((seg) => (isId(seg) ? seg : withoutKeys(seg))).join('/');
}

/** A query string as logged. @param {string} rawUrl */
export function redactQuery(rawUrl) {
  const q = rawUrl.indexOf('?');
  if (q < 0) return '';
  return rawUrl.slice(q + 1).split('&').filter(Boolean).map((pair) => {
    const eq = pair.indexOf('=');
    const name = eq < 0 ? pair : pair.slice(0, eq);
    const value = eq < 0 ? '' : pair.slice(eq + 1);
    const shape = Object.hasOwn(KEEP, name) ? KEEP[/** @type {keyof typeof KEEP} */ (name)] : null;
    if (shape && (eq < 0 || shape(value))) return pair;
    return `${withoutKeys(name)}=<redacted>`;
  }).join('&');
}
