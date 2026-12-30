// The definition of where a link, an image or a bare address begins and
// ends in answer text. The renderer and the answer link check both read text
// through tokenize(), which is why an address the check has passed is exactly
// the address the renderer links. Runtime-neutral; every lookahead is bounded
// by LABEL_MAX or URL_MAX.

export const LABEL_MAX = 80;
export const URL_MAX = 2048;
export const TRAIL = '.,;:!?*_';
const STOP = /[\s"'<>[\]\u0000-\u001f\u007f-\u009f]/;
const SCHEME = /^https?:\/\//i;
const ENCODE = /[\s"'<>()[\]\u0000-\u001f\u007f-\u009f]/g;

/**
 * Text as both readers see it: one line-break form, no placeholder characters.
 * @param {unknown} text
 */
export function normalizeAnswerText(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0002]/g, '�');
}

/** True when a bare address starts at s[i]. @param {string} s @param {number} i */
export function bareStartsAt(s, i) {
  const c = s[i];
  return (c === 'h' || c === 'H') && SCHEME.test(s.slice(i, i + 8));
}

/**
 * The address inside `(...)` with s[i] === '(': balanced parentheses, no stop
 * character, not empty. Returns the address and the index after `)`, or null.
 * @param {string} s @param {number} i
 */
function readTarget(s, i) {
  if (s[i] !== '(') return null;
  let depth = 0;
  const lim = Math.min(s.length, i + 1 + URL_MAX);
  for (let j = i + 1; j < lim; j++) {
    const c = s[j];
    if (STOP.test(c)) return null;
    if (c === '(') depth++;
    else if (c === ')') {
      if (depth === 0) return j === i + 1 ? null : { target: s.slice(i + 1, j), at: i + 1, end: j + 1 };
      depth--;
    }
  }
  return null;
}

/** `[...]` at s[i] === '[' up to LABEL_MAX characters, no line break and no `[`. @param {string} s @param {number} i @param {boolean} allowEmpty */
function readLabel(s, i, allowEmpty) {
  const lim = Math.min(s.length, i + 1 + LABEL_MAX + 1);
  for (let j = i + 1; j < lim; j++) {
    const c = s[j];
    if (c === ']') return j > i + 1 || allowEmpty ? { label: s.slice(i + 1, j), close: j } : null;
    if (c === '\n' || c === '\r' || c === '[') return null;
  }
  return null;
}

/** `![alt](src)` at s[i] === '!'. @param {string} s @param {number} i */
function readImage(s, i) {
  if (s[i] !== '!' || s[i + 1] !== '[') return null;
  const alt = readLabel(s, i + 1, true);
  const src = alt && readTarget(s, alt.close + 1);
  return src ? { alt: alt.label, src: src.target, srcAt: src.at, end: src.end } : null;
}

/**
 * A bare address at s[i]: the run up to a stop character or an unmatched `)`,
 * without its trailing punctuation.
 * @param {string} s @param {number} i
 */
function readBare(s, i) {
  let depth = 0, j = i;
  const lim = Math.min(s.length, i + URL_MAX);
  for (; j < lim; j++) {
    const c = s[j];
    if (STOP.test(c)) break;
    if (c === '(') depth++;
    else if (c === ')') { if (depth === 0) break; depth--; }
  }
  let end = j;
  while (end > i && TRAIL.includes(s[end - 1])) end--;
  return { url: s.slice(i, end), end };
}

/**
 * @typedef {{kind:'text', text:string, start:number, end:number}
 *   | {kind:'image', alt:string, src:string, srcAt:number, start:number, end:number}
 *   | {kind:'link', label:string, target:string, targetAt:number, start:number, end:number}
 *   | {kind:'linkedImage', alt:string, src:string, srcAt:number, target:string, targetAt:number, start:number, end:number}
 *   | {kind:'bare', url:string, start:number, end:number}} AnswerToken
 */

/**
 * The token at s[i], or null when s[i] is plain text.
 * @param {string} s @param {number} i
 * @returns {AnswerToken|null}
 */
export function tokenAt(s, i) {
  const c = s[i];
  if (c === '!') {
    const img = readImage(s, i);
    return img ? { kind: 'image', ...img, start: i } : null;
  }
  if (c === '[') {
    const img = s[i + 1] === '!' ? readImage(s, i + 1) : null;
    const outer = img && s[img.end] === ']' ? readTarget(s, img.end + 1) : null;
    if (img && outer) return { kind: 'linkedImage', alt: img.alt, src: img.src, srcAt: img.srcAt, target: outer.target, targetAt: outer.at, start: i, end: outer.end };
    const label = readLabel(s, i, false);
    const target = label && readTarget(s, label.close + 1);
    return target ? { kind: 'link', label: label.label, target: target.target, targetAt: target.at, start: i, end: target.end } : null;
  }
  if (bareStartsAt(s, i)) return { kind: 'bare', ...readBare(s, i), start: i };
  return null;
}

/**
 * Every token of a text, plain runs included, in order and covering it exactly.
 * @param {string} s
 * @returns {AnswerToken[]}
 */
export function tokenize(s) {
  /** @type {AnswerToken[]} */
  const out = [];
  let plain = 0;
  const flush = (to) => { if (to > plain) out.push({ kind: 'text', text: s.slice(plain, to), start: plain, end: to }); };
  for (let i = 0; i < s.length;) {
    const tok = tokenAt(s, i);
    if (!tok) { i++; continue; }
    flush(i);
    out.push(tok);
    i = tok.end;
    plain = i;
  }
  flush(s.length);
  return out;
}

/**
 * An address in the form that reads back as exactly one address token:
 * every stop character and parenthesis percent-encoded, and a trailing
 * punctuation mark encoded so it stays part of a bare address.
 * @param {string} url
 */
export function encodeAddress(url) {
  const enc = (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
  // A character past ASCII is written as its UTF-8 bytes, as a browser writes it: U+00A0 is %C2%A0.
  let s = url.replace(ENCODE, (ch) => (ch.charCodeAt(0) > 0x7f ? encodeURIComponent(ch) : enc(ch)));
  if (s && TRAIL.includes(s[s.length - 1])) s = s.slice(0, -1) + enc(s[s.length - 1]);
  return s;
}
