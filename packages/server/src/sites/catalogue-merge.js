// Catalogue writes laid onto the catalogue as stored at the moment of writing
//: titles stored meanwhile are kept, and pages found by
// rendering survive an ignore-rule save until the next full re-read. Pure.
import { carryTitles } from '../../../core/src/enrich.js';

/** Marker on entries found only by rendering the home page. */
export const RENDERED = 'render';

/** @typedef {{url:string, slug?:string, title?:string, via?:string}} Entry */

/** @param {unknown} v @returns {Entry[]} */
export function entriesOf(v) {
  return Array.isArray(v) ? v.filter((e) => e && typeof e === 'object' && typeof e.url === 'string') : [];
}

/**
 * A fresh catalogue laid onto the stored one: known titles carried; with
 * keepRendered, stored pages found by rendering that the fresh build lacks are
 * kept at the end, within the cap.
 * @param {Entry[]} stored @param {Entry[]} fresh @param {{keepRendered:boolean, max:number}} o
 */
export function layOnto(stored, fresh, o) {
  const old = entriesOf(stored);
  const titled = (e) => ({ ...e, title: e.title ?? '' });
  /** @type {Entry[]} */
  const out = carryTitles(entriesOf(fresh).map(titled), old.map(titled));
  if (o.keepRendered) {
    const have = new Set(out.map((e) => e.url));
    for (const e of old) {
      if (e.via === RENDERED && !have.has(e.url)) { out.push(e); have.add(e.url); }
    }
  }
  return out.slice(0, o.max);
}

/**
 * Titles found by a background enrichment merged by address. A stored title
 * that changed since the snapshot the enrichment started from wins.
 * @param {Entry[]} stored @param {Map<string,string>} found @param {Map<string,string>} snapshot url -> title then
 */
export function mergeTitles(stored, found, snapshot) {
  return entriesOf(stored).map((e) => {
    if (!found.has(e.url)) return e;
    const now = e.title ?? '';
    if (now !== '' && now !== (snapshot.get(e.url) ?? '')) return e;
    return { ...e, title: found.get(e.url) };
  });
}

/**
 * Pages a render found, appended when not already listed, marked as rendered.
 * @param {Entry[]} stored @param {Entry[]} found @param {number} max
 */
export function appendRendered(stored, found, max) {
  const out = entriesOf(stored).slice();
  const have = new Set(out.map((e) => e.url));
  for (const e of entriesOf(found)) {
    if (out.length >= max) break;
    if (have.has(e.url)) continue;
    have.add(e.url);
    out.push({ url: e.url, slug: e.slug ?? '', title: e.title ?? '', via: RENDERED });
  }
  return out;
}

/** True when the catalogue has pages and none carries a title. @param {unknown} index */
export function lacksTitles(index) {
  const list = entriesOf(index);
  return list.length > 0 && list.every((e) => !e.title);
}
