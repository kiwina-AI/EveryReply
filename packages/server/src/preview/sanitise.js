// The previewed page made inert: everything executable removed. The page
// is parsed as a browser parses it, cleaned tree by tree with the attribute
// allow-list, serialised, and parsed again until a pass finds nothing to remove
// (at most 8 passes); a page that never settles is refused (null).
import { parse, parseFragment, serialize, defaultTreeAdapter as tree } from 'parse5';
import { limitNesting } from '../../../core/src/html-depth.js';
import {
  attributeAllowed, URL_ATTRIBUTES, SRCSET_ATTRIBUTES, ANIMATION_VALUES, ANIMATION_TAGS,
  runsCode, srcsetUrls, animationRunsCode, attributeNameAcceptable,
} from './attributes.js';

export const MAX_PASSES = 8;
const MAX_DEPTH = 1500;
const HTML_NS = /** @type {any} */ ('http://www.w3.org/1999/xhtml');
const REMOVE = new Set(['script', 'handler', 'listener', 'discard', 'frameset', 'frame', 'embed', 'portal',
  'base', 'applet', 'param']);
const UNWRAP = new Set(['noscript', 'object']);
export const UNLOCK_CSS = 'html,body{overflow:auto!important;max-height:none!important}'
  + 'a{pointer-events:none!important;cursor:default!important}'
  + 'a *{pointer-events:none!important;cursor:default!important}';
export const GLASS_STYLE = ['position:fixed', 'inset:0', 'display:block', 'visibility:visible', 'pointer-events:auto',
  'z-index:2147483646', 'background:transparent', 'cursor:default'].map((d) => d + '!important').join(';');

/** @param {any} el @param {string} name */
const attrOf = (el, name) => el.attrs?.find((a) => !a.prefix && a.name === name)?.value ?? null;

/** Meta elements that refresh the page or set its referrer policy (rules 6 and 11). @param {any} el */
function metaRefused(el) {
  const equiv = (attrOf(el, 'http-equiv') ?? '').trim().toLowerCase();
  const name = (attrOf(el, 'name') ?? '').trim().toLowerCase();
  // The page's own content policy would stack on the frame's and could refuse the assistant's script.
  return equiv === 'refresh' || equiv === 'referrer' || name === 'referrer' || equiv.startsWith('content-security-policy');
}

/**
 * Clean one element's attributes in place. Returns true when anything changed.
 * @param {any} el
 */
function cleanAttributes(el) {
  const tag = el.tagName.toLowerCase();
  const before = el.attrs.map((a) => `${a.prefix ?? ''}:${a.name}=${a.value}`).join('\n');
  const out = [];
  for (const a of el.attrs) {
    const full = (a.prefix ? `${a.prefix}:${a.name}` : a.name).toLowerCase();
    const local = full.includes(':') ? full.slice(full.lastIndexOf(':') + 1) : full;
    if (!attributeAllowed(tag, full)) continue;
    if (tag === 'a' && local === 'tabindex') continue;
    if ((tag === 'a' || tag === 'area') && local === 'rel') continue;
    let value = a.value;
    if (URL_ATTRIBUTES.has(local)) {
      const bad = SRCSET_ATTRIBUTES.has(local) ? srcsetUrls(value).some(runsCode) : runsCode(value);
      if (bad) value = '#';
    }
    if (local === 'target') value = '_blank';
    if (ANIMATION_TAGS.has(tag) && ANIMATION_VALUES.has(local) && animationRunsCode(value)) value = '#';
    if (ANIMATION_TAGS.has(tag) && local === 'attributename' && !attributeNameAcceptable(value)) value = '#';
    out.push({ ...a, value });
  }
  if (tag === 'a') out.push({ name: 'tabindex', value: '-1' });
  // A page opened from the preview never holds the preview frame as its opener.
  if (tag === 'a' || tag === 'area') out.push({ name: 'rel', value: 'noopener noreferrer' });
  el.attrs = out;
  return out.map((a) => `${a.prefix ?? ''}:${a.name}=${a.value}`).join('\n') !== before;
}

