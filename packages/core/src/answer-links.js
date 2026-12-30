// The renderer of assistant text: escape first, then a restricted
// markup of links, images, emphasis and lists. Used by the widget, the console
// previews and the server. Where a link, image or bare address begins and ends
// is read by answer-tokens.js, the same reader the answer link check uses.
import { escHtml, escAttr } from './escape.js';
import { tokenize, normalizeAnswerText, URL_MAX } from './answer-tokens.js';

const PH_OPEN = '\u0001';
const PH_CLOSE = '\u0002';

/**
 * The address as a link target when it is http(s), else null. Uses the URL parser.
 * @param {string} raw
 * @returns {string|null}
 */
export function safeHttpUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > URL_MAX) return null;
  if (!/^https?:\/\//i.test(raw)) return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname) return null;
  // An address carrying a user name or password is never linked: no kept address has one.
  if (u.username || u.password) return null;
  return u.href;
}

function imgTag(alt, src) {
  return `<img class="inl" src="${escAttr(src)}" alt="${escAttr(alt)}" loading="lazy">`;
}

function linkHtml(href, innerHtml) {
  return `<a href="${escAttr(href)}" target="_blank" rel="noopener noreferrer">${innerHtml}</a>`;
}

/** Emphasis over escaped text. Each pattern stops at its own mark, so it is linear. */
export function emphasis(html) {
  return html
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/__([^_\n]+)__/g, '<u>$1</u>')
    .replace(/\*([^*\n]+)\*/g, '<i>$1</i>');
}

// A telephone number: digit groups joined by spaces, hyphens, dots or brackets,
// with an optional leading plus. Inside right-to-left text the bidirectional
// algorithm reorders the groups ("+44 20 7946 0644" draws as "20 7946 0644 44+"),
// a known hazard the W3C answers by isolating the run as left-to-right.
const PHONE = /\+?\(?\d[\d ().-]{5,40}\d\)?/g;
const PHONE_DIGITS_MIN = 7;

/** Escaped text with every telephone number isolated left to right. @param {string} html */
export function isolateNumbers(html) {
  return html.replace(PHONE, (m) => ((m.match(/\d/g) ?? []).length >= PHONE_DIGITS_MIN ? `<bdi dir="ltr">${m}</bdi>` : m));
}

/**
 * Splits one line into escaped text with placeholders for links and images.
 * A link or image whose address is not http(s) is shown as the text it is.
 * @param {string} line
 * @param {string[]} slots receives the HTML of each link or image
 */
function inline(line, slots) {
  let out = '';
  const put = (html) => { out += PH_OPEN + slots.length + PH_CLOSE; slots.push(html); };
  for (const tok of tokenize(line)) {
    const raw = line.slice(tok.start, tok.end);
    if (tok.kind === 'image') {
      const src = safeHttpUrl(tok.src);
      if (src) { put(linkHtml(src, imgTag(tok.alt, src))); continue; }
    } else if (tok.kind === 'linkedImage') {
      const src = safeHttpUrl(tok.src);
      const href = safeHttpUrl(tok.target);
      if (src && href) { put(linkHtml(href, imgTag(tok.alt, src))); continue; }
    } else if (tok.kind === 'link') {
      const href = safeHttpUrl(tok.target);
      if (href) { put(linkHtml(href, emphasis(escHtml(tok.label)))); continue; }
    } else if (tok.kind === 'bare') {
      const href = safeHttpUrl(tok.url);
      if (href) { put(linkHtml(href, escHtml(tok.url.replace(/^https?:\/\//i, '')))); continue; }
    }
    out += isolateNumbers(escHtml(raw));
  }
  return out;
}

function restore(html, slots) {
  return html.replace(/\u0001(\d+)\u0002/g, (m, n) => slots[Number(n)] ?? '');
}

const BULLET = /^[-*] (.*)$/;
const NUMBER = /^\d{1,9}[.)] (.*)$/;

/**
 * Assistant or curated text to safe HTML. The line breaks are kept: the bubble
 * renders with `white-space: pre-wrap`.
 * @param {unknown} text
 * @returns {string}
 */
export function renderAnswerHtml(text) {
  const src = normalizeAnswerText(text);
  const lines = src.split('\n');
  const out = [];
  /** @type {null|{tag:string, items:string[]}} */
  let list = null;
  const close = () => { if (list) out.push(`<${list.tag}>\n${list.items.join('\n')}\n</${list.tag}>`); list = null; };
  for (const line of lines) {
    const slots = [];
    const b = BULLET.exec(line);
    const n = b ? null : NUMBER.exec(line);
    const tag = b ? 'ul' : n ? 'ol' : '';
    const body = b ? b[1] : n ? n[1] : line;
    const html = restore(emphasis(inline(body, slots)), slots);
    if (!tag) { close(); out.push(html); continue; }
    if (list && list.tag !== tag) close();
    if (!list) list = { tag, items: [] };
    list.items.push(`<li>${html}</li>`);
  }
  close();
  return out.join('\n');
}

const RTL_CHAR = /[֑-߿יִ-﷽ﹰ-ﻼ]/;
const LTR_CHAR = /[A-Za-zÀ-ʯͰ-ӿ]/;

/**
 * Direction of a message by word count: rtl above 40% of strong words, auto when none.
 * @param {unknown} text
 * @returns {'rtl'|'ltr'|'auto'}
 */
export function dirOf(text) {
  let rtl = 0;
  let ltr = 0;
  for (const word of String(text ?? '').split(/\s+/)) {
    if (!word) continue;
    if (RTL_CHAR.test(word)) rtl++;
    else if (LTR_CHAR.test(word)) ltr++;
  }
  if (rtl + ltr === 0) return 'auto';
  return rtl / (rtl + ltr) > 0.4 ? 'rtl' : 'ltr';
}
