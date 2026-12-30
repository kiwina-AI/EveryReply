// Ignore rules ("excludes") and the page search limit. A rule is compared,
// case-insensitively, against the raw and the percent-decoded address; %2F is
// never decoded into a path separator there. A page is also ignored when a rule
// matches the address a server that decodes %2F would serve.
import { tryUrl } from './scope.js';

export const MAX_RULES = 200;

/**
 * Stored form of the rules: trimmed, blank lines dropped, at most 200.
 * @param {unknown} lines
 * @returns {string[]}
 */
export function normaliseExcludes(lines) {
  const list = Array.isArray(lines) ? lines : typeof lines === 'string' ? lines.split(/\r\n|\r|\n/) : [];
  return list.filter((l) => typeof l === 'string').map((l) => l.trim()).filter(Boolean).slice(0, MAX_RULES);
}

/**
 * True for a rule that would empty the site: `*`, `/`, `/*`, a bare origin
 * with an optional `/` and/or `*`, and any other rule the matcher applies to
 * every address of a site (`/%2A`, for one).
 * @param {string} rule
 */
export function isTooBroad(rule) {
  const r = String(rule).trim();
  if (r === '*' || r === '/' || r === '/*') return true;
  if (coversEveryPage(r)) return true;
  if (!/^https?:\/\//i.test(r)) return false;
  let rest = r;
  if (rest.endsWith('*')) rest = rest.slice(0, -1);
  if (rest.endsWith('/')) rest = rest.slice(0, -1);
  const u = tryUrl(rest);
  if (!u) return false;
  return u.pathname === '/' && !u.search && !rest.slice(rest.indexOf('//') + 2).includes('/');
}

const PROBE_PATHS = Object.freeze(['/', '/a', '/a/b.html', '/a?b=c', '/~a/', '/A%20b']);

/** Whether the matcher applies one rule to every probe address of its site. @param {string} rule */
function coversEveryPage(rule) {
  const own = /^https?:\/\//i.test(rule) ? tryUrl(rule.replace(/\*+$/, '')) : null;
  const origin = own ? own.origin : 'https://site.example';
  const by = ruleMatcher([rule]);
  return PROBE_PATHS.every((p) => by(origin + p) !== null);
}

/** Percent-decode, keeping %2F encoded; invalid escapes are kept as written. @param {string} s */
export function decodeKeepSlash(s) {
  if (!s.includes('%')) return s;
  return s.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
    const parts = run.split(/(%2[fF])/);
    return parts.map((p) => {
      if (/^%2[fF]$/.test(p)) return p;
      try { return decodeURIComponent(p); } catch { return p; /* not valid UTF-8 escaping */ }
    }).join('');
  });
}

/**
 * The address as a server that decodes an encoded slash would serve it: %2F
 * becomes a separator and dot segments are resolved. Used for ignoring only.
 * @param {URL} u @returns {URL|null}
 */
function slashDecoded(u) {
  if (!/%2f/i.test(u.pathname)) return null;
  return tryUrl(u.origin + u.pathname.replace(/%2f/gi, '/') + u.search);
}

/** The forms of an address a rule is compared with (lower-cased). @param {string} url */
function formsOf(url) {
  const u = tryUrl(url);
  if (!u) return null;
  u.hash = '';
  const low = (o) => ({ full: o.full.toLowerCase(), pathq: o.pathq.toLowerCase(), originPath: o.originPath.toLowerCase() });
  const both = (/** @type {URL} */ x) => {
    const raw = { full: x.href, pathq: x.pathname + x.search, originPath: x.origin + x.pathname };
    const dec = { full: decodeKeepSlash(raw.full), pathq: decodeKeepSlash(raw.pathq), originPath: decodeKeepSlash(raw.originPath) };
    return [low(raw), low(dec)];
  };
  const served = slashDecoded(u);
  return served ? [...both(u), ...both(served)] : both(u);
}

