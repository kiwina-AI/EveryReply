// Curated-answer matching:
// normalisation, content words, the Hebrew-aware same-word test
// and the best-overlap rule. The suggestion chips and the Chats review tag use
// the same functions, so "would match" means one thing everywhere.

const STOP = new Set(('have has had you your yours are was were the and for with that this what when where which how can '
  + 'could would should will does did get got from they them there here about into than then been being its our ours want '
  + 'need please hello thanks any all not but של את אני אתה אתם יש אין לא כן מה איך איפה מתי למה זה זו אנחנו שלכם שלנו עם '
  + 'על גם רק כל אפשר רוצה צריך תודה שלום אבל האם עוד עושים לכם לכן לנו להם אליכם אלינו אותי אותך אתכם כאן שם יותר מאוד '
  + 'כדי הוא היא הם הן').split(' '));
const ONE_PARTICLE = new Set(['ה', 'ו', 'ב', 'ל', 'כ', 'מ', 'ש']);
const TWO_PARTICLE = new Set(['ו', 'ב', 'ל', 'כ', 'מ', 'ש']);
const PLURALS = ['יות', 'יים', 'ים', 'ות'];
const FINALS = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };

/** Lowercase, letters, digits and whitespace only, collapsed and trimmed. @param {unknown} text */
export function normalise(text) {
  return String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
}

/** Distinct normalised words of 3+ characters that are not stop words. @param {unknown} text */
export function contentWords(text) {
  const n = normalise(text);
  if (!n) return [];
  return [...new Set(n.split(' ').filter((w) => [...w].length >= 3 && !STOP.has(w)))];
}

/** @param {string} w */
const finals = (w) => w.replace(/[ךםןףץ]/g, (c) => FINALS[c]);

/** Every form of a word: particle-stripped bases, plural-stripped, final letters normalised. @param {string} word */
export function formsOf(word) {
  const bases = [word];
  if (ONE_PARTICLE.has(word[0]) && word.length - 1 >= 3) bases.push(word.slice(1));
  if (TWO_PARTICLE.has(word[0]) && word[1] === 'ה' && word.length - 2 >= 3) bases.push(word.slice(2));
  const out = new Set();
  for (const b of bases) {
    out.add(finals(b));
    for (const end of PLURALS) {
      if (b.endsWith(end) && b.length - end.length >= 3) { out.add(finals(b.slice(0, -end.length))); break; }
    }
  }
  return out;
}

/** A word with its forms computed once. @param {string} w */
function prepared(w) { return { w, forms: formsOf(w) }; }

/** @param {{w:string, forms:Set<string>}} a @param {{w:string, forms:Set<string>}} b */
function same(a, b) {
  if (a.w === b.w) return true;
  for (const f of a.forms) if (b.forms.has(f)) return true;
  return false;
}

/** Two words are the same word: equal, or sharing a form. @param {string} a @param {string} b */
export function sameWord(a, b) { return same(prepared(a), prepared(b)); }

/**
 * Prepare a curated list for matching: each question's normal form and words,
 * computed once per list.
 * @template {{question:string}} T @param {T[]} list
 */
export function prepareCurated(list) {
  return (Array.isArray(list) ? list : []).map((item) => ({
    item, norm: normalise(item?.question), words: contentWords(item?.question).map(prepared),
  }));
}

/**
 * The overlap of one visitor question with one prepared entry, or 0 when the
 * rule refuses it. Normalised equality scores Infinity.
 * @param {{norm:string, words:any[]}} visitor @param {{norm:string, words:any[]}} entry
 * @param {ReturnType<typeof prepareCurated>} all
 */
/** Per prepared list, how many entries hold each word: counted once per word, not once per entry. */
const OWNERS = new WeakMap();

/** @param {{w:string, forms:Set<string>}} word @param {any[]} all */
function ownersOf(word, all) {
  let counts = OWNERS.get(all);
  if (!counts) { counts = new Map(); OWNERS.set(all, counts); }
  let n = counts.get(word.w);
  if (n === undefined) {
    n = all.filter((e) => e.words.some((c) => same(word, c))).length;
    counts.set(word.w, n);
  }
  return n;
}

function score(visitor, entry, all) {
  if (!visitor.norm || !entry.norm) return 0;
  if (visitor.norm === entry.norm) return Infinity;
  const shared = visitor.words.filter((v) => entry.words.some((c) => same(v, c)));
  if (shared.length === 0 || !shared.some((s) => [...s.w].length >= 4)) return 0;
  if (shared.length === 1 && (visitor.words.length > 1 || entry.words.length > 1)) {
    if (ownersOf(shared[0], all) !== 1) return 0;
  }
  const overlap = shared.length / Math.max(visitor.words.length, entry.words.length);
  return overlap >= 0.5 ? overlap : 0;
}

/** A question read once into the form the match rule compares. @param {unknown} question */
export function visitorOf(question) {
  return { norm: normalise(question), words: contentWords(question).map(prepared) };
}

/**
 * The curated answer for a question: normalised equality first, else the best
 * overlap of at least one half (ties to the earlier entry), else null.
 * @template {{question:string}} T @param {unknown} question @param {T[]|ReturnType<typeof prepareCurated>} list
 * @returns {T|null}
 */
export function matchCurated(question, list) {
  /** @type {any[]} */
  const all = isPrepared(list) ? /** @type {any[]} */ (list) : prepareCurated(/** @type {T[]} */ (list));
  const v = visitorOf(question);
  if (!v.norm) return null;
  let best = null, bestScore = 0;
  for (const e of all) {
    const s = score(v, e, all);
    if (s === Infinity) return e.item;
    if (s > bestScore) { best = e.item; bestScore = s; }
  }
  return best;
}

/**
 * True when the match rule would fire for this entry on this question, whether
 * or not a better entry exists (the chips exclude every such entry).
 * @param {ReturnType<typeof visitorOf>} visitor the question, read once by visitorOf
 * @param {any} entry a prepared entry @param {ReturnType<typeof prepareCurated>} all
 */
export function wouldMatch(visitor, entry, all) {
  return score(visitor, entry, all) > 0;
}

/** @param {any} list */
function isPrepared(list) {
  return Array.isArray(list) && list.length > 0 && list[0] && 'norm' in list[0] && 'item' in list[0];
}
