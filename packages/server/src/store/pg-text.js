// Postgres text and jsonb cannot hold the character U+0000. Every value the
// store sends passes through pgParams: the character is removed from plain
// strings, and its escape from the JSON the store writes for a jsonb column, so
// any text a page, a visitor or a model supplies is stored as the file store
// keeps it, less that one character.

/** JSON text the store writes into a jsonb column: the only text read as JSON. */
class JsonText {
  /** @param {string} text */
  constructor(text) { this.text = text; }
}

/** A value for a jsonb column. @param {unknown} v */
export function jsonParam(v) { return new JsonText(JSON.stringify(v)); }

/** @param {unknown} v */
function clean(v) {
  // JSON the store wrote loses the escape of the character; any other text loses
  // the character itself and keeps every six-character run that only looks like one.
  if (v instanceof JsonText) return withoutEscapedNul(v.text);
  if (typeof v !== 'string') return v;
  return v.includes('\u0000') ? v.replace(/\u0000/g, '') : v;
}

/**
 * JSON text less every escaped U+0000, in one pass: a backslash always opens an
 * escape of the character after it, so the pairs are read in order.
 * @param {string} s
 */
function withoutEscapedNul(s) {
  let out = '';
  let last = 0;
  for (let i = 0; i < s.length;) {
    if (s.charCodeAt(i) !== 92) { i += 1; continue; }
    if (s.startsWith('u0000', i + 1)) { out += s.slice(last, i); i += 6; last = i; } else i += 2;
  }
  return out + s.slice(last);
}

/** @param {unknown[]|undefined} params */
export function pgParams(params) {
  return Array.isArray(params) ? params.map(clean) : params;
}
