// The reader of environment settings. Absent, blank and unreadable
// values give the default and a warning naming the variable, never its value;
// only an explicit "0" turns off a setting declared zeroOff.
import { SETTINGS } from './config-table.js';

const BY_NAME = new Map(SETTINGS.map((s) => [s.name, s]));
/** Settings an optional package declares at boot, read like every other setting. */
const EXTRA = [];

/** Declare an overlay's settings before readConfig runs. */
export function declareSettings(list) {
  for (const s of list) if (!BY_NAME.has(s.name)) { BY_NAME.set(s.name, s); EXTRA.push(s); }
}
const INT = /^[+]?\d+$/;
const DEC = /^[+]?(\d+(\.\d*)?|\.\d+)$/;
const TRUE_WORDS = new Set(['1', 'true', 'yes', 'on']);
const FALSE_WORDS = new Set(['0', 'false', 'no', 'off']);
const AI_NAMES = /^(LLM_|CF_ACCOUNT_ID$|CF_API_TOKEN$|CF_BROWSER_|LLM_FALLBACK_)/;

/** @param {string} name */
export function settingOf(name) {
  const s = BY_NAME.get(name);
  if (!s) throw new Error(`config: unknown setting ${name}`);
  return s;
}

/**
 * A setting's text without its trailing comment on any of its lines: the one rule for every
 * reader of a setting, a value that is nothing but a comment included.
 * @param {string} text
 */
export function withoutComment(text) {
  // A value written over several lines loses the comment of every line, not of the last one alone.
  return String(text).replace(/(^|[^\S\r\n]+)#[^\r\n]*/gm, '').trim();
}

/**
 * Parse one raw value by its declared type.
 * @param {import('./config-table.js').Setting} s
 * @param {string|undefined} raw
 * @returns {{value:any, unreadable:boolean}}
 */
export function parseSetting(s, raw) {
  const def = s.def === undefined ? null : s.def;
  if (raw === undefined || raw === null) return { value: def, unreadable: false };
  let text = String(raw).trim();
  // A trailing comment is removed from every provider setting and from every value that is not a
  // secret (an address, a number, a name), a value that is nothing but a comment included;
  // a password or token outside the provider table is taken whole.
  if (AI_NAMES.test(s.name) || !s.secret) text = withoutComment(text);
  if (text === '') return { value: def, unreadable: false };
  const bad = { value: def, unreadable: true };
  switch (s.type) {
    case 'int': {
      if (!INT.test(text)) return bad;
      const n = Number(text);
      if (!Number.isSafeInteger(n)) return bad;
      if (n === 0 && s.zeroOff) return { value: 0, unreadable: false };
      if (s.min !== undefined && n < s.min) return bad;
      if (s.max !== undefined && n > s.max) return bad;
      return { value: n, unreadable: false };
    }
    case 'decimal': {
      if (!DEC.test(text)) return bad;
      const n = Number(text);
      if (!Number.isFinite(n)) return bad;
      if (n === 0) return s.zeroOff ? { value: 0, unreadable: false } : bad;
      if (s.min !== undefined && n < s.min) return bad;
      return { value: n, unreadable: false };
    }
    case 'flag': {
      const w = text.toLowerCase();
      return TRUE_WORDS.has(w) ? { value: true, unreadable: false } : FALSE_WORDS.has(w) ? { value: false, unreadable: false } : bad;
    }
    case 'flag1': return { value: text === '1', unreadable: false };
    case 'enum': {
      const v = s.name === 'LOG_LEVEL' || s.name.endsWith('PROVIDER') ? text.toLowerCase() : text;
      return s.values?.includes(v) ? { value: v, unreadable: false } : bad;
    }
    case 'currency': {
      const v = text.slice(0, 3).toUpperCase();
      return /^[A-Z]{3}$/.test(v) ? { value: v, unreadable: false } : bad;
    }
    case 'list': return { value: text.split(/[\s,]+/).map((x) => x.replace(/^\.+/, '').toLowerCase()).filter(Boolean), unreadable: false };
    case 'header': return /^[A-Za-z0-9-]+$/.test(text) ? { value: text.toLowerCase(), unreadable: false } : bad;
    case 'url': {
      if (!/^https?:\/\//i.test(text)) return bad;
      try { return { value: new URL(text).href, unreadable: false }; } catch { return bad; }
    }
    default: return { value: text, unreadable: false };
  }
}

/**
 * Read every declared setting from an environment object.
 * @param {Record<string, string|undefined>} env
 * @returns {{config: Readonly<Record<string, any>>, warnings: string[]}}
 */
export function readConfig(env) {
  /** @type {Record<string, any>} */
  const config = Object.create(null);
  const warnings = [];
  for (const s of [...SETTINGS, ...EXTRA]) {
    const raw = Object.prototype.hasOwnProperty.call(env, s.name) ? env[s.name] : undefined;
    const { value, unreadable } = parseSetting(s, raw);
    config[s.name] = value;
    if (unreadable) warnings.push(s.name);
  }
  if (config.ADMIN_TOKEN) warnings.push('ADMIN_TOKEN');
  return { config: Object.freeze(config), warnings };
}
