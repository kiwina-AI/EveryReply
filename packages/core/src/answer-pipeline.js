// Answering one question, runtime-neutral (Node and the Worker): curated match,
// document search, page pick, live reads, context, grounded answer, then
// deliverAnswer. The model is built lazily and only when needed: a
// curated answer and an empty catalogue never reach it.
import { t } from './strings.js';
import { LlmError } from './llm-error.js';
import { matchCurated } from './answer-match.js';
import { visibleCatalogue } from './excludes.js';
import { slugOf } from './scope.js';
import { causeOf } from './read-failure.js';
import { historyBlock } from './answer-history.js';
import { deliverAnswer } from './answer.js';
import { siteLanguage, searchDocuments, catalogueLines, pickedPages, assembleContext, linkList, READ_ALL_MAX } from './answer-context.js';
import { PAGE_URL_MAX } from './scope.js';
import { ANSWER_SYSTEM, PICK_SYSTEM, CONTENT_INTRO, CONTENT_BEGIN, CONTENT_END, DEFAULT_SITE_NAME, fill, promptLine } from './answer-prompt-text.js';
import { curatedReply } from './answer-curated.js';
import { questionMeant } from './question-max.js';

export const ANSWER_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false, required: ['found', 'source', 'answer'],
  properties: { found: { type: 'boolean' }, source: { type: 'string' }, answer: { type: 'string' } },
});
export const PICK_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false, required: ['urls', 'reasoning'],
  properties: { urls: { type: 'array', items: { type: 'string' } }, reasoning: { type: 'string' } },
});
const HISTORY_SOURCES_TURNS = 6;

/**
 * @typedef {{complete:(req:any, opts?:any) => Promise<import('./llm.js').CompleteResult>}} ModelClient
 * @typedef {{site:any, question:string, history:import('./answer-history.js').Turn[], curated:any[],
 *   documents:{name:string, chunks:any[]}[], searchLimit:number, publicOrigin?:string|null}} AnswerInput
 * @typedef {{model:() => ModelClient, readPage:(url:string) => Promise<{url:string, model:any, rendered?:boolean}>,
 *   scope?:any, signal?:AbortSignal|null, onReach?:(() => void)|null}} AnswerDeps
 *   onReach: called whenever a request is about to be sent to a provider
 * @typedef {{answer:string, sources:string[], found:boolean, code:string|null, trace:Record<string, any>,
 *   curated:any, modelBuilt:boolean, attachment?:{name:string, mime:string, size:number, inline:boolean, url:string}}} AnswerResult
 */

/** Token, cost and provider bookkeeping across the calls of one answer. */
function tally(trace) {
  return (/** @type {import('./llm.js').CompleteResult} */ r) => {
    const tk = trace.tokens ?? { in: null, out: null, calls: 0 };
    tk.calls += 1;
    if (r.usage) { tk.in = (tk.in ?? 0) + (r.usage.input ?? 0); tk.out = (tk.out ?? 0) + (r.usage.output ?? 0); }
    trace.tokens = tk;
    if (typeof r.cost === 'number') trace.cost = (trace.cost ?? 0) + r.cost;
    trace.provider = r.provider;
    trace.degraded = trace.degraded || r.degraded;
    if (r.primaryError) trace.primary_error = r.primaryError;
    trace.budget_backup = trace.budget_backup || r.budgetBackup;
  };
}

/**
 * Answer one question.
 * @param {AnswerInput} input @param {AnswerDeps} deps
 * @returns {Promise<AnswerResult>}
 */
