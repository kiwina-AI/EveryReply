// Follow-up chips and the opening menu, from curated questions only, never the
// model. A chip is never a
// question already asked or a restatement of the current one, and when nothing
// was found the answer's own words are not used for ranking.
import { normalise, contentWords, prepareCurated, wouldMatch, visitorOf } from './answer-match.js';

/**
 * The opening menu: entries marked in_menu with a question, de-duplicated by
 * normalised question, the first `size`.
 * @param {{question:string, in_menu?:boolean}[]} list @param {number} size @returns {string[]}
 */
export function menuQuestions(list, size) {
  const seen = new Set();
  const out = [];
  for (const o of Array.isArray(list) ? list : []) {
    if (out.length >= size) break;
    const n = normalise(o?.question);
    if (!o?.in_menu || !n || seen.has(n)) continue;
    seen.add(n);
    out.push(String(o.question));
  }
  return out;
}

/** @param {string} w @param {string[]} set */
function wordScore(w, set) {
  let best = 0;
  for (const s of set) {
    if (s === w) return 1;
    if (w.length >= 4 && s.length >= 4 && (s.includes(w) || w.includes(s))) best = Math.max(best, 0.6);
    else if (w.length >= 5 && s.length >= 5 && s.slice(0, 4) === w.slice(0, 4)) best = Math.max(best, 0.5);
  }
  return best;
}

/** @param {string[]} words @param {string[]} visitor @param {string[]} assistant */
function relevance(words, visitor, assistant) {
  const n = words.length;
  if (n === 0) return 0;
  let sum = 0, matched = false, strong = false;
  for (const w of words) {
    const v = wordScore(w, visitor);
    if (v > 0) matched = true;
    if (w.length >= 6 && v >= 0.5) strong = true;
    sum += Math.max(v, 0.35 * wordScore(w, assistant));
  }
  if (!matched) return 0;
  if (strong) return Math.max(sum / n, 0.34);
  return sum * 3 >= n ? sum / n : 0;
}

/** A restatement of the current question. @param {string[]} words @param {string[]} current */
function restates(words, current) {
  return words.some((w) => current.some((c) => (w.length >= 5 && w === c)
    || (w.length >= 4 && c.length >= 4 && (w.includes(c) || c.includes(w)))));
}

/**
 * Follow-up chips for one answer.
 * @param {{question:string, history:{question:string}[], answer:string, found:boolean,
 *   curated:{question:string}[], size:number, maxTurns:number}} o @returns {string[]}
 */
export function suggestFollowUps(o) {
  const history = Array.isArray(o.history) ? o.history : [];
  if (o.maxTurns <= 0 || history.length + 1 > o.maxTurns || o.size <= 0) return [];
  const all = prepareCurated(o.curated);
  // Each question asked is read once, not once for every curated answer.
  const asked = [...history.map((h) => h.question), o.question].map(visitorOf);
  const seen = new Set();
  const candidates = [];
  for (const e of all) {
    if (!e.norm || seen.has(e.norm)) continue;
    seen.add(e.norm);
    if (asked.some((q) => wouldMatch(q, e, all))) continue;
    candidates.push({ text: String(e.item.question), words: contentWords(e.item.question) });
  }
  const current = contentWords(o.question);
  const visitor = [...new Set([...current, ...history.slice(-2).flatMap((h) => contentWords(h.question))])];
  const assistant = o.found ? contentWords(o.answer) : [];
  if (visitor.length === 0 && assistant.length === 0) return candidates.slice(0, o.size).map((c) => c.text);
  const rank = (dropRestatement) => candidates
    .map((c, i) => ({ c, i, s: !dropRestatement && restates(c.words, current) ? 0 : relevance(c.words, visitor, assistant) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, o.size)
    .map((r) => r.c.text);
  const chips = rank(false);
  if (chips.length === 0 && !o.found) return rank(true);
  return chips;
}
