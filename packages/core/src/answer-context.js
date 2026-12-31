// The material an answer is grounded in: the site's language, the document
// search, the catalogue lines the page pick reads, the context blocks within
// their budget and the ranked link list inside its
// data markers.
import { ruleMatcher } from './excludes.js';
import { rankLinks, linkNames, capLinks } from './action-links.js';
import { intoPrivateNetwork } from './page-links.js';
import { slugOf, PAGE_URL_MAX, linkUrl } from './scope.js';
import { chunkText } from './chunk.js';
import { LINKS_INTRO, LINKS_BEGIN, LINKS_END, inertMarkers, promptLine } from './answer-prompt-text.js';
import { cutText } from './cut.js';
import { LABEL_MAX } from './answer-tokens.js';

export const CONTEXT_BUDGET = 14_000;
export const DOC_HITS = 4;
export const PICK_MAX = 3;
/** A website of no more pages than this is read whole once the pick has ranked it. */
export const READ_ALL_MAX = 2 * PICK_MAX;
export const LINKS_CONSIDERED = 30;
export const LINKS_BUDGET = 4000;
/** The characters of the page list the pick is shown: a website of thousands of long addresses stays one bounded prompt. */
export const CATALOGUE_BUDGET = 120_000;
// A label offered to the model is never longer than a label the link check and the renderer read as a link.
export const LINK_LABEL_MAX = LABEL_MAX;

/**
 * A link's label as the model is shown it: one line, no prompt marker or bracket, and no longer
 * than the link check and the renderer read, written back as a link it is read as one.
 * @param {unknown} raw
 */
export function offeredLabel(raw) {
  return cutText(String(raw ?? '').replace(/[<>[\]]+|[\r\n]+/g, ' '), LINK_LABEL_MAX);
}
export const BLOCK_SEPARATOR = '\n\n---\n\n';
const HEBREW = /[֐-׿]/;

/**
 * The site's own language, for the fixed sentences.
 * @param {{url:string, title?:string, slug?:string}[]} index @returns {'he'|'en'}
 */
export function siteLanguage(index) {
  const entries = Array.isArray(index) ? index : [];
  const named = entries.filter((e) => e && (e.title || e.slug));
  if (named.length && named.filter((e) => HEBREW.test(`${e.title ?? ''}${e.slug ?? ''}`)).length / named.length >= 0.1) return 'he';
  if (entries.some((e) => e?.title)) return 'en';
  for (const e of entries) {
    try { return new URL(e.url).hostname.toLowerCase().endsWith('.il') ? 'he' : 'en'; } catch { /* an unparsable address; the next one decides */ }
  }
  return 'en';
}

/** The most distinct question terms one document search weighs. */
export const SEARCH_TERMS_MAX = 32;

/**
 * Lexical document search: terms longer than 2 characters, each chunk scored by
 * the terms found in its header and text, best first, top 4.
 * @param {string} question @param {{name:string, chunks:{text:string, header?:string}[]}[]} docs
 */
export function searchDocuments(question, docs) {
  // The work is terms times document text: a question counts its first SEARCH_TERMS_MAX distinct terms,
  // as a search engine bounds the clauses of one query, and no question can scan the documents hundreds of times.
  const terms = [...new Set(String(question).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2))].slice(0, SEARCH_TERMS_MAX);
  if (!terms.length) return [];
  const scored = [];
  let order = 0;
  for (const d of Array.isArray(docs) ? docs : []) {
    for (const ch of Array.isArray(d?.chunks) ? d.chunks : []) {
      const hay = `${ch.header ?? ''} ${ch.text ?? ''}`.toLowerCase();
      const score = terms.filter((t) => hay.includes(t)).length;
      if (score > 0) scored.push({ doc: d.name, header: String(ch.header ?? ''), text: String(ch.text ?? ''), score, order: order++ });
    }
  }
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, DOC_HITS);
}

/** @param {string} url */
function decoded(url) {
  try { return decodeURI(url); } catch { return url; /* a malformed escape; the address is listed as stored */ }
}

/**
 * Catalogue lines for the page pick: the decoded address, then
 * the title or the slug; and the map back to real addresses.
 * @param {{url:string, title?:string, slug?:string}[]} visible
 */
export function catalogueLines(visible, budget = CATALOGUE_BUDGET) {
  /** @type {Map<string, string>} */
  const back = new Map();
  // A stored catalogue from before the bound may hold a longer address: it is never listed.
  const listed = visible.filter((e) => typeof e.url === 'string' && e.url.length <= PAGE_URL_MAX);
  // A real address always names its own page; a decoded form names the first page that decodes to it.
  for (const e of listed) back.set(e.url, e.url);
  const all = listed.map((e) => {
    const d = decoded(e.url);
    // The decoded address as the line shows it (a control character is shown as a space) names its page too.
    const shown = promptLine(d);
    if (!back.has(d) && !back.has(shown)) { back.set(d, e.url); back.set(shown, e.url); }
    // A line names the page it was made from: when the decoded form, or its shown form, names another page, the real address is listed.
    const named = back.get(d) === e.url ? d : e.url;
    // A page names its own title: one line each, and never a prompt marker.
    const line = promptLine(`${named} - ${e.title || e.slug || slugOf(e.url)}`);
    // The whole line, returned as listed, names its page too: a decoded address may carry spaces.
    if (!back.has(line)) back.set(line, e.url);
    return line;
  });
  // The list is cut at the budget in the order given: the entries first in the catalogue are shown.
  const lines = [];
  for (let i = 0, used = 0; i < all.length && used + all[i].length + 1 <= budget; i++) { used += all[i].length + 1; lines.push(all[i]); }
  // Only a page the list shows can be picked: the names of the pages cut off are forgotten.
  const shownPages = new Set(listed.slice(0, lines.length).map((e) => e.url));
  for (const [name, real] of back) if (!shownPages.has(real)) back.delete(name);
  return { lines, back, dropped: all.length - lines.length };
}