export async function answerQuestion(input, deps) {
  const { site, history } = input;
  const question = questionMeant(input.question);
  const curated = matchCurated(question, input.curated ?? []);
  if (curated) return curatedReply(site, curated, input.publicOrigin ?? null);

  const lang = siteLanguage(site.site_index);
  const rules = Array.isArray(site.excludes) ? site.excludes : [];
  const index = Array.isArray(site.site_index) ? site.site_index : [];
  const docHits = searchDocuments(question, input.documents);
  const { visible, beyond, ignored } = visibleCatalogue(index, rules, input.searchLimit);
  /** @type {Record<string, any>} */
  const trace = {
    override_hit: false, history_turns: history.length, index_size: index.length, doc_hits: docHits.length,
    excluded_pages: ignored, beyond_limit: beyond, picked: [], fetched: 0, failed: [], chunks: 0, context_chars: 0,
    dropped_for_budget: 0, rendered_pages: 0, links_available: 0, truncated: false, tokens: null, cost: null,
    provider: null, degraded: false, primary_error: null, budget_backup: false, found: false,
  };
  const fixed = (key, code) => ({ answer: t(`answer.${lang}.${key}`), sources: [], found: false, code, trace, curated: null, modelBuilt: false });
  if (visible.length === 0 && docHits.length === 0) return fixed('not-found', 'site_not_indexed');

  const llm = deps.model();
  const note = tally(trace);
  const convo = historyBlock(history);
  const opts = { scope: deps.scope ?? null, signal: deps.signal ?? null, onReach: deps.onReach ?? null };
  /** The pages the model names for the question, out of the entries given. */
  const pick = async (entries) => {
    const cat = catalogueLines(entries);
    if (cat.dropped) trace.catalogue_dropped = (trace.catalogue_dropped ?? 0) + cat.dropped;
    const r = await llm.complete({
      system: PICK_SYSTEM, user: `${convo}QUESTION: ${promptLine(question)}\n\nURLS:\n${cat.lines.join('\n')}`,
      schema: PICK_SCHEMA, effort: 'low', maxTokens: 2000, kind: 'pick',
    }, opts);
    note(r);
    return pickedPages(r.value?.urls, cat.back, rules);
  };
  const pages = [];
  const failed = [];
  /** Read the pages named, keeping each page read and each failure. */
  const read = async (urls) => {
    const reads = await Promise.allSettled(urls.map((u) => deps.readPage(u)));
    reads.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        pages.push({ url: urls[i], label: index.find((e) => e.url === urls[i])?.slug || slugOf(urls[i]), text: r.value.model?.text ?? '', links: r.value.model?.actionLinks ?? [] });
        if (r.value.rendered) trace.rendered_pages++;
      } else failed.push({ url: urls[i], error: causeOf(r.reason) });
    });
    trace.fetched = pages.length;
    trace.failed = failed;
  };
  /** One grounded answer over the pages given, in the order given. */
  const answer = async (over) => {
    const ctx = assembleContext(docHits, over);
    trace.chunks = ctx.chunks;
    trace.dropped_for_budget = ctx.dropped;
    const links = linkList(site.site_links, over.map((p) => p.links), rules, site.site_url);
    trace.links_available = links.urls.length;
    trace.context_chars = ctx.text.length + links.block.length;
    const user = `${convo}${CONTENT_INTRO}\n${CONTENT_BEGIN}\n${ctx.text}\n${CONTENT_END}\n\n${links.block ? `${links.block}\n\n` : ''}VISITOR QUESTION: ${promptLine(question)}`;
    const r = await llm.complete({
      system: fill(ANSWER_SYSTEM, { siteName: site.name || DEFAULT_SITE_NAME }), user,
      schema: ANSWER_SCHEMA, effort: 'low', maxTokens: 8000, kind: 'answer',
    }, opts);
    note(r);
    const recent = history.slice(-HISTORY_SOURCES_TURNS);
    const grounds = [ctx.text, links.block, question, ...recent.flatMap((h) => [h.question, h.answer])].join('\n');
    return deliverAnswer(r.value?.answer, {
      allowed: [...ctx.citable, ...links.urls, ...recent.flatMap((h) => h.sources)],
      failed: failed.map((f) => f.url), grounds, citable: [...ctx.citable, ...recent.flatMap((h) => h.sources)], offered: links.offered,
      source: r.value?.source, found: r.value?.found, salvaged: r.salvaged, truncated: r.truncated, reason: r.reason,
      notFound: t(`answer.${lang}.not-found`), cutOff: t('answer.en.cut-off-note'),
    });
  };
  const named = visible.length ? await pick(visible) : [];
  // The pick ranks; it never hides a page a small website can give whole. A website of no more
  // than READ_ALL_MAX pages is read entire, the named pages first, where the context budget
  // keeps them: a title that misleads the pick can no longer keep the one page that answers out.
  const listed = visible.filter((e) => typeof e.url === 'string' && e.url.length <= PAGE_URL_MAX);
  // A pick that names nothing (an empty, a salvaged or a filtered list) reads it whole all the same.
  const picked = listed.length <= READ_ALL_MAX
    ? [...named, ...listed.map((e) => e.url).filter((u) => !named.includes(u))] : named;
  trace.picked = picked;
  await read(picked);
  // Corrective retrieval: pages that do not answer, or cannot be read, are evidence that the
  // pick missed, not that the website is silent. The pages not yet read are offered to the
  // pick once more. Returns how many pages were read before, or null when none was added.
  const rest = visible.filter((e) => !picked.includes(e.url));
  let pickedAgain = false;
  const pickAgain = async () => {
    pickedAgain = true;
    const more = await pick(rest);
    if (!more.length) return null;
    trace.picked = [...picked, ...more];
    trace.second_pick = more;
    const before = pages.length;
    await read(more);
    return pages.length > before ? before : null;
  };
  const unread = () => assembleContext(docHits, pages).blocks === 0 && picked.length > 0;
  if (unread() && rest.length > 0) await pickAgain();
  // A turn the pick names no page for is still answered, from the conversation; only pages
  // picked and all unread leave nothing to answer from.
  if (unread()) return { ...fixed('unreadable', 'site_unreachable'), modelBuilt: true };
  let d = await answer(pages);
  if (!d.found && !pickedAgain && picked.length > 0 && rest.length > 0) {
    // The second look only adds to the first answer: a provider failing it leaves the first answer standing.
    try {
      const before = await pickAgain();
      // The pages newly read come first, where the context budget cannot crowd them out.
      if (before !== null) d = await answer([...pages.slice(before), ...pages.slice(0, before)]);
    } catch (err) {
      if (!(err instanceof LlmError)) throw err;
    }
  }
  Object.assign(trace, d.trace);
  return { answer: d.answer, sources: d.sources, found: d.found, code: null, trace, curated: null, modelBuilt: true };
}
