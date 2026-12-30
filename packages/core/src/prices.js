// Model prices per million tokens: the operator's own rate (primary only) and
// the published list at PRICE_SOURCE_URL, fetched at most once per PRICE_TTL_MS
// through the capped reader. A price of zero is a price; an absent
// price is never read as zero. On the plain-fetch allow-list.
import { readJsonCapped } from './read-capped.js';
import { ReadError, READ_CODES } from './read-error.js';
import { t } from './strings.js';
import { discardBody } from './discard-body.js';

export const PRICE_LIST_CAP = 64 * 1024 * 1024;
export const PRICE_LIST_TIMEOUT_MS = 20_000;

/**
 * The price assumed for an unpriced model when the published list has never
 * been read: per million tokens, the mean over providers of each provider's
 * mean chat-model rate in the published list.
 */
export const BUILT_IN_ASSUMED = Object.freeze({ in: 1.19, out: 4.88, currency: 'USD' });
const FAILED_RETRY_MS = 60_000;
export const OPERATOR_CURRENCIES = Object.freeze(['USD', 'GBP', 'EUR']);
const MAX_OPERATOR_PRICE = 10_000;

/** @typedef {{in:number, out:number, currency:string}} Price */

/** @param {number} perToken */
function perMillion(perToken) { return Math.round(perToken * 1e6 * 1e6) / 1e6; }

/** @param {unknown} v */
function okRate(v) { return typeof v === 'number' && Number.isFinite(v) && v >= 0; }

/**
 * Parse a published list into a prototype-safe map of valid rows.
 * @param {unknown} json
 * @returns {Map<string, Price>}
 */
export function parsePriceList(json) {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error(t('api.pricing.lookup.list-shape'));
  }
  const out = new Map();
  for (const [key, row] of Object.entries(json)) {
    const r = /** @type {any} */ (row);
    if (!r || typeof r !== 'object') continue;
    if (!okRate(r.input_cost_per_token) || !okRate(r.output_cost_per_token)) continue;
    const i = perMillion(r.input_cost_per_token), o = perMillion(r.output_cost_per_token);
    if (Number.isFinite(i) && Number.isFinite(o)) out.set(key, { in: i, out: o, currency: 'USD' });
  }
  return out;
}

/** Lookup keys in a fixed order. @param {string} provider @param {string} model */
export function lookupKeys(provider, model) {
  const keys = [model, model.toLowerCase(), `${provider}/${model}`, `${provider}/${model.toLowerCase()}`];
  const slash = model.indexOf('/');
  if (slash >= 0) keys.push(model.slice(slash + 1));
  return keys;
}

/** @param {Map<string, Price>|null} list @param {string} provider @param {string} model @returns {Price|null} */
export function lookupPrice(list, provider, model) {
  if (!list || typeof model !== 'string' || !model) return null;
  for (const k of lookupKeys(provider, model)) {
    const p = list.get(k);
    if (p) return p;
  }
  return null;
}

/** The dearest rate in the list, input and output taken independently. */
export function dearestPrice(list) {
  if (!list || list.size === 0) return null;
  let i = 0, o = 0;
  for (const p of list.values()) { if (p.in > i) i = p.in; if (p.out > o) o = p.out; }
  return { in: i, out: o, currency: 'USD' };
}

/**
 * Validate an operator rate: both or neither, each 0 <= price < 10,000.
 * @returns {{ok:true, price:Price|null}|{ok:false, error:string}}
 */
export function validateOperatorPrice(input, output, currency) {
  const blank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
  if (blank(input) && blank(output)) return { ok: true, price: null };
  const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN);
  const i = num(input), o = num(output);
  const good = (n) => Number.isFinite(n) && n >= 0 && n < MAX_OPERATOR_PRICE;
  if (blank(input) || blank(output) || !good(i) || !good(o)) return { ok: false, error: t('api.error.pricing.invalid') };
  const cur = typeof currency === 'string' && currency.trim() ? currency.trim().toUpperCase() : 'USD';
  if (!OPERATOR_CURRENCIES.includes(cur)) return { ok: false, error: t('api.error.limits.currency', { currencies: OPERATOR_CURRENCIES.join(', ') }) };
  return { ok: true, price: { in: i, out: o, currency: cur } };
}

/**
 * @param {{fetch:Function, config:Readonly<Record<string, any>>,
 *   store:import('./spend-store.js').SpendStore, now?:() => number}} deps
 */
