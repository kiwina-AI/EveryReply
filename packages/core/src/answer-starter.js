// Drafting a starter set of curated answers from the site's own pages.
// Every drafted answer passes through
// deliverAnswer; a pair with an unverified number or email is discarded.
import { ruleMatcher } from './excludes.js';
import { slugOf } from './scope.js';
import { causeOf } from './read-failure.js';
import { languageOf } from './page-model.js';
import { deliverAnswer } from './answer.js';
import { assembleContext, offerableLinks, offeredLabel } from './answer-context.js';
import { capLinks } from './action-links.js';
import { cutText } from './cut.js';
import {
  STARTER_OPENING, STARTER_LANG_NAMED, STARTER_LANG_CONTENT, STARTER_RULES, STARTER_RULE7_NAMED,
  STARTER_RULE7_CONTENT, STARTER_CONTENT_INTRO, STARTER_LINKS_INTRO, DEFAULT_SITE_NAME, fill, promptLine,
} from './answer-prompt-text.js';

export const STARTER_BUDGET = 24_000;
/** The share of the drafting budget the knowledge base documents may take; the pages keep the rest. */
export const STARTER_DOC_SHARE = 0.5;
export const STARTER_PAGES = 8;
export const STARTER_LINKS = 40;
export const QUESTION_MAX = 300;
export const ANSWER_MAX = 2000;
export const STARTER_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false, required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['question', 'answer', 'url'],
        properties: { question: { type: 'string' }, answer: { type: 'string' }, url: { type: 'string' } },
      },
    },
  },
});
const TOPICS = [/faq|questions|שאלות/i, /contact|צור קשר/i, /about|company|team|אודות|עלינו/i, /price|pricing|rate|מחיר/i,
  /hour|open|schedule|שעות/i, /service|product|menu|שירות|תפריט/i, /book|reserv|order|הזמנ/i, /ship|deliver|return|policy|משלוח|מדיניות/i];

/** The number of pairs asked for, by catalogue size. @param {number} n */
export function starterCount(n) {
  if (!n) return 8;
  if (n <= 12) return Math.max(5, Math.round(1.5 * n));
  return Math.min(30, Math.round(18 + 12 * Math.log10(n / 12)));
}

/** @param {string} u */
const decodedOf = (u) => { try { return decodeURI(u); } catch { return u; /* malformed escape */ } };

/**
 * The pages read for drafting: the home page, the first page for each topic,
 * then shallow pages shortest first; never an ignored page.
 * @param {{url:string, slug?:string}[]} entries non-ignored catalogue entries
 */
