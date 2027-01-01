// The link check of every model answer:
// a markdown link or bare address is kept only when it is an allowed
// address, repaired when exactly one allowed address lies within 3 edits, and
// otherwise removed (a link keeps its label; a bare address goes entirely).
// Links and addresses are read by answer-tokens.js, the renderer's reader.

import { tokenize, encodeAddress, normalizeAnswerText, URL_MAX } from './answer-tokens.js';

const REPAIR_DISTANCE = 3;
/** Near-match repairs one answer may attempt, over all its passes; past them, only an exact address is kept. */
export const REPAIR_ATTEMPTS_MAX = 64;
/** The work the near-match search may spend for one answer, across its passes: past it nothing more is repaired. */
export const REPAIR_WORK_MAX = 12_000_000;
const MAX_PASSES = 8;

/**
 * Edit distance, or Infinity once it must exceed max. Only the cells within max
 * of the diagonal are computed (a path through any other cell costs more than
 * max), which keeps the time linear in the length of the strings.
 * @param {string} x @param {string} y @param {number} max
 * @param {{chars:number}} [work] the work the caller may still spend; each call charges what it does
 */
export function distanceWithin(x, y, max, work = { chars: Infinity }) {
  if (Math.abs(x.length - y.length) > max) return Infinity;
  // A shared beginning and a shared end change no distance: only the part between them is measured,
  // which keeps two long addresses that differ near one end to a few cells.
  let head = 0;
  const shorter = Math.min(x.length, y.length);
  while (head < shorter && x.charCodeAt(head) === y.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < shorter - head && x.charCodeAt(x.length - 1 - tail) === y.charCodeAt(y.length - 1 - tail)) tail++;
  const a = x.slice(head, x.length - tail);
  const b = y.slice(head, y.length - tail);
  // Charged for the work it does: a row of the table, or sixteen characters of the shared ends.
  work.chars -= Math.ceil((head + tail) / 16);
  const over = max + 1;
  let prev = new Int32Array(b.length + 2).fill(over);
  for (let j = 0; j <= Math.min(max, b.length + 1); j++) prev[j] = j;
  let cur = new Int32Array(b.length + 2).fill(over);
  for (let i = 1; i <= a.length; i++) {
    if (--work.chars < 0) return Infinity;
    const lo = Math.max(1, i - max), hi = Math.min(b.length, i + max);
    cur[0] = i <= max ? i : over;
    cur[lo - 1] = lo - 1 === 0 ? cur[0] : over;
    let rowMin = cur[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = lo; j <= hi; j++) {
      let v = prev[j - 1] + (ca === b.charCodeAt(j - 1) ? 0 : 1);
      const up = prev[j] + 1, left = cur[j - 1] + 1;
      if (up < v) v = up;
      if (left < v) v = left;
      if (over < v) v = over;
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    cur[hi + 1] = over;
    if (rowMin > max) return Infinity;
    const row = prev; prev = cur; cur = row;
  }
  return prev[b.length] <= max ? prev[b.length] : Infinity;
}

/**
 * The allowed address for a candidate: itself, the unique nearest within 3
 * edits (a tie repairs nothing), or null.
 * @param {string} url @param {Set<string>} allowed @param {{chars:number}} [work] the characters the search may still compare
 */
export function resolveUrl(url, allowed, work = { chars: REPAIR_WORK_MAX }) {
  if (allowed.has(url)) return url;
  let best = null, bestD = Infinity, tie = false;
  for (const a of allowed) {
    // A search that would pass the answer's allowance repairs nothing, whatever it found so far.
    const d = distanceWithin(url, a, REPAIR_DISTANCE, work);
    if (work.chars < 0) return null;
    if (d < bestD) { best = a; bestD = d; tie = false; } else if (d === bestD && d !== Infinity) tie = true;
  }
  return best !== null && !tie ? best : null;
}

/** The address as the URL standard writes it, or null. @param {string} url */
function whatwgHref(url) {
  try { return new URL(url).href; } catch { return null; }
}

/**
 * One pass over the tokens of a text. A kept address is written in the form
 * that reads back as the same single token; a refused link leaves its label as
 * plain text, which the next pass reads like any other text.
 * @param {string} s @param {Set<string>} allowed @param {Map<string, string>} byForm
 * @param {{left:number, chars:number}} budget near-match repairs and compared characters left for the whole answer, across its passes
 */
function checkPass(s, allowed, byForm, budget) {
  const rewritten = [];
  let dropped = 0;
  const resolve = (/** @type {string} */ address, /** @type {boolean} */ withScheme) => {
    const url = withScheme || /^https?:\/\//i.test(address) ? address : `https://${address}`;
    const written = byForm.get(url) ?? (allowed.has(url) ? url : null);
    // An address written with its letters unescaped (an accented letter for its percent-encoded bytes) is the same address.
    const href = written ?? whatwgHref(url);
    const exact = written ?? (href !== null && allowed.has(href) ? href : null);
    const ok = exact ?? (budget.left > 0 ? (budget.left--, resolveUrl(url, allowed, budget)) : null);
    if (ok && ok !== url && encodeAddress(ok) !== address) rewritten.push({ from: address, to: ok });
    if (!ok) dropped++;
    return ok ? encodeAddress(ok) : null;
  };
  let out = '';
  for (const tok of tokenize(s)) {
    if (tok.kind === 'text') out += tok.text;
    else if (tok.kind === 'bare') out += resolve(tok.url, true) ?? '';
    else if (tok.kind === 'link') {
      const to = resolve(tok.target, false);
      out += to ? `[${tok.label}](${to})` : tok.label;
    } else if (tok.kind === 'image') {
      const src = resolve(tok.src, false);
      out += src ? `![${tok.alt}](${src})` : tok.alt;
    } else {
      const src = resolve(tok.src, false);
      const to = resolve(tok.target, false);
      const inner = src ? `![${tok.alt}](${src})` : tok.alt;
      out += to ? `[${inner}](${to})` : inner;
    }
  }
  return { text: out, rewritten, dropped };
}

/**
 * The last pass for an answer the passes did not settle: brackets and
 * parentheses are removed (a link's label is kept, set apart from its address), which leaves only bare addresses, and one pass over
 * bare addresses alone settles.
 * @param {string} s @param {Set<string>} allowed @param {Map<string, string>} byForm @param {{left:number, chars:number}} budget
 */
export function settle(s, allowed, byForm, budget) {
  // A link's label and its address are kept apart by a space, never fused into one word.
  return checkPass(s.replace(/\]\s*\(/g, ' ').replace(/[[\]()]/g, ''), allowed, byForm, budget);
}

/**
 * Check every link and bare address in an answer. Passes repeat until the text
 * no longer changes, which makes the result its own check: read again, every
 * address in it is an allowed address in the form the renderer links.
 * @param {string} text @param {Iterable<string>} allowedUrls
 * @param {{left:number, chars:number}} [budget] the repairs and work left for the whole answer, shared by every check of it
 * @returns {{text:string, rewritten:{from:string, to:string}[], dropped:number}}
 */
export function checkLinks(text, allowedUrls, budget = { left: REPAIR_ATTEMPTS_MAX, chars: REPAIR_WORK_MAX }) {
  // An address the renderer cannot make a link of, once encoded, is not offered: the check and the renderer agree.
  const allowed = new Set([...allowedUrls].filter((u) => typeof u === 'string' && encodeAddress(u).length <= URL_MAX));
  const byForm = new Map([...allowed].map((u) => [encodeAddress(u), u]));
  const rewritten = [];
  let dropped = 0;
  let s = normalizeAnswerText(text);
  // An allowed address written with a character the reader ends an address at (a quote, a bracket) is
  // first written in its encoded form, whole: no part of it is left behind as text after its link.
  for (const u of [...allowed].filter((a) => encodeAddress(a) !== a).sort((a, b) => b.length - a.length)) {
    if (s.includes(u)) s = s.split(u).join(encodeAddress(u));
  }
  for (let pass = 0; ; pass++) {
    const r = pass < MAX_PASSES ? checkPass(s, allowed, byForm, budget) : settle(s, allowed, byForm, budget);
    rewritten.push(...r.rewritten);
    dropped += r.dropped;
    if (r.text === s || pass === MAX_PASSES) return { text: r.text, rewritten, dropped };
    s = r.text;
  }
}

/** Spans of every link address and bare address, for checks that must skip them. @param {string} text */
export function addressSpans(text) {
  const s = String(text ?? '');
  /** @type {[number, number][]} */
  const spans = [];
  for (const tok of tokenize(s)) {
    if (tok.kind === 'bare') spans.push([tok.start, tok.end]);
    if (tok.kind === 'link' || tok.kind === 'linkedImage') spans.push([tok.targetAt, tok.targetAt + tok.target.length]);
    if (tok.kind === 'image' || tok.kind === 'linkedImage') spans.push([tok.srcAt, tok.srcAt + tok.src.length]);
  }
  return spans;
}