const noSlash = (s) => (s.endsWith('/') ? s.slice(0, -1) : s);

/**
 * Whether one rule matches one address form.
 * @param {string} rule lower-cased @param {{full:string, pathq:string, originPath:string}} f
 */
function ruleMatches(rule, f) {
  if (rule.endsWith('*')) {
    const prefix = rule.slice(0, -1);
    if (prefix === '') return false;
    return f.full.startsWith(prefix) || f.pathq.startsWith(prefix) || f.originPath.startsWith(prefix);
  }
  if (rule.startsWith('http://') || rule.startsWith('https://')) {
    const r = noSlash(rule);
    return noSlash(f.originPath) === r || noSlash(f.full) === r;
  }
  const p = rule.startsWith('/') ? rule : '/' + rule;
  const t = f.pathq;
  if (t === p) return true;
  if (!t.startsWith(p)) return false;
  return p.endsWith('/') || t[p.length] === '/' || t[p.length] === '?';
}

/** Each rule with the lower-cased forms it is compared as. @param {string[]} rules */
function compile(rules) {
  return (rules ?? []).map((raw) => {
    const low = String(raw).trim().toLowerCase();
    const d = decodeKeepSlash(low);
    return { raw, variants: (d !== low ? [low, d] : [low]).filter(Boolean) };
  });
}

/** @param {{variants:string[]}} c @param {NonNullable<ReturnType<typeof formsOf>>} forms */
const matchesForms = (c, forms) => c.variants.some((rule) => forms.some((f) => ruleMatches(rule, f)));

/**
 * The rules made ready once for many addresses: the matcher answers the first
 * rule that ignores an address, or null, parsing each address once.
 * @param {string[]} rules @returns {(url:string) => string|null}
 */
export function ruleMatcher(rules) {
  if (!rules || rules.length === 0) return () => null;
  const compiled = compile(rules);
  return (url) => {
    const forms = formsOf(url);
    if (!forms) return null;
    for (const c of compiled) if (matchesForms(c, forms)) return c.raw;
    return null;
  };
}

/**
 * The first rule that ignores an address, or null.
 * @param {string} url @param {string[]} rules @returns {string|null}
 */
export function excludedBy(url, rules) {
  return ruleMatcher(rules)(url);
}

/**
 * Whether an address is ignored by any rule.
 * @param {string} url @param {string[]} rules
 */
export function isExcluded(url, rules) {
  return excludedBy(url, rules) !== null;
}

/**
 * The page search limit in force for a site: its own value when valid, else the
 * installation default. Valid is an integer from 1 to INDEX_MAX_STORED.
 * @param {unknown} value @param {{INDEX_MAX_PAGES:number, INDEX_MAX_STORED:number}} config
 */
export function searchLimitOf(value, config) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= config.INDEX_MAX_STORED) return value;
  return config.INDEX_MAX_PAGES;
}

/**
 * The catalogue the page picker sees: ignored pages removed, then the first
 * `limit` entries. Reports how many were ignored and how many lie beyond.
 * @template {{url:string}} T @param {T[]} entries @param {string[]} rules @param {number} limit
 */
export function visibleCatalogue(entries, rules, limit) {
  const kept = [];
  let ignored = 0;
  const by = ruleMatcher(rules);
  for (const e of entries) {
    if (by(e.url) !== null) ignored++;
    else kept.push(e);
  }
  return { visible: kept.slice(0, limit), beyond: Math.max(0, kept.length - limit), ignored };
}

/**
 * Rules that match no page of the catalogue.
 * @param {{url:string}[]} entries @param {string[]} rules
 */
export function unmatchedRules(entries, rules) {
  if (!rules || rules.length === 0) return [];
  const forms = entries.map((e) => formsOf(e.url)).filter((f) => f !== null);
  return compile(rules).filter((c) => !forms.some((f) => matchesForms(c, f))).map((c) => c.raw);
}