export function starterPages(entries) {
  const out = [];
  const add = (e) => { if (e && !out.includes(e.url) && out.length < STARTER_PAGES) out.push(e.url); };
  add(entries.find((e) => e.slug === 'home') ?? entries[0]);
  for (const re of TOPICS) add(entries.find((e) => !out.includes(e.url) && (re.test(decodedOf(e.url)) || re.test(e.slug ?? ''))));
  const shallow = entries.filter((e) => (e.url.match(/\//g) ?? []).length <= 4).sort((a, b) => a.url.length - b.url.length);
  for (const e of shallow) add(e);
  return out;
}

/** The language name for the majority declared language, or null. @param {(string|null)[]} langs */
export function majorityLanguage(langs) {
  const counts = new Map();
  for (const l of langs.map((x) => languageOf(x)).filter(Boolean)) counts.set(l, (counts.get(l) ?? 0) + 1);
  let best = null, n = 0;
  for (const [l, c] of counts) if (c > n) { best = l; n = c; }
  if (!best) return null;
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(best) ?? best; } catch { return best; /* no display name for the code */ }
}

/**
 * The knowledge base sections offered for drafting: each document's opening
 * sections, in order. Every document is first given an equal part of the
 * documents' budget; what a short document leaves goes to the others in turn.
 * @param {{name:string, chunks:{header?:string, text?:string}[]}[]} documents
 * @param {number} budget
 * @returns {{doc:string, header:string, text:string}[]}
 */
export function starterSections(documents, budget) {
  const docs = (Array.isArray(documents) ? documents : []).filter((d) => Array.isArray(d?.chunks) && d.chunks.length)
    .map((d) => ({ list: d.chunks.map((ch) => ({ doc: String(d.name ?? ''), header: String(ch?.header ?? ''), text: String(ch?.text ?? '') })), taken: 0, spent: 0 }));
  const cost = (h) => h.doc.length + h.header.length + h.text.length + 40;
  let left = budget;
  const fill = (d, cap) => {
    while (d.taken < d.list.length) {
      const c = cost(d.list[d.taken]);
      if (c > left || d.spent + c > cap) return;
      d.taken++; d.spent += c; left -= c;
    }
  };
  for (const d of docs) fill(d, budget / docs.length);
  // The rest goes round the documents one section at a time; a section that no longer fits never will.
  let open = docs.filter((d) => d.taken < d.list.length);
  while (open.length) {
    open = open.filter((d) => {
      const c = cost(d.list[d.taken]);
      if (c > left) return false;
      d.taken++; d.spent += c; left -= c;
      return d.taken < d.list.length;
    });
  }
  const out = [];
  for (let i = 0, more = true; more; i++) {
    more = false;
    for (const d of docs) if (i < d.taken) { out.push(d.list[i]); more = true; }
  }
  return out;
}

/**
 * @param {{site:any, documents?:{name:string, chunks:object[]}[]}} input
 * @param {{model:() => import('./answer-pipeline.js').ModelClient, readPage:(url:string) => Promise<{url:string, model:any}>, scope?:any}} deps
 */
export async function draftStarter(input, deps) {
  const { site } = input;
  const sections = starterSections(input.documents ?? [], STARTER_BUDGET * STARTER_DOC_SHARE);
  const rules = Array.isArray(site.excludes) ? site.excludes : [];
  const ignored = ruleMatcher(rules);
  const entries = (Array.isArray(site.site_index) ? site.site_index : []).filter((e) => e?.url && ignored(e.url) === null);
  const count = starterCount(entries.length);
  const chosen = starterPages(entries);
  /** @type {Record<string, any>} */
  const trace = { pages_considered: chosen.length, fetched: 0, failed: [], context_chars: 0, doc_sections: sections.length };
  if (!chosen.length && !sections.length) return { items: [], code: 'site_not_indexed', trace };
  const reads = await Promise.allSettled(chosen.map((u) => deps.readPage(u)));
  const pages = [];
  reads.forEach((r, i) => {
    if (r.status === 'fulfilled') pages.push({ url: chosen[i], label: entries.find((e) => e.url === chosen[i])?.slug || slugOf(chosen[i]), text: r.value.model?.text ?? '', model: r.value.model });
    else trace.failed.push({ url: chosen[i], error: causeOf(r.reason) });
  });
  trace.fetched = pages.length;
  const ctx = assembleContext(sections, pages, STARTER_BUDGET);
  if (ctx.blocks === 0) return { items: [], code: 'site_unreachable', trace };
  const seen = new Set();
  const links = [];
  const offered = [];
  // The links a draft may use are the ones a visitor's answer may offer: one list, one rule.
  for (const l of capLinks(offerableLinks(site.site_links ?? [], pages.map((p) => p.model?.actionLinks ?? []), rules, site.site_url), STARTER_LINKS).kept) {
    seen.add(l.url);
    offered.push({ label: String(l.label ?? ''), url: l.url });
    links.push(promptLine(`- ${offeredLabel(l.label)} -> ${l.url}`));
  }
  const linkBlock = links.length ? `\n\n${STARTER_LINKS_INTRO}\n${links.join('\n')}` : '';
  trace.context_chars = ctx.text.length + linkBlock.length;
  const lang = majorityLanguage(pages.map((p) => p.model?.lang ?? null));
  trace.lang = lang;
  const siteName = site.name || DEFAULT_SITE_NAME;
  const system = [fill(STARTER_OPENING, { siteName, count }), fill(lang ? STARTER_LANG_NAMED : STARTER_LANG_CONTENT, { siteName, lang: lang ?? '' }),
    fill(STARTER_RULES, { rule7: fill(lang ? STARTER_RULE7_NAMED : STARTER_RULE7_CONTENT, { lang: lang ?? '' }) })].join('\n\n');
  const r = await deps.model().complete({
    system, user: `${STARTER_CONTENT_INTRO}\n${ctx.text}${linkBlock}`, schema: STARTER_SCHEMA, effort: 'medium', maxTokens: 16000,
  }, { scope: deps.scope ?? null });
  const raw = Array.isArray(r.value?.items) ? r.value.items : [];
  trace.generated = raw.length;
  trace.truncated = Boolean(r.truncated);
  const catalogue = entries.map((e) => e.url);
  const failed = trace.failed.map((f) => f.url);
  let linksDropped = 0, contactUnverified = 0;
  const items = [];
  const questions = new Set();
  for (const it of raw) {
    if (items.length >= count) break;
    if (!it || typeof it.question !== 'string' || typeof it.answer !== 'string' || !it.question.trim() || !it.answer.trim()) continue;
    const question = cutText(it.question.trim(), QUESTION_MAX);
    if (questions.has(question.toLowerCase())) continue;
    const d = deliverAnswer(it.answer, {
      allowed: [...catalogue, ...seen], failed, grounds: `${ctx.text}${linkBlock}`, citable: catalogue, source: it.url, found: true, offered,
      notFound: null, cutOff: null,
    });
    linksDropped += d.trace.links_dropped;
    if (!d.ok) { if (d.trace.contact_unverified) contactUnverified++; continue; }
    // A checked answer is kept whole or not at all: a cut could end inside a link or a number.
    if (d.answer.length > ANSWER_MAX) continue;
    questions.add(question.toLowerCase());
    items.push({ question, answer: d.answer, url: d.sources[0] ?? null });
  }
  Object.assign(trace, { links_dropped: linksDropped, contact_unverified: contactUnverified, short_by: Math.max(0, count - items.length) });
  return { items, code: null, trace, usage: r.usage, provider: r.provider };
}
