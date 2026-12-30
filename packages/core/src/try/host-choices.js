// Open owner decision: the two hosts word an empty demonstration question
// differently and answer a provider failure differently. Each host's behaviour
// is named here once; settling the decision is a change to one value below.
import { t } from '../strings.js';

/** The string key of the empty-question refusal, per host. */
export const EMPTY_QUESTION_KEY = Object.freeze({
  node: 'api.error.ask.question-required',
  worker: 'worker.error.question-required',
});

/** How a provider failure on a demonstration is answered, per host: the product's own body, or 503. */
export const PROVIDER_FAILURE = Object.freeze({
  node: /** @type {'product'|'unavailable_503'} */ ('product'),
  worker: /** @type {'product'|'unavailable_503'} */ ('unavailable_503'),
});

/**
 * A demonstration's answer to a model failure on one host, given the product's
 * body for it: a spent ceiling is always the product's; otherwise the host's switch.
 * @param {'node'|'worker'} host @param {{error:string, code:string}} body
 * @returns {{status:number, body:{error:string, code:string}}}
 */
export function demoFailure(host, body) {
  if (body.code === 'quota_exceeded' || PROVIDER_FAILURE[host] === 'product') return { status: 200, body };
  return { status: 503, body: { error: t('worker.error.unavailable'), code: 'llm_unavailable' } };
}
