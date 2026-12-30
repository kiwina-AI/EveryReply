// Admission of a question to a demonstration, once for both hosts: the origin
// and the key (a failure looks like an unknown id), the length, then the
// lifetime question quota, taken before answering. Refusals are statistics.
import { t, tn } from '../strings.js';
import { originAllowed } from './origin.js';
import { verifyDemoKey } from './keys.js';
import { recordTryEvent, refusedEvent } from './stats.js';

/** The answer every public route gives an unknown, expired or unproven demonstration. */
export function unknownTenant() {
  return { status: 404, body: { error: t('api.error.generic.unknown-tenant') } };
}

/** Whether a site is a demonstration usable at nowMs (expiry is exact). @param {any} site @param {number} nowMs */
export function demoLive(site, nowMs) {
  if (!site?.expires_at) return false;
  const ends = Date.parse(site.expires_at);
  return Number.isFinite(ends) && ends > nowMs;
}

/** The usage key of a demonstration's lifetime question count. @param {string} id */
export function askedKey(id) { return `try:asked:${id}`; }

/**
 * @param {{site:any, question:string, body:any, origin:string|null}} input
 * @param {{store:any, config:any, limits:import('./limits.js').Limits, secret:string, now:() => number}} deps
 * @returns {Promise<{status:number, body:any}|null>} a refusal, or null when admitted
 */
export async function admitDemoQuestion(input, deps) {
  const { site, question } = input;
  const key = input.body && typeof input.body === 'object' ? input.body.try_key : undefined;
  const keyOk = await verifyDemoKey(deps.secret, site.id, key);
  if (!originAllowed(deps.config.TRY_ALLOWED_ORIGINS, input.origin) || !keyOk) return unknownTenant();
  const refuse = async (body) => {
    await recordTryEvent(deps.store, refusedEvent(site, question, body.code), deps.now());
    return { status: body.code === 'question_too_long' ? 400 : 200, body };
  };
  const max = deps.limits.max_question_chars;
  if (question.length > max) return refuse({ error: t('api.error.try.question-too-long', { max }), code: 'question_too_long' });
  const n = deps.limits.questions_per_demo;
  const limitBody = () => ({ error: tn('api.error.try.demo-limit', n), code: 'demo_limit' });
  const k = askedKey(site.id);
  if ((await deps.store.getUsage(k, 'life')).calls >= n) return refuse(limitBody());
  const after = await deps.store.addUsage(k, 'life', {});
  if (after.calls > n) {
    await deps.store.addUsage(k, 'life', { calls: -1 });
    return refuse(limitBody());
  }
  return null;
}

/** The body for a store fault while admitting: never a provider failure, never a path. */
export function admissionFault() {
  return { error: t('api.error.ask.unavailable'), code: 'unavailable' };
}

/** The notice a demonstration's widget shows. @param {string} name */
export function demoNotice(name) {
  return t('try.widget.notice', { name: name || t('try.widget.notice.unnamed') });
}
