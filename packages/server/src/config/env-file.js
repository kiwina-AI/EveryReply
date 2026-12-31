// The settings file (ENV_FILE) in dotenv format: NAME=value lines, # comments,
// optional "export ", values optionally quoted with ', " or a backtick.
// parseEnvText never throws; writeValues is all or nothing and reads back exact.
import { DEPLOYMENT_OWNED } from '../../../core/src/config-table.js';

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

/** Parse a value after "=": quoted text is taken literally, bare text is trimmed and loses a trailing comment. */
export function parseValue(raw) {
  const v = raw.trim();
  const q = v[0];
  if (q === "'" || q === '"' || q === '`') {
    const end = v.indexOf(q, 1);
    if (end > 0) {
      const inner = v.slice(1, end);
      return q === '"' ? inner.replace(/\\n/g, '\n') : inner;
    }
  }
  const hash = v.search(/\s#/);
  return (hash >= 0 ? v.slice(0, hash) : v).trim();
}

/** @returns {Map<string,string>} last value wins */
export function parseEnvText(text) {
  const out = new Map();
  for (const line of String(text).split(/\r\n|\n|\r/)) {
    if (/^\s*#/.test(line)) continue;
    const m = LINE.exec(line);
    if (!m || FORBIDDEN.has(m[1])) continue;
    out.set(m[1], parseValue(m[2]));
  }
  return out;
}

/** Apply the file over an environment object, except deployment-owned names. */
export function applyEnvFile(env, values) {
  const merged = { ...env };
  for (const [k, v] of values) if (!DEPLOYMENT_OWNED.includes(k) && !FORBIDDEN.has(k)) merged[k] = v;
  return merged;
}

/** How a value is written so it reads back byte-identical, or null when it cannot be. */
export function encodeValue(value) {
  const v = String(value);
  if (/[\r\n]/.test(v)) return null;
  if (v !== '' && !/[\s#'"`$\\]/.test(v)) return v;
  for (const q of ["'", '"', '`']) {
    if (v.includes(q)) continue;
    if (q === '"' && v.includes('\\n')) continue;
    const enc = q + v + q;
    if (parseValue(enc) === v) return enc;
  }
  return null;
}

/**
 * New file text with every name set; null when any value is refused.
 * @param {string} text @param {Record<string,string>} values
 */
export function withValues(text, values) {
  const lines = text === '' ? [] : text.split('\n');
  const trailingNewline = text === '' || text.endsWith('\n');
  if (trailingNewline && lines.length) lines.pop();
  for (const [name, value] of Object.entries(values)) {
    if (!NAME.test(name) || FORBIDDEN.has(name)) return null;
    const enc = encodeValue(value);
    if (enc === null) return null;
    const line = `${name}=${enc}`;
    const own = (l) => { const m = LINE.exec(l); return m && m[1] === name && !/^\s*#/.test(l); };
    const idx = lines.map((l, i) => (own(l) ? i : -1)).filter((i) => i >= 0);
    if (idx.length) {
      lines[idx[0]] = line;
      for (const i of idx.slice(1).reverse()) lines.splice(i, 1);
      continue;
    }
    const ph = lines.findIndex((l) => new RegExp(`^#\\s*${name}=\\s*$`).test(l));
    if (ph >= 0) lines[ph] = line;
    else lines.push(line);
  }
  return lines.length ? lines.join('\n') + '\n' : '';
}
