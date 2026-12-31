// One parse of a page into a page model: text, headings, title, language,
// discovered links and action links. Every extractor reads this model; caps are
// applied after ranking and every cap records a truncation.
import { parse } from 'parse5';
import { decodeCfEmail, isProseAttribute, proseOf, finishText, collapse, attr, textOf } from './page-text.js';
import { collectActionLinks, LINK_ELEMENTS_MAX } from './page-links.js';
import { webUrl } from './scope.js';
import { limitNesting } from './html-depth.js';
import { isAsset } from './action-links.js';
import { cutText } from './cut.js';

const DROP_TEXT = new Set(['title', 'script', 'style', 'noscript', 'svg', 'nav', 'header', 'aside']);
const DROP_VISIBLE = new Set(['script', 'style', 'noscript', 'head']);
const LINE_CLOSE = new Set(['p', 'div', 'section', 'tr']);
const HEADING = { h1: '# ', h2: '## ', h3: '### ' };
const RESERVED = new Set(['annotation-xml', 'color-profile', 'font-face', 'font-face-src', 'font-face-uri',
  'font-face-format', 'font-face-name', 'missing-glyph']);
const HTML_NS = 'http://www.w3.org/1999/xhtml';
const SCRIPT_HREF = /\bhref\s*=\s*\\?(["'])([^"'<>\\\s]{0,4096})\\?\1/g;
export const RENDER_TEXT_MIN = 200;

/** True for a custom element name (contains a hyphen). @param {string} tag */
export function isCustomTag(tag) {
  return tag.includes('-');
}

/**
 * @typedef {{level:number, text:string}} Heading
 * @typedef {{url:string, label:string}} ActionLink
 * @typedef {{what:string, kept:number, total:number}} Truncation
 * @typedef {{title:string, lang:string|null, description:string, text:string,
 *   headings:Heading[], hrefs:string[], actionLinks:ActionLink[], needsRendering:boolean,
 *   visibleLength:number, customElements:number, truncations:Truncation[]}} PageModel
 */

/**
 * Build the page model of an HTML document.
 * @param {string} html @param {string} pageUrl the landed URL, the base for relative links @returns {PageModel}
 */
export function pageModel(html, pageUrl) {
  const source = limitNesting(typeof html === 'string' ? html : '');
  const doc = parse(source, { sourceCodeLocationInfo: true });
  const text = [];
  const visible = [];
  const headings = [];
  const linkEls = [];
  const scriptTexts = [];
  let title = null;
  let lang = null;
  let description = '';
  let customElements = 0;
  let headingBuf = null;
  // A heading inside a heading (<h1><span><h2>) keeps the outer heading's text: one buffer per open heading.
  /** @type {(string[]|null)[]} */
  const outerHeadings = [];

  /** Frames: [node, textOff, visOff, closing] @type {[any, number, number, boolean][]} */
  const stack = [[doc, 0, 0, false]];
  while (stack.length) {
    const [node, tOff, vOff, closing] = stack.pop();
    const tag = node.tagName;
    if (closing) {
      if (!tOff) {
        if (Object.hasOwn(HEADING, tag)) { text.push('\n'); if (headingBuf) headings.push({ level: Number(tag[1]), text: collapse(headingBuf.join('')) }); headingBuf = outerHeadings.pop() ?? null; }
        else text.push(LINE_CLOSE.has(tag) ? '\n' : ' ');
      }
      if (!vOff) visible.push(' ');
      continue;
    }
    if (node.nodeName === '#text') {
      if (!tOff) { text.push(node.value); if (headingBuf) headingBuf.push(node.value); for (const o of outerHeadings) o?.push(node.value); }
      if (!vOff) visible.push(node.value);
      continue;
    }
    if (node.nodeName === '#comment' || node.nodeName === '#documentType') continue;
    let t = tOff;
    let v = vOff;
    if (tag) {
      const ns = node.namespaceURI;
      // The page's own metadata is read only from HTML elements: an SVG or MathML element of the same name is not it.
      if (tag === 'html' && ns === HTML_NS && lang === null) lang = languageOf(attr(node, 'lang'));
      if (tag === 'title' && ns === HTML_NS && title === null) title = cutText(collapse(textOf(node)), 200);
      if (tag === 'meta' && ns === HTML_NS && (attr(node, 'name') ?? '').toLowerCase() === 'description' && !description) {
        description = cutText(collapse(attr(node, 'content') ?? ''), 500);
      }
      if (tag === 'script') scriptTexts.push(textOf(node));
      if (node.attrs?.some((a) => a.name === 'href') && tag !== 'link' && tag !== 'base') linkEls.push(node);
      if (isCustomTag(tag) && !RESERVED.has(tag) && !selfClosing(node, source)) customElements++;
      if (DROP_TEXT.has(tag)) t++;
      if (DROP_VISIBLE.has(tag)) v++;
      if ((tag === 'a' || tag === 'span') && attr(node, 'data-cfemail') !== null) {
        if (!t) text.push(decodeCfEmail(attr(node, 'data-cfemail')) || ' ');
        t++;
      }
      if (tag === 'template') {
        const inert = attr(node, 'shadowrootmode') === null;
        if (inert) { t++; v++; }
        pushChildren(stack, node.content, t, v);
        continue;
      }
      if (!t) {
        if (Object.hasOwn(HEADING, tag)) { text.push('\n\n' + HEADING[tag]); outerHeadings.push(headingBuf); headingBuf = []; }
        else if (tag === 'li') text.push('\n- ');
        else if (tag === 'br') text.push('\n');
        else text.push(' ');
        if (isCustomTag(tag)) {
          for (const a of node.attrs) if (isProseAttribute(a.name)) { const p = proseOf(a.value); if (p) text.push('\n' + p + '\n'); }
        }
      }
      if (!v) visible.push(' ');
      stack.push([node, t, v, true]);
    }
    pushChildren(stack, node, t, v);
  }

  const visibleText = collapse(visible.join('').replace(/\u00a0/g, ' '));
  const bodyText = finishText(text.join(''));
  const truncations = [];
  const actionLinks = collectActionLinks(linkEls, pageUrl, truncations);
  return {
    title: title ?? '',
    lang,
    description,
    text: bodyText,
    headings,
    hrefs: discoverHrefs(linkEls, scriptTexts, pageUrl),
    actionLinks,
    // Rendering is decided on the text the model keeps as well: page chrome alone does not make a page readable.
    needsRendering: visibleText.length < RENDER_TEXT_MIN || bodyText.length < RENDER_TEXT_MIN || customElements >= 3,
    visibleLength: visibleText.length,
    customElements,
    truncations,
  };
}

/** @param {any[]} stack @param {any} parent @param {number} t @param {number} v */
function pushChildren(stack, parent, t, v) {
  const kids = parent?.childNodes ?? [];
  for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], t, v, false]);
}