/** Text content of an element's text children (an iframe's fallback markup). @param {any} el */
function rawText(el) {
  return el.childNodes.filter((n) => n.nodeName === '#text').map((n) => n.value).join('');
}

/**
 * Clean the children of a node in one linear pass. Returns true when anything
 * changed. Below MAX_DEPTH the children are dropped, a bound on the stack; an
 * iframe's fallback markup is parsed only while the pass's budget lasts.
 * @param {any} parent @param {number} depth @param {{left:number}} budget
 */
function cleanChildren(parent, depth, budget) {
  if (depth > MAX_DEPTH) {
    const had = parent.childNodes.length > 0;
    parent.childNodes = [];
    return had;
  }
  let changed = false;
  const out = [];
  const stack = parent.childNodes.slice().reverse();
  while (stack.length) {
    const n = stack.pop();
    if (!n.tagName) { out.push(n); continue; }
    const tag = n.tagName.toLowerCase();
    if (REMOVE.has(tag) || (tag === 'meta' && metaRefused(n))) { changed = true; continue; }
    if (UNWRAP.has(tag) || tag === 'iframe') {
      let inner = n.childNodes;
      if (tag === 'iframe' && n.namespaceURI === HTML_NS) {
        const text = rawText(n);
        inner = text.length <= budget.left ? parseFragment(limitNesting(text)).childNodes : [];
        budget.left -= Math.min(budget.left, text.length);
      }
      for (let j = inner.length - 1; j >= 0; j--) stack.push(inner[j]);
      changed = true;
      continue;
    }
    if (cleanAttributes(n)) changed = true;
    if (tag === 'template' && n.content && cleanChildren(n.content, depth + 1, budget)) changed = true;
    if (cleanChildren(n, depth + 1, budget)) changed = true;
    out.push(n);
  }
  for (const c of out) c.parentNode = parent;
  parent.childNodes = out;
  return changed;
}

/** @param {any} doc @param {string} tag */
function child(doc, tag) {
  const html = doc.childNodes.find((n) => n.tagName === 'html');
  return html?.childNodes.find((n) => n.tagName === tag) ?? null;
}

/**
 * Sanitise a page and inject the preview's own parts: the base and the unlock
 * stylesheet first in head, the glass and the widget script last in body.
 * @param {string} html
 * @param {{base:string, widgetUrl:string}} o base is the address the fetch landed on
 * @returns {string|null} null when the page never settles
 */
export function sanitisePreview(html, o) {
  let source = typeof html === 'string' ? html : '';
  let doc = null;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const d = parse(limitNesting(source), { scriptingEnabled: false });
    const changed = cleanChildren(d, 0, { left: Math.max(65536, source.length) });
    if (!changed && pass > 0) { doc = d; break; }
    source = serialize(d);
  }
  if (!doc) return null;
  inject(doc, o);
  return serialize(doc);
}

/** @param {any} doc @param {{base:string, widgetUrl:string}} o */
function inject(doc, o) {
  const htmlEl = doc.childNodes.find((n) => n.tagName === 'html');
  const head = child(doc, 'head');
  const body = child(doc, 'body') ?? htmlEl;
  const base = tree.createElement('base', HTML_NS, [{ name: 'href', value: o.base }, { name: 'target', value: '_blank' }]);
  const style = tree.createElement('style', HTML_NS, []);
  tree.insertText(style, UNLOCK_CSS);
  if (head) {
    const first = head.childNodes[0];
    if (first) { tree.insertBefore(head, style, first); tree.insertBefore(head, base, style); } else { tree.appendChild(head, base); tree.appendChild(head, style); }
  }
  const glass = tree.createElement('div', HTML_NS, [{ name: 'aria-hidden', value: 'true' }, { name: 'style', value: GLASS_STYLE }]);
  const script = tree.createElement('script', HTML_NS, [{ name: 'src', value: o.widgetUrl }, { name: 'data-preview', value: '1' }, { name: 'async', value: '' }]);
  tree.appendChild(body, glass);
  tree.appendChild(body, script);
}
