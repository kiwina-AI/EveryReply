// Enrichment: titles and distinctive words for catalogue entries, read with six
// concurrent workers. Ignored pages are never read; a failed page keeps its title.
import { ruleMatcher } from './excludes.js';

export const ENRICH_CONCURRENCY = 6;
export const SEPARATOR = ' · ';
const TITLE_DOT = ' ·\u00a0';
const TITLE_MAX = 300;
const DISTINCTIVE = 8;
const SHARED = 3;

/**
 * The words of a page: lowercased, non-letters and non-digits to spaces (a
 * combining mark counts as part of its letter),
 * 3 to 24 characters, not all digits.
 * @param {string} text
 * @returns {Map<string, number>} word to count
 */
export function pageWords(text) {
  const counts = new Map();
  const cleaned = String(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ');
  for (const w of cleaned.split(/\s+/)) {
    const n = Array.from(w).length;
    if (n < 3 || n > 24 || /^\p{N}+$/u.test(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return counts;
}

/** Top k entries by score, ties in first-seen order. */
function top(scored, k) {
  return scored.map((s, i) => ({ ...s, i })).sort((a, b) => (b.score - a.score) || (a.i - b.i)).slice(0, k).map((s) => s.word);
}

/**
 * Stored titles for successfully read pages.
 * @param {{url:string, title:string, words:Map<string, number>}[]} pages
 * @returns {Map<string, string>} url to stored title
 */
export function keywordTitles(pages) {
  const N = pages.length;
  const df = new Map();
  for (const p of pages) for (const w of p.words.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  const out = new Map();
  for (const p of pages) {
    const dScored = [];
    for (const [word, n] of p.words) {
      const d = df.get(word);
      if (N > 2 && d / N > 0.6) continue;
      dScored.push({ word, score: (1 + Math.log(n)) * Math.log((N + 1) / d) });
    }
    const distinctive = top(dScored, DISTINCTIVE);
    const chosen = new Set(distinctive);
    const sScored = [];
    for (const [word, n] of p.words) {
      if (chosen.has(word)) continue;
      const share = df.get(word) / N;
      if (share < 0.15 || share > 0.95) continue;
      sScored.push({ word, score: (1 + Math.log(n)) * share });
    }
    const shared = top(sScored, SHARED);
    out.set(p.url, storedTitle(p.title, distinctive, shared));
  }
  return out;
}

/**
 * Title, distinctive words, shared words; a page with no title keeps an empty
 * first segment; cut to 300 characters.
 * @param {string} title @param {string[]} distinctive @param {string[]} shared
 */
export function storedTitle(title, distinctive, shared) {
  // A title's own separator is kept as it reads, with a no-break space after the dot: only the
  // separator this joins with ends the title (a title holding the separator stays whole).
  const own = String(title ?? '').split(SEPARATOR).join(TITLE_DOT);
  const parts = [own, distinctive.join(' '), shared.join(' ')];
  const kept = parts.filter((p, i) => i === 0 || p !== '');
  const joined = kept.length === 1 ? kept[0] : kept.join(SEPARATOR);
  return Array.from(joined).slice(0, TITLE_MAX).join('');
}

/** What a screen shows as the page title: the first segment, trimmed. @param {string} stored */
export function displayTitle(stored) {
  const s = String(stored ?? '');
  const i = s.indexOf(SEPARATOR);
  return (i >= 0 ? s.slice(0, i) : s).trim();
}

/**
 * A fresh catalogue keeps the old title of the same address until new titles arrive.
 * @template {{url:string, title:string}} T @param {T[]} fresh @param {T[]} old @returns {T[]}
 */
export function carryTitles(fresh, old) {
  const known = new Map(old.filter((e) => e.title).map((e) => [e.url, e.title]));
  return fresh.map((e) => (e.title || !known.has(e.url) ? e : { ...e, title: known.get(e.url) }));
}

/**
 * Run tasks with at most `limit` in flight.
 * @template T @param {T[]} items @param {number} limit @param {(item:T) => Promise<void>} fn
 */
export async function eachLimited(items, limit, fn) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Enrich the first `max` non-ignored entries. Returns new entries (titles set
 * where pages were read) and how many pages were read.
 * @template {{url:string, slug:string, title:string}} T
 * @param {T[]} entries
 * @param {{readPage:(url:string) => Promise<{model:{title:string, text:string}}>, max:number, excludes?:string[]}} deps
 */
export async function enrichCatalogue(entries, { readPage, max, excludes = [] }) {
  const ignored = ruleMatcher(excludes);
  const targets = max > 0 ? entries.filter((e) => ignored(e.url) === null).slice(0, max) : [];
  const pages = [];
  await eachLimited(targets, ENRICH_CONCURRENCY, async (e) => {
    try {
      const r = await readPage(e.url);
      pages.push({ url: e.url, title: r.model.title, words: pageWords(r.model.text) });
    } catch { /* a page that fails keeps whatever title it had */ }
  });
  const titles = keywordTitles(pages);
  const out = entries.map((e) => (titles.has(e.url) ? { ...e, title: titles.get(e.url) } : e));
  return { entries: out, read: pages.length };
}
