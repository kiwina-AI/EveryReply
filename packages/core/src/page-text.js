// Text helpers of the page model: Cloudflare email decoding, the prose test for
// custom-element attributes, and the final whitespace rules. Every regular
// expression here is linear (no nested quantifiers) and runs on bounded input.
import { parseFragment } from 'parse5';
import { limitNesting } from './html-depth.js';

const PROSE_WORDS = new Set(['text', 'texts', 'headline', 'subheadline', 'subline', 'title', 'subtitle',
  'label', 'content', 'description', 'desc', 'caption', 'heading', 'message', 'alt', 'placeholder',
  'summary', 'intro', 'quote', 'copy', 'body']);
const MAX_ATTR = 40000;
const MAX_CFEMAIL_HEX = 1024;

/** True when an attribute name marks prose. @param {string} name */
export function isProseAttribute(name) {
  return name.toLowerCase().split('-').some((p) => PROSE_WORDS.has(p));
}

/**
 * Decode a Cloudflare-obfuscated address: the first byte is the XOR key.
 * Returns '' when the result is not an email shape.
 * @param {string} hex
 */
export function decodeCfEmail(hex) {
  if (typeof hex !== 'string' || hex.length < 4 || hex.length > MAX_CFEMAIL_HEX || hex.length % 2 !== 0) return '';
  if (!/^[0-9a-fA-F]+$/.test(hex)) return '';
  const key = parseInt(hex.slice(0, 2), 16);
  const bytes = new Uint8Array(hex.length / 2 - 1);
  for (let i = 2, j = 0; i < hex.length; i += 2, j++) bytes[j] = parseInt(hex.slice(i, i + 2), 16) ^ key;
  const text = new TextDecoder('utf-8').decode(bytes);
  const at = text.indexOf('@');
  if (at <= 0 || at !== text.lastIndexOf('@') || /\s/.test(text)) return '';
  const domain = text.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  return dot > 0 && dot < domain.length - 1 ? text : '';
}

const BLOCK_CLOSE = new Set(['p', 'div', 'li', 'tr']);

/**
 * Flatten markup inside an attribute value to lines: closing p/div/li/tr and br
 * become line breaks, other tags spaces. Iterative, no recursion.
 * @param {string} value
 */
export function flattenMarkup(value) {
  if (!value.includes('<')) return value;
  const frag = parseFragment(limitNesting(value));
  const out = [];
  /** @type {[any, boolean][]} */
  const stack = [[frag, false]];
  while (stack.length) {
    const [node, closing] = stack.pop();
    if (closing) { out.push(BLOCK_CLOSE.has(node.nodeName) ? '\n' : ' '); continue; }
    if (node.nodeName === '#text') { out.push(node.value); continue; }
    if (node.nodeName === 'br') { out.push('\n'); continue; }
    if (node.tagName) { out.push(' '); stack.push([node, true]); }
    const kids = node.childNodes ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], false]);
  }
  return out.join('');
}

/**
 * The prose an attribute carries, or '' when it does not read as prose.
 * @param {string} raw the attribute value (entities already decoded)
 */
export function proseOf(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_ATTR) return '';
  const lines = flattenMarkup(raw).split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean);
  const v = lines.join('\n');
  if (v.length < 3 || v.length > 4000) return '';
  if (!/\p{L}/u.test(v)) return '';
  if (/[_{}<>;|]/.test(v) || v.includes('::') || v.includes('//')) return '';
  const lower = v.toLowerCase();
  if (['http:', 'https:', '/', '#', '.', 'data:'].some((p) => lower.startsWith(p))) return '';
  const words = v.split(/\s+/).filter(Boolean).length;
  if (words >= 3) return v;
  if (/\p{Lu}/u.test(v) && !/^\p{L}+\d+$/u.test(v)) return v;
  return '';
}

/**
 * Final text rules: non-breaking spaces become spaces, the Cloudflare email
 * placeholder is removed, space runs collapse, line starts are trimmed and
 * three or more line breaks become two.
 * @param {string} text
 */
export function finishText(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/\[email protected\]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Collapse all whitespace to single spaces and trim. @param {string} s */
export function collapse(s) {
  return s.replace(/[\s\u00a0]+/g, ' ').trim();
}

/** @param {any} el @param {string} name */
export function attr(el, name) {
  const a = el.attrs?.find((x) => x.name === name);
  return a ? a.value : null;
}

/** Concatenated text of a subtree (iterative). @param {any} node */
export function textOf(node, budget = Infinity) {
  const out = [];
  let size = 0;
  const stack = [node];
  while (stack.length && size <= budget) {
    const n = stack.pop();
    if (n.nodeName === '#text') { out.push(n.value); size += n.value.length; continue; }
    const kids = n.nodeName === 'template' ? n.content?.childNodes ?? [] : n.childNodes ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out.join('');
}

