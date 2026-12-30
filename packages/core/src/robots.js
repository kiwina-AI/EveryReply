// robots.txt parsing and matching (RFC 9309 plus Crawl-delay). Matching is a
// linear segment scan with no regular expression, a rule full of `*` cannot hang.

export const PRODUCT_TOKEN = 'everyreplybot';
const MAX_HINT_LINES = 500;
const MAX_HINTS = 10;

/**
 * @typedef {{allow:boolean, pattern:string}} Rule
 * @typedef {{agents:string[], rules:Rule[], delay:number|null}} Group
 * @typedef {{groups:Group[], sitemaps:string[]}} Robots
 */

const DELAY = /^(\d+(\.\d*)?|\.\d+)$/;

/** Split text on CR LF, CR or LF. @param {string} text */
export function splitLines(text) {
  return String(text).split(/\r\n|\r|\n/);
}

/**
 * Parse robots.txt text.
 * @param {string} text
 * @returns {Robots}
 */
export function parseRobots(text) {
  /** @type {Group[]} */
  const groups = [];
  const sitemaps = [];
  /** @type {Group|null} */
  let cur = null;
  let sawRule = false;
  for (const raw of splitLines(text)) {
    const hash = raw.indexOf('#');
    const line = hash >= 0 ? raw.slice(0, hash) : raw;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === 'user-agent') {
      if (!cur || sawRule) { cur = { agents: [], rules: [], delay: null }; groups.push(cur); sawRule = false; }
      cur.agents.push(value.toLowerCase());
    } else if (field === 'allow' || field === 'disallow') {
      if (!cur) continue;
      sawRule = true;
      if (value !== '') cur.rules.push({ allow: field === 'allow', pattern: normalise(value) });
    } else if (field === 'crawl-delay') {
      if (!cur) continue;
      sawRule = true;
      if (DELAY.test(value)) {
        const n = Number(value);
        if (Number.isFinite(n) && n >= 0) cur.delay = n;
      }
    } else if (field === 'sitemap') {
      sitemaps.push(value);
    }
  }
  return { groups, sitemaps };
}

/** The agent token of a user-agent value: up to the first '/', trimmed. @param {string} a */
function agentToken(a) {
  const slash = a.indexOf('/');
  return (slash >= 0 ? a.slice(0, slash) : a).trim();
}

/**
 * The rules and crawl-delay that apply to the product: groups naming the token,
 * else groups whose agent list contains exactly `*`; all combined.
 * @param {Robots} robots @returns {{rules:Rule[], delay:number|null}}
 */
export function rulesFor(robots, token = PRODUCT_TOKEN) {
  const named = robots.groups.filter((g) => g.agents.some((a) => agentToken(a) === token));
  const apply = named.length ? named : robots.groups.filter((g) => g.agents.includes('*'));
  const rules = [];
  let delay = null;
  for (const g of apply) {
    rules.push(...g.rules);
    if (g.delay !== null) delay = delay === null ? g.delay : Math.max(delay, g.delay);
  }
  return { rules, delay };
}

/**
 * Percent-encode every non-ASCII character as UTF-8 and upper-case every %xx.
 * A lone surrogate is encoded as U+FFFD.
 * @param {string} s
 */
export function normalise(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x25 && isHex(s.charCodeAt(i + 1)) && isHex(s.charCodeAt(i + 2))) {
      out += '%' + s.slice(i + 1, i + 3).toUpperCase();
      i += 2;
    } else if (c < 0x80) {
      out += s[i];
    } else {
      const cp = s.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      if (cp > 0xffff) i++;
      const lone = cp >= 0xd800 && cp <= 0xdfff;
      out += lone ? '%EF%BF%BD' : encodeURIComponent(ch);
    }
  }
  return out;
}

/** @param {number} c */
function isHex(c) {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
}

/**
 * Glob match: `*` is any run, a trailing `$` anchors the end, otherwise a prefix.
 * Leftmost placement of each segment is correct for `*`-only globs, and each
 * indexOf call starts after the previous segment: no backtracking.
 * @param {string} pattern @param {string} target
 */
export function globMatch(pattern, target) {
  const anchored = pattern.endsWith('$');
  const p = anchored ? pattern.slice(0, -1) : pattern;
  const segs = p.split('*');
  if (!target.startsWith(segs[0])) return false;
  let pos = segs[0].length;
  if (segs.length === 1) return anchored ? pos === target.length : true;
  for (let i = 1; i < segs.length - 1; i++) {
    if (segs[i] === '') continue;
    const at = target.indexOf(segs[i], pos);
    if (at < 0) return false;
    pos = at + segs[i].length;
  }
  const last = segs[segs.length - 1];
  if (anchored) return target.length - last.length >= pos && target.endsWith(last);
  return last === '' || target.indexOf(last, pos) >= 0;
}

/**
 * The path plus query of a URL, normalised for matching.
 * @param {string} url
 */
export function matchTarget(url) {
  const u = new URL(url);
  return normalise(u.pathname + u.search);
}

/**
 * Whether the rules allow a URL: longest matching pattern wins, Allow wins a tie,
 * no match allows. `/robots.txt` is always allowed.
 * @param {Rule[]} rules @param {string} url
 */
export function isAllowed(rules, url) {
  const u = new URL(url);
  if (u.pathname === '/robots.txt') return true;
  const target = normalise(u.pathname + u.search);
  let best = -1;
  let allow = true;
  for (const r of rules) {
    const len = r.pattern.length;
    if (len < best || !globMatch(r.pattern, target)) continue;
    if (len > best) { best = len; allow = r.allow; } else if (r.allow) allow = true;
  }
  return allow;
}

/**
 * Sitemap hints from robots.txt text: Sitemap values, and Allow/Disallow values
 * that start with `/`, hold no `*` and name "sitemap". Same origin only, at most 10.
 * @param {string} text @param {string} origin @returns {string[]}
 */
export function sitemapHints(text, origin) {
  const out = [];
  const lines = splitLines(text).slice(0, MAX_HINT_LINES);
  for (const raw of lines) {
    if (out.length >= MAX_HINTS) break;
    const hash = raw.indexOf('#');
    const line = hash >= 0 ? raw.slice(0, hash) : raw;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    let hint = null;
    if (field === 'sitemap' && value) hint = value;
    else if ((field === 'allow' || field === 'disallow') && value.startsWith('/') && !value.includes('*')
      && value.toLowerCase().includes('sitemap')) hint = value;
    if (!hint) continue;
    let u;
    try { u = new URL(hint, origin); } catch { continue; /* the hint is not an address */ }
    u.hash = '';
    if (u.origin !== origin || out.includes(u.href)) continue;
    out.push(u.href);
  }
  return out;
}