/**
 * One answer of the pick mapped back to a page: the address, the whole line, or the line
 * cut at a title separator, from the right, until a listed address is found.
 * @param {string} u @param {Map<string, string>} back
 */
function mappedBack(u, back) {
  if (back.has(u)) return back.get(u);
  for (let at = u.lastIndexOf(' - '); at > 0; at = u.lastIndexOf(' - ', at - 1)) {
    const real = back.get(u.slice(0, at).trim());
    if (real) return real;
  }
  return undefined;
}

/**
 * The pages the model picked, mapped back, kept only when visible and not
 * ignored, at most 3 in the model's order.
 * @param {unknown} urls @param {Map<string, string>} back @param {string[]} rules
 */
export function pickedPages(urls, back, rules) {
  const out = [];
  const ignored = ruleMatcher(rules);
  for (const u of Array.isArray(urls) ? urls : []) {
    const real = typeof u === 'string' ? mappedBack(u.trim(), back) : undefined;
    if (!real || out.includes(real) || ignored(real) !== null) continue;
    out.push(real);
    if (out.length >= PICK_MAX) break;
  }
  return out;
}

/**
 * Assemble the context: document hits first, then each page's chunks in order.
 * A chunk that overflows stops its page; the next page is still tried.
 * @param {{doc:string, header:string, text:string}[]} docHits
 * @param {{url:string, label:string, text:string}[]} pages pages read, in pick order
 * @param {number} [budget]
 */
export function assembleContext(docHits, pages, budget = CONTEXT_BUDGET) {
  const blocks = [];
  const citable = [];
  let used = 0, dropped = 0, chunks = 0;
  const admit = (block) => {
    const cost = block.length + (blocks.length ? BLOCK_SEPARATOR.length : 0);
    if (used + cost > budget) return false;
    blocks.push(block);
    used += cost;
    chunks++;
    return true;
  };
  for (const h of docHits) {
    if (!admit(`SOURCE: document "${promptLine(h.doc)}"\nSECTION: ${promptLine(h.header)}\n${h.text}`)) dropped++;
  }
  for (const p of pages) {
    const list = chunkText(p.text, p.label);
    let admitted = 0;
    for (let i = 0; i < list.length; i++) {
      if (!admit(`SOURCE: ${promptLine(p.url)}\nSECTION: ${promptLine(list[i].header)}\n${list[i].text}`)) { dropped += list.length - i; break; }
      admitted++;
    }
    if (admitted > 0) citable.push(p.url);
  }
  return { text: inertMarkers(blocks.join(BLOCK_SEPARATOR)), blocks: blocks.length, chunks, citable, dropped };
}

/**
 * The list of links an answer may offer: the site's stored links, then the
 * pages' links, each address once under each of its names, none an ignored page and none into a private network.
 * @param {any[]} siteLinks @param {any[][]} pageLinks @param {any} rules @param {string} siteUrl
 * @returns {Array<{url:string, label:string}>}
 */
export function offerableLinks(siteLinks, pageLinks, rules, siteUrl) {
  const all = linkNames();
  const ignored = ruleMatcher(rules);
  const add = (url, label) => {
    if (typeof url !== 'string' || !url) return;
    // A stored link is held to the rule a page's link is collected by: a web address made by the one
    // link maker (no user name or password, the page section kept), never into a private network.
    const u = linkUrl(url);
    if (!u || ignored(u.href) !== null || intoPrivateNetwork(u, siteUrl)) return;
    all.add(u.href, String(label ?? ''));
  };
  for (const l of Array.isArray(siteLinks) ? siteLinks : []) add(l?.url, l?.text ?? l?.label);
  for (const list of pageLinks) for (const l of list ?? []) add(l?.url, l?.label);
  return all.links;
}

/**
 * The link list: the site's own links, then each read page's action links, minus
 * ignored addresses, ranked, cut to 30 addresses and to the character budget.
 * @param {{text?:string, label?:string, url:string}[]} siteLinks
 * @param {{url:string, label:string}[][]} pageLinks @param {string[]} rules @param {string} [siteUrl]
 * @returns {{block:string, urls:string[], offered:{label:string, url:string}[]}}
 */
export function linkList(siteLinks, pageLinks, rules, siteUrl = '') {
  const all = offerableLinks(siteLinks, pageLinks, rules, siteUrl);
  const lines = [];
  const urls = [];
  const offered = [];
  let total = 0;
  for (const l of capLinks(rankLinks(all), LINKS_CONSIDERED).kept) {
    const label = offeredLabel(l.label);
    // A page names its own label: one line each, and never a prompt marker.
    const line = promptLine(`- ${label} -> ${l.url}`);
    if (total + line.length + 1 > LINKS_BUDGET) continue;
    total += line.length + 1;
    lines.push(line);
    if (!urls.includes(l.url)) urls.push(l.url);
    offered.push({ label, url: l.url });
  }
  if (!lines.length) return { block: '', urls, offered };
  return { block: `${LINKS_INTRO}\n${LINKS_BEGIN}\n${inertMarkers(lines.join('\n'))}\n${LINKS_END}`, urls, offered };
}
