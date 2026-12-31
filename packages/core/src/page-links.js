// Action links of the page model: any element with href (not link or base),
// labelled from its text, its label attributes, an icon class or its
// destination. Only http and https survive; ranked, then capped at 400.
import { attr, textOf, collapse } from './page-text.js';
import { rewriteAppScheme, iconLabel, destinationLabel, rankLinks, linkNames, capLinks, isAsset, ACTION_LINKS_PER_PAGE, LABEL_MAX } from './action-links.js';
import { linkUrl, PAGE_URL_MAX } from './scope.js';
import { hostLiteral, isLinkLocal, isNonPublic } from './address-kind.js';

/** The most link elements one page is read for; a page past it is not a page a visitor reads. */
export const LINK_ELEMENTS_MAX = 5000;

const LABEL_TEXT_BUDGET = 4096;
const ICON_NODE_BUDGET = 2000;

/** Class names on an element and its descendants (bounded). @param {any} el */
function classesUnder(el) {
  const out = [];
  const stack = [el];
  let seen = 0;
  while (stack.length && seen < ICON_NODE_BUDGET) {
    const n = stack.pop();
    seen++;
    const c = n.attrs ? attr(n, 'class') : null;
    if (c) out.push(...c.split(/\s+/).filter(Boolean));
    const kids = n.childNodes ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}

/**
 * The label of a link element, or null when the link is dropped.
 * @param {any} el @param {URL} dest
 */
export function labelOf(el, dest) {
  if (el.tagName === 'a') {
    const inner = collapse(textOf(el, LABEL_TEXT_BUDGET));
    if (inner.length > LABEL_MAX) return null;
    if (inner) return inner;
  }
  for (const name of ['aria-label', 'title', 'text']) {
    const v = attr(el, name);
    if (v) {
      const c = Array.from(collapse(v)).slice(0, LABEL_MAX).join('');
      if (c) return c;
    }
  }
  return iconLabel(classesUnder(el)) || destinationLabel(dest) || null;
}

/**
 * Whether a link sends a visitor into a network that is not the page's: a
 * link-local address anywhere, or a private address or loopback name on
 * another host than the page's own.
 * @param {URL} u @param {string} pageUrl
 */
export function intoPrivateNetwork(u, pageUrl) {
  const host = u.hostname.toLowerCase();
  const lit = hostLiteral(host);
  if (lit && isLinkLocal(lit)) return true;
  let pageHost = '';
  try { pageHost = new URL(pageUrl).hostname.toLowerCase(); } catch { /* no page address; every host is another */ }
  if (host === pageHost) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  return Boolean(lit && isNonPublic(lit));
}

/**
 * Collect the action links, each address under every distinct name the page gives it, rank and cap them.
 * @param {any[]} linkEls @param {string} pageUrl @param {{what:string, kept:number, total:number}[]} truncations @returns {{url:string, label:string}[]}
 */
export function collectActionLinks(linkEls, pageUrl, truncations) {
  const found = linkNames();
  for (const el of linkEls.slice(0, LINK_ELEMENTS_MAX)) {
    const href = attr(el, 'href');
    if (href === null) continue;
    const u = linkUrl(rewriteAppScheme(href), pageUrl);
    // An address longer than any page address is never offered: no answer could link to it.
    if (!u || u.href.length > PAGE_URL_MAX || intoPrivateNetwork(u, pageUrl)) continue;
    if (el.tagName !== 'a' && isAsset(u)) continue;
    const label = labelOf(el, u);
    if (label) found.add(u.href, label);
  }
  const cap = capLinks(rankLinks(found.links), ACTION_LINKS_PER_PAGE);
  if (cap.addresses > ACTION_LINKS_PER_PAGE) {
    truncations.push({ what: 'action-links', kept: ACTION_LINKS_PER_PAGE, total: cap.addresses });
  }
  if (cap.names > cap.namesKept) truncations.push({ what: 'action-link-names', kept: cap.namesKept, total: cap.names });
  return cap.kept;
}
