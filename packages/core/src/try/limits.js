// The Try feature's limits, once for both hosts: the switch, the four
// limits a statistics page may store, and every fixed bound. The environment
// decides whether there are demonstrations; stored values decide how many.
import { t } from '../strings.js';
import { cutText } from '../cut.js';

export const URL_MAX = 300;
export const LOG_DAYS = 30;
export const ADDRESS_KEEP_DAYS = 7;
export const HOST_LOG_MAX = 120;
export const QUESTION_LOG_MAX = 1000;
export { QUESTION_MAX } from '../question-max.js';
export const NEAR_LIMIT_SHARE = 0.9;

/** The limits a statistics page may store, in the order a refusal names them. */
export const EDITABLE = Object.freeze([
  { field: 'spend_limit', setting: 'try_spend_limit', min: 0.01, max: 10000, integer: false, name: 'api.error.try.limits.name.spend' },
  { field: 'builds_per_day', setting: 'try_builds_per_day', min: 1, max: 100000, integer: true, name: 'api.error.try.limits.name.builds-per-day' },
  { field: 'builds_per_address', setting: 'try_builds_per_address', min: 1, max: 1000, integer: true, name: 'api.error.try.limits.name.builds-per-address' },
  { field: 'questions_per_demo', setting: 'try_questions_per_demo', min: 1, max: 200, integer: true, name: 'api.error.try.limits.name.questions-per-demo' },
]);

const INT = /^[+]?\d+$/;
const DEC = /^[+]?(\d+(\.\d*)?|\.\d+)$/;

/**
 * A value inside a limit's bounds, or null (unreadable, blank or outside).
 * @param {unknown} raw @param {{min:number, max:number, integer:boolean}} limit
 */
export function limitValue(raw, limit) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  if (text === '' || !(limit.integer ? INT : DEC).test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < limit.min || n > limit.max) return null;
  return n;
}

/** Whether the environment switches demonstrations on. @param {Readonly<Record<string, any>>} config */
export function tryOn(config) {
  return typeof config.DEMO_SPEND_LIMIT === 'number' && config.DEMO_SPEND_LIMIT > 0;
}

/** @param {Readonly<Record<string, any>>} config */
export function tryCurrency(config) {
  return cutText(String(config.DEMO_SPEND_CURRENCY || config.SPEND_LIMIT_CURRENCY || 'USD'), 3).toUpperCase();
}

/**
 * Every limit in force. A stored value wins only while the environment has the
 * feature on; when off the spending ceiling is zero, never absent.
 * @param {Readonly<Record<string, any>>} config @param {Record<string, string>} settings
 */
export function effectiveLimits(config, settings) {
  const on = tryOn(config);
  const stored = (field) => {
    const l = EDITABLE.find((e) => e.field === field);
    const own = settings && Object.prototype.hasOwnProperty.call(settings, l.setting) ? settings[l.setting] : null;
    return on ? limitValue(own, l) : null;
  };
  return {
    on,
    spend_limit: on ? (stored('spend_limit') ?? config.DEMO_SPEND_LIMIT) : 0,
    currency: tryCurrency(config),
    builds_per_day: stored('builds_per_day') ?? config.DEMO_BUILDS_PER_DAY,
    builds_per_address: stored('builds_per_address') ?? config.DEMO_BUILDS_PER_ADDRESS,
    questions_per_demo: stored('questions_per_demo') ?? config.DEMO_QUESTIONS,
    max_question_chars: config.DEMO_MAX_QUESTION_CHARS,
    lifetime_ms: config.DEMO_LIFETIME_HOURS * 3_600_000,
    max_pages: config.DEMO_MAX_PAGES,
    inline_max: config.ENRICH_INLINE_MAX,
    max_crawl_delay_s: config.DEMO_MAX_CRAWL_DELAY_S,
    read_budget_ms: config.DEMO_READ_BUDGET_MS,
  };
}

/** @typedef {ReturnType<typeof effectiveLimits>} Limits */

/** The limits as a report shows them. @param {Limits} l */
export function reportedLimits(l) {
  return { spend_limit: l.spend_limit, currency: l.currency, builds_per_day: l.builds_per_day,
    builds_per_address: l.builds_per_address, questions_per_demo: l.questions_per_demo };
}

/** The demonstrations' shared daily ceiling as the meter applies it. @param {Limits} l */
export function trySpendCeiling(l) {
  return { key: 'try:spend', amount: l.on ? l.spend_limit : 0, window: /** @type {'day'} */ ('day'), currency: l.currency };
}

/**
 * Read a limits change: every given field must be in bounds, or nothing is
 * stored and the first refused field is named.
 * @param {unknown} body
 * @returns {{ok:true, patch:Record<string,string>}|{ok:false, body:Record<string, string>}}
 */
export function parseLimitsPatch(body) {
  const b = body && typeof body === 'object' ? /** @type {Record<string, unknown>} */ (body) : {};
  /** @type {Record<string, string>} */
  const patch = {};
  for (const l of EDITABLE) {
    const raw = Object.prototype.hasOwnProperty.call(b, l.field) ? b[l.field] : undefined;
    if (raw === undefined || raw === null || raw === '') continue;
    const n = limitValue(raw, l);
    if (n === null) {
      const kind = t(l.integer ? 'api.error.try.limits.kind-integer' : 'api.error.try.limits.kind-number');
      return { ok: false, body: { error: t('api.error.try.limits.invalid', { limit: t(l.name), kind, min: l.min, max: l.max }), code: 'invalid_limit', field: l.field } };
    }
    patch[l.setting] = String(n);
  }
  if (Object.keys(patch).length === 0) return { ok: false, body: { error: t('api.error.try.limits.none'), code: 'invalid_limit' } };
  return { ok: true, patch };
}
