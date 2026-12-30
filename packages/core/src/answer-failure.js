// The body a question gets when the model fails, once for both hosts: a spent
// ceiling in the demonstrations' or the product's words, a configuration fault,
// or an outage, with credential-redacted detail for staff only.
import { t } from './strings.js';
import { withoutKeys } from './text.js';
import { LLM_CODES } from './llm-error.js';

/**
 * @param {import('./llm-error.js').LlmError} err @param {{staff:boolean, demo:boolean}} who
 * @returns {{error:string, code:string, detail?:string}}
 */
export function failureBody(err, who) {
  if (err.code === LLM_CODES.QUOTA) return { error: t(who.demo ? 'api.error.try.spent' : 'api.error.ask.quota-exceeded'), code: 'quota_exceeded' };
  const detail = who.staff ? { detail: withoutKeys(err.message) } : {};
  if (err.code === LLM_CODES.CONFIG) return { error: t('api.error.ask.quota-exceeded'), code: 'llm_config', ...detail };
  return { error: t('api.error.ask.unavailable'), code: err.code || 'llm_unavailable', ...detail };
}