/** A start tag written as `<x-y />`. @param {any} node @param {string} source */
function selfClosing(node, source) {
  const loc = node.sourceCodeLocation?.startTag;
  if (!loc) return false;
  return source.slice(loc.endOffset - 2, loc.endOffset) === '/>';
}

/** Primary language subtag, lowercased, 2-3 letters, else null. @param {string|null} value */
export function languageOf(value) {
  if (!value) return null;
  const primary = value.trim().split(/[-_]/)[0].toLowerCase();
  return /^[a-z]{2,3}$/.test(primary) ? primary : null;
}

/**
 * Discovered page addresses: every href (any element but link and base, and
 * href attributes written inside scripts), resolved, fragment removed,
 * http or https, not an asset. Document order, duplicates kept once.
 */
function discoverHrefs(linkEls, scriptTexts, pageUrl) {
  const raw = linkEls.map((el) => attr(el, 'href'));
  // Only as many as are ever kept are read: a script full of links costs no more.
  scan: for (const s of scriptTexts) {
    for (const m of s.matchAll(SCRIPT_HREF)) {
      if (raw.length >= LINK_ELEMENTS_MAX) break scan;
      raw.push(decodeEntities(m[2]));
    }
  }
  const seen = new Set();
  const out = [];
  for (const href of raw.slice(0, LINK_ELEMENTS_MAX)) {
    const u = webUrl(String(href).trim(), pageUrl);
    if (!u) continue;
    if (isAsset(u) || seen.has(u.href)) continue;
    seen.add(u.href);
    out.push(u.href);
  }
  return out;
}

/** Decode the entities of an attribute value written inside a script. @param {string} s */
function decodeEntities(s) {
  if (!s.includes('&')) return s;
  const frag = /** @type {any} */ (parse('<a href="' + s.replace(/"/g, '&quot;') + '"></a>'));
  // The anchor is found wherever the parser lays it, never at a fixed place in the tree.
  /** @type {any[]} */
  const queue = [frag];
  let a = null;
  while (queue.length && !a) {
    const n = queue.shift();
    if (n.tagName === 'a') a = n; else queue.push(...(n.childNodes ?? []));
  }
  return a ? attr(a, 'href') ?? s : s;
}
