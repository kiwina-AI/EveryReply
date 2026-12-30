// One admitted question, from the pipeline to the response: the lazy model that
// admission may refuse, failure bodies (HTTP 200 with credential-redacted
// detail for staff only), the turn signature, chips, the Chats record
// and the counters, which move only when a request reached a provider.
import { LlmError } from '../../../core/src/llm-error.js';
import { failureBody } from '../../../core/src/answer-failure.js';
import { demoFailure } from '../../../core/src/try/host-choices.js';
import { answerQuestion } from '../../../core/src/answer-pipeline.js';
import { transcriptAnswer } from '../../../core/src/answer-curated.js';
import { signTurn } from '../../../core/src/answer-history.js';
import { suggestFollowUps } from '../../../core/src/answer-suggest.js';
import { searchLimitOf } from '../../../core/src/excludes.js';
import { servicesOf } from '../services/index.js';
import { answersOf } from './service.js';

/** Admission refused the model: only curated answers may be given. */
export class ModelRefused extends Error {
  constructor() { super('model refused by admission'); this.name = 'ModelRefused'; }
}

/**
 * @param {any} ctx
 * @param {{site:any, question:string, history:any[], admission:any, staff:boolean, preview:boolean, record?:boolean, demo:boolean,
 *   channel:'widget'|'voice', sessionId:string|null, started:number}} o
 * @returns {Promise<{status:number, body:any}>}
 */
export async function answerAdmitted(ctx, o) {
  const sv = servicesOf(ctx);
  const svc = answersOf(ctx);
  const { site, question, history, admission } = o;
  const [curated, documents] = await Promise.all([ctx.store.listOverrides(site.id), ctx.store.listDocumentChunks(site.id)]);
  // A question counts against the visitor's limits only once a request was sent
  // to a provider: a missing configuration or a spent ceiling refuses before that.
  let reached = false;
  const onReach = () => { reached = true; };
  const model = () => {
    if (!admission.modelAllowed) throw new ModelRefused();
    return sv.llm;
  };
  /** A failed or refused demonstration question is counted as the Worker counts it. @param {{code?:string}} body */
  const counted = async (body) => {
    // A step after the answer never takes the answer away: a fault here is logged, as on the success path.
    if (o.demo && typeof ctx.tryFeature?.afterAsk === 'function') await svc.afterAnswer('try.after-ask-failed', () => ctx.tryFeature.afterAsk({ site, question, failure: body }));
  };
  let result;
  try {
    result = await svc.run(() => answerQuestion({
      site, question, history, curated, documents,
      searchLimit: searchLimitOf(site.search_limit, ctx.config),
      publicOrigin: typeof ctx.publicOrigin === 'function' ? ctx.publicOrigin() : null,
    }, { model, readPage: svc.readerFor(site), scope: { tenantId: site.id, demo: o.demo }, onReach }));
  } catch (err) {
    if (err instanceof ModelRefused) {
      await admission.refused();
      await counted(admission.refusal);
      return { status: 200, body: admission.refusal };
    }
    if (reached && !o.preview) await admission.spend();
    if (!(err instanceof LlmError)) throw err;
    const body = failureBody(err, o);
    await counted(body);
    return o.demo ? demoFailure('node', body) : { status: 200, body };
  }
  if (reached && !result.curated && !o.preview) await admission.spend();
  const sig = await signTurn(ctx.keys.turn, site.id, question, result.answer, result.sources);
  const suggestions = suggestFollowUps({
    question, history, answer: result.answer, found: result.found && result.code !== 'site_unreachable',
    curated, size: ctx.config.SUGGEST_SIZE, maxTurns: ctx.config.SUGGEST_MAX_TURNS,
  });
  if (o.record ?? !o.preview) {
    svc.recordLater(site.id, {
      channel: o.channel, question, answer: transcriptAnswer(result), sources: result.sources, trace: result.trace,
      override_hit: Boolean(result.curated), session_id: o.sessionId, closed: false,
    });
  }
  if (!o.preview && result.curated) await svc.afterAnswer('curated.hit-not-counted', () => ctx.store.incrementOverrideHits(site.id, result.curated.id));
  if (o.demo && typeof ctx.tryFeature?.afterAsk === 'function') await svc.afterAnswer('try.after-ask-failed', () => ctx.tryFeature.afterAsk({ site, question, result }));
  return { status: 200, body: {
    answer: result.answer,
    sources: result.sources,
    ...(result.attachment ? { attachment: result.attachment } : {}),
    ...(result.code ? { code: result.code } : {}),
    ...(o.staff ? { trace: result.trace } : {}),
    sig,
    suggestions,
    elapsed_ms: Math.max(0, Math.round(sv.now() - o.started)),
    ...(admission.reverify ? { reverify: true } : {}),
  } };
}
