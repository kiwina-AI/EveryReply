// Whether a page would show nothing once its scripts are gone, in which case
// the fallback page is served instead.
import { parse } from 'parse5';
import { limitNesting } from '../../../core/src/html-depth.js';
import { pageModel, isCustomTag } from '../../../core/src/page-model.js';

export const PROSE_MIN = 200;
const RESERVED = new Set(['annotation-xml', 'color-profile', 'font-face', 'font-face-src', 'font-face-uri',
  'font-face-format', 'font-face-name', 'missing-glyph']);
const SKIP = new Set(['script', 'style', 'noscript', 'head', 'template']);

/**
 * Characters of text inside custom elements and in total.
 * @param {string} html
 * @returns {{inside:number, total:number}}
 */
export function customElementText(html) {
  const doc = parse(limitNesting(html), { scriptingEnabled: false });
  let inside = 0;
  let total = 0;
  /** @type {[any, boolean][]} */
  const stack = [[doc, false]];
  while (stack.length) {
    const [node, within] = stack.pop();
    if (node.nodeName === '#text') {
      const n = node.value.replace(/\s+/g, ' ').trim().length;
      total += n;
      if (within) inside += n;
      continue;
    }
    const tag = node.tagName ? node.tagName.toLowerCase() : '';
    if (SKIP.has(tag)) continue;
    const custom = within || (tag !== '' && isCustomTag(tag) && !RESERVED.has(tag));
    for (const c of node.childNodes ?? []) stack.push([c, custom]);
  }
  return { inside, total };
}

/**
 * True when the page cannot be previewed: (a) without a render, most of its
 * text sits inside custom elements; or (b) its extracted prose is long and its
 * visible text under a quarter of it.
 * @param {string} html @param {boolean} rendered @param {string} url the landed address
 */
export function unpreviewable(html, rendered, url) {
  if (!rendered) {
    const { inside, total } = customElementText(html);
    if (inside >= PROSE_MIN && total - inside < total / 4) return true;
  }
  const m = pageModel(html, url);
  return m.text.length >= PROSE_MIN && m.visibleLength < m.text.length / 4;
}