export function createPrices(deps) {
  const { fetch, config, store } = deps;
  const now = deps.now ?? (() => Date.now());
  const ttl = Number.isFinite(config.PRICE_TTL_MS) ? config.PRICE_TTL_MS : 43_200_000;
  const state = { list: /** @type {Map<string, Price>|null} */ (null), at: -Infinity, failedAt: -Infinity, error: /** @type {string|null} */ (null), pending: null };

  async function download() {
    let res;
    try {
      res = await fetch(config.PRICE_SOURCE_URL, { signal: AbortSignal.timeout(PRICE_LIST_TIMEOUT_MS) });
    } catch {
      // network failure or timeout; the list is unreadable just now
      throw new Error(t('api.pricing.lookup.list-error', { detail: '' }).trim());
    }
    if (!res.ok) { discardBody(res); throw new Error(t('api.pricing.lookup.list-status', { status: res.status })); }
    let json;
    try {
      json = await readJsonCapped(res.body, PRICE_LIST_CAP);
    } catch (err) {
      if (!(err instanceof ReadError)) throw err;
      // malformed, corrupt or oversized body; all read as "not JSON"
      throw new Error(t('api.pricing.lookup.list-not-json'));
    }
    return parsePriceList(json);
  }

  function fresh() { return ttl > 0 && now() - state.at < ttl; }
  function mayRetry() { return now() - state.failedAt >= Math.min(FAILED_RETRY_MS, ttl || FAILED_RETRY_MS); }

  /** Refresh once at a time; failures keep the last good list. */
  function refresh() {
    if (!state.pending) {
      state.pending = download().then((list) => {
        state.list = list; state.at = now(); state.error = null;
      }, (err) => {
        state.failedAt = now(); state.error = err instanceof Error ? err.message : READ_CODES.CORRUPT_BODY;
      }).finally(() => { state.pending = null; });
    }
    return state.pending;
  }

  /** The list; wait=false never waits for a download (cache only). */
  async function list({ wait }) {
    if (!fresh() && mayRetry()) {
      const p = refresh();
      if (wait) await p;
    }
    return state.list;
  }

  /** The operator's own rate: stored settings, else the environment. @returns {Promise<Price|null>} */
  async function operator() {
    const si = await store.settingGet('price_in');
    const so = await store.settingGet('price_out');
    if (si !== undefined && si !== null && so !== undefined && so !== null) {
      const v = validateOperatorPrice(si, so, await store.settingGet('price_currency'));
      // An unreadable stored rate is absent: the environment's rate serves, as the console shows.
      if (v.ok && v.price) return v.price;
    }
    const ei = config.PRICE_PER_M_INPUT, eo = config.PRICE_PER_M_OUTPUT;
    if (typeof ei === 'number' && typeof eo === 'number') {
      const v = validateOperatorPrice(ei, eo, config.PRICE_CURRENCY);
      return v.ok ? v.price : null;
    }
    return null;
  }

  /** @param {string} provider @param {string} model @param {{wait:boolean}} opts */
  async function published(provider, model, opts) {
    return lookupPrice(await list(opts), provider, model);
  }

  /**
   * The assumed price for an unpriced model under the soft default: the dearest
   * listed rate, remembered with its provider and model and reused only for that
   * same pair while the list cannot be read; with neither, BUILT_IN_ASSUMED.
   */
  async function assumed(provider, model) {
    const l = await list({ wait: true });
    const d = dearestPrice(l);
    if (d) {
      // Remembered only when it changes: an unpriced call does not rewrite the settings every time.
      const next = JSON.stringify({ provider, model, in: d.in, out: d.out, currency: d.currency });
      if ((await store.settingGet('assumed_price')) !== next) await store.settingSet('assumed_price', next);
      return d;
    }
    const s = parseStored(await store.settingGet('assumed_price'));
    if (s && s.provider === provider && s.model === model && okRate(s.in) && okRate(s.out)) {
      return { in: s.in, out: s.out, currency: typeof s.currency === 'string' ? s.currency : 'USD' };
    }
    return { ...BUILT_IN_ASSUMED };
  }

  /** Stored settings are text; anything unreadable is absent. */
  function parseStored(text) {
    if (typeof text !== 'string') return null;
    try { return JSON.parse(text); } catch (err) {
      if (err instanceof SyntaxError) return null;
      throw err;
    }
  }

  return { list, operator, published, assumed, refresh, get error() { return state.error; } };
}
