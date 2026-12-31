// Sitemap documents: the root element and every <loc> value, read by a linear
// scan with indexOf (no regular expression over the document). Any namespace
// prefix is accepted; values are trimmed and entity-decoded.

import { OpenStack } from './open-stack.js';

export const MAX_LOCS_PER_DOCUMENT = 50000;

/** Local name of a tag: the part after any prefix. @param {string} name */
function localName(name) {
  const c = name.indexOf(':');
  return (c >= 0 ? name.slice(c + 1) : name).toLowerCase();
}

/** The tag name starting at text[i] (just after '<'). @param {string} text @param {number} i */
function nameAt(text, i) {
  let j = i;
  while (j < text.length) {
    const c = text.charCodeAt(j);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x3e || c === 0x2f) break;
    j++;
  }
  return text.slice(i, j);
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * Decode XML entities: the five named ones and numeric references naming a
 * valid code point; anything else is left as written.
 * @param {string} s
 */
export function decodeXmlEntities(s) {
  if (!s.includes('&')) return s;
  let out = '';
  let i = 0;
  while (i < s.length) {
    const amp = s.indexOf('&', i);
    if (amp < 0) { out += s.slice(i); break; }
    out += s.slice(i, amp);
    const semi = s.indexOf(';', amp);
    if (semi < 0 || semi - amp > 12) { out += '&'; i = amp + 1; continue; }
    const body = s.slice(amp + 1, semi);
    let rep = null;
    if (Object.hasOwn(NAMED, body)) rep = NAMED[body];
    else if (/^#[0-9]{1,8}$/.test(body)) rep = codePoint(parseInt(body.slice(1), 10));
    else if (/^#[xX][0-9a-fA-F]{1,7}$/.test(body)) rep = codePoint(parseInt(body.slice(2), 16));
    if (rep === null) { out += '&'; i = amp + 1; continue; }
    out += rep;
    i = semi + 1;
  }
  return out;
}

/** @param {number} n */
function codePoint(n) {
  if (!Number.isInteger(n) || n < 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return null;
  return String.fromCodePoint(n);
}

/**
 * Parse a sitemap or sitemap index.
 * @param {string} text
 * @returns {{isIndex:boolean, root:string|null, locs:string[], truncated:boolean}}
 */
export function parseSitemap(text) {
  const s = typeof text === 'string' ? text : '';
  let root = null;
  const locs = [];
  let truncated = false;
  // The open elements, by local name: a page's <loc> is the one directly inside
  // <url> or <sitemap>; an <image:loc> or <video:loc> inside an extension element is not a page.
  /** @type {OpenStack<{name:string}>} */
  const open = new OpenStack();
  // The CDATA searches of this document, held for this parse only.
  const seen = { from: 0, at: -1, done: false };
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? s.length : e + 3; continue; }
    if (s.startsWith('<![CDATA[', lt)) { const e = s.indexOf(']]>', lt + 9); i = e < 0 ? s.length : e + 3; continue; }
    if (s[lt + 1] === '/') {
      const ended = nameAt(s, lt + 2);
      if (ended) open.close(localName(ended));
    }
    if (s[lt + 1] === '?' || s[lt + 1] === '!' || s[lt + 1] === '/') { const e = s.indexOf('>', lt + 1); i = e < 0 ? s.length : e + 1; continue; }
    const name = nameAt(s, lt + 1);
    const close = s.indexOf('>', lt + 1);
    if (close < 0) break;
    if (!name) { i = lt + 1; continue; }
    if (root === null) root = localName(name);
    i = close + 1;
    const selfClosed = s[close - 1] === '/';
    if (localName(name) !== 'loc') { if (!selfClosed) open.push({ name: localName(name) }); continue; }
    if (selfClosed) continue;
    const parent = open.top()?.name;
    if (parent !== 'url' && parent !== 'sitemap') { const skip = findClose(s, i, name, seen); i = skip < 0 ? s.length : skip; continue; }
    const end = findClose(s, i, name, seen);
    if (end < 0) break;
    const value = readValue(s.slice(i, end));
    if (value) {
      if (locs.length >= MAX_LOCS_PER_DOCUMENT) { truncated = true; break; }
      locs.push(value);
    }
    i = end;
  }
  return { isIndex: root === 'sitemapindex', root, locs, truncated };
}

/** Index of the closing tag `</name` after from, or -1. */
/**
 * The next CDATA section at or after from. The searches of one document move forward, each
 * reusing the last answer while it lies ahead: the document is scanned for CDATA once in all.
 * @param {string} s @param {number} from @param {{from:number, at:number, done:boolean}} seen the last search of this parse
 */
function nextCdata(s, from, seen) {
  if (seen.done && from >= seen.from && (seen.at < 0 || seen.at >= from)) return seen.at;
  const at = s.indexOf('<![CDATA[', from);
  Object.assign(seen, { from, at, done: true });
  return at;
}

/** @param {string} s @param {number} from @param {string} name @param {{from:number, at:number, done:boolean}} seen */
function findClose(s, from, name, seen) {
  const needle = '</' + name;
  let at = s.indexOf(needle, from);
  // A closing tag written inside a CDATA section is text, not the end of the element.
  let cdata = nextCdata(s, from, seen);
  while (at >= 0) {
    if (cdata >= 0 && cdata < at) {
      const ends = s.indexOf(']]>', cdata + 9);
      if (ends < 0) return -1;
      cdata = nextCdata(s, ends + 3, seen);
      if (ends > at) at = s.indexOf(needle, ends + 3);
      continue;
    }
    const c = s[at + needle.length];
    if (c === '>' || c === ' ' || c === '\t' || c === '\n' || c === '\r') return at;
    at = s.indexOf(needle, at + 1);
  }
  return -1;
}

/** A loc's content: CDATA sections kept verbatim, the rest entity-decoded, trimmed. */
function readValue(raw) {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const c = raw.indexOf('<![CDATA[', i);
    if (c < 0) { out += decodeXmlEntities(raw.slice(i)); break; }
    out += decodeXmlEntities(raw.slice(i, c));
    const e = raw.indexOf(']]>', c + 9);
    if (e < 0) { out += raw.slice(c + 9); break; }
    out += raw.slice(c + 9, e);
    i = e + 3;
  }
  return out.trim();
}

/**
 * Whether a loc in a plain sitemap names another sitemap: its path ends in
 * .xml or .xml.gz (query ignored).
 * @param {URL} u
 */
export function looksLikeSitemap(u) {
  const p = u.pathname.toLowerCase();
  return p.endsWith('.xml') || p.endsWith('.xml.gz');
}
