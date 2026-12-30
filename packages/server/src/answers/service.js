// The Node wiring of the answer paths: page reads for one site (visitor lane,
// the site's robots mode, the 12-second limit, the render fallback), turn
// recording that never delays an answer, and the bound on concurrent answers
//. One instance per server, kept on ctx.answers.
import { readPage } from '../../../core/src/page-read.js';
import { TIMEOUTS } from '../../../core/src/reader.js';
import { baseHost } from '../../../core/src/scope.js';
import { sitesOf } from '../sites/index.js';
import { robotsModeOf } from '../sites/learn.js';
import { limitConcurrent } from '../util/limit.js';
import { unlinkAfter } from '../util/unlink-after.js';

export const CONCURRENT_ANSWERS = 16;
const quiet = { warn() {}, info() {}, error() {} };

/** @param {any} ctx */
export function createAnswerService(ctx) {
  const limit = limitConcurrent(CONCURRENT_ANSWERS);
  /** @type {Set<Promise<unknown>>} */
  const pending = new Set();
  const log = () => ctx.log ?? quiet;

  /**
   * A page reader for one site, lane given (visitor for questions, background
   * for drafting).
   * @param {any} site @param {'visitor'|'background'} [lane]
   */
  function readerFor(site, lane = 'visitor') {
    const sites = sitesOf(ctx);
    const robots = robotsModeOf(site);
    const consent = site.expires_at ? 'none' : 'owner';
    const scope = baseHost(site.site_url);
    const renderer = ctx.renderer && typeof ctx.renderer.render === 'function' ? ctx.renderer : null;
    const read = (/** @type {string} */ u) => sites.reader().fetchPublic(u, { consent, robots, scope, lane, timeoutMs: TIMEOUTS.question });
    const render = renderer ? (/** @type {string} */ u) => renderer.render(u, { robots, consent }) : null;
    return (/** @type {string} */ url) => readPage(url, { read, render });
  }

  /**
   * Write a turn; the files of turns purged by retention are unlinked after.
   * @param {string} siteId @param {object} turn
   */
  async function writeTurn(siteId, turn) {
    const r = await ctx.store.addConversation(siteId, turn);
    if (r?.files?.length) await unlinkAfter(sitesOf(ctx).uploadDir, r.files, log());
    return r;
  }

  /** Record a turn in the background; a failure is logged without its content. @param {string} siteId @param {object} turn */
  function recordLater(siteId, turn) {
    const p = writeTurn(siteId, turn).catch((err) => {
      log().warn({ event: 'turn.not-recorded', site: siteId, code: err?.code ?? null }, 'turn not recorded');
    });
    pending.add(p);
    p.finally(() => pending.delete(p));
    return p;
  }

  /**
   * A bookkeeping step after an answer exists (a hit count, a demonstration's
   * count): its failure is logged and never takes the answer from the visitor.
   * @param {string} event @param {() => Promise<unknown>} step
   */
  async function afterAnswer(event, step) {
    try { await step(); } catch (err) { log().warn({ event, code: err?.code ?? null }, 'step after an answer failed'); }
  }

  return {
    readerFor,
    writeTurn,
    recordLater,
    afterAnswer,
    /** Run one answer within the concurrency bound. @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
    run: (fn) => limit(fn),
    /** Background writes finished (tests and shutdown). */
    settled: () => Promise.allSettled([...pending]),
  };
}

/** @typedef {ReturnType<typeof createAnswerService>} AnswerService */

/** The answer service of this server: ctx.answers, built once here when absent. @returns {AnswerService} */
export function answersOf(ctx) {
  if (!ctx.answers) ctx.answers = createAnswerService(ctx);
  return ctx.answers;
}
